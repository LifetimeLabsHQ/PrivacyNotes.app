//! The in-app OAuth sheet for iOS, an ASWebAuthenticationSession: App Review
//! guideline 4 rejects sign-in through the external browser. It completes on an
//! https return address that iOS hands only to the app that owns the host
//! (`webcredentials:`). A custom URL scheme is never offered: any app can claim one.
//! Forked from tauri-plugin-auth-session 0.2.2; README.md lists the changes.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
mod ios;

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("auth-session")
        .invoke_handler(tauri::generate_handler![start])
        .build()
}

/// Present the sheet at `auth_url` and resolve with the first https URL on
/// `callback_host` and `callback_path` it navigates to. Rejects with the plain
/// string `user_cancelled` when the person dismisses the sheet.
#[cfg(target_os = "ios")]
#[tauri::command]
async fn start(
    auth_url: String,
    callback_host: String,
    callback_path: String,
) -> Result<String, String> {
    ios::start_session(auth_url, callback_host, callback_path).await
}

/// The app compiles this crate for iOS alone; the stub only keeps a plain
/// `cargo check` of the crate green on any other host.
#[cfg(not(target_os = "ios"))]
#[tauri::command]
async fn start(
    _auth_url: String,
    _callback_host: String,
    _callback_path: String,
) -> Result<String, String> {
    Err("The in-app auth sheet exists on iOS only".to_string())
}
