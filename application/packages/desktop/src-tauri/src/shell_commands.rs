//! OS file-association, print, privacy-screen, lock-keyboard, and title-bar Tauri commands.

/// Which app the OS currently opens Markdown files with. Read-only, and cheap
/// enough to re-ask on every window focus - the association can change while we
/// are running, because another installer can take it.
#[cfg(desktop)]
#[tauri::command(async)]
pub fn markdown_assoc_status(app: tauri::AppHandle) -> crate::file_assoc::AssocStatus {
    crate::file_assoc::status(&app)
}

/// Make us the default Markdown app. Only ever reached from an explicit click:
/// nothing claims the association at install time or at launch.
#[cfg(desktop)]
#[tauri::command]
pub async fn markdown_assoc_claim(app: tauri::AppHandle) -> Result<(), String> {
    crate::backup_dest::blocking(move || crate::file_assoc::claim(&app)).await
}

// Omitting kind preserves the plain-text command on older web bundles.
#[cfg(desktop)]
#[tauri::command(async)]
pub fn text_assoc_status(
    app: tauri::AppHandle,
    kind: Option<crate::file_assoc::ViewerKind>,
) -> Option<crate::file_assoc::AssocStatus> {
    crate::file_assoc::text_status(&app, kind)
}

#[cfg(desktop)]
#[tauri::command]
pub async fn text_assoc_claim(
    app: tauri::AppHandle,
    kind: Option<crate::file_assoc::ViewerKind>,
) -> Result<(), String> {
    crate::backup_dest::blocking(move || crate::file_assoc::text_claim(&app, kind)).await
}

/// Open the OS screen where the user sets this themselves. Windows only, where
/// the OS reserves the choice for the user and answers `settable: false` above.
#[cfg(desktop)]
#[tauri::command]
pub async fn markdown_assoc_open_os_settings() -> Result<(), String> {
    crate::backup_dest::blocking(|| {
        #[cfg(target_os = "windows")]
        let _front = crate::gate::opener();
        crate::file_assoc::open_os_settings()
    }).await
}

/// Prints one note from the standalone HTML document the frontend already
/// renders for the .html export, so a printout matches the browser's on every
/// platform. Only macOS and iOS need this: their WKWebView silently ignores
/// `window.print()`. Everywhere else it answers with an error, which the
/// frontend reads as "print it yourself". Async so a large document
/// deserializes off the main thread; the print UI itself runs on it (`print.rs`).
#[derive(Clone, Debug, serde::Deserialize)]
pub struct PrintPageNumbers {
    pub placement: String,
    pub format: String,
}

#[tauri::command]
pub async fn print_html(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    html: String,
    job_name: String,
    page_numbers: Option<PrintPageNumbers>,
    page_bg: Option<String>,
) -> Result<(), String> {
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    {
        crate::backup_dest::main_only(&window)?;
        let held = crate::backup_dest::blocking(|| Ok(crate::gate::dialog())).await?;
        crate::print::print(&app, html, job_name, page_numbers, page_bg, held)
    }
    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
    {
        let _ = (window, app, html, job_name, page_numbers, page_bg);
        Err("Native printing is only needed on macOS and iOS.".to_owned())
    }
}

/// Arm or disarm the cover the operating system photographs in place of the
/// notes. Driven by the device-local "Hide from screen capture" switch and
/// revealed vault secrets on screen.
///
/// The cover is black on every theme, so nothing but the switch crosses the
/// bridge.
#[tauri::command]
pub fn set_privacy_screen(app: tauri::AppHandle, enabled: bool) {
    crate::privacy_screen::set(&app, enabled);
}

/// Keep the window out of screenshots, screen recordings and screen sharing,
/// or let it back in. A device setting: the frontend stores the switch itself
/// and pushes it at boot and on every change. Android does the same job from
/// MainActivity.kt, so the command does nothing there.
#[tauri::command]
pub fn set_capture_block(app: tauri::AppHandle, enabled: bool) {
    crate::privacy_screen::set_capture_block(&app, enabled);
}

/// Raises the iOS lock-screen software keyboard without a tap. Android
/// handles this directly in MainActivity.kt (`__pnKeyboard`), so this command
/// is a no-op outside iOS.
#[cfg(mobile)]
#[tauri::command]
pub fn lock_keyboard_show(window: tauri::WebviewWindow, kind: String) {
    #[cfg(target_os = "ios")]
    crate::lock_keyboard::show_in(window.as_ref(), &kind);
    #[cfg(not(target_os = "ios"))]
    let _ = (window, kind);
}

/// Dismisses the iOS lock-screen software keyboard helper.
#[cfg(mobile)]
#[tauri::command]
pub fn lock_keyboard_hide(window: tauri::WebviewWindow) {
    #[cfg(target_os = "ios")]
    crate::lock_keyboard::hide_in(window.as_ref());
    #[cfg(not(target_os = "ios"))]
    let _ = window;
}

/// Paint the Windows title bar in the app shell's color and text color, and
/// make it dark or light; `dark: None` follows the system. Takes the window it
/// was called from and three-byte colors, so a caller can only recolor this
/// app's own title bar. Off Windows it paints nothing; on every desktop the own
/// storage prompt takes light or dark from the shell color.
#[cfg(desktop)]
#[tauri::command]
pub fn set_title_bar_colors(
    window: tauri::WebviewWindow,
    caption: [u8; 3],
    text: [u8; 3],
    dark: Option<bool>,
) {
    // The own storage prompt takes light or dark from the same shell colour.
    crate::own_storage::prompt::note_app_theme(caption);
    crate::title_bar::paint(&window, caption, text, dark);
}
