use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager,
};

pub struct TrayState {
    autostart: CheckMenuItem<tauri::Wry>,
    icon: tauri::tray::TrayIcon<tauri::Wry>,
    status: MenuItem<tauri::Wry>,
}

fn show(app: &tauri::AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn notify_main(app: &tauri::AppHandle, event: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval(&format!("window.dispatchEvent(new Event('{event}'))"));
    }
}

pub fn sync_autostart(app: &tauri::AppHandle, enabled: bool) {
    if let Some(state) = app.try_state::<TrayState>() {
        let _ = state.autostart.set_checked(enabled);
    }
}

pub fn set_tooltip(app: &tauri::AppHandle, text: &str) {
    if let Some(state) = app.try_state::<TrayState>() {
        let _ = state.icon.set_tooltip(Some(text));
    }
}

/// 更新托盘菜单顶部的「当前连接」状态行。
pub fn set_connection(app: &tauri::AppHandle, label: Option<&str>) {
    if let Some(state) = app.try_state::<TrayState>() {
        let text = match label {
            Some(name) if !name.is_empty() => format!("当前连接：{name}"),
            _ => "尚未连接平台".to_string(),
        };
        let _ = state.status.set_text(text);
    }
}

fn launcher_background(app: &tauri::AppHandle, args: Vec<&'static str>) {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    let app = app.clone();
    std::thread::spawn(move || {
        let Some(root) = super::root() else {
            return;
        };
        let is_start = args.first() == Some(&"start");
        let status = Command::new("node.exe")
            .current_dir(root)
            .arg("tools/launcher.mjs")
            .args(args)
            .creation_flags(0x08000000)
            .status();
        if is_start && status.map(|item| item.success()).unwrap_or(false) {
            // 启动成功后通知主窗口自动连上本机服务，避免用户手动再点一次。
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.eval(
                    "window.dispatchEvent(new CustomEvent('service-changed', { detail: 'started' }))",
                );
            }
        }
        notify_main(&app, "service-changed");
    });
}

fn restart_background(app: &tauri::AppHandle) {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    let app = app.clone();
    std::thread::spawn(move || {
        let Some(root) = super::root() else {
            return;
        };
        let _ = Command::new("node.exe")
            .current_dir(&root)
            .arg("tools/launcher.mjs")
            .args(["stop", "--port", "443", "--force", "quiet"])
            .creation_flags(0x08000000)
            .status();
        std::thread::sleep(std::time::Duration::from_millis(600));
        let status = Command::new("node.exe")
            .current_dir(&root)
            .arg("tools/launcher.mjs")
            .args(["start", "lan", "https", "nobrowser"])
            .creation_flags(0x08000000)
            .status();
        if status.map(|item| item.success()).unwrap_or(false) {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.eval("window.dispatchEvent(new Event('service-changed'))");
            }
        }
        notify_main(&app, "service-changed");
    });
}

pub fn open_offline(app: &tauri::AppHandle) {
    super::open_offline_window(app);
}

pub fn toggle_fullscreen(app: &tauri::AppHandle) {
    let target = ["platform", "offline", "main"]
        .iter()
        .filter_map(|label| app.get_webview_window(label))
        .find(|window| window.is_focused().unwrap_or(false))
        .or_else(|| app.get_webview_window("platform"))
        .or_else(|| app.get_webview_window("offline"))
        .or_else(|| app.get_webview_window("main"));
    if let Some(window) = target {
        let _ = window.show();
        let _ = window.unminimize();
        let next = !window.is_fullscreen().unwrap_or(false);
        let _ = window.set_fullscreen(next);
        let _ = window.set_focus();
    }
}

pub fn open(app: &tauri::AppHandle) {
    if app.get_webview_window("platform").is_some() {
        show(app, "platform");
        return;
    }
    show(app, "main");
    // 从托盘/单实例唤起主窗口时通知前端执行一次自动连接。
    notify_main(app, "tray-open");
}

pub fn setup(app: &mut tauri::App) -> tauri::Result<()> {
    let status = MenuItem::with_id(app, "status", "尚未连接平台", false, None::<&str>)?;
    let open_item = MenuItem::with_id(app, "open", "打开判题平台", true, None::<&str>)?;
    let offline = MenuItem::with_id(app, "offline", "离线工作台", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "连接与配对", true, None::<&str>)?;
    let start_service = MenuItem::with_id(app, "start-service", "启动本机服务", true, None::<&str>)?;
    let restart_service = MenuItem::with_id(app, "restart-service", "重启本机服务", true, None::<&str>)?;
    let stop_service = MenuItem::with_id(app, "stop-service", "停止本机服务", true, None::<&str>)?;
    let close_platform = MenuItem::with_id(app, "close-platform", "关闭平台窗口", true, None::<&str>)?;
    let fullscreen = MenuItem::with_id(app, "fullscreen", "切换全屏（F11）", true, None::<&str>)?;
    let diagnose = MenuItem::with_id(app, "diagnose", "运行诊断", true, None::<&str>)?;
    let (autostart_enabled, _) = super::autostart::status();
    let autostart = CheckMenuItem::with_id(
        app,
        "autostart",
        "开机自动启动（托盘）",
        true,
        autostart_enabled,
        None::<&str>,
    )?;
    let exit = MenuItem::with_id(app, "exit", "退出桌面客户端", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let sep3 = PredefinedMenuItem::separator(app)?;
    let sep4 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[
            &status,
            &sep1,
            &open_item,
            &offline,
            &settings,
            &sep3,
            &start_service,
            &restart_service,
            &stop_service,
            &close_platform,
            &sep2,
            &fullscreen,
            &diagnose,
            &autostart,
            &sep4,
            &exit,
        ],
    )?;
    let mut tray = TrayIconBuilder::with_id("judge")
        .menu(&menu)
        .tooltip("Code Judge · 程序设计判题平台")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => open(app),
            "offline" => open_offline(app),
            "settings" => {
                show(app, "main");
                notify_main(app, "tray-resume");
            }
            "start-service" => launcher_background(app, vec!["start", "lan", "https", "nobrowser"]),
            "restart-service" => restart_background(app),
            "stop-service" => launcher_background(app, vec!["stop", "--port", "443", "--force", "quiet"]),
            "close-platform" => {
                if let Some(view) = app.get_webview_window("platform") {
                    let _ = view.close();
                }
            }
            "fullscreen" => toggle_fullscreen(app),
            "diagnose" => {
                show(app, "main");
                notify_main(app, "show-diagnostics");
            }
            "autostart" => {
                let (current, _) = super::autostart::status();
                let next = !current;
                let applied = super::autostart::set(next).is_ok();
                sync_autostart(app, if applied { next } else { current });
                if applied {
                    notify_main(app, "autostart-changed");
                }
            }
            "exit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                open(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone())
    }
    let icon = tray.build(app)?;
    app.manage(TrayState {
        autostart: autostart.clone(),
        icon,
        status,
    });
    Ok(())
}
