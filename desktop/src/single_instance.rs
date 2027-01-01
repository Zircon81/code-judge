//! Windows 单实例实现（仅 Windows 桌面构建使用）。
//!
//! 原先由 `tauri-plugin-single-instance` 提供；该插件在 Linux 目标上依赖
//! `zbus 5`，把已停止独立维护的 `zbus_names` / `zvariant` / `zvariant_derive`
//! 带进了 Cargo.lock。本项目桌面端只面向 Windows，因此内联其 Windows 实现
//! （Apache-2.0 OR MIT，源自 tauri-plugin-single-instance 2.5.5），避免引入
//! 不会在 Windows 编译、却会触发依赖告警的 Linux D-Bus 依赖链。
//!
//! 行为与原插件一致：命名互斥量检测重复实例，隐藏消息窗口接收第二个实例
//! 通过 `WM_COPYDATA` 转发的命令行参数与工作目录，然后由回调处理并退出。

use std::ffi::OsStr;

use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Resource, Runtime,
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HWND, LPARAM, LRESULT, WPARAM},
    System::{
        DataExchange::COPYDATASTRUCT,
        LibraryLoader::GetModuleHandleW,
        Threading::{CreateMutexW, ReleaseMutex},
    },
    UI::WindowsAndMessaging::{
        self as w32wm, AllowSetForegroundWindow, CREATESTRUCTW, CreateWindowExW, DefWindowProcW,
        DestroyWindow, FindWindowW, GWLP_USERDATA, GetWindowThreadProcessId, RegisterClassExW,
        SMTO_NORMAL, SendMessageTimeoutW, WINDOW_LONG_PTR_INDEX, WM_COPYDATA,
        WM_CREATE, WM_DESTROY, WNDCLASSEXW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        WS_EX_TRANSPARENT, WS_OVERLAPPED, WS_POPUP, WS_VISIBLE,
    },
};

type SingleInstanceCallback<R> = dyn FnMut(&AppHandle<R>, Vec<String>, String) + Send + Sync + 'static;

/// 旧版插件使用的分隔符格式（仅用于兼容仍在运行的旧版本第二实例）。
const WMCOPYDATA_SINGLE_INSTANCE_DATA: usize = 1542;
/// 工作目录与参数以 NUL 分隔。
const WMCOPYDATA_SINGLE_INSTANCE_DATA_NUL: usize = 1543;
/// 第二个实例等待第一个实例接收参数的最长时间。
const FORWARD_TIMEOUT_MS: u32 = 10_000;

/// 持有命名互斥量与用于接收参数的消息窗口；应用退出时自动释放。
struct InstanceLock {
    mutex: isize,
    window: isize,
}

impl Resource for InstanceLock {}

impl Drop for InstanceLock {
    fn drop(&mut self) {
        unsafe {
            ReleaseMutex(self.mutex as _);
            CloseHandle(self.mutex as _);
            DestroyWindow(self.window as _);
        }
    }
}

struct UserData<R: Runtime> {
    app: AppHandle<R>,
    callback: Box<SingleInstanceCallback<R>>,
}

impl<R: Runtime> UserData<R> {
    unsafe fn from_hwnd_raw(hwnd: HWND) -> *mut Self {
        unsafe { GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut Self }
    }

    unsafe fn from_hwnd<'a>(hwnd: HWND) -> &'a mut Self {
        unsafe { &mut *Self::from_hwnd_raw(hwnd) }
    }

    fn run_callback(&mut self, args: Vec<String>, cwd: String) {
        (self.callback)(&self.app, args, cwd)
    }
}

/// 构造单实例插件：首次实例在 Tauri setup 阶段获取锁并创建消息窗口，
/// 后续实例把参数转发给首个实例后立即退出。
pub fn init<R: Runtime, F: FnMut(&AppHandle<R>, Vec<String>, String) + Send + Sync + 'static>(
    callback: F,
) -> TauriPlugin<R> {
    Builder::new("single-instance")
        .setup(move |app, _api| {
            let id = app.config().identifier.clone();
            let class_name = encode_wide(format!("{id}-sic"));
            let window_name = encode_wide(format!("{id}-siw"));
            let mutex_name = encode_wide(format!("{id}-sim"));

            let hmutex = unsafe { CreateMutexW(std::ptr::null(), true.into(), mutex_name.as_ptr()) };

            if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
                unsafe {
                    // 连续快速启动时，首个实例可能已创建互斥量但还没建好消息窗口，短暂重试。
                    let mut hwnd = std::ptr::null_mut();
                    for _ in 0..40 {
                        hwnd = FindWindowW(class_name.as_ptr(), window_name.as_ptr());
                        if !hwnd.is_null() {
                            break;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(25));
                    }

                    if !hwnd.is_null() {
                        // 允许第一个实例把窗口带到前台。
                        let mut pid = 0;
                        GetWindowThreadProcessId(hwnd, &mut pid);
                        if pid != 0 {
                            AllowSetForegroundWindow(pid);
                        }

                        // 工作目录与参数均不含 NUL，用 NUL 分隔可无歧义还原。
                        let mut data = std::env::current_dir()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .into_owned();
                        for arg in std::env::args_os() {
                            data.push('\0');
                            data.push_str(&arg.to_string_lossy());
                        }

                        let bytes = data.as_bytes();
                        let cds = COPYDATASTRUCT {
                            dwData: WMCOPYDATA_SINGLE_INSTANCE_DATA_NUL,
                            cbData: bytes.len() as _,
                            lpData: bytes.as_ptr() as _,
                        };

                        let sent = SendMessageTimeoutW(
                            hwnd,
                            WM_COPYDATA,
                            0,
                            &cds as *const _ as _,
                            SMTO_NORMAL,
                            FORWARD_TIMEOUT_MS,
                            std::ptr::null_mut(),
                        );
                        if sent == 0 {
                            let _ = GetLastError();
                        }
                    }

                    app.cleanup_before_exit();
                    std::process::exit(0);
                }
            } else {
                let userdata = UserData {
                    app: app.clone(),
                    callback: Box::new(callback),
                };
                let userdata = Box::into_raw(Box::new(userdata));
                let hwnd = create_event_target_window::<R>(&class_name, &window_name, userdata);
                app.resources_table().add(InstanceLock {
                    mutex: hmutex as _,
                    window: hwnd as _,
                });
            }

            Ok(())
        })
        .build()
}

