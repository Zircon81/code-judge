#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod relay;
mod tray;
mod autostart;
mod single_instance;
use serde::{Deserialize, Serialize};
use std::{
    net::{Ipv4Addr, SocketAddr, TcpStream, UdpSocket},
    path::PathBuf,
    process::Command,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::utils::config::Color;
use tauri::webview::PageLoadEvent;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// 判题平台 / 离线工作台与启动器一致的深色页面底色（--bg-page #0a1018）：
/// 新建 Webview 窗口在首帧渲染前先用它铺底，避免进入平台时闪一帧白屏。
const PAGE_BG: Color = Color(10, 16, 24, 255);
/// 启动器主窗口是否已就绪显示（前端 ui_ready 或兜底定时器先到者生效）。
static MAIN_READY: AtomicBool = AtomicBool::new(false);

/// 以 `--minimized` 启动（开机自启）时为 true：主窗口只驻留托盘，前端据此跳过自动连接。
static SILENT_START: AtomicBool = AtomicBool::new(false);
/// 当前已连接平台的服务器显示名（供托盘提示与运行状态使用）。
static CONNECTED: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
/// 启动器命令行参数解析结果（支持托盘、离线工作台、诊断面板、窗口模式与自动连接）。
static LAUNCH: std::sync::OnceLock<LaunchArgs> = std::sync::OnceLock::new();

#[derive(Clone, Default, Serialize)]
struct LaunchArgs {
    minimized: bool,
    offline: bool,
    diagnostics: bool,
    windowed: bool,
    connect: Option<String>,
}
fn parse_launch_args(args: &[String]) -> LaunchArgs {
    let mut launch = LaunchArgs::default();
    let mut index = 0;
    while index < args.len() {
        let arg = args[index].trim();
        match arg {
            "--minimized" | "-minimized" => launch.minimized = true,
            "--offline" | "-offline" => launch.offline = true,
            "--diagnostics" | "--diagnose" | "-diagnostics" => launch.diagnostics = true,
            "--no-fullscreen" | "--windowed" | "-windowed" => launch.windowed = true,
            "--connect" | "-connect" => {
                if let Some(next) = args.get(index + 1).map(|value| value.trim()) {
                    if !next.is_empty() && !next.starts_with('-') {
                        launch.connect = Some(next.to_string());
                        index += 1;
                    }
                }
            }
            other => {
                if let Some(value) = other
                    .strip_prefix("--connect=")
                    .or_else(|| other.strip_prefix("-connect="))
                {
                    let value = value.trim();
                    if !value.is_empty() {
                        launch.connect = Some(value.to_string());
                    }
                }
            }
        }
        index += 1;
    }
    launch
}
fn launch_args() -> LaunchArgs {
    LAUNCH.get().cloned().unwrap_or_default()
}
fn launch_mode_text() -> String {
    let launch = launch_args();
    let mut parts = Vec::new();
    if launch.minimized {
        parts.push("托盘静默启动");
    }
    if launch.offline {
        parts.push("离线工作台");
    }
    if launch.diagnostics {
        parts.push("诊断面板");
    }
    if launch.windowed {
        parts.push("窗口模式");
    }
    if launch.connect.is_some() {
        parts.push("命令行连接");
    }
    if parts.is_empty() {
        "标准全屏启动".into()
    } else {
        parts.join(" + ")
    }
}

const DOMAIN: &str = "code-judge.com";
const URL: &str = "https://code-judge.com/";
#[derive(Serialize, Deserialize, Clone)]
struct Pair {
    id: String,
    ip: Ipv4Addr,
}
pub(crate) fn root() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    exe.ancestors()
        .find(|p| p.join("tools/launcher.mjs").is_file())
        .map(PathBuf::from)
}
fn local() -> Option<Pair> {
    let data = std::fs::read(root()?.join("data/net.json")).ok()?;
    let info: serde_json::Value = serde_json::from_slice(&data).ok()?;
    Some(Pair {
        id: info["identity"].as_str()?.into(),
        ip: Ipv4Addr::LOCALHOST,
    })
}
fn net_json() -> Option<serde_json::Value> {
    let data = std::fs::read(root()?.join("data/net.json")).ok()?;
    serde_json::from_slice(&data).ok()
}
/// 本机服务启动的手机客户端下载服务端口（未启动或旧版本服务时为 0）。
fn download_port() -> u16 {
    net_json()
        .and_then(|info| info["downloadPort"].as_u64())
        .map(|port| port.min(u16::MAX as u64) as u16)
        .unwrap_or(0)
}
fn check(ip: Ipv4Addr, id: &str) -> bool {
    let client = reqwest::blocking::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .resolve(DOMAIN, SocketAddr::from((ip, 443)))
        .build();
    let Ok(client) = client else { return false };
    let Ok(response) = client.get(format!("{URL}api/pwa-network")).send() else {
        return false;
    };
    if !response.status().is_success() {
        return false;
    }
    let Ok(info) = response.json::<serde_json::Value>() else {
        return false;
    };
    info["id"] == id && info["stableUrl"] == URL
}
fn interfaces() -> Vec<Ipv4Addr> {
    if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|adapter| match adapter.ip() {
            std::net::IpAddr::V4(ip) if ip.is_private() => Some(ip),
            _ => None,
        })
        .collect()
}

fn query_adapter(ip: Ipv4Addr, query: &[u8], id: &str) -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind((ip, 0)).ok()?;
    socket2::SockRef::from(&socket)
        .set_multicast_if_v4(&ip)
        .ok()?;
    socket
        .set_read_timeout(Some(Duration::from_millis(900)))
        .ok()?;
    socket.send_to(query, "224.0.0.251:5353").ok()?;
    let mut buf = [0; 1500];
    let deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < deadline {
        let (size, from) = socket.recv_from(&mut buf).ok()?;
        if size < query.len() || buf[0..2] != [0, 1] || buf[12..query.len()] != query[12..] {
            continue;
        }
        if let std::net::IpAddr::V4(ip) = from.ip() {
            if ip.is_private() && check(ip, id) {
                return Some(ip);
            }
        }
    }
    None
}

