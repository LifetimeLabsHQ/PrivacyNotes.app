//! The cover iOS photographs in place of the notes.
//!
//! iOS takes a picture of an app as it leaves the screen and shows that picture
//! in the app switcher. The picture is also written to disk under the app's own
//! caches. An open note is readable in both, and the app lock never runs,
//! because the app was never opened.
//!
//! There is no flag for this on iOS the way there is on Android. The fix is to
//! put an opaque view over the app's own window before the picture is taken and
//! take it away when the app comes back. It has to be a native view: when iOS
//! backgrounds an app the web content process is already being suspended, so a
//! cover painted from JavaScript races the picture and loses.
//! Spec: docs/internal/specs/app-switcher-privacy-screen.md
//!
//! Bound with raw `msg_send!` like `biometric.rs` and `print.rs`, so no new
//! package enters Cargo.lock: UIKit is linked already by tao and wry.
//!
//! **The notification is `willResignActive`, on every device, and the choice is
//! the whole feature.** Apple documents `didEnterBackground` as the hook for the
//! snapshot, and it is the tidier answer: it fires for a backgrounding and
//! nothing else. It also does not fire when somebody opens the app switcher and
//! looks, because that never reaches the background - the app goes inactive and
//! stays there. So the one case this feature exists for is the one case that
//! hook misses.
//!
//! The Android half learned the same lesson the expensive way: `onPause` looked
//! right, and pressing recents from inside the app never pauses the activity.
//! Losing focus is the signal on both platforms.
//!
//! `willResignActive` also fires for things that are not a backgrounding: a
//! system prompt, Control Center, an incoming call, the in-app purchase sheet.
//! Each of those puts the cover behind something the user is already looking at,
//! which costs nothing. The one place it shows is an iPad in Split View, where
//! the unfocused pane resigns active and goes black while the other pane is
//! used. That is the accepted cost of the hook that works.
//!
//! The capture block on iOS has no API either. It uses the one thing iOS keeps
//! out of every screenshot and recording, the content of a password field: the
//! app's window layer is moved inside the drawing layer of a secure text field,
//! so a capture shows the field's black background instead (the shield below).
//! That is undocumented and an iOS update can end it without a sign, which the
//! setting's own line allows for. Where the shield cannot be put in place, the
//! cover above stays up while the screen is recorded or mirrored instead. On
//! macOS and Windows the capture block is a window property, set by
//! `set_capture_block` below. Spec: docs/internal/specs/app-switcher-privacy-screen.md (section 14)

use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(target_os = "ios")]
use std::sync::atomic::AtomicPtr;

#[cfg(target_os = "ios")]
use block2::RcBlock;
#[cfg(target_os = "ios")]
use objc2::msg_send;
#[cfg(target_os = "ios")]
use objc2::rc::Retained;
#[cfg(target_os = "ios")]
use objc2::runtime::{AnyClass, AnyObject, Bool};
#[cfg(target_os = "ios")]
use objc2::sel;
#[cfg(target_os = "ios")]
use objc2_foundation::{NSRect, NSString};

/// Whether the app-switcher cover is armed (from "Hide from screen capture" or
/// a revealed vault secret on screen). Pushed by the frontend, which is the
/// only side that knows. False until it pushes.
static ARMED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "ios")]
/// Whether the user turned on the capture block on this device.
static CAPTURE_BLOCK: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "ios")]
/// Between `willResignActive` and `didBecomeActive`. The cover has two reasons
/// to be up, so the notifications record the state and `refresh` decides.
static INACTIVE: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "ios")]
/// The secure text field whose drawing layer holds the window's layer while the
/// capture block is on, retained here and null while it is off. Touched on the
/// main thread only.
static SHIELD: AtomicPtr<AnyObject> = AtomicPtr::new(std::ptr::null_mut());

#[cfg(target_os = "ios")]
/// Identifies the cover among the window's subviews, so adding and removing it
/// needs no global of our own. `viewWithTag:` is the UIKit way to find a view
/// you put somewhere, and everything here runs on the main thread anyway.
const COVER_TAG: isize = 0x504E_4353;

#[cfg(target_os = "ios")]
/// `UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight`, so a
/// rotation while the app is away cannot leave an uncovered strip.
const FLEXIBLE_SIZE: usize = (1 << 1) | (1 << 4);

