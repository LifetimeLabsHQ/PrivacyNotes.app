//! Raises the iOS keyboard on the lock screen without a tap: WKWebView ignores
//! JS `.focus()` with no user gesture, and swizzling its private selector risks
//! App Store rejection. So an invisible 1x1 `UITextField` takes first responder
//! and forwards keys as `pn-lock-key` events; `shouldChangeCharactersInRange:`
//! returns NO, so the secret never enters UIKit's text buffer. A tap on the web
//! input reclaims focus and `textFieldDidEndEditing:` tells the page.

use std::sync::atomic::{AtomicPtr, Ordering};

use objc2::encode::{Encode, Encoding};
use objc2::msg_send;
use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel};
use objc2::sel;
use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};

const FIELD_CLASS: &std::ffi::CStr = c"PNLockKeyboardField";
const DELEGATE_CLASS: &std::ffi::CStr = c"PNLockKeyboardDelegate";

/// Marks the hidden lock-keyboard text field among the web view's subviews ("PNLK").
const TAG: isize = 0x504e_4c4b;

/// Stores the single stateless delegate instance so repeated show/hide never leaks.
static DELEGATE_PTR: AtomicPtr<AnyObject> = AtomicPtr::new(std::ptr::null_mut());

#[repr(C)]
#[derive(Clone, Copy)]
struct Range {
    location: usize,
    length: usize,
}

// SAFETY: Range is #[repr(C)] with two usize fields, matching Objective-C _NSRange on 64-bit iOS.
unsafe impl Encode for Range {
    const ENCODING: Encoding = Encoding::Struct("_NSRange", &[usize::ENCODING, usize::ENCODING]);
}

unsafe fn dispatch(webview: *mut AnyObject, detail_json: &str) {
    if crate::gate::is_open() {
        return;
    }
    if webview.is_null() {
        return;
    }
    let script = format!("window.dispatchEvent(new CustomEvent('pn-lock-key',{{detail:{detail_json}}}))");
    let ns = NSString::from_str(&script);
    let _: () = msg_send![
        webview,
        evaluateJavaScript: &*ns,
        completionHandler: std::ptr::null::<AnyObject>()
    ];
}

extern "C" fn no_accessory(_this: *mut AnyObject, _cmd: Sel) -> *mut AnyObject {
    std::ptr::null_mut()
}

/// Keeps touches passing straight through to the WKWebView underneath while
/// leaving `userInteractionEnabled = YES` so UIKit lets the field become first
/// responder (`UITextField.canBecomeFirstResponder` returns NO when
/// `userInteractionEnabled` is NO).
extern "C" fn point_inside(
    _this: *mut AnyObject,
    _cmd: Sel,
    _point: NSPoint,
    _event: *mut AnyObject,
) -> Bool {
    Bool::NO
}