fn discover(id: &str) -> Option<Ipv4Addr> {
    let name = format!("code-judge-{}.local", id.get(..12)?);
    let mut query = vec![0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    for part in name.split('.') {
        query.push(part.len() as u8);
        query.extend(part.as_bytes());
    }
    query.extend([0, 0, 1, 0, 1]);
    let (tx, rx) = std::sync::mpsc::channel();
    for ip in interfaces().into_iter().take(12) {
        let tx = tx.clone();
        let query = query.clone();
        let id = id.to_string();
        std::thread::spawn(move || {
            if let Some(address) = query_adapter(ip, &query, &id) {
                let _ = tx.send(address);
            }
        });
    }
    drop(tx);
    rx.recv_timeout(Duration::from_secs(4)).ok()
}
fn path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("pair.json"))
}
fn valid_id(id: &str) -> bool {
    id.len() == 24 && id.bytes().all(|b| b.is_ascii_hexdigit())
}
#[derive(Serialize, Deserialize, Clone)]
struct Recent {
    id: String,
    ip: String,
    at: u64,
    #[serde(default)]
    name: String,
    #[serde(default)]
    pinned: bool,
    #[serde(default)]
    count: u32,
    #[serde(default)]
    last_ok: u64,
    #[serde(default)]
    questions: u32,
    #[serde(default)]
    latency_ms: u32,
    #[serde(default)]
    online: bool,
    #[serde(default)]
    last_checked: u64,
}
fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
fn load_recent(app: &tauri::AppHandle) -> Vec<Recent> {
    let Ok(file) = path(app).map(|p| p.with_file_name("recent.json")) else {
        return Vec::new();
    };
    let Ok(bytes) = std::fs::read(file) else {
        return Vec::new();
    };
    serde_json::from_slice::<Vec<Recent>>(&bytes)
        .unwrap_or_default()
        .into_iter()
        .filter(|item| valid_id(&item.id) && item.ip.parse::<Ipv4Addr>().is_ok())
        .collect()
}
fn sort_recent(list: &mut [Recent]) {
    list.sort_by(|a, b| b.pinned.cmp(&a.pinned).then_with(|| b.at.cmp(&a.at)));
}
fn read_recent(app: &tauri::AppHandle) -> Vec<Recent> {
    let mut list = load_recent(app);
    sort_recent(&mut list);
    list.truncate(24);
    list
}
fn write_recent(app: &tauri::AppHandle, list: &[Recent]) -> Result<Vec<Recent>, String> {
    let file = path(app)?.with_file_name("recent.json");
    let data = serde_json::to_vec(list).map_err(|e| e.to_string())?;
    std::fs::write(&file, data).map_err(|e| e.to_string())?;
    Ok(list.to_vec())
}
fn remember_pair(app: &tauri::AppHandle, pair: &Pair) {
    let mut list = load_recent(app);
    let at = now_ms();
    if let Some(item) = list.iter_mut().find(|item| item.id == pair.id) {
        item.ip = pair.ip.to_string();
        item.at = at;
        item.last_ok = at;
        item.count = item.count.saturating_add(1);
        item.online = true;
        item.last_checked = at;
    } else {
        list.push(Recent {
            id: pair.id.clone(),
            ip: pair.ip.to_string(),
            at,
            name: String::new(),
            pinned: false,
            count: 1,
            last_ok: at,
            questions: 0,
            latency_ms: 0,
            online: true,
            last_checked: at,
        });
    }
    sort_recent(&mut list);
    list.truncate(48);
    if let Ok(file) = path(app).map(|p| p.with_file_name("recent.json")) {
        if let Ok(data) = serde_json::to_vec(&list) {
            let _ = std::fs::write(file, data);
        }
    }
}
#[tauri::command]
fn rename_server(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    name: String,
) -> Result<Vec<Recent>, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let clean: String = name
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(24)
        .collect();
    let mut list = read_recent(&app);
    let Some(item) = list.iter_mut().find(|item| item.id == id) else {
        return Err("未找到该服务器记录，请先连接一次".into());
    };
    item.name = clean.trim().to_string();
    sort_recent(&mut list);
    write_recent(&app, &list)
}
#[tauri::command]
fn pin_server(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    pinned: bool,
) -> Result<Vec<Recent>, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let mut list = read_recent(&app);
    let Some(item) = list.iter_mut().find(|item| item.id == id) else {
        return Err("未找到该服务器记录，请先连接一次".into());
    };
    item.pinned = pinned;
    sort_recent(&mut list);
    write_recent(&app, &list)
}
#[derive(Serialize, Clone)]
struct ServerTest {
    id: String,
    ip: String,
    reachable: bool,
    latency_ms: u64,
    resolved_ip: Option<String>,
    discovered: bool,
    questions: Option<u64>,
}
#[tauri::command]
async fn test_servers(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Vec<ServerTest>, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let list = read_recent(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut workers = Vec::new();
        for item in list {
            workers.push(std::thread::spawn(move || {
                let started = Instant::now();
                let mut resolved: Option<Ipv4Addr> = None;
                let mut discovered = false;
                if let Ok(ip) = item.ip.parse::<Ipv4Addr>() {
                    if check(ip, &item.id) {
                        resolved = Some(ip);
                    }
                }
                if resolved.is_none() {
                    if let Some(ip) = discover(&item.id) {
                        resolved = Some(ip);
                        discovered = true;
                    }
                }
                let questions = resolved
                    .and_then(|ip| probe_health(ip))
                    .and_then(|health| health.questions);
                ServerTest {
                    id: item.id,
                    ip: item.ip,
                    reachable: resolved.is_some(),
                    latency_ms: started.elapsed().as_millis() as u64,
                    resolved_ip: resolved.map(|ip| ip.to_string()),
                    discovered,
                    questions,
                }
            }));
        }
        let mut results = Vec::new();
        for worker in workers {
            if let Ok(result) = worker.join() {
                results.push(result);
            }
        }
        // 回写探测到的最新地址、题库数量、检测结果与最近可达时间，方便下次直连与离线查看。
        let mut saved = load_recent(&handle);
        let now = now_ms();
        let mut changed = false;
        for result in &results {
            if let Some(item) = saved.iter_mut().find(|item| item.id == result.id) {
                item.online = result.reachable;
                item.latency_ms = result.latency_ms.min(u32::MAX as u64) as u32;
                item.last_checked = now;
                if result.reachable {
                    if let Some(ip) = &result.resolved_ip {
                        if &item.ip != ip {
                            item.ip = ip.clone();
                        }
                    }
                    if let Some(questions) = result.questions {
                        item.questions = questions.min(u32::MAX as u64) as u32;
                    }
                    item.last_ok = now;
                }
                changed = true;
            }
        }
        if changed {
            let _ = write_recent(&handle, &saved);
        }
        results
    })
    .await
    .map_err(|e| e.to_string())
}
#[tauri::command]
fn export_servers(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<String, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    #[derive(Serialize)]
    struct ServerExport<'a> {
        kind: &'static str,
        version: &'static str,
        exported_at_ms: u64,
        count: usize,
        servers: &'a [Recent],
    }
    let list = read_recent(&app);
    if list.is_empty() {
        return Err("当前没有可导出的服务器记录".into());
    }
    let payload = ServerExport {
        kind: "code-judge-desktop-servers",
        version: env!("CARGO_PKG_VERSION"),
        exported_at_ms: now_ms(),
        count: list.len(),
        servers: &list,
    };
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join("CodeJudge-Servers.json");
    let data = serde_json::to_vec_pretty(&payload).map_err(|e| e.to_string())?;
    std::fs::write(&target, data).map_err(|e| e.to_string())?;
    Ok(target.display().to_string())
}
#[derive(Serialize)]
struct ImportResult {
    list: Vec<Recent>,
    added: usize,
    updated: usize,
    skipped: usize,
}
#[derive(Deserialize)]
struct ImportedServer {
    id: String,
    ip: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    pinned: bool,
    #[serde(default)]
    count: u32,
    #[serde(default)]
    questions: u32,
}
#[tauri::command]
fn import_servers(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    data: String,
) -> Result<ImportResult, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    if data.len() > 256 * 1024 {
        return Err("服务器档案超过 256 KB，无法导入".into());
    }
    let value: serde_json::Value = serde_json::from_str(&data)
        .map_err(|_| "无法解析 JSON，请选择由「导出档案」生成的 CodeJudge-Servers.json".to_string())?;
    let raw = if value.is_array() {
        value
    } else if let Some(servers) = value.get("servers") {
        servers.clone()
    } else {
        return Err("档案格式无效：缺少 servers 列表".into());
    };
    let incoming: Vec<ImportedServer> = serde_json::from_value(raw)
        .map_err(|_| "档案内容无效：服务器条目缺少 id 或 ip 字段".to_string())?;
    if incoming.len() > 64 {
        return Err("档案条目超过 64 条，请分批导入".into());
    }
    let mut list = load_recent(&app);
    let now = now_ms();
    let mut added = 0usize;
    let mut updated = 0usize;
    let mut skipped = 0usize;
    for item in incoming {
        let id = item.id.trim().to_ascii_lowercase();
        let Ok(ip) = item.ip.trim().parse::<Ipv4Addr>() else {
            skipped += 1;
            continue;
        };
        if !valid_id(&id) || (!ip.is_private() && !ip.is_loopback()) {
            skipped += 1;
            continue;
        }
        let name: String = item
            .name
            .trim()
            .chars()
            .filter(|c| !c.is_control())
            .take(24)
            .collect();
        if let Some(existing) = list.iter_mut().find(|entry| entry.id == id) {
            let mut touched = false;
            if existing.name.is_empty() && !name.is_empty() {
                existing.name = name;
                touched = true;
            }
            if item.pinned && !existing.pinned {
                existing.pinned = true;
                touched = true;
            }
            if item.questions > existing.questions {
                existing.questions = item.questions;
                touched = true;
            }
            if item.count > existing.count {
                existing.count = item.count;
                touched = true;
            }
            if touched {
                updated += 1;
            }
        } else {
            list.push(Recent {
                id,
                ip: ip.to_string(),
                at: now,
                name,
                pinned: item.pinned,
                count: item.count.max(1),
                last_ok: 0,
                questions: item.questions,
                latency_ms: 0,
                online: false,
                last_checked: 0,
            });
            added += 1;
        }
    }
    sort_recent(&mut list);
    list.truncate(48);
    write_recent(&app, &list)?;
    let mut sorted = list;
    sort_recent(&mut sorted);
    sorted.truncate(24);
    Ok(ImportResult {
        list: sorted,
        added,
        updated,
        skipped,
    })
}
#[derive(Serialize)]
struct AutostartInfo {
    enabled: bool,
    command: String,
}
#[tauri::command]
fn autostart_status(window: tauri::WebviewWindow) -> Result<AutostartInfo, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let (enabled, command) = autostart::status();
    Ok(AutostartInfo { enabled, command })
}
#[tauri::command]
fn set_autostart(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<AutostartInfo, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    autostart::set(enabled)?;
    tray::sync_autostart(&app, enabled);
    let (enabled, command) = autostart::status();
    Ok(AutostartInfo { enabled, command })
}
#[derive(Serialize, Deserialize, Clone)]
struct Prefs {
    #[serde(default = "default_true")]
    auto_connect: bool,
}
fn default_true() -> bool {
    true
}
fn read_prefs(app: &tauri::AppHandle) -> Prefs {
    path(app)
        .ok()
        .map(|p| p.with_file_name("prefs.json"))
        .and_then(|file| std::fs::read(file).ok())
        .and_then(|bytes| serde_json::from_slice::<Prefs>(&bytes).ok())
        .unwrap_or(Prefs { auto_connect: true })
}
#[tauri::command]
fn get_prefs(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<Prefs, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    Ok(read_prefs(&app))
}
#[tauri::command]
fn set_prefs(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    auto_connect: bool,
) -> Result<Prefs, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let prefs = Prefs { auto_connect };
    let file = path(&app)?.with_file_name("prefs.json");
    std::fs::write(&file, serde_json::to_vec(&prefs).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(prefs)
}