/// The frontend's push. Also the switch that disarms, which is the half that
/// breaks in silence: a cover that never comes off is a protection the user
/// took away and still has. Refreshes on the main thread on iOS so disarming
/// immediately drops any active cover rather than waiting for the next scene
/// transition.
pub fn set<R: tauri::Runtime>(app: &tauri::AppHandle<R>, enabled: bool) {
    ARMED.store(enabled, Ordering::Relaxed);
    #[cfg(target_os = "ios")]
    let _ = app.run_on_main_thread(refresh);
    #[cfg(not(target_os = "ios"))]
    let _ = app;
}

/// The frontend's push for the capture block. Off is the half that matters as
/// much as on: a cover or a flag that stays after the switch is off is a
/// window the user can no longer capture for no reason they can see.
#[cfg(target_os = "ios")]
pub fn set_capture_block<R: tauri::Runtime>(app: &tauri::AppHandle<R>, enabled: bool) {
    CAPTURE_BLOCK.store(enabled, Ordering::Relaxed);
    // A recording that is already running must be covered now, not at the
    // next notification. UIKit work belongs on the main thread.
    let _ = app.run_on_main_thread(refresh);
}

/// macOS sets the window's sharing type to none and Windows excludes it from
/// capture, so a screenshot, a recording or a shared screen shows what is
/// behind the window. Linux has no such property and the switch is not
/// offered there, so this call is a no-op on it.
///
/// A hidden window only keeps the value: `flush` applies it right before the
/// window shows. On Windows, `SetWindowDisplayAffinity` on a window that has
/// never been shown makes the compositor fade in a copy of it, white inside,
/// with no window under it: clicks go to the desktop, so it cannot be moved,
/// minimized or closed. The page pushes the switch at every start, and a start
/// at sign-in with Start minimized and Keep running in the tray keeps the
/// window hidden, so that copy stayed on the desktop (#774).
#[cfg(desktop)]
static PENDING_BLOCK: std::sync::Mutex<Option<bool>> = std::sync::Mutex::new(None);

/// The switch as the page last pushed it, for the windows other than `main`
/// (the Ninja box, About on macOS): each applies it when it shows, through
/// `protect`. The box shows note titles and the text of a quick note, so the
/// switch has to cover it as well as the main window.
#[cfg(desktop)]
static CAPTURE_ON: AtomicBool = AtomicBool::new(false);

#[cfg(desktop)]
pub fn set_capture_block<R: tauri::Runtime>(app: &tauri::AppHandle<R>, enabled: bool) {
    use tauri::Manager;
    CAPTURE_ON.store(enabled, Ordering::Relaxed);
    for (label, window) in app.webview_windows() {
        let visible = window.is_visible().unwrap_or(false);
        if visible {
            let _ = window.set_content_protected(enabled);
        } else if label == "main" {
            if let Ok(mut pending) = PENDING_BLOCK.lock() {
                *pending = Some(enabled);
            }
        }
        // A hidden window other than main gets the value from `protect` when
        // it shows next.
    }
}

/// The capture block for a window other than `main`, called right before it
/// shows, so its first frame is covered. Never on a window that has not been
/// shown yet (the Windows copy described above): the Ninja box shows itself
/// once off screen when it is made (`prime` in ninja.rs).
#[cfg(desktop)]
pub fn protect<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    let _ = window.set_content_protected(CAPTURE_ON.load(Ordering::Relaxed));
}

/// The switch as last pushed, for a window built visible (About on macOS).
#[cfg(target_os = "macos")]
pub fn capture_on() -> bool {
    CAPTURE_ON.load(Ordering::Relaxed)
}

/// Apply the capture block a hidden main window was given. Every path that
/// shows the main window calls this first.
#[cfg(desktop)]
pub fn flush<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    let pending = PENDING_BLOCK.lock().ok().and_then(|mut p| p.take());
    if let Some(enabled) = pending {
        let _ = window.set_content_protected(enabled);
    }
}

/// Android raises FLAG_SECURE from MainActivity.kt, through its own bridge.
#[cfg(target_os = "android")]
pub fn set_capture_block<R: tauri::Runtime>(_app: &tauri::AppHandle<R>, _enabled: bool) {}

