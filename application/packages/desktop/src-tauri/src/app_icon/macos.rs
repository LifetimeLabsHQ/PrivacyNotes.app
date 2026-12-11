use std::ffi::c_void;
use std::ptr;
use std::sync::mpsc;

use objc2::msg_send;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool};
use objc2_foundation::NSString;
use tauri::AppHandle;

use super::AppIconResult;

fn ns_image_from_png(bytes: &[u8]) -> Option<Retained<AnyObject>> {
    let data_cls = AnyClass::get(c"NSData")?;
    let img_cls = AnyClass::get(c"NSImage")?;
    // SAFETY: `bytes` is valid for `bytes.len()` bytes; `dataWithBytes:length:`
    // copies the buffer into a new NSData object, and `initWithData:` decodes
    // a valid PNG into an owned NSImage.
    unsafe {
        let data: Option<Retained<AnyObject>> = msg_send![
            data_cls,
            dataWithBytes: bytes.as_ptr().cast::<c_void>(),
            length: bytes.len()
        ];
        let data = data?;
        let alloc: *mut AnyObject = msg_send![img_cls, alloc];
        if alloc.is_null() {
            return None;
        }
        let raw: *mut AnyObject = msg_send![alloc, initWithData: &*data];
        Retained::from_raw(raw)
    }
}

pub(super) fn apply(app: &AppHandle, png: Option<Vec<u8>>) -> Result<AppIconResult, String> {
    let (tx, rx) = mpsc::channel();
    app.run_on_main_thread(move || {
        let outcome = apply_on_main(png.as_deref());
        let _ = tx.send(outcome);
    })
    .map_err(|e| e.to_string())?;
    rx.recv().map_err(|_| "Could not update the macOS app icon.".to_owned())?
}

fn apply_on_main(png: Option<&[u8]>) -> Result<AppIconResult, String> {
    let app_cls = AnyClass::get(c"NSApplication").ok_or("NSApplication unavailable")?;
    // SAFETY: NSApplication.sharedApplication is a public AppKit class method called on the main thread.
    let ns_app: Retained<AnyObject> = unsafe { msg_send![app_cls, sharedApplication] };

    let image = match png {
        Some(bytes) => Some(ns_image_from_png(bytes).ok_or("Could not decode icon image.")?),
        None => None,
    };
    let img_ptr: *const AnyObject = image
        .as_deref()
        .map_or(ptr::null(), std::ptr::from_ref);

    // Persistent Finder / Dock / Spotlight custom icon on our own `.app` bundle.
    // Update the bundle metadata before `setApplicationIconImage:` so clearing
    // back to `Default` removes `Icon\r` on disk before AppKit asks the Dock
    // to restore the bundle's own icon. Skipped when running unbundled
    // (`tauri dev` bare binary) so we never stamp a custom icon onto
    // `target/debug/`.
    let bundle_path = AnyClass::get(c"NSBundle")
        // SAFETY: NSBundle.mainBundle and bundlePath are public Foundation selectors returning nullable objects.
        .and_then(|cls| unsafe {
            let main: Option<Retained<AnyObject>> = msg_send![cls, mainBundle];
            let path: Option<Retained<NSString>> = msg_send![&*main?, bundlePath];
            path
        })
        .filter(|p| p.to_string().ends_with(".app"));

    let persisted = bundle_path.as_deref().is_some_and(|path| {
        // SAFETY: NSWorkspace.sharedWorkspace and setIcon:forFile:options: are public AppKit APIs; img_ptr is a live NSImage or null.
        AnyClass::get(c"NSWorkspace").is_some_and(|cls| unsafe {
            let ws: Retained<AnyObject> = msg_send![cls, sharedWorkspace];
            let ok: Bool =
                msg_send![&*ws, setIcon: img_ptr, forFile: path, options: 0usize];
            ok.as_bool()
        })
    });

    // Live Dock and Cmd+Tab icon. Passing nil restores the bundle default.
    // SAFETY: ns_app is a live NSApplication on the main thread; img_ptr is a live NSImage or null to reset.
    unsafe {
        let _: () = msg_send![&*ns_app, setApplicationIconImage: img_ptr];
    }

    if bundle_path.is_none() {
        return Ok(AppIconResult {
            platform: "macos",
            persisted: false,
            note: Some("unbundled"),
        });
    }

    Ok(AppIconResult {
        platform: "macos",
        persisted,
        note: if persisted { None } else { Some("bundle_readonly") },
    })
}