const PUBLISHER_SUBJECT: &str = "CN=Zircon81 Code Judge, O=Zircon81";

/// 使用 WinVerifyTrust 校验当前可执行文件的 Authenticode 签名状态。
fn signature_state() -> (String, String) {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Security::WinTrust::{
        WinVerifyTrust, WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_FILE_INFO,
        WTD_CHOICE_FILE, WTD_REVOKE_NONE, WTD_STATEACTION_CLOSE, WTD_STATEACTION_VERIFY,
        WTD_UI_NONE,
    };
    let Ok(exe) = std::env::current_exe() else {
        return ("unknown".into(), "无法定位当前程序路径".into());
    };
    let wide: Vec<u16> = exe
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut file = WINTRUST_FILE_INFO {
        cbStruct: std::mem::size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: wide.as_ptr(),
        hFile: std::ptr::null_mut(),
        pgKnownSubject: std::ptr::null_mut(),
    };
    let mut data: WINTRUST_DATA = unsafe { std::mem::zeroed() };
    data.cbStruct = std::mem::size_of::<WINTRUST_DATA>() as u32;
    data.dwUIChoice = WTD_UI_NONE;
    data.fdwRevocationChecks = WTD_REVOKE_NONE;
    data.dwUnionChoice = WTD_CHOICE_FILE;
    data.Anonymous.pFile = &mut file;
    data.dwStateAction = WTD_STATEACTION_VERIFY;
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    let status = unsafe {
        WinVerifyTrust(
            std::ptr::null_mut(),
            &mut action,
            &mut data as *mut WINTRUST_DATA as *mut std::ffi::c_void,
        )
    };
    data.dwStateAction = WTD_STATEACTION_CLOSE;
    let _ = unsafe {
        WinVerifyTrust(
            std::ptr::null_mut(),
            &mut action,
            &mut data as *mut WINTRUST_DATA as *mut std::ffi::c_void,
        )
    };
    match status as u32 {
        0 => ("trusted".into(), "已签名且发布者证书受本机信任".into()),
        0x800B0100 => ("unsigned".into(), "当前程序未包含 Authenticode 代码签名".into()),
        0x800B0109 | 0x800B010A | 0x800B0004 | 0x800B0111 => (
            "untrusted".into(),
            "已使用 Zircon81 发布者证书签名，但该证书尚未被本机信任".into(),
        ),
        0x80096010 | 0x80090006 => (
            "invalid".into(),
            "程序签名校验失败（文件可能被修改或摘要不匹配）".into(),
        ),
        other => ("unknown".into(), format!("签名状态未知（错误码 0x{other:08X}）")),
    }
}
fn publisher_cert() -> &'static [u8] {
    include_bytes!("../ui/publisher.cer")
}
fn publisher_cert_valid() -> bool {
    let cert = publisher_cert();
    cert.len() > 64 && cert[0] == 0x30
}
#[derive(Serialize)]
struct SignatureStatus {
    state: String,
    detail: String,
    cert_bundled: bool,
    publisher: String,
}
fn signature_status_value() -> SignatureStatus {
    let (state, detail) = signature_state();
    SignatureStatus {
        state,
        detail,
        cert_bundled: publisher_cert_valid(),
        publisher: PUBLISHER_SUBJECT.into(),
    }
}
#[tauri::command]
fn signature_status(window: tauri::WebviewWindow) -> Result<SignatureStatus, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    Ok(signature_status_value())
}
#[tauri::command]
fn save_publisher_cert(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    if !publisher_cert_valid() {
        return Err("当前构建未内置发布者证书，请先在 desktop 目录运行 sign.ps1 -Init 后重新打包".into());
    }
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join("CodeJudge-Publisher.cer");
    std::fs::write(&target, publisher_cert()).map_err(|e| e.to_string())?;
    Ok(target.display().to_string())
}
fn add_cert_store(cert_path: &std::path::Path, store: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let output = Command::new("certutil.exe")
        .args(["-user", "-addstore", "-f", store])
        .arg(cert_path)
        .creation_flags(0x08000000)
        .output()
        .map_err(|e| format!("无法调用 certutil：{e}"))?;
    if !output.status.success() {
        let text = String::from_utf8_lossy(&output.stderr);
        let text = text.trim();
        return Err(format!(
            "写入受信任存储 {store} 失败{}",
            if text.is_empty() {
                String::new()
            } else {
                format!("：{text}")
            }
        ));
    }
    Ok(())
}
#[tauri::command]
fn trust_publisher_cert(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<SignatureStatus, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    if !publisher_cert_valid() {
        return Err("当前构建未内置发布者证书，无法建立本机信任".into());
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let cert_path = dir.join("CodeJudge-Publisher.cer");
    std::fs::write(&cert_path, publisher_cert()).map_err(|e| e.to_string())?;
    add_cert_store(&cert_path, "Root")?;
    add_cert_store(&cert_path, "TrustedPublisher")?;
    Ok(signature_status_value())
}
/* ---------------- Windows 原生安全存储（DPAPI，当前用户加密） ---------------- */

#[cfg(windows)]
use windows_sys::Win32::Foundation::LocalFree;
#[cfg(windows)]
use windows_sys::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};

