//! The Windows title bar in the app's own colors: the frontend pushes the shell
//! and text colors on every theme change. The window theme sets dark or light
//! (Windows 10 ignores the color attributes); the caption and text colors give
//! Windows 11 the exact color. `dark: None` hands the theme back to the system,
//! as pinning it would freeze the web view's `prefers-color-scheme`.

#[cfg(target_os = "windows")]
pub fn paint(window: &tauri::WebviewWindow, caption: [u8; 3], text: [u8; 3], dark: Option<bool>) {
    use tauri::Theme;
    use windows::Win32::Foundation::{COLORREF, HWND};
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR,
    };

    let _ = window.set_theme(dark.map(|d| if d { Theme::Dark } else { Theme::Light }));
    // The window and WebView2 background too: a window revealed from the
    // tray after a long hide shows it until the page draws again.
    let [r, g, b] = caption;
    let _ = window.set_background_color(Some(tauri::window::Color(r, g, b, 0xFF)));
    let Ok(handle) = window.hwnd() else {
        return;
    };
    let hwnd = HWND(handle.0);
    // COLORREF is 0x00BBGGRR.
    let colorref =
        |[r, g, b]: [u8; 3]| COLORREF(u32::from(r) | u32::from(g) << 8 | u32::from(b) << 16);
    for (attribute, color) in [(DWMWA_CAPTION_COLOR, caption), (DWMWA_TEXT_COLOR, text)] {
        let value = colorref(color);
        // SAFETY: the pointer and size describe a live COLORREF on this stack
        // frame, which is the type both attributes document. Windows 10 returns
        // an error for these attributes, and the window theme above stands.
        let _ = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                attribute,
                std::ptr::from_ref(&value).cast(),
                std::mem::size_of::<COLORREF>() as u32,
            )
        };
    }
}

/// macOS draws the app under an overlay title bar and Linux follows the GTK
/// theme, so there is nothing to paint there.
#[cfg(not(target_os = "windows"))]
pub fn paint(
    _window: &tauri::WebviewWindow,
    _caption: [u8; 3],
    _text: [u8; 3],
    _dark: Option<bool>,
) {
}
