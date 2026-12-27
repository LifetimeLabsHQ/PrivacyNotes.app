//! WebKit must run on the process main thread. Print a synthetic note to
//! memory through the same loader as the sheet, without contacting a printer.

#[cfg(not(target_os = "macos"))]
fn main() {}

#[cfg(target_os = "macos")]
#[allow(dead_code, unused_imports)]
#[path = "../src/gate.rs"]
mod gate;
#[cfg(target_os = "macos")]
#[allow(dead_code, unused_imports)]
#[path = "../src/print.rs"]
mod print;

#[cfg(target_os = "macos")]
#[derive(Clone)]
struct PrintPageNumbers {
    placement: String,
    format: String,
}

// No Tauri windows in this process. Only the real dialog and prompt guards run.
#[cfg(target_os = "macos")]
mod ninja {
    pub fn resume(_: &tauri::AppHandle) {
        unreachable!()
    }
    pub fn suspend(_: &tauri::AppHandle) {
        unreachable!()
    }
}

#[cfg(target_os = "macos")]
#[link(name = "WebKit", kind = "framework")]
extern "C" {}

#[cfg(target_os = "macos")]
#[link(name = "AppKit", kind = "framework")]
extern "C" {}

#[cfg(target_os = "macos")]
fn main() {
    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use std::cell::Cell;
    use std::rc::Rc;
    use std::time::{Duration, Instant};

    const NOTE: &str = concat!(
        "<!doctype html><h1>Offline note</h1><img width='120' height='120' src='data:image/png;base64,",
        "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGNQaPhAEmIY1TCqYfhqAADW3ZAQgQkdKgAAAABJRU5ErkJggg=='>",
    );
    let done = Rc::new(Cell::new(None));
    let result = done.clone();
    let deadline = Instant::now() + Duration::from_secs(20);
    // SAFETY: This binary owns the main thread and pumps AppKit through the PDF callback.
    unsafe {
        let _: Retained<AnyObject> =
            msg_send![AnyClass::get(c"NSApplication").unwrap(), sharedApplication];
        let run_loop: Retained<AnyObject> =
            msg_send![AnyClass::get(c"NSRunLoop").unwrap(), currentRunLoop];
        let held = gate::dialog();
        print::load_offline(NOTE.to_owned(), held, move |view, guard| {
            let config: Retained<AnyObject> = msg_send![&*view, configuration];
            let store: Retained<AnyObject> = msg_send![&*config, websiteDataStore];
            let persistent: Bool = msg_send![&*store, isPersistent];
            let page: Retained<AnyObject> = msg_send![&*config, defaultWebpagePreferences];
            let scripts: Bool = msg_send![&*page, allowsContentJavaScript];
            let isolated = !persistent.as_bool() && !scripts.as_bool() && gate::open().is_none();
            let pending = Cell::new(Some((view.clone(), guard)));
            let pdf = RcBlock::new(move |data: *mut AnyObject, error: *mut AnyObject| {
                let Some((view, guard)) = pending.take() else {
                    return;
                };
                let blocked = gate::open().is_none();
                let embedded = if error.is_null() && !data.is_null() {
                    let len: usize = msg_send![data, length];
                    let bytes: *const u8 = msg_send![data, bytes];
                    // Core Graphics embeds this PNG as an image XObject. A blank PDF has none.
                    len > 0
                        && std::slice::from_raw_parts(bytes, len)
                            .windows(15)
                            .any(|w| w == b"/Subtype /Image")
                } else {
                    false
                };
                let _: () = msg_send![&*view, removeFromSuperview];
                drop(guard);
                result.set(Some((isolated, blocked, embedded)));
            });
            let _: () = msg_send![&*view,
                createPDFWithConfiguration: std::ptr::null_mut::<AnyObject>(),
                completionHandler: &*pdf,
            ];
        });
        assert!(gate::open().is_none(), "prompt during rule compilation");
        while done.get().is_none() && Instant::now() < deadline {
            let until: Retained<AnyObject> =
                msg_send![AnyClass::get(c"NSDate").unwrap(), dateWithTimeIntervalSinceNow: 0.02f64];
            let _: () = msg_send![&*run_loop, runUntilDate: &*until];
        }
    }
    let (isolated, blocked, embedded) = done.get().expect("WebKit PDF timed out");
    assert!(isolated && blocked, "print view or prompt isolation failed");
    assert!(embedded, "missing embedded image in offline PDF");
    assert!(
        gate::open().is_some(),
        "prompt still blocked after completion"
    );
    println!("Offline note printed with embedded PNG and exclusive dialog guard");
}
