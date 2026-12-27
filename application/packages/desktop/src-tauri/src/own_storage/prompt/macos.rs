//! macOS: an app-modal alert, with a secure text field for secrets and the
//! action's own button for Yes/No, run on the main thread, light or dark as
//! the app is.

pub(super) use super::informative_text;
use super::{Ask, Kind, Reply, TITLE};
use objc2::msg_send;
use objc2::rc::{Allocated, Retained};
use objc2::runtime::{AnyClass, AnyObject, Bool};
use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};

/// `NSAlertFirstButtonReturn`: the first button added (`ask.action`).
const FIRST_BUTTON: isize = 1000;
/// `NSAlertStyleInformational` (1) and `NSAlertStyleCritical` (2).
const STYLE_INFORMATIONAL: usize = 1;
const STYLE_CRITICAL: usize = 2;

pub(super) static MENU: std::sync::OnceLock<tauri::menu::Menu<tauri::Wry>> = std::sync::OnceLock::new();

pub(super) fn ask(app: &tauri::AppHandle, window: &tauri::WebviewWindow, ask: &Ask) -> Result<Reply, &'static str> {
    // The menu the app built at start, back in place: none of its items
    // takes a key a script chose while the alert is open, and Edit > Paste
    // stays bound to Cmd+V for the secure text field.
    if let Some(menu) = MENU.get() {
        let _ = app.set_menu(menu.clone());
    }
    let dark = super::app_dark(window);
    let (tx, rx) = std::sync::mpsc::channel();
    let ask = ask.clone();
    app.run_on_main_thread(move || {
        let _ = tx.send(alert(&ask, dark));
    })
    .map_err(|_| "failed")?;
    rx.recv().map_err(|_| "failed")?
}

fn alert(ask: &Ask, dark: bool) -> Result<Reply, &'static str> {
    let alert_class = AnyClass::get(c"NSAlert").ok_or("failed")?;
    let secret_kind = ask.kind == Kind::Secret;
    // SAFETY: Runs on the main thread via run_on_main_thread; all NSAlert, NSSecureTextField, and NSAppearance selectors are public AppKit APIs.
    unsafe {
        let alert: Retained<AnyObject> = msg_send![alert_class, new];
        let style = if ask.warning.is_some() { STYLE_CRITICAL } else { STYLE_INFORMATIONAL };
        let _: () = msg_send![&*alert, setAlertStyle: style];
        let _: () = msg_send![&*alert, setMessageText: &*NSString::from_str(ask.heading)];
        let _: () = msg_send![&*alert, setInformativeText: &*NSString::from_str(&informative_text(ask))];
        let _: *mut AnyObject = msg_send![&*alert, addButtonWithTitle: &*NSString::from_str(ask.action)];
        let _: *mut AnyObject = msg_send![&*alert, addButtonWithTitle: &*NSString::from_str("Cancel")];
        let field = if secret_kind {
            let field_class = AnyClass::get(c"NSSecureTextField").ok_or("failed")?;
            let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(340.0, 24.0));
            let field: Allocated<AnyObject> = msg_send![field_class, alloc];
            let field: Retained<AnyObject> = msg_send![field, initWithFrame: frame];
            let _: () = msg_send![&*field, setPlaceholderString: &*NSString::from_str(ask.field)];
            let _: () = msg_send![&*field, setUsesSingleLineMode: Bool::YES];
            let _: () = msg_send![&*alert, setAccessoryView: &*field];
            Some(field)
        } else {
            None
        };
        let _: () = msg_send![&*alert, layout];
        let window: *mut AnyObject = msg_send![&*alert, window];
        if !window.is_null() {
            crate::privacy_screen::protect_prompt_if(crate::privacy_screen::capture_on(), || {
                let _: () = msg_send![window, setSharingType: 0usize];
            });
            let _: () = msg_send![window, setTitle: &*NSString::from_str(TITLE)];
            if let Some(app_class) = AnyClass::get(c"NSAppearance") {
                let name = if dark { "NSAppearanceNameDarkAqua" } else { "NSAppearanceNameAqua" };
                let appearance: Option<Retained<AnyObject>> =
                    msg_send![app_class, appearanceNamed: &*NSString::from_str(name)];
                if let Some(appearance) = appearance {
                    let _: () = msg_send![window, setAppearance: &*appearance];
                }
            }
            if let Some(field) = &field {
                let _: () = msg_send![window, setInitialFirstResponder: &**field];
                let _: Bool = msg_send![window, makeFirstResponder: &**field];
            }
        }
        let response: isize = msg_send![&*alert, runModal];
        if let Some(field) = field {
            let value: Retained<NSString> = msg_send![&*field, stringValue];
            let secret = value.to_string();
            let _: () = msg_send![&*field, setStringValue: &*NSString::from_str("")];
            Ok(if response == FIRST_BUTTON && !secret.is_empty() { Reply::Secret(secret) } else { Reply::Cancel })
        } else {
            Ok(if response == FIRST_BUTTON { Reply::Yes } else { Reply::Cancel })
        }
    }
}
