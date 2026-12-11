//! The iOS page never moves when the keyboard opens. WKWebView scrolls its own
//! scroll view to show a focused field; in a short note the editor fills the
//! screen, so the page jumps while `useKeyboardOpen.ts` puts it back. The scroll
//! view is moved to a runtime subclass whose `setContentOffset:` variants and
//! `setBounds:` keep the offset at rest (top-left of the adjusted insets); a
//! zoomed page keeps its offset, so it can still pan. Bound with `msg_send!`.

use objc2::encode::{Encode, Encoding};
use objc2::msg_send;
use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel};
use objc2::sel;
use objc2_foundation::{NSPoint, NSRect};

const SUBCLASS: &std::ffi::CStr = c"PNPinnedScrollView";

#[repr(C)]
#[derive(Clone, Copy)]
struct EdgeInsets {
    top: f64,
    left: f64,
    bottom: f64,
    right: f64,
}

// SAFETY: EdgeInsets is #[repr(C)] with four f64 fields, matching Objective-C UIEdgeInsets on 64-bit iOS.
unsafe impl Encode for EdgeInsets {
    const ENCODING: Encoding = Encoding::Struct("UIEdgeInsets", &[f64::ENCODING; 4]);
}

unsafe fn superclass() -> &'static AnyClass {
    AnyClass::get(SUBCLASS)
        .and_then(|c| c.superclass())
        .expect("PNPinnedScrollView has a superclass")
}

/// The offset the page rests at, or None when the page is zoomed and may pan.
unsafe fn rest(this: &AnyObject) -> Option<NSPoint> {
    let zoom: f64 = msg_send![this, zoomScale];
    let min: f64 = msg_send![this, minimumZoomScale];
    if zoom > min + 0.001 {
        return None;
    }
    let inset: EdgeInsets = msg_send![this, adjustedContentInset];
    Some(NSPoint::new(-inset.left, -inset.top))
}

extern "C" fn set_offset(this: &AnyObject, _cmd: Sel, offset: NSPoint) {
    // SAFETY: UIKit invokes setContentOffset: on the main thread on a PNPinnedScrollView instance whose superclass is verified.
    unsafe {
        let offset = rest(this).unwrap_or(offset);
        let _: () = msg_send![super(this, superclass()), setContentOffset: offset];
    }
}

extern "C" fn set_offset_animated(this: &AnyObject, _cmd: Sel, offset: NSPoint, animated: Bool) {
    // SAFETY: UIKit invokes setContentOffset:animated: on the main thread on a PNPinnedScrollView instance whose superclass is verified.
    unsafe {
        let offset = rest(this).unwrap_or(offset);
        let _: () = msg_send![super(this, superclass()), setContentOffset: offset, animated: animated];
    }
}

extern "C" fn set_bounds(this: &AnyObject, _cmd: Sel, bounds: NSRect) {
    // SAFETY: UIKit invokes setBounds: on the main thread on a PNPinnedScrollView instance whose superclass is verified.
    unsafe {
        let mut bounds = bounds;
        if let Some(origin) = rest(this) {
            bounds.origin = origin;
        }
        let _: () = msg_send![super(this, superclass()), setBounds: bounds];
    }
}

/// The pinned subclass of `base`, made once.
unsafe fn subclass_of(base: &AnyClass) -> Option<&'static AnyClass> {
    if let Some(existing) = AnyClass::get(SUBCLASS) {
        return Some(existing);
    }
    let mut builder = ClassBuilder::new(SUBCLASS, base)?;
    builder.add_method(sel!(setContentOffset:), set_offset as extern "C" fn(_, _, _));
    builder.add_method(
        sel!(setContentOffset:animated:),
        set_offset_animated as extern "C" fn(_, _, _, _),
    );
    builder.add_method(sel!(setBounds:), set_bounds as extern "C" fn(_, _, _));
    Some(builder.register())
}

/// Moves the scroll view of `webview`, the WKWebView the window renders in,
/// to the pinned subclass.
pub unsafe fn pin(webview: *mut AnyObject) {
    if webview.is_null() {
        return;
    }
    let scroll: *mut AnyObject = msg_send![webview, scrollView];
    let Some(scroll) = scroll.as_ref() else { return };
    let class = scroll.class();
    if class.name() == SUBCLASS {
        return;
    }
    if let Some(sub) = subclass_of(class) {
        // A subclass made from another base would call the wrong superclass.
        if sub.superclass().map(|s| s.name()) != Some(class.name()) {
            return;
        }
        AnyObject::set_class(scroll, sub);
        if let Some(origin) = rest(scroll) {
            let _: () = msg_send![scroll, setContentOffset: origin];
        }
    }
}

/// Runs `pin` on a web view of the app.
pub fn pin_in<R: tauri::Runtime>(view: &tauri::Webview<R>) {
    // SAFETY: with_webview runs on the UI thread and webview.inner() is the live WKWebView pointer.
    let _ = view.with_webview(|webview| unsafe {
        pin(webview.inner() as *mut AnyObject);
    });
}