#[cfg(windows)]
fn dpapi_protect(data: &[u8]) -> Result<Vec<u8>, String> {
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
        let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let ok = CryptProtectData(
            &input,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        );
        if ok == 0 { return Err("系统 DPAPI 加密失败".into()); }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData as _);
        Ok(bytes)
    }
}

#[cfg(windows)]
fn dpapi_unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
        let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let mut description: *mut u16 = std::ptr::null_mut();
        let ok = CryptUnprotectData(
            &input,
            &mut description,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        );
        if !description.is_null() { LocalFree(description as _); }
        if ok == 0 { return Err("系统 DPAPI 解密失败（凭据可能属于其他用户或已损坏）".into()); }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData as _);
        Ok(bytes)
    }
}

#[cfg(not(windows))]
fn dpapi_protect(_data: &[u8]) -> Result<Vec<u8>, String> { Err("原生安全存储仅支持 Windows".into()) }
#[cfg(not(windows))]
fn dpapi_unprotect(_data: &[u8]) -> Result<Vec<u8>, String> { Err("原生安全存储仅支持 Windows".into()) }

fn secure_store_valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 64
        && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
}

fn secure_store_file(app: &tauri::AppHandle, key: &str) -> Result<PathBuf, String> {
    if !secure_store_valid_key(key) { return Err("无效的凭据键名".into()); }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("secure-store");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(format!("{key}.bin")))
}

#[tauri::command]
fn secure_store_get(app: tauri::AppHandle, key: String) -> Result<Option<String>, String> {
    let file = secure_store_file(&app, &key)?;
    let raw = match std::fs::read(&file) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("读取安全存储失败：{error}")),
    };
    let plain = dpapi_unprotect(&raw)?;
    let text = String::from_utf8(plain).map_err(|_| "安全存储内容编码无效".to_string())?;
    Ok(Some(text))
}

#[tauri::command]
fn secure_store_set(app: tauri::AppHandle, key: String, value: String) -> Result<(), String> {
    let file = secure_store_file(&app, &key)?;
    let sealed = dpapi_protect(value.as_bytes())?;
    let tmp = file.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&tmp, &sealed).map_err(|e| format!("写入安全存储失败：{e}"))?;
    std::fs::rename(&tmp, &file).map_err(|e| format!("保存安全存储失败：{e}"))?;
    Ok(())
}

#[tauri::command]
fn secure_store_delete(app: tauri::AppHandle, key: String) -> Result<(), String> {
    let file = secure_store_file(&app, &key)?;
    match std::fs::remove_file(&file) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("删除安全存储失败：{error}")),
    }
}