#[cfg(target_os = "ios")]
/// Watch the two transitions and the screen capture state. Called once from
/// the app's setup, on the main thread. The observers live for the life of the
/// process on purpose: there is no later moment at which not covering the app
/// would be correct.
pub fn observe() {
    let Some(centre) = notification_centre() else {
        return;
    };

    add_observer(&centre, "UIApplicationWillResignActiveNotification", resign);
    add_observer(&centre, "UIApplicationDidBecomeActiveNotification", activate);
    // The app adopts `UIApplicationSceneManifest` (iOS 27), so watch scene
    // transitions too: a system sheet (such as HealthKit's remote privacy
    // sheet) can transition scene activation without firing the legacy
    // application pair symmetrically.
    add_observer(&centre, "UISceneWillDeactivateNotification", resign);
    add_observer(&centre, "UISceneDidActivateNotification", activate);
    add_observer(&centre, "UIScreenCapturedDidChangeNotification", refresh);
    // The shield's frame follows the window through a rotation. Counted, so
    // asking for the notifications cannot stop them for anybody else.
    if let Some(class) = AnyClass::get(c"UIDevice") {
        unsafe {
            let device: *mut AnyObject = msg_send![class, currentDevice];
            if !device.is_null() {
                let _: () = msg_send![device, beginGeneratingDeviceOrientationNotifications];
            }
        }
    }
    add_observer(&centre, "UIDeviceOrientationDidChangeNotification", refresh);
}

#[cfg(target_os = "ios")]
fn resign() {
    INACTIVE.store(true, Ordering::Relaxed);
    refresh();
}

#[cfg(target_os = "ios")]
fn activate() {
    INACTIVE.store(false, Ordering::Relaxed);
    refresh();
}

#[cfg(target_os = "ios")]
/// Put the cover up or take it down, from the state and nothing else. Runs
/// whatever the armed state is on the way back: a user who turns the app lock
/// off while the app is away must not come back to an opaque rectangle.
fn refresh() {
    let blocked = CAPTURE_BLOCK.load(Ordering::Relaxed);
    let shielded = if blocked {
        shield_on()
    } else {
        shield_off();
        false
    };
    let away = INACTIVE.load(Ordering::Relaxed) && ARMED.load(Ordering::Relaxed);
    // The fallback only: with the shield in place a recording already shows
    // black, and the cover would black out the user's own screen for nothing.
    let recorded = blocked && !shielded && screen_captured();
    if away || recorded {
        cover();
    } else {
        uncover();
    }
}

#[cfg(target_os = "ios")]
/// Put the window's layer inside a secure text field, or refit it when it is
/// already there. Returns whether the shield is in place.
///
/// Ported from the react-native-screenguard package, which Notesnook ships,
/// with two changes. A window with no superlayer is refused rather than given
/// the field as a subview, because moving a window's layer into a layer the
/// window itself holds makes a cycle. And the field takes the window's place in
/// the layer order, so taking the shield away puts the window back where it was.
fn shield_on() -> bool {
    let Some(window) = host_window() else {
        return false;
    };
    unsafe {
        let bounds: NSRect = msg_send![&*window, bounds];
        let existing = SHIELD.load(Ordering::Relaxed);
        if !existing.is_null() {
            let _: () = msg_send![existing, setFrame: bounds];
            return true;
        }
        let Some(class) = AnyClass::get(c"UITextField") else {
            return false;
        };
        let layer: *mut AnyObject = msg_send![&*window, layer];
        let home: *mut AnyObject = msg_send![layer, superlayer];
        if home.is_null() {
            return false;
        }
        let field: Retained<AnyObject> = msg_send![class, new];
        let _: () = msg_send![&*field, setFrame: bounds];
        let _: () = msg_send![&*field, setUserInteractionEnabled: Bool::NO];
        let _: () = msg_send![&*field, setSecureTextEntry: Bool::YES];
        if let Some(black) = black() {
            let _: () = msg_send![&*field, setBackgroundColor: &*black];
        }
        let field_layer: *mut AnyObject = msg_send![&*field, layer];
        let _: () = msg_send![home, insertSublayer: field_layer, above: layer];
        // The first sublayer is the field's text canvas, the layer iOS leaves
        // out of captures while the field is secure. No canvas means this iOS
        // draws the field some other way, and the cover takes over.
        let sublayers: *mut AnyObject = msg_send![field_layer, sublayers];
        let canvas: *mut AnyObject = if sublayers.is_null() {
            std::ptr::null_mut()
        } else {
            msg_send![sublayers, firstObject]
        };
        if canvas.is_null() {
            let _: () = msg_send![field_layer, removeFromSuperlayer];
            return false;
        }
        let _: () = msg_send![canvas, addSublayer: layer];
        SHIELD.store(Retained::into_raw(field), Ordering::Relaxed);
    }
    true
}

#[cfg(target_os = "ios")]
/// True when `ancestor` appears in `layer`'s superlayer chain (bounded so a
/// corrupted cycle can never loop forever).
unsafe fn has_ancestor_layer(layer: *mut AnyObject, ancestor: *mut AnyObject) -> bool {
    if layer.is_null() || ancestor.is_null() {
        return false;
    }
    let mut cursor: *mut AnyObject = msg_send![layer, superlayer];
    for _ in 0..8 {
        if cursor.is_null() {
            return false;
        }
        if cursor == ancestor {
            return true;
        }
        cursor = msg_send![cursor, superlayer];
    }
    false
}