unsafe extern "system" fn single_instance_window_proc<R: Runtime>(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_CREATE => {
            let create_struct = unsafe { &*(lparam as *const CREATESTRUCTW) };
            let userdata = create_struct.lpCreateParams as *const UserData<R>;
            unsafe { SetWindowLongPtrW(hwnd, GWLP_USERDATA, userdata as _) };
            0
        }

        WM_COPYDATA => {
            let cds = unsafe { &*(lparam as *const COPYDATASTRUCT) };
            let separator = match cds.dwData {
                WMCOPYDATA_SINGLE_INSTANCE_DATA_NUL => '\0',
                WMCOPYDATA_SINGLE_INSTANCE_DATA => '|',
                _ => return 1,
            };

            let bytes = if cds.lpData.is_null() {
                &[][..]
            } else {
                unsafe { std::slice::from_raw_parts(cds.lpData as *const u8, cds.cbData as _) }
            };
            // 旧格式以 NUL 结尾；新格式没有终止 NUL。
            let bytes = if separator == '|' {
                bytes.split(|b| *b == 0).next().unwrap_or_default()
            } else {
                bytes
            };
            let data = String::from_utf8_lossy(bytes);

            let mut parts = data.split(separator);
            let cwd = parts.next().unwrap_or_default().to_string();
            let args = parts.map(|item| item.to_string()).collect();

            let userdata = unsafe { UserData::<R>::from_hwnd(hwnd) };
            userdata.run_callback(args, cwd);
            1
        }

        WM_DESTROY => {
            let userdata = unsafe { UserData::<R>::from_hwnd_raw(hwnd) };
            drop(unsafe { Box::from_raw(userdata) });
            0
        }

        _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
}

fn create_event_target_window<R: Runtime>(
    class_name: &[u16],
    window_name: &[u16],
    userdata: *const UserData<R>,
) -> HWND {
    unsafe {
        let class = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            style: 0,
            lpfnWndProc: Some(single_instance_window_proc::<R>),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: GetModuleHandleW(std::ptr::null()),
            hIcon: std::ptr::null_mut(),
            hCursor: std::ptr::null_mut(),
            hbrBackground: std::ptr::null_mut(),
            lpszMenuName: std::ptr::null(),
            lpszClassName: class_name.as_ptr(),
            hIconSm: std::ptr::null_mut(),
        };

        RegisterClassExW(&class);

        let hwnd = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_TOOLWINDOW,
            class_name.as_ptr(),
            window_name.as_ptr(),
            WS_OVERLAPPED,
            0,
            0,
            0,
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            GetModuleHandleW(std::ptr::null()),
            userdata as _,
        );
        SetWindowLongPtrW(hwnd, w32wm::GWL_STYLE, (WS_VISIBLE | WS_POPUP) as isize);
        hwnd
    }
}

fn encode_wide(string: impl AsRef<OsStr>) -> Vec<u16> {
    use std::os::windows::prelude::OsStrExt;
    string
        .as_ref()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

#[cfg(target_pointer_width = "32")]
#[allow(non_snake_case)]
unsafe fn SetWindowLongPtrW(hwnd: HWND, index: WINDOW_LONG_PTR_INDEX, value: isize) -> isize {
    unsafe { w32wm::SetWindowLongW(hwnd, index, value as _) as _ }
}

#[cfg(target_pointer_width = "64")]
#[allow(non_snake_case)]
unsafe fn SetWindowLongPtrW(hwnd: HWND, index: WINDOW_LONG_PTR_INDEX, value: isize) -> isize {
    unsafe { w32wm::SetWindowLongPtrW(hwnd, index, value) }
}

#[cfg(target_pointer_width = "32")]
#[allow(non_snake_case)]
unsafe fn GetWindowLongPtrW(hwnd: HWND, index: WINDOW_LONG_PTR_INDEX) -> isize {
    unsafe { w32wm::GetWindowLongW(hwnd, index) as _ }
}

#[cfg(target_pointer_width = "64")]
#[allow(non_snake_case)]
unsafe fn GetWindowLongPtrW(hwnd: HWND, index: WINDOW_LONG_PTR_INDEX) -> isize {
    unsafe { w32wm::GetWindowLongPtrW(hwnd, index) }
}