#[tauri::command]
fn clear_webview_cache(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    if app.get_webview_window("platform").is_some() {
        return Err("请先关闭平台窗口，再清理网页缓存".into());
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("webview");
    if !dir.exists() {
        return Ok("没有需要清理的网页缓存。".into());
    }
    std::fs::remove_dir_all(&dir)
        .map_err(|e| format!("清理失败（{e}），请确认已退出全部平台窗口后重试"))?;
    Ok(format!("已清理网页缓存：{}", dir.display()))
}
#[tauri::command]
fn disconnect_platform(window: tauri::WebviewWindow) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let Some(view) = window.app_handle().get_webview_window("platform") else {
        return Ok(false);
    };
    view.close().map_err(|e| e.to_string())?;
    Ok(true)
}
/// 从连接器切换到已打开的判题平台窗口（两个窗口保持并行，也可直接用 Alt+Tab）。
#[tauri::command]
fn focus_platform(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let Some(view) = app.get_webview_window("platform") else {
        return Ok(false);
    };
    let _ = view.unminimize();
    let _ = view.show();
    let _ = view.set_focus();
    Ok(true)
}
fn service_reachable() -> bool {
    TcpStream::connect_timeout(
        &SocketAddr::from((Ipv4Addr::LOCALHOST, 443)),
        Duration::from_millis(350),
    )
    .is_ok()
}
#[tauri::command]
fn initial(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Option<Pair> {
    if window.label() != "main" {
        return None;
    }
    std::fs::read(path(&app).ok()?)
        .ok()
        .and_then(|v| serde_json::from_slice(&v).ok())
        .or_else(local)
}
#[tauri::command]
fn history(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<Vec<Recent>, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    Ok(read_recent(&app))
}
#[tauri::command]
fn forget_recent(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
) -> Result<Vec<Recent>, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let mut list = read_recent(&app);
    list.retain(|item| item.id != id);
    let file = path(&app)?.with_file_name("recent.json");
    std::fs::write(&file, serde_json::to_vec(&list).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(list)
}
#[tauri::command]
fn forget_pair(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let file = path(&app)?;
    if file.exists() {
        std::fs::remove_file(file).map_err(|e| e.to_string())?;
    }
    Ok(())
}
#[derive(Serialize)]
struct RuntimeStatus {
    host: bool,
    service: bool,
    platform: bool,
    auto: bool,
    silent: bool,
    connected: Option<String>,
    version: String,
    recent: usize,
}
#[tauri::command]
fn runtime_status(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<RuntimeStatus, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let service = service_reachable();
    let connected = CONNECTED
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or(None);
    tray::set_tooltip(
        &app,
        &format!(
            "Code Judge v{}{} · {}",
            env!("CARGO_PKG_VERSION"),
            connected
                .as_ref()
                .map(|name| format!(" · 已连接 {name}"))
                .unwrap_or_default(),
            if service { "本机服务运行中" } else { "桌面客户端" }
        ),
    );
    Ok(RuntimeStatus {
        host: root().is_some(),
        service,
        platform: app.get_webview_window("platform").is_some(),
        auto: !path(&app)?.with_file_name("manual-start").exists(),
        silent: SILENT_START.load(Ordering::SeqCst),
        connected,
        version: env!("CARGO_PKG_VERSION").into(),
        recent: read_recent(&app).len(),
    })
}
#[derive(Serialize)]
struct Diagnostics {
    version: String,
    os: String,
    arch: String,
    host: bool,
    service: bool,
    platform_open: bool,
    auto: bool,
    local_id: Option<String>,
    local_addresses: Vec<String>,
    recent: Vec<Recent>,
    recent_file: Option<String>,
    pair_file: Option<String>,
    data_dir: Option<String>,
    windows: String,
    webview2: String,
    autostart: bool,
    launcher: bool,
    exe_path: String,
    download_dir: Option<String>,
    offline_ready: bool,
    proxy: String,
    signature: String,
    publisher_cert: bool,
    download_port: u16,
    launch_mode: String,
}
#[tauri::command]
fn diagnostics(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<Diagnostics, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let host = root().is_some();
    let local_pair = local();
    let data_dir = app.path().app_data_dir().ok();
    let download_dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .ok();
    let exe_path = std::env::current_exe()
        .map(|p| p.display().to_string())
        .unwrap_or_default();
    Ok(Diagnostics {
        version: env!("CARGO_PKG_VERSION").into(),
        os: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        arch: std::env::consts::ARCH.into(),
        host,
        service: service_reachable(),
        platform_open: app.get_webview_window("platform").is_some(),
        auto: !path(&app)?.with_file_name("manual-start").exists(),
        local_id: local_pair.as_ref().map(|p| p.id.clone()),
        local_addresses: interfaces().iter().map(|ip| ip.to_string()).collect(),
        recent: read_recent(&app),
        recent_file: path(&app).ok().map(|p| p.with_file_name("recent.json").display().to_string()),
        pair_file: path(&app).ok().map(|p| p.display().to_string()),
        data_dir: data_dir.map(|p| p.display().to_string()),
        windows: autostart::windows_info(),
        webview2: autostart::webview2_version(),
        autostart: autostart::status().0,
        launcher: root().map(|r| r.join("tools/launcher.mjs").is_file()).unwrap_or(false),
        exe_path,
        download_dir: download_dir.map(|p| p.display().to_string()),
        offline_ready: true,
        proxy: proxy_info(),
        signature: signature_state().1,
        publisher_cert: publisher_cert_valid(),
        download_port: download_port(),
        launch_mode: launch_mode_text(),
    })
}
fn proxy_info() -> String {
    let key = "Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
    let enabled = autostart::hkcu_dword(key, "ProxyEnable").unwrap_or(0) != 0;
    let server = autostart::hkcu(key, "ProxyServer").unwrap_or_default();
    if !enabled {
        return "未启用系统代理".into();
    }
    if server.is_empty() {
        "已启用系统代理（未读取到代理服务器地址）".into()
    } else {
        format!("已启用系统代理：{server}（局域网直连由启动脚本维护）")
    }
}
#[tauri::command]
fn save_qr(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    bytes: Vec<u8>,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    if bytes.len() < 64 || bytes.len() > 2 * 1024 * 1024 {
        return Err("二维码图片大小异常".into());
    }
    if !bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Err("二维码图片格式无效".into());
    }
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join("CodeJudge-Pair-QR.png");
    std::fs::write(&target, bytes).map_err(|e| e.to_string())?;
    Ok(target.display().to_string())
}
#[tauri::command]
fn reveal_data(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Command::new("explorer.exe")
        .arg(&dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}
/// 打开客户端可执行文件所在目录（便于查看校验说明、许可协议与诊断输出）。
#[tauri::command]
fn open_install_dir(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = exe.parent().ok_or("无法定位程序目录")?;
    Command::new("explorer.exe")
        .arg(dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}
#[derive(Serialize)]
struct LaunchIntentInfo {
    minimized: bool,
    offline: bool,
    diagnostics: bool,
    windowed: bool,
    connect: Option<String>,
}
/// 前端读取启动器命令行意图（离线工作台 / 诊断面板 / 自动连接 / 窗口模式）。
#[tauri::command]
fn launch_intent(window: tauri::WebviewWindow) -> Result<LaunchIntentInfo, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let launch = launch_args();
    Ok(LaunchIntentInfo {
        minimized: launch.minimized,
        offline: launch.offline,
        diagnostics: launch.diagnostics,
        windowed: launch.windowed,
        connect: launch.connect,
    })
}
#[derive(Serialize)]
struct Adapter {
    ip: Ipv4Addr,
    kind: &'static str,
}

fn adapter_type(index: Option<u32>) -> &'static str {
    use windows_sys::Win32::NetworkManagement::IpHelper::{GetIfEntry2, MIB_IF_ROW2};
    let Some(index) = index else {
        return "网络接口";
    };
    let mut row = MIB_IF_ROW2 {
        InterfaceIndex: index,
        ..Default::default()
    };
    // Windows fills the caller-owned row for the specified interface index.
    if unsafe { GetIfEntry2(&mut row) } != 0 {
        return "网络接口";
    }
    match row.Type {
        6 => "有线以太网",
        71 => "无线 Wi-Fi",
        243 | 244 => "移动网络",
        53 | 131 => "虚拟网络",
        _ => "网络接口",
    }
}