#[cfg(target_os = "ios")]
/// Take the shield away and put every shielded window's layer back in the
/// field's place. Restores layers BEFORE clearing `secureTextEntry` so UIKit
/// tearing down the field's secure canvas sublayer cannot detach or strand the
/// window layer, and sweeps every connected scene window in case `host_window`
/// transiently shifted.
fn shield_off() {
    let field = SHIELD.swap(std::ptr::null_mut(), Ordering::Relaxed);
    if field.is_null() {
        return;
    }
    unsafe {
        let Some(field) = Retained::from_raw(field) else {
            return;
        };
        let field_layer: *mut AnyObject = msg_send![&*field, layer];
        let home: *mut AnyObject = msg_send![field_layer, superlayer];
        if !home.is_null() {
            for window in all_windows() {
                let layer: *mut AnyObject = msg_send![&*window, layer];
                if has_ancestor_layer(layer, field_layer) {
                    let _: () = msg_send![layer, removeFromSuperlayer];
                    let _: () = msg_send![home, insertSublayer: layer, below: field_layer];
                }
            }
        }
        let _: () = msg_send![&*field, setSecureTextEntry: Bool::NO];
        let _: () = msg_send![field_layer, removeFromSuperlayer];
    }
}

#[cfg(target_os = "ios")]
/// True while the screen is recorded, mirrored or sent over AirPlay.
/// `isCaptured` is marked for a future deprecation in favour of the scene trait
/// `sceneCaptureState`. It still answers on every iOS this app supports, and it
/// pairs with a plain notification, where the trait needs a trait observer.
fn screen_captured() -> bool {
    let Some(class) = AnyClass::get(c"UIScreen") else {
        return false;
    };
    unsafe {
        let screen: *mut AnyObject = msg_send![class, mainScreen];
        if screen.is_null() {
            return false;
        }
        let captured: Bool = msg_send![screen, isCaptured];
        captured.as_bool()
    }
}

#[cfg(target_os = "ios")]
fn notification_centre() -> Option<Retained<AnyObject>> {
    let class = AnyClass::get(c"NSNotificationCenter")?;
    unsafe { Some(msg_send![class, defaultCenter]) }
}

#[cfg(target_os = "ios")]
/// The queue argument is null on purpose: UIKit posts both of these on the main
/// thread, so the block already runs where UIKit requires it, and asking for
/// the main queue instead would defer the work to a later turn of the run loop.
/// Later is exactly what this cannot be.
///
/// The returned observer token is deliberately leaked. Dropping it would
/// unregister the observer, and there is no point in the process's life at
/// which we want that.
fn add_observer(centre: &Retained<AnyObject>, name: &str, action: fn()) {
    let name = NSString::from_str(name);
    let block = RcBlock::new(move |_note: *mut AnyObject| action());
    unsafe {
        let token: Retained<AnyObject> = msg_send![
            &**centre,
            addObserverForName: &*name,
            object: std::ptr::null_mut::<AnyObject>(),
            queue: std::ptr::null_mut::<AnyObject>(),
            usingBlock: &*block,
        ];
        std::mem::forget(token);
        std::mem::forget(block);
    }
}

#[cfg(target_os = "ios")]
fn cover() {
    let Some(window) = host_window() else {
        return;
    };
    let Some(class) = AnyClass::get(c"UIView") else {
        return;
    };
    unsafe {
        // Already covered: two notifications can both fire before the app comes
        // back, and a second view over the first would never be removed.
        let existing: *mut AnyObject = msg_send![&*window, viewWithTag: COVER_TAG];
        if !existing.is_null() {
            return;
        }
        // `new` then `setFrame:`, not `alloc` + `initWithFrame:`: objc2 models
        // the allocated-but-uninitialised state as its own type, which an
        // `AnyObject` binding cannot hold. `print.rs` builds its webview the
        // same way, for the same reason.
        let bounds: NSRect = msg_send![&*window, bounds];
        let view: Retained<AnyObject> = msg_send![class, new];
        let _: () = msg_send![&*view, setFrame: bounds];
        let _: () = msg_send![&*view, setTag: COVER_TAG];
        let _: () = msg_send![&*view, setAutoresizingMask: FLEXIBLE_SIZE];
        if let Some(black) = black() {
            let _: () = msg_send![&*view, setBackgroundColor: &*black];
        }
        let _: () = msg_send![&*window, addSubview: &*view];
    }
}

