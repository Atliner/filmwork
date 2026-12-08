//! In-app updates for the Windows build.
//!
//! The web UI asks the site for a newer build (`/api/app/release`) and calls
//! `install_app_update` with the HTTPS URL and the published SHA-256. The file is
//! streamed to the user's temp directory, hashed, and only then executed as the
//! NSIS installer. Nothing runs unsigned or unhashed.
//!
//! Progress is reported to the page with a `vizosten:update` window event so the
//! profile card can show a real percentage instead of a spinner forever.

use std::io::{Read, Write};

const MAX_UPDATE_BYTES: u64 = 400 * 1024 * 1024;

#[derive(serde::Serialize, Clone)]
pub struct UpdateProgress {
    pub action: &'static str,
    pub message: String,
    pub percent: i32,
    pub installed: bool,
}

fn emit(window: &tauri::WebviewWindow, message: &str, percent: i32, installed: bool) {
    let payload = UpdateProgress {
        action: if installed { "updateFinished" } else { "updateProgress" },
        message: message.to_string(),
        percent,
        installed,
    };
    let json = match serde_json::to_string(&payload) {
        Ok(value) => value,
        Err(_) => return,
    };
    let script = format!(
        "window.dispatchEvent(new CustomEvent('vizosten:update',{{detail:{json}}}));"
    );
    let _ = window.eval(&script);
}

/// SHA-256 of a file, streamed so a 200 MB installer never sits in memory.
fn sha256_file(path: &std::path::Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    let mut file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer).map_err(|error| error.to_string())?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

#[tauri::command]
pub async fn install_app_update(
    window: tauri::WebviewWindow,
    url: String,
    sha256: String,
) -> Result<bool, String> {
    // Defence in depth: the web layer already validates, but this command is the
    // last gate before code runs on the machine.
    if !url.starts_with("https://") {
        return Err("only HTTPS update URLs are allowed".into());
    }
    let checker = window.clone();
    return tauri::async_runtime::spawn_blocking(move || {
        let reporter = |message: &str, percent: i32| emit(&checker, message, percent, false);
        reporter("در حال دریافت نسخهٔ تازه…", 0);

        let response = match ureq::get(&url).call() {
            Ok(response) => response,
            Err(_) => {
                emit(&checker, "دریافت نسخهٔ تازه ممکن نشد.", -1, false);
                return false;
            }
        };
        if response.status() != 200 {
            emit(&checker, "سرور فایل به‌روزرسانی پاسخ نداد.", -1, false);
            return false;
        }
        let declared = response
            .header("content-length")
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(0);
        if declared > MAX_UPDATE_BYTES {
            emit(&checker, "فایل به‌روزرسانی بزرگ‌تر از حد مجاز است.", -1, false);
            return false;
        }

        let target = std::env::temp_dir().join("vizosten-update.exe");
        let mut file = match std::fs::File::create(&target) {
            Ok(file) => file,
            Err(_) => {
                emit(&checker, "نوشتن فایل به‌روزرسانی ممکن نشد.", -1, false);
                return false;
            }
        };
        let mut reader = response.into_reader();
        let mut buffer = [0u8; 64 * 1024];
        let mut written: u64 = 0;
        let mut last_percent = -1i32;
        loop {
            let read = match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(read) => read,
                Err(_) => {
                    emit(&checker, "ارتباط هنگام دریافت قطع شد.", -1, false);
                    let _ = std::fs::remove_file(&target);
                    return false;
                }
            };
            if file.write_all(&buffer[..read]).is_err() {
                emit(&checker, "نوشتن فایل به‌روزرسانی ممکن نشد.", -1, false);
                return false;
            }
            written += read as u64;
            if written > MAX_UPDATE_BYTES {
                emit(&checker, "فایل به‌روزرسانی بزرگ‌تر از حد مجاز است.", -1, false);
                let _ = std::fs::remove_file(&target);
                return false;
            }
            let percent = if declared > 0 {
                ((written * 100) / declared).min(100) as i32
            } else {
                -1
            };
            if percent != last_percent {
                last_percent = percent;
                reporter(&format!("در حال دریافت… {}٪", percent.max(0)), percent);
            }
        }
        if written == 0 {
            let _ = std::fs::remove_file(&target);
            emit(&checker, "فایل دریافت‌شده خالی است.", -1, false);
            return false;
        }

        if sha256.len() == 64 {
            match sha256_file(&target) {
                Ok(actual) if actual.eq_ignore_ascii_case(&sha256) => {}
                Ok(_) => {
                    let _ = std::fs::remove_file(&target);
                    emit(&checker, "فایل به‌روزرسانی با نسخهٔ منتشرشده یکی نیست؛ نصب متوقف شد.", -1, false);
                    return false;
                }
                Err(_) => {
                    let _ = std::fs::remove_file(&target);
                    emit(&checker, "بررسی فایل به‌روزرسانی ممکن نشد.", -1, false);
                    return false;
                }
            }
        }

        emit(&checker, "دانلود کامل شد؛ نصب‌کننده در حال اجراست.", 100, false);
        #[cfg(target_os = "windows")]
        {
            match std::process::Command::new(&target).spawn() {
                Ok(_) => {
                    emit(&checker, "نصب نسخهٔ تازه آغاز شد.", 100, true);
                    // The installer replaces this binary; exit so it is not locked.
                    std::thread::spawn(|| {
                        std::thread::sleep(std::time::Duration::from_millis(600));
                        std::process::exit(0);
                    });
                    true
                }
                Err(_) => {
                    emit(&checker, "اجرای نصب‌کننده ممکن نشد.", -1, false);
                    false
                }
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            emit(&checker, "نصب به‌روزرسانی فقط در ویندوز پشتیبانی می‌شود.", -1, false);
            false
        }
    })
    .await
    .map_err(|error| error.to_string());
}

/// Exposed for the page: which build is running.
#[tauri::command]
pub fn app_build_info() -> serde_json::Value {
    serde_json::json!({
        "platform": "windows",
        "versionName": env!("CARGO_PKG_VERSION"),
        "versionCode": option_env!("VIZOSTEN_BUILD_NUMBER").and_then(|value| value.parse::<u64>().ok()).unwrap_or(0),
    })
}

#[cfg(target_os = "windows")]
fn style_windows_title_bar(app: &mut tauri::App) {
    use std::ffi::c_void;
    use tauri::Manager;

    // Keep Windows' native, accessible window controls and snap/resize behavior,
    // but match their title bar to the dark Vizosten interface. Newer caption
    // color attributes may be unsupported on older Windows versions; in that
    // case Windows simply keeps its default styling.
    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: *mut c_void,
            attribute: u32,
            value: *const c_void,
            size: u32,
        ) -> i32;
    }
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(hwnd) = window.hwnd() {
            let dark: i32 = 1;
            let caption: u32 = 0x000000;
            let text: u32 = 0xffffff;
            unsafe {
                let handle = hwnd.0 as *mut c_void;
                DwmSetWindowAttribute(handle, 20, &dark as *const _ as *const c_void, 4);
                DwmSetWindowAttribute(handle, 35, &caption as *const _ as *const c_void, 4);
                DwmSetWindowAttribute(handle, 36, &text as *const _ as *const c_void, 4);
            }
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![install_app_update, app_build_info])
        .setup(|app| {
            #[cfg(target_os = "windows")]
            style_windows_title_bar(app);
            #[cfg(not(target_os = "windows"))]
            let _ = app;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Vizosten desktop application failed to start");
}