#[derive(Serialize)]
struct Settings {
    host: bool,
    addresses: Vec<Adapter>,
    local: Option<Pair>,
    auto: bool,
    silent: bool,
    download_port: u16,
}
#[tauri::command]
fn settings(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<Settings, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let root = root();
    let mut addresses = Vec::new();
    let active = if_addrs::get_if_addrs().unwrap_or_default();
    if let Some(dir) = &root {
        if let Ok(data) = std::fs::read(dir.join("data/net.json")) {
            if let Ok(info) = serde_json::from_slice::<serde_json::Value>(&data) {
                addresses = info["hosts"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|v| v.as_str()?.parse::<Ipv4Addr>().ok())
                    .filter_map(|ip| {
                        if !ip.is_private() { return None; }
                        let adapter = active
                            .iter()
                            .find(|item| item.ip() == std::net::IpAddr::V4(ip))?;
                        Some(Adapter {
                            ip,
                            kind: adapter_type(adapter.index),
                        })
                    })
                    .collect();
            }
        }
    }
    Ok(Settings {
        host: root.is_some(),
        addresses,
        local: local(),
        auto: !path(&app)?.with_file_name("manual-start").exists(),
        silent: SILENT_START.load(Ordering::SeqCst),
        download_port: download_port(),
    })
}
#[tauri::command]
fn set_auto(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let file = path(&app)?.with_file_name("manual-start");
    if enabled {
        if file.exists() {
            std::fs::remove_file(file).map_err(|e| e.to_string())?
        }
    } else {
        std::fs::write(file, b"").map_err(|e| e.to_string())?
    }
    Ok(())
}
#[tauri::command]
fn ui_ready(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Ok(());
    }
    let launch = LAUNCH.get();
    let hide = launch
        .map(|l| l.offline || (l.minimized && !l.diagnostics && l.connect.is_none()))
        .unwrap_or(false);
    if !hide {
        MAIN_READY.store(true, Ordering::SeqCst);
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    Ok(())
}