#[cfg(target_os = "ios")]
fn uncover() {
    // Sweep every window across every connected scene so a cover can never be
    // left stranded if `keyWindow` transiently shifted to a system sheet or
    // overlay window during dismissal.
    for window in all_windows() {
        unsafe {
            for _ in 0..8 {
                let existing: *mut AnyObject = msg_send![&*window, viewWithTag: COVER_TAG];
                if existing.is_null() {
                    break;
                }
                let _: () = msg_send![existing, removeFromSuperview];
            }
        }
    }
}

/// Black, on every theme. It could as easily be the app's own surface colour,
/// which the frontend already computes for the Android bar strips, but the two
/// platforms could not agree on it: above API 33 Android draws its own card and
/// gives us no say in its colour. One fixed colour on the side we control is
/// the honest version of a consistent look.
#[cfg(target_os = "ios")]
fn black() -> Option<Retained<AnyObject>> {
    let class = AnyClass::get(c"UIColor")?;
    unsafe { Some(msg_send![class, blackColor]) }
}

#[cfg(target_os = "ios")]
/// Every UIWindow attached to any connected `UIWindowScene`, plus `keyWindow`
/// and `app.windows` as fallbacks, deduplicated by pointer identity.
fn all_windows() -> Vec<Retained<AnyObject>> {
    let Some(class) = AnyClass::get(c"UIApplication") else {
        return Vec::new();
    };
    let mut out: Vec<Retained<AnyObject>> = Vec::new();
    let mut seen: Vec<*const AnyObject> = Vec::new();
    let mut push = |ptr: *mut AnyObject| {
        if ptr.is_null() || seen.contains(&(ptr as *const AnyObject)) {
            return;
        }
        if let Some(retained) = unsafe { Retained::retain(ptr) } {
            seen.push(ptr as *const AnyObject);
            out.push(retained);
        }
    };
    unsafe {
        let app: Retained<AnyObject> = msg_send![class, sharedApplication];
        let scenes: *mut AnyObject = msg_send![&*app, connectedScenes];
        if !scenes.is_null() {
            let scene_list: *mut AnyObject = msg_send![scenes, allObjects];
            if !scene_list.is_null() {
                let scene_count: usize = msg_send![scene_list, count];
                for i in 0..scene_count {
                    let scene: *mut AnyObject = msg_send![scene_list, objectAtIndex: i];
                    if scene.is_null() {
                        continue;
                    }
                    let has_windows: Bool = msg_send![scene, respondsToSelector: sel!(windows)];
                    if !has_windows.as_bool() {
                        continue;
                    }
                    let windows: *mut AnyObject = msg_send![scene, windows];
                    if windows.is_null() {
                        continue;
                    }
                    let count: usize = msg_send![windows, count];
                    for j in 0..count {
                        let win: *mut AnyObject = msg_send![windows, objectAtIndex: j];
                        push(win);
                    }
                }
            }
        }
        let key: *mut AnyObject = msg_send![&*app, keyWindow];
        push(key);
        let legacy: *mut AnyObject = msg_send![&*app, windows];
        if !legacy.is_null() {
            let count: usize = msg_send![legacy, count];
            for i in 0..count {
                let win: *mut AnyObject = msg_send![legacy, objectAtIndex: i];
                push(win);
            }
        }
    }
    out
}

#[cfg(target_os = "ios")]
/// The app's own main window for the cover and capture shield. Prefers a
/// visible normal-level (`windowLevel == 0.0`) key window from the connected
/// scenes so transient overlay or keyboard windows (`UITextEffectsWindow`) are
/// never picked instead.
fn host_window() -> Option<Retained<AnyObject>> {
    let windows = all_windows();
    let pick = |predicate: &dyn Fn(&AnyObject) -> bool| -> Option<Retained<AnyObject>> {
        windows
            .iter()
            .find(|w| predicate(w))
            .cloned()
    };
    let is_normal = |w: &AnyObject| unsafe {
        let hidden: Bool = msg_send![w, isHidden];
        let level: f64 = msg_send![w, windowLevel];
        !hidden.as_bool() && level == 0.0
    };
    let is_key = |w: &AnyObject| unsafe {
        let key: Bool = msg_send![w, isKeyWindow];
        key.as_bool()
    };
    pick(&|w| is_normal(w) && is_key(w))
        .or_else(|| pick(&is_normal))
        .or_else(|| pick(&is_key))
        .or_else(|| windows.into_iter().next())
}

/// Nothing to watch anywhere else: Android sets a window property of its own
/// from MainActivity.kt, and no desktop leaves a stored picture behind.
#[cfg(not(target_os = "ios"))]
pub fn observe() {}
