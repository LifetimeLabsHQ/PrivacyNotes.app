use std::ptr;
use std::sync::{mpsc, Arc, Mutex};

use block2::RcBlock;
use objc2::msg_send;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool};
use objc2_foundation::{NSError, NSString};
use tauri::AppHandle;

use super::{AppIconResult, IconId};

pub(super) fn current(app: &AppHandle) -> Result<String, String> {
    let (tx, rx) = mpsc::channel();
    app.run_on_main_thread(move || {
        let outcome = current_on_main();
        let _ = tx.send(outcome);
    })
    .map_err(|e| e.to_string())?;
    rx.recv()
        .map_err(|_| "Could not read the iOS app icon.".to_owned())?
}

fn current_on_main() -> Result<String, String> {
    let app_cls = AnyClass::get(c"UIApplication").ok_or("UIApplication unavailable")?;
    // SAFETY: UIApplication.sharedApplication.alternateIconName is a public
    // UIKit property accessed on the main thread.
    let name: Option<Retained<NSString>> = unsafe {
        let ui_app: Retained<AnyObject> = msg_send![app_cls, sharedApplication];
        msg_send![&*ui_app, alternateIconName]
    };
    let Some(ns) = name else {
        return Ok(IconId::Default.slug().to_owned());
    };
    let raw = ns.to_string();
    let slug = IconId::from_ios_asset_name(&raw)
        .map(IconId::slug)
        .unwrap_or(IconId::Default.slug());
    Ok(slug.to_owned())
}

pub(super) fn apply(app: &AppHandle, asset_name: Option<&'static str>) -> Result<AppIconResult, String> {
    let (tx, rx) = mpsc::channel();
    let sender = Arc::new(Mutex::new(Some(tx)));
    app.run_on_main_thread(move || {
        let Some(app_cls) = AnyClass::get(c"UIApplication") else {
            if let Some(tx) = sender.lock().unwrap_or_else(|e| e.into_inner()).take() {
                let _ = tx.send(Err("UIApplication unavailable".to_owned()));
            }
            return;
        };
        // SAFETY: UIApplication.sharedApplication, supportsAlternateIcons, and
        // setAlternateIconName:completionHandler: are public UIKit APIs called
        // on the main thread; UIKit retains the completion block until done.
        unsafe {
            let ui_app: Retained<AnyObject> = msg_send![app_cls, sharedApplication];
            let supported: Bool = msg_send![&*ui_app, supportsAlternateIcons];
            if !supported.as_bool() {
                if let Some(tx) = sender.lock().unwrap_or_else(|e| e.into_inner()).take() {
                    let _ = tx.send(Err(
                        "Alternate app icons are not supported on this device.".to_owned(),
                    ));
                }
                return;
            }
            let ns_name = asset_name.map(NSString::from_str);
            let name_ptr: *const NSString = ns_name
                .as_deref()
                .map_or(ptr::null(), std::ptr::from_ref);
            let reply_sender = Arc::clone(&sender);
            let block = RcBlock::new(move |err: *mut NSError| {
                let outcome = if err.is_null() {
                    Ok(AppIconResult {
                        platform: "ios",
                        persisted: true,
                        note: None,
                    })
                } else {
                    Err("Could not update the iOS app icon.".to_owned())
                };
                if let Some(tx) = reply_sender.lock().unwrap_or_else(|e| e.into_inner()).take()
                {
                    let _ = tx.send(outcome);
                }
            });
            let _: () = msg_send![
                &*ui_app,
                setAlternateIconName: name_ptr,
                completionHandler: &*block
            ];
        }
    })
    .map_err(|e| e.to_string())?;
    rx.recv()
        .map_err(|_| "Could not update the iOS app icon.".to_owned())?
}