extern "C" fn delete_backward(this: *mut AnyObject, _cmd: Sel) {
    if crate::gate::is_open() {
        return;
    }
    // SAFETY: UIKit invokes deleteBackward on the main thread with a valid PNLockKeyboardField receiver.
    unsafe {
        let webview: *mut AnyObject = msg_send![this, superview];
        dispatch(webview, r#"{"op":"backspace"}"#);
    }
}

extern "C" fn should_change_characters(
    _this: *mut AnyObject,
    _cmd: Sel,
    field: *mut AnyObject,
    _range: Range,
    replacement: *mut AnyObject,
) -> Bool {
    if crate::gate::is_open() {
        return Bool::NO;
    }
    // SAFETY: UIKit invokes this UITextFieldDelegate method on the main thread; replacement if non-null is an NSString.
    unsafe {
        if !replacement.is_null() {
            let text = (&*(replacement as *const NSString)).to_string();
            if !text.is_empty() {
                if let Ok(json) = serde_json::to_string(&serde_json::json!({
                    "op": "insert",
                    "text": text,
                })) {
                    let webview: *mut AnyObject = msg_send![field, superview];
                    dispatch(webview, &json);
                }
            }
        }
    }
    // Never keep PIN or passcode characters inside UIKit's UITextField buffer.
    Bool::NO
}

extern "C" fn should_return(_this: *mut AnyObject, _cmd: Sel, field: *mut AnyObject) -> Bool {
    if crate::gate::is_open() {
        return Bool::NO;
    }
    // SAFETY: UIKit invokes textFieldShouldReturn: on the main thread with a valid UITextField pointer.
    unsafe {
        let webview: *mut AnyObject = msg_send![field, superview];
        dispatch(webview, r#"{"op":"submit"}"#);
    }
    Bool::NO
}

extern "C" fn did_end_editing(_this: *mut AnyObject, _cmd: Sel, field: *mut AnyObject) {
    // SAFETY: UIKit invokes textFieldDidEndEditing: on the main thread with a valid UITextField pointer.
    unsafe {
        let webview: *mut AnyObject = msg_send![field, superview];
        dispatch(webview, r#"{"op":"end"}"#);
    }
}

/// Retries `becomeFirstResponder` once after a short delay when the initial
/// request arrived before the UIWindowScene finished activating (cold launch or
/// app-switcher return). No-ops if `hide()` already detached the field.
extern "C" fn retry_focus(_this: *mut AnyObject, _cmd: Sel, field: *mut AnyObject) {
    if crate::gate::is_open() {
        return;
    }
    // SAFETY: performSelector:withObject:afterDelay: runs retryFocus: on the main thread; field is checked non-null.
    unsafe {
        if field.is_null() {
            return;
        }
        let webview: *mut AnyObject = msg_send![field, superview];
        if webview.is_null() {
            return;
        }
        let window: *mut AnyObject = msg_send![webview, window];
        if window.is_null() {
            return;
        }
        let root: *mut AnyObject = msg_send![window, rootViewController];
        if root.is_null() {
            return;
        }
        let modal: *mut AnyObject = msg_send![root, presentedViewController];
        if !crate::gate::lock_keyboard_can_focus(!modal.is_null()) {
            return;
        }
        let is_first: Bool = msg_send![field, isFirstResponder];
        if is_first.as_bool() {
            dispatch(webview, r#"{"op":"start"}"#);
            return;
        }
        let became: Bool = msg_send![field, becomeFirstResponder];
        if became.as_bool() {
            dispatch(webview, r#"{"op":"start"}"#);
        }
    }
}

unsafe fn field_class() -> Option<&'static AnyClass> {
    if let Some(existing) = AnyClass::get(FIELD_CLASS) {
        return Some(existing);
    }
    let mut builder = ClassBuilder::new(FIELD_CLASS, AnyClass::get(c"UITextField")?)?;
    builder.add_method(
        sel!(inputAccessoryView),
        no_accessory as extern "C" fn(*mut AnyObject, Sel) -> *mut AnyObject,
    );
    builder.add_method(
        sel!(pointInside:withEvent:),
        point_inside as extern "C" fn(*mut AnyObject, Sel, NSPoint, *mut AnyObject) -> Bool,
    );
    builder.add_method(
        sel!(deleteBackward),
        delete_backward as extern "C" fn(*mut AnyObject, Sel),
    );
    Some(builder.register())
}

unsafe fn shared_delegate() -> Option<*mut AnyObject> {
    let existing = DELEGATE_PTR.load(Ordering::Acquire);
    if !existing.is_null() {
        return Some(existing);
    }
    let cls = if let Some(c) = AnyClass::get(DELEGATE_CLASS) {
        c
    } else {
        let mut builder = ClassBuilder::new(DELEGATE_CLASS, AnyClass::get(c"NSObject")?)?;
        builder.add_method(
            sel!(textField:shouldChangeCharactersInRange:replacementString:),
            should_change_characters
                as extern "C" fn(*mut AnyObject, Sel, *mut AnyObject, Range, *mut AnyObject) -> Bool,
        );
        builder.add_method(
            sel!(textFieldShouldReturn:),
            should_return as extern "C" fn(*mut AnyObject, Sel, *mut AnyObject) -> Bool,
        );
        builder.add_method(
            sel!(textFieldDidEndEditing:),
            did_end_editing as extern "C" fn(*mut AnyObject, Sel, *mut AnyObject),
        );
        builder.add_method(
            sel!(retryFocus:),
            retry_focus as extern "C" fn(*mut AnyObject, Sel, *mut AnyObject),
        );
        builder.register()
    };
    let inst: *mut AnyObject = msg_send![cls, new];
    if inst.is_null() {
        return None;
    }
    DELEGATE_PTR.store(inst, Ordering::Release);
    Some(inst)
}

unsafe fn cancel_retry(field: *mut AnyObject) {
    let delegate = DELEGATE_PTR.load(Ordering::Acquire);
    if delegate.is_null() || field.is_null() {
        return;
    }
    if let Some(ns_object) = AnyClass::get(c"NSObject") {
        let _: () = msg_send![
            ns_object,
            cancelPreviousPerformRequestsWithTarget: delegate,
            selector: sel!(retryFocus:),
            object: field
        ];
    }
}

unsafe fn show(webview: *mut AnyObject, passcode: bool) {
    if crate::gate::is_open() {
        return;
    }
    if webview.is_null() {
        return;
    }
    // UIKeyboardTypeNumberPad = 4, UIKeyboardTypeDefault = 0.
    let kb_type: isize = if passcode { 0 } else { 4 };
    // UIReturnKeyGo = 1, UIReturnKeyDefault = 0.
    let ret_type: isize = if passcode { 1 } else { 0 };

    let mut field: *mut AnyObject = msg_send![webview, viewWithTag: TAG];
    let mut created = false;
    if field.is_null() {
        let (Some(cls), Some(delegate)) = (field_class(), shared_delegate()) else {
            return;
        };
        let alloc: *mut AnyObject = msg_send![cls, alloc];
        field = msg_send![
            alloc,
            initWithFrame: NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1.0, 1.0))
        ];
        if field.is_null() {
            return;
        }
        let _: () = msg_send![field, setTag: TAG];
        let _: () = msg_send![field, setAlpha: 0.01f64];
        let _: () = msg_send![field, setClipsToBounds: true];
        let _: () = msg_send![field, setIsAccessibilityElement: false];
        if let Some(ui_color) = AnyClass::get(c"UIColor") {
            let clear: *mut AnyObject = msg_send![ui_color, clearColor];
            let _: () = msg_send![field, setTintColor: clear];
            let _: () = msg_send![field, setTextColor: clear];
        }
        let _: () = msg_send![field, setSecureTextEntry: true];
        // Disable all keyboard learning, prediction, and smart-punctuation substitutions.
        let _: () = msg_send![field, setAutocorrectionType: 1isize];
        let _: () = msg_send![field, setAutocapitalizationType: 0isize];
        let _: () = msg_send![field, setSpellCheckingType: 1isize];
        let _: () = msg_send![field, setSmartQuotesType: 1isize];
        let _: () = msg_send![field, setSmartDashesType: 1isize];
        let _: () = msg_send![field, setSmartInsertDeleteType: 1isize];
        let _: () = msg_send![field, setTextContentType: std::ptr::null::<AnyObject>()];
        let _: () = msg_send![field, setDelegate: delegate];
        let _: () = msg_send![webview, addSubview: field];
        let _: () = msg_send![field, release];
        created = true;
    }

    cancel_retry(field);

    let prev_type: isize = msg_send![field, keyboardType];
    let prev_ret: isize = msg_send![field, returnKeyType];
    let changed = prev_type != kb_type || prev_ret != ret_type;
    if created || changed {
        let _: () = msg_send![field, setKeyboardType: kb_type];
        let _: () = msg_send![field, setReturnKeyType: ret_type];
    }

    let is_first: Bool = msg_send![field, isFirstResponder];
    if is_first.as_bool() {
        if changed {
            let _: () = msg_send![field, reloadInputViews];
        }
        dispatch(webview, r#"{"op":"start"}"#);
        return;
    }
    let became: Bool = msg_send![field, becomeFirstResponder];
    if became.as_bool() {
        dispatch(webview, r#"{"op":"start"}"#);
    } else if let Some(delegate) = shared_delegate() {
        let _: () = msg_send![
            delegate,
            performSelector: sel!(retryFocus:),
            withObject: field,
            afterDelay: 0.2f64
        ];
    }
}

/// # Safety
/// Pass the live WKWebView on its UI thread.
pub(crate) unsafe fn hide(webview: *mut AnyObject) {
    if webview.is_null() {
        return;
    }
    let field: *mut AnyObject = msg_send![webview, viewWithTag: TAG];
    if field.is_null() {
        return;
    }
    cancel_retry(field);
    let _: Bool = msg_send![field, resignFirstResponder];
    let _: () = msg_send![field, removeFromSuperview];
}

/// Raises the lock-screen keyboard on iOS (`kind` is `"pin"` or `"passcode"`).
pub fn show_in<R: tauri::Runtime>(view: &tauri::Webview<R>, kind: &str) {
    let passcode = kind == "passcode";
    // SAFETY: with_webview runs on the UI thread and webview.inner() is the live WKWebView pointer.
    let _ = view.with_webview(move |webview| unsafe {
        show(webview.inner() as *mut AnyObject, passcode);
    });
}

/// Dismisses and removes the lock-screen keyboard helper on iOS.
pub fn hide_in<R: tauri::Runtime>(view: &tauri::Webview<R>) {
    // SAFETY: with_webview runs on the UI thread and webview.inner() is the live WKWebView pointer.
    let _ = view.with_webview(|webview| unsafe {
        hide(webview.inner() as *mut AnyObject);
    });
}
