//! iOS: a modal UIAlertController presented on the app's root view controller,
//! with a secure text field for secrets and the action's own button for Yes/No,
//! matching the app's light or dark theme from WKWebView.themeColor. Refuses
//! with "busy" if another modal controller is already in front.

use super::{Ask, Kind, Reply, NOTE};
use block2::{Block, RcBlock};
use objc2::msg_send;
use objc2::rc::{Retained, Weak};
use objc2::runtime::{AnyClass, AnyObject, Bool};
use objc2::sel;
use objc2_foundation::NSString;
use std::sync::{mpsc, Arc, Mutex};

/// `UIAlertControllerStyleAlert` (1).
const STYLE_ALERT: isize = 1;
/// `UIAlertActionStyleDefault` (0), `Cancel` (1), `Destructive` (2).
const ACTION_DEFAULT: isize = 0;
const ACTION_CANCEL: isize = 1;
const ACTION_DESTRUCTIVE: isize = 2;
/// `UIUserInterfaceStyleUnspecified` (0), `Light` (1), `Dark` (2).
const UI_STYLE_UNSPECIFIED: isize = 0;
const UI_STYLE_LIGHT: isize = 1;
const UI_STYLE_DARK: isize = 2;
/// Text-field constants: no autocapitalization (0), no autocorrection/spellcheck/smart quotes/dashes (1),
/// clear button while editing (1).
const AUTOCAP_NONE: isize = 0;
const TEXT_TRAIT_NO: isize = 1;
const CLEAR_WHILE_EDITING: isize = 1;

pub(super) fn informative_text(ask: &Ask) -> String {
    match ask.kind {
        Kind::Secret => format!("{}\n\n{}", ask.text(), ask.note.unwrap_or(NOTE)),
        Kind::Confirm => ask.text(),
    }
}

/// Take light or dark from `WKWebView.themeColor` (painted on every theme
/// change by `theme.ts`), never the raw color itself, falling back to the
/// system appearance when unavailable.
unsafe fn override_style(webview: *mut AnyObject) -> isize {
    if webview.is_null() {
        return UI_STYLE_UNSPECIFIED;
    }
    let has_theme_color: Bool = msg_send![webview, respondsToSelector: sel!(themeColor)];
    if !has_theme_color.as_bool() {
        return UI_STYLE_UNSPECIFIED;
    }
    let color: *mut AnyObject = msg_send![webview, themeColor];
    if color.is_null() {
        return UI_STYLE_UNSPECIFIED;
    }
    let (mut r, mut g, mut b, mut a) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let ok: Bool = msg_send![
        color,
        getRed: &mut r as *mut f64,
        green: &mut g as *mut f64,
        blue: &mut b as *mut f64,
        alpha: &mut a as *mut f64,
    ];
    if !ok.as_bool() {
        return UI_STYLE_UNSPECIFIED;
    }
    if r * 0.299 + g * 0.587 + b * 0.114 < 0.5 {
        UI_STYLE_DARK
    } else {
        UI_STYLE_LIGHT
    }
}

/// The host view controller for the main window. Refuses with `"busy"` when
/// another modal sheet or system controller is already presented over it.
unsafe fn host_vc(webview: *mut AnyObject) -> Result<Retained<AnyObject>, &'static str> {
    let mut window: *mut AnyObject = if webview.is_null() {
        std::ptr::null_mut()
    } else {
        msg_send![webview, window]
    };
    if window.is_null() {
        let app_class = AnyClass::get(c"UIApplication").ok_or("failed")?;
        let app: Retained<AnyObject> = msg_send![app_class, sharedApplication];
        window = msg_send![&*app, keyWindow];
        if window.is_null() {
            let windows: *mut AnyObject = msg_send![&*app, windows];
            if !windows.is_null() {
                window = msg_send![windows, firstObject];
            }
        }
    }
    if window.is_null() {
        return Err("failed");
    }
    let root: *mut AnyObject = msg_send![window, rootViewController];
    if root.is_null() {
        return Err("failed");
    }
    let presented: *mut AnyObject = msg_send![root, presentedViewController];
    if !presented.is_null() {
        return Err("busy");
    }
    Retained::retain(root).ok_or("failed")
}

unsafe fn take_and_clear_secret(alert: &AnyObject) -> String {
    let fields: *mut AnyObject = msg_send![alert, textFields];
    if fields.is_null() {
        return String::new();
    }
    let field: *mut AnyObject = msg_send![fields, firstObject];
    if field.is_null() {
        return String::new();
    }
    let value: Option<Retained<NSString>> = msg_send![field, text];
    let secret = value.map(|s| s.to_string()).unwrap_or_default();
    let _: () = msg_send![field, setText: &*NSString::from_str("")];
    secret
}

