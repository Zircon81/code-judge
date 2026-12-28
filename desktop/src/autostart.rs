//! 开机自动启动（HKCU\...\Run 值 "Code Judge"）与系统信息读取。
//!
//! 安装器卸载时会清理同名 Run 值；客户端未开启自启时不会写入任何注册表项。
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use windows_sys::Win32::System::Registry::{
    RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
    REG_SZ, RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
};

const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_VALUE: &str = "Code Judge";
const WEBVIEW2_CLIENT: &str = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";

fn wide(value: &str) -> Vec<u16> {
    OsStr::new(value)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn read(root: HKEY, subkey: &str, value: &str) -> Option<String> {
    let subkey = wide(subkey);
    let value = wide(value);
    let mut kind: u32 = 0;
    let mut size: u32 = 0;
    let status = unsafe {
        RegGetValueW(
            root,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            &mut kind,
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if status != 0 || size == 0 || size > 64 * 1024 {
        return None;
    }
    let mut buffer = vec![0u16; (size as usize).div_ceil(2) + 1];
    let status = unsafe {
        RegGetValueW(
            root,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            &mut kind,
            buffer.as_mut_ptr().cast(),
            &mut size,
        )
    };
    if status != 0 {
        return None;
    }
    let len = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
    String::from_utf16(&buffer[..len])
        .ok()
        .map(|text| text.trim().trim_end_matches('\0').to_string())
        .filter(|text| !text.is_empty())
}

pub fn hkcu(subkey: &str, value: &str) -> Option<String> {
    read(HKEY_CURRENT_USER, subkey, value)
}

pub fn hkcu_dword(subkey: &str, value: &str) -> Option<u32> {
    let subkey = wide(subkey);
    let value = wide(value);
    let mut kind: u32 = 0;
    let mut data: u32 = 0;
    let mut size: u32 = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_DWORD,
            &mut kind,
            (&mut data as *mut u32).cast(),
            &mut size,
        )
    };
    if status == 0 {
        Some(data)
    } else {
        None
    }
}

pub fn hklm(subkey: &str, value: &str) -> Option<String> {
    read(HKEY_LOCAL_MACHINE, subkey, value)
}

fn command() -> String {
    let exe = std::env::current_exe().unwrap_or_default();
    format!("\"{}\" --minimized", exe.display())
}

/// 返回（是否已开启自启，当前 Run 值/默认命令）。
pub fn status() -> (bool, String) {
    let raw = hkcu(RUN_KEY, RUN_VALUE);
    let expected = command();
    let enabled = raw
        .as_deref()
        .map(|item| {
            let lower = item.to_ascii_lowercase();
            item.eq_ignore_ascii_case(&expected) || lower.contains("code-judge-desktop")
        })
        .unwrap_or(false);
    (enabled, raw.unwrap_or(expected))
}

pub fn set(enabled: bool) -> Result<(), String> {
    let subkey = wide(RUN_KEY);
    let name = wide(RUN_VALUE);
    if enabled {
        let mut data: Vec<u16> = command()
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let bytes = (data.len() * 2) as u32;
        let status = unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                name.as_ptr(),
                REG_SZ,
                data.as_mut_ptr().cast(),
                bytes,
            )
        };
        if status != 0 {
            return Err(format!("写入开机启动项失败（错误码 {status}）"));
        }
    } else {
        let status = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, subkey.as_ptr(), name.as_ptr()) };
        // 2 = ERROR_FILE_NOT_FOUND：本就没有该值，视为已关闭。
        if status != 0 && status != 2 {
            return Err(format!("移除开机启动项失败（错误码 {status}）"));
        }
    }
    Ok(())
}

pub fn windows_info() -> String {
    let key = "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion";
    let mut name = hklm(key, "ProductName").unwrap_or_else(|| "Windows".into());
    let build = hklm(key, "CurrentBuild").unwrap_or_default();
    let display = hklm(key, "DisplayVersion")
        .or_else(|| hklm(key, "ReleaseId"))
        .unwrap_or_default();
    if build.parse::<u32>().map(|v| v >= 22000).unwrap_or(false) && name.contains("Windows 10") {
        name = name.replace("Windows 10", "Windows 11");
    }
    format!("{name} {display} (Build {build})")
        .trim()
        .to_string()
}

pub fn webview2_version() -> String {
    let key = |prefix: &str| {
        format!(
            "{prefix}\\Microsoft\\EdgeUpdate\\Clients\\{WEBVIEW2_CLIENT}"
        )
    };
    hklm(&key("SOFTWARE\\WOW6432Node"), "pv")
        .or_else(|| hklm(&key("SOFTWARE"), "pv"))
        .or_else(|| hkcu(&key("SOFTWARE"), "pv"))
        .unwrap_or_else(|| "未检测到独立运行时版本".into())
}