#[tauri::command]
async fn connect(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    ip: String,
) -> Result<(), String> {
    if window.label() != "main" || id.len() != 24 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("请填写 24 位服务器标识".into());
    }
    if app.get_webview_window("platform").is_some() {
        return Err("请先关闭当前平台窗口，再切换服务器".into());
    }
    let id = id.to_ascii_lowercase();
    let address: Ipv4Addr = if ip.is_empty() {
        Ipv4Addr::UNSPECIFIED
    } else {
        ip.parse().map_err(|_| "请输入有效的 IPv4 地址")?
    };
    if !address.is_unspecified() && !address.is_private() && !address.is_loopback() {
        return Err("请使用局域网地址".into());
    }
    // 连接目标是本机服务器且本机服务未运行时，自动拉起服务，实现真正的一键启动。
    let local_match = local().map(|item| item.id == id).unwrap_or(false);
    let root_dir = root();
    let pair = tauri::async_runtime::spawn_blocking(move || {
        if local_match && !service_reachable() {
            if let Some(root_dir) = root_dir {
                let _ = start_local_service(root_dir);
            }
        }
        let ip = if !address.is_unspecified() && check(address, &id) {
            address
        } else {
            discover(&id).ok_or("连接失败，请检查网络、服务器标识及 CA 证书")?
        };
        Ok::<_, String>(Pair { id, ip })
    })
    .await
    .map_err(|e| e.to_string())??;
    let file = path(&app)?;
    let (port, stop) = relay::start(pair.clone(), file.clone())
        .await
        .map_err(|e| e.to_string())?;
    let args =
        format!("--host-resolver-rules=MAP {DOMAIN} 127.0.0.1:{port} --proxy-bypass-list={DOMAIN}");
    let view =
        WebviewWindowBuilder::new(&app, "platform", WebviewUrl::External(URL.parse().unwrap()))
            .title("Code Judge · 判题平台")
            .inner_size(1280., 860.)
            .data_directory(file.parent().unwrap().join("webview").join(&pair.id))
            .fullscreen(true)
            // 先隐藏创建并铺深色底，等页面加载完成再显示：避免全屏白窗在启动器上闪一下。
            .visible(false)
            .background_color(PAGE_BG)
            .on_page_load(|window, payload| {
                if matches!(payload.event(), PageLoadEvent::Finished)
                    && !window.is_visible().unwrap_or(true)
                {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            })
            .initialization_script(include_str!("../ui/desktop-chrome.js"))
            .additional_browser_args(&args)
            .build()
            .map_err(|e| e.to_string())?;
    // 页面加载失败等异常时兜底显示，避免平台窗口一直隐藏。
    {
        let reveal = view.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(2500)).await;
            if !reveal.is_visible().unwrap_or(true) {
                let _ = reveal.show();
                let _ = reveal.set_focus();
            }
        });
    }
    if let Err(error) = std::fs::write(&file, serde_json::to_vec(&pair).unwrap()) {
        let _ = view.close();
        return Err(error.to_string());
    }
    remember_pair(&app, &pair);
    let label = read_recent(&app)
        .into_iter()
        .find(|item| item.id == pair.id)
        .map(|item| {
            if item.name.is_empty() {
                format!("{}…{}", &item.id[..8], &item.id[item.id.len() - 6..])
            } else {
                item.name
            }
        })
        .unwrap_or_else(|| pair.id.clone());
    if let Ok(mut guard) = CONNECTED.lock() {
        *guard = Some(label.clone());
    }
    tray::set_connection(&app, Some(&label));
    // 连接器窗口保持打开，与判题平台窗口同时存在于任务栏，可用 Alt+Tab 自由切换。
    let _ = window.unminimize();
    let _ = window.show();
    let stop = std::sync::Mutex::new(Some(stop));
    view.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            let _ = stop.lock().unwrap().take();
            if let Ok(mut guard) = CONNECTED.lock() {
                *guard = None;
            }
            tray::set_connection(window.app_handle(), None);
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            let _ = window.eval("window.dispatchEvent(new Event('platform-closed'))");
        }
    });
    Ok(())
}
fn launcher_command(root: &std::path::Path, args: &[&str]) -> Command {
    use std::os::windows::process::CommandExt;
    let mut cmd = Command::new("node.exe");
    cmd.current_dir(root)
        .arg("tools/launcher.mjs")
        .args(args)
        .creation_flags(0x08000000);
    cmd
}
fn start_local_service(root: PathBuf) -> Result<Option<Pair>, String> {
    if let Some(pair) = local() {
        if check(pair.ip, &pair.id) {
            return Ok(Some(pair));
        }
    }
    let mut child = launcher_command(&root, &["start", "lan", "https", "nobrowser"])
        .spawn()
        .map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(90);
    while Instant::now() < deadline {
        if let Some(pair) = local() {
            if check(pair.ip, &pair.id) {
                return Ok(Some(pair));
            }
        }
        if child.try_wait().map_err(|e| e.to_string())?.is_some() {
            return Err("启动失败，请检查端口或运行 start.bat 查看日志".into());
        }
        std::thread::sleep(Duration::from_secs(1));
    }
    Err("服务启动时间较长，请稍后重试连接".into())
}
fn stop_local_service(root: &std::path::Path) -> Result<(), String> {
    let status = launcher_command(root, &["stop", "--port", "443", "--force", "quiet"])
        .status()
        .map_err(|e| e.to_string())?;
    if !status.success() {
        return Err("停止失败，请检查本机服务状态".into());
    }
    Ok(())
}
#[tauri::command]
async fn service(window: tauri::WebviewWindow, start: bool) -> Result<Option<Pair>, String> {
    if window.label() != "main" {
        return Err("请使用桌面连接窗口".into());
    }
    let root = root().ok_or("当前设备没有本地服务目录")?;
    if !start && window.app_handle().get_webview_window("platform").is_some() {
        return Err("请先关闭平台窗口，保存工作后再停止服务".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        if start {
            start_local_service(root)
        } else {
            stop_local_service(&root).map(|_| None)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn restart_service(window: tauri::WebviewWindow) -> Result<Option<Pair>, String> {
    if window.label() != "main" {
        return Err("请使用桌面连接窗口".into());
    }
    let root = root().ok_or("当前设备没有本地服务目录")?;
    if window.app_handle().get_webview_window("platform").is_some() {
        return Err("请先关闭平台窗口，保存工作后再重启服务".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        // 服务可能本就未启动，停止失败时忽略后继续启动。
        let _ = stop_local_service(&root);
        std::thread::sleep(Duration::from_millis(600));
        start_local_service(root)
    })
    .await
    .map_err(|e| e.to_string())?
}
/// 打开内置离线工作台窗口：优先使用已打开窗口，资源完全来自客户端内嵌文件，不依赖网络。
pub(crate) fn open_offline_window(app: &tauri::AppHandle) {
    if let Some(existing) = app.get_webview_window("offline") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_fullscreen(true);
        let _ = existing.set_focus();
        return;
    }
    let _ = WebviewWindowBuilder::new(
        app,
        "offline",
        WebviewUrl::App("offline/index.html".into()),
    )
    .title("Code Judge · 离线工作台")
    .inner_size(1440., 900.)
    .min_inner_size(720., 600.)
    .fullscreen(true)
    .background_color(PAGE_BG)
    .initialization_script(include_str!("../ui/desktop-chrome.js"))
    .build();
}

#[derive(Serialize)]
struct WindowState {
    fullscreen: bool,
    maximized: bool,
}

#[tauri::command]
fn window_state(window: tauri::WebviewWindow) -> Result<WindowState, String> {
    Ok(WindowState {
        fullscreen: window.is_fullscreen().unwrap_or(false),
        maximized: window.is_maximized().unwrap_or(false),
    })
}

#[tauri::command]
fn toggle_fullscreen(window: tauri::WebviewWindow) -> Result<bool, String> {
    if !["main", "platform", "offline"].contains(&window.label()) {
        return Err("仅限桌面客户端窗口".into());
    }
    let next = !window.is_fullscreen().unwrap_or(false);
    window
        .set_fullscreen(next)
        .map_err(|e| e.to_string())?;
    Ok(next)
}

#[derive(Serialize, Default)]
struct Health {
    ok: bool,
    questions: Option<u64>,
    python: Option<String>,
    node: Option<String>,
    isolation: Option<String>,
}
fn probe_health(ip: Ipv4Addr) -> Option<Health> {
    let client = reqwest::blocking::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .resolve(DOMAIN, SocketAddr::from((ip, 443)))
        .build()
        .ok()?;
    let response = client.get(format!("{URL}api/health")).send().ok()?;
    if !response.status().is_success() {
        return None;
    }
    let info = response.json::<serde_json::Value>().ok()?;
    if info["ok"] != true {
        return None;
    }
    let text = |value: &serde_json::Value| -> Option<String> {
        match value {
            serde_json::Value::String(item) if !item.is_empty() => Some(item.clone()),
            serde_json::Value::Object(map) => map
                .get("kind")
                .or_else(|| map.get("mode"))
                .and_then(|v| v.as_str())
                .map(str::to_string),
            _ => None,
        }
    };
    Some(Health {
        ok: true,
        questions: info["questions"].as_u64(),
        python: info.get("python").and_then(text),
        node: info.get("node").and_then(text),
        isolation: info.get("isolation").and_then(text),
    })
}
#[derive(Serialize)]
struct ProbeResult {
    reachable: bool,
    ip: String,
    latency_ms: u64,
    discovered: bool,
    health: Option<Health>,
}

#[tauri::command]
async fn probe_server(
    window: tauri::WebviewWindow,
    id: String,
    ip: String,
) -> Result<ProbeResult, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let id = id.trim().to_ascii_lowercase();
    if id.len() != 24 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("请填写 24 位服务器标识".into());
    }
    let preferred: Ipv4Addr = if ip.trim().is_empty() {
        Ipv4Addr::UNSPECIFIED
    } else {
        ip.trim()
            .parse()
            .map_err(|_| "请输入有效的局域网 IPv4 地址".to_string())?
    };
    if !preferred.is_unspecified() && !preferred.is_private() && !preferred.is_loopback() {
        return Err("请使用局域网地址".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let started = Instant::now();
        if !preferred.is_unspecified() && check(preferred, &id) {
            return ProbeResult {
                reachable: true,
                ip: preferred.to_string(),
                latency_ms: started.elapsed().as_millis() as u64,
                discovered: false,
                health: probe_health(preferred),
            };
        }
        match discover(&id) {
            Some(found) => ProbeResult {
                reachable: true,
                ip: found.to_string(),
                latency_ms: started.elapsed().as_millis() as u64,
                discovered: true,
                health: probe_health(found),
            },
            None => ProbeResult {
                reachable: false,
                ip: String::new(),
                latency_ms: started.elapsed().as_millis() as u64,
                discovered: false,
                health: None,
            },
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn save_diagnostics(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    content: String,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    if content.trim().is_empty() {
        return Err("诊断内容为空，请先重新检测。".into());
    }
    if content.len() > 128 * 1024 {
        return Err("诊断内容过大，无法保存。".into());
    }
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join("CodeJudge-Diagnostics.txt");
    let mut data = vec![0xEF, 0xBB, 0xBF];
    data.extend_from_slice(content.as_bytes());
    std::fs::write(&target, data).map_err(|e| e.to_string())?;
    Ok(target.display().to_string())
}

#[tauri::command]
fn clear_recent(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<Vec<Recent>, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let file = path(&app)?.with_file_name("recent.json");
    std::fs::write(&file, b"[]").map_err(|e| e.to_string())?;
    Ok(Vec::new())
}

#[tauri::command]
fn open_offline(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" && window.label() != "offline" {
        return Err("仅限桌面客户端窗口".into());
    }
    open_offline_window(&app);
    if app.get_webview_window("offline").is_some() {
        Ok(())
    } else {
        Err("无法打开离线工作台窗口".into())
    }
}

#[tauri::command]
fn save_ca(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<String, String> {
    if window.label() != "main" {
        return Err("仅限桌面连接窗口".into());
    }
    let cert = include_bytes!("../ui/judge_ca.cer");
    if cert.len() < 64 || cert[0] != 0x30 {
        return Err("构建时未附带有效的 CA 证书，请检查 data/certs/ca.cer 后重新构建。".into());
    }
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join("CodeJudge-CA.cer");
    std::fs::write(&target, cert).map_err(|e| e.to_string())?;
    Ok(target.display().to_string())
}

/// 处理第二次启动传入的命令行参数：转发离线 / 诊断 / 连接请求到已运行实例。
fn handle_second_instance(app: &tauri::AppHandle, args: Vec<String>) {
    let launch = parse_launch_args(&args);
    if launch.offline {
        tray::open_offline(app);
        return;
    }
    if launch.diagnostics {
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.unminimize();
            let _ = main.show();
            let _ = main.set_focus();
            let _ = main.eval("window.dispatchEvent(new Event('show-diagnostics'))");
        }
        return;
    }
    if let Some(connect) = launch.connect {
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.unminimize();
            let _ = main.show();
            let _ = main.set_focus();
            if let Ok(detail) = serde_json::to_string(&connect) {
                let _ = main.eval(format!(
                    "window.dispatchEvent(new CustomEvent('cli-connect', {{ detail: {detail} }}))"
                ));
            }
        }
        return;
    }
    tray::open(app);
}

fn main() {
    let launch = parse_launch_args(&std::env::args().skip(1).collect::<Vec<_>>());
    SILENT_START.store(launch.minimized, Ordering::SeqCst);
    let _ = LAUNCH.set(launch.clone());
    tauri::Builder::default()
        .plugin(single_instance::init(|app, args, _| {
            handle_second_instance(app, args)
        }))
        .setup(move |app| {
            tray::setup(app)?;
            if let Some(main) = app.get_webview_window("main") {
                // 关闭连接器窗口时仅隐藏到托盘，避免在平台窗口仍打开时丢失连接器；
                // 真正退出请使用托盘菜单「退出桌面客户端」。
                let main_window = main.clone();
                main.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = main_window.hide();
                    }
                });
                if launch.windowed {
                    let _ = main.set_fullscreen(false);
                    let _ = main.center();
                }
                if launch.offline {
                    // --offline：直接打开内置离线工作台，主连接器仅驻留托盘。
                    let _ = main.hide();
                    open_offline_window(app.handle());
                } else if launch.minimized && !launch.diagnostics && launch.connect.is_none() {
                    // 开机自启时仅驻留托盘，用户点击托盘图标再显示窗口。
                    let _ = main.hide();
                } else {
                    if !launch.windowed {
                        let _ = main.set_fullscreen(true);
                    }
                    // 主窗口初始隐藏（tauri.conf.json visible=false）：等前端首屏样式与内容就绪后
                    // 调用 ui_ready 再显示，避免启动阶段露出白屏；另以定时器兜底防止前端异常卡住。
                    let handle = app.handle().clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(Duration::from_millis(1800)).await;
                        if !MAIN_READY.swap(true, Ordering::SeqCst) {
                            if let Some(window) = handle.get_webview_window("main") {
                                let _ = window.unminimize();
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                    });
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            initial,
            launch_intent,
            ui_ready,
            connect,
            service,
            restart_service,
            settings,
            set_auto,
            history,
            forget_recent,
            forget_pair,
            rename_server,
            pin_server,
            test_servers,
            export_servers,
            import_servers,
            autostart_status,
            set_autostart,
            get_prefs,
            set_prefs,
            signature_status,
            save_publisher_cert,
            trust_publisher_cert,
            secure_store_get,
            secure_store_set,
            secure_store_delete,
            clear_webview_cache,
            disconnect_platform,
            focus_platform,
            runtime_status,
            diagnostics,
            save_qr,
            reveal_data,
            open_install_dir,
            open_offline,
            save_ca,
            window_state,
            toggle_fullscreen,
            probe_server,
            save_diagnostics,
            clear_recent
        ])
        .run(tauri::generate_context!())
        .expect("桌面应用启动失败");
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dpapi_roundtrip() {
        let plain = b"code-judge-secure-store-selftest";
        let sealed = dpapi_protect(plain).expect("DPAPI encrypt");
        assert_ne!(&sealed[..], &plain[..], "DPAPI output must be ciphertext");
        let opened = dpapi_unprotect(&sealed).expect("DPAPI decrypt");
        assert_eq!(&opened[..], &plain[..]);
        let tampered = {
            let mut copy = sealed.clone();
            let last = copy.len() - 1;
            copy[last] ^= 0xff;
            copy
        };
        assert!(dpapi_unprotect(&tampered).is_err(), "tampered ciphertext must be rejected");
    }

    #[test]
    fn secure_store_key_validation() {
        assert!(secure_store_valid_key("remember_token"));
        assert!(secure_store_valid_key("offline-token.v1"));
        assert!(!secure_store_valid_key(""));
        assert!(!secure_store_valid_key("../escape"));
        assert!(!secure_store_valid_key("a/b"));
        assert!(!secure_store_valid_key(&"x".repeat(65)));
    }

    #[test]
    #[ignore = "requires a running local HTTPS judge and multicast"]
    fn discovery_on_active_interfaces() {
        let pair = local().expect("project server");
        let ip = discover(&pair.id).expect("multicast discovery");
        assert!(check(ip, &pair.id));
        println!("Discovered {ip}");
    }

    #[test]
    #[ignore = "requires a running local HTTPS judge"]
    fn local_relay_and_identity() {
        let pair = local().expect("project server");
        assert!(check(pair.ip, &pair.id));
        assert!(!check(pair.ip, "000000000000000000000000"));
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let path =
            std::env::temp_dir().join(format!("judge-relay-test-{}.json", std::process::id()));
        let (port, stop) = runtime
            .block_on(relay::start(pair.clone(), path.clone()))
            .unwrap();
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(6))
            .no_proxy()
            .resolve(DOMAIN, SocketAddr::from((Ipv4Addr::LOCALHOST, port)))
            .build()
            .unwrap();
        let info = client
            .get(format!("https://{DOMAIN}:{port}/api/pwa-network"))
            .send()
            .unwrap()
            .json::<serde_json::Value>()
            .unwrap();
        assert_eq!(info["id"], pair.id);
        drop(stop);
        let _ = std::fs::remove_file(path);
    }
}