pub(super) fn ask(_app: &tauri::AppHandle, window: &tauri::WebviewWindow, ask: &Ask) -> Result<Reply, &'static str> {
    let (tx, rx) = mpsc::channel();
    let ask = ask.clone();
    window
        // SAFETY: with_webview runs on the UI thread and webview.inner() is the live WKWebView pointer.
        .with_webview(move |webview| unsafe {
            let wv = webview.inner() as *mut AnyObject;
            if let Err(code) = present(wv, &ask, tx.clone()) {
                let _ = tx.send(Err(code));
            }
        })
        .map_err(|_| "failed")?;
    rx.recv().map_err(|_| "failed")?
}

unsafe fn present(
    webview: *mut AnyObject,
    ask: &Ask,
    tx: mpsc::Sender<Result<Reply, &'static str>>,
) -> Result<(), &'static str> {
    let host = host_vc(webview)?;
    let alert_class = AnyClass::get(c"UIAlertController").ok_or("failed")?;
    let action_class = AnyClass::get(c"UIAlertAction").ok_or("failed")?;

    let alert: Retained<AnyObject> = msg_send![
        alert_class,
        alertControllerWithTitle: &*NSString::from_str(ask.heading),
        message: &*NSString::from_str(&informative_text(ask)),
        preferredStyle: STYLE_ALERT,
    ];
    let style = override_style(webview);
    if style != UI_STYLE_UNSPECIFIED {
        let _: () = msg_send![&*alert, setOverrideUserInterfaceStyle: style];
    }

    let secret_kind = ask.kind == Kind::Secret;
    if secret_kind {
        let placeholder = ask.field;
        let configure = RcBlock::new(move |field: *mut AnyObject| {
            if field.is_null() {
                return;
            }
            let _: () = msg_send![field, setSecureTextEntry: Bool::YES];
            let _: () = msg_send![field, setPlaceholder: &*NSString::from_str(placeholder)];
            let _: () = msg_send![field, setAutocorrectionType: TEXT_TRAIT_NO];
            let _: () = msg_send![field, setAutocapitalizationType: AUTOCAP_NONE];
            let _: () = msg_send![field, setSpellCheckingType: TEXT_TRAIT_NO];
            let _: () = msg_send![field, setSmartQuotesType: TEXT_TRAIT_NO];
            let _: () = msg_send![field, setSmartDashesType: TEXT_TRAIT_NO];
            let _: () = msg_send![field, setClearButtonMode: CLEAR_WHILE_EDITING];
        });
        let _: () = msg_send![&*alert, addTextFieldWithConfigurationHandler: &*configure];
    }

    let slot = Arc::new(Mutex::new(Some(tx)));
    // Weak reference prevents a retain cycle between the alert, its actions, and these closures.
    let weak_cancel = Weak::from_retained(&alert);
    let cancel_slot = Arc::clone(&slot);
    let cancel_block = RcBlock::new(move |_action: *mut AnyObject| {
        if secret_kind {
            if let Some(a) = weak_cancel.load() {
                let _ = take_and_clear_secret(&a);
            }
        }
        if let Some(sender) = cancel_slot.lock().ok().and_then(|mut g| g.take()) {
            let _ = sender.send(Ok(Reply::Cancel));
        }
    });
    let cancel_action: Retained<AnyObject> = msg_send![
        action_class,
        actionWithTitle: &*NSString::from_str("Cancel"),
        style: ACTION_CANCEL,
        handler: &*cancel_block,
    ];
    let _: () = msg_send![&*alert, addAction: &*cancel_action];

    let weak_ok = Weak::from_retained(&alert);
    let ok_slot = Arc::clone(&slot);
    let ok_block = RcBlock::new(move |_action: *mut AnyObject| {
        let reply = if secret_kind {
            let secret = weak_ok.load().map(|a| take_and_clear_secret(&a)).unwrap_or_default();
            if secret.is_empty() { Reply::Cancel } else { Reply::Secret(secret) }
        } else {
            Reply::Yes
        };
        if let Some(sender) = ok_slot.lock().ok().and_then(|mut g| g.take()) {
            let _ = sender.send(Ok(reply));
        }
    });
    let ok_style = if ask.warning.is_some() { ACTION_DESTRUCTIVE } else { ACTION_DEFAULT };
    let ok_action: Retained<AnyObject> = msg_send![
        action_class,
        actionWithTitle: &*NSString::from_str(ask.action),
        style: ok_style,
        handler: &*ok_block,
    ];
    let _: () = msg_send![&*alert, addAction: &*ok_action];
    if ask.warning.is_none() {
        let _: () = msg_send![&*alert, setPreferredAction: &*ok_action];
    }

    let no_completion: Option<&Block<dyn Fn()>> = None;
    let _: () = msg_send![
        &*host,
        presentViewController: &*alert,
        animated: Bool::YES,
        completion: no_completion,
    ];
    Ok(())
}
