//! Opaque native cover so the picture iOS takes for the app switcher (also kept
//! on disk) never shows an open note; JS would race the suspended web view.
//! Raised on `willResignActive`; merely opening the app switcher never backgrounds.
//! iOS capture shield: undocumented. macOS and Windows: a window property, set by
//! `set_capture_block` below.

use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(target_os = "ios")]
use block2::RcBlock;
#[cfg(any(target_os = "ios", all(test, target_os = "macos")))]
use objc2::msg_send;
#[cfg(any(target_os = "ios", all(test, target_os = "macos")))]
use objc2::rc::Retained;
#[cfg(any(target_os = "ios", all(test, target_os = "macos")))]
use objc2::runtime::{AnyClass, AnyObject};
#[cfg(target_os = "ios")]
use objc2::runtime::Bool;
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
thread_local! {
    // Scene identities are compared only and retired on disconnect.
    static INACTIVE: std::cell::RefCell<Vec<Option<*mut AnyObject>>> = const { std::cell::RefCell::new(Vec::new()) };
    static SHIELDS: std::cell::RefCell<Vec<Shield>> = const { std::cell::RefCell::new(Vec::new()) };
}

#[cfg(target_os = "ios")]
struct Shield {
    attachment: Attachment,
    field: Retained<AnyObject>,
}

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
/// capture; Linux has no such property, so this is a no-op there. A hidden
/// window only keeps the value: `flush` applies it right before the window
/// shows, because `SetWindowDisplayAffinity` on a never-shown window makes the
/// compositor fade in a white copy that cannot be moved or closed (the page
/// pushes the switch at every start, even one minimized to the tray).
#[cfg(desktop)]
static PENDING_BLOCK: std::sync::Mutex<Option<bool>> = std::sync::Mutex::new(None);

/// The switch as the page last pushed it, for the windows other than `main`
/// (the Ninja box, About on macOS): each applies it when it shows, through
/// `protect`. The box shows note titles and the text of a quick note, so the
/// switch has to cover it as well as the main window.
#[cfg(desktop)]
static CAPTURE_ON: AtomicBool = AtomicBool::new(false);

#[cfg(desktop)]
fn set_main_block(
    pending: &std::sync::Mutex<Option<bool>>,
    visible: bool,
    enabled: bool,
) -> Option<bool> {
    let mut slot = pending
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if visible {
        // Clear any value stashed while hidden so a later flush cannot replay
        // an older setting over the one applied now.
        *slot = None;
        Some(enabled)
    } else {
        *slot = Some(enabled);
        None
    }
}

#[cfg(desktop)]
fn take_pending_block(pending: &std::sync::Mutex<Option<bool>>) -> Option<bool> {
    pending
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take()
}

#[cfg(desktop)]
pub fn set_capture_block<R: tauri::Runtime>(app: &tauri::AppHandle<R>, enabled: bool) {
    use tauri::Manager;
    CAPTURE_ON.store(enabled, Ordering::Relaxed);
    for (label, window) in app.webview_windows() {
        let visible = window.is_visible().unwrap_or(false);
        if label == "main" {
            if let Some(apply) = set_main_block(&PENDING_BLOCK, visible, enabled) {
                let _ = window.set_content_protected(apply);
            }
        } else if visible {
            let _ = window.set_content_protected(enabled);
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

#[cfg(any(target_os = "macos", target_os = "windows", all(desktop, test)))]
pub fn protect_prompt_if(enabled: bool, apply: impl FnOnce()) {
    if enabled { apply(); }
}

/// The switch as last pushed, for a window built visible.
#[cfg(any(target_os = "macos", target_os = "windows"))]
pub fn capture_on() -> bool {
    CAPTURE_ON.load(Ordering::Relaxed)
}

/// Apply the capture block a hidden main window was given. Every path that
/// shows the main window calls this first.
#[cfg(desktop)]
pub fn flush<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    if let Some(enabled) = take_pending_block(&PENDING_BLOCK) {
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

    add_observer(&centre, "UIApplicationWillResignActiveNotification", |_| refresh_for(SceneEvent::Inactive(None)));
    add_observer(&centre, "UIApplicationDidBecomeActiveNotification", |_| refresh_for(SceneEvent::Active(None)));
    // The app adopts `UIApplicationSceneManifest` (iOS 27), so watch scene
    // transitions too: a system sheet (such as HealthKit's remote privacy
    // sheet) can transition scene activation without firing the legacy
    // application pair symmetrically.
    add_observer(&centre, "UISceneWillDeactivateNotification", |scene| refresh_for(SceneEvent::Inactive(scene)));
    add_observer(&centre, "UISceneDidActivateNotification", |scene| refresh_for(SceneEvent::Active(scene)));
    add_observer(&centre, "UISceneDidDisconnectNotification", |scene| {
        if let Some(id) = scene { refresh_for(SceneEvent::Disconnect(id)); }
    });
    for name in ["UIScreenCapturedDidChangeNotification", "UIWindowDidBecomeVisibleNotification",
        "UIWindowDidBecomeHiddenNotification"] {
        add_observer(&centre, name, |_| refresh());
    }
    // The shield's frame follows the window through a rotation. Counted, so
    // asking for the notifications cannot stop them for anybody else.
    if let Some(class) = AnyClass::get(c"UIDevice") {
        // SAFETY: UIDevice.currentDevice and beginGeneratingDeviceOrientationNotifications are public UIKit APIs called on the main thread.
        unsafe {
            let device: *mut AnyObject = msg_send![class, currentDevice];
            if !device.is_null() {
                let _: () = msg_send![device, beginGeneratingDeviceOrientationNotifications];
            }
        }
    }
    add_observer(&centre, "UIDeviceOrientationDidChangeNotification", |_| refresh());
}

#[cfg(any(target_os = "ios", all(test, desktop)))]
#[derive(Clone, Copy)]
enum SceneEvent<T> {
    Inactive(Option<T>),
    Active(Option<T>),
    Disconnect(T),
    Refresh,
}

#[cfg(any(target_os = "ios", all(test, desktop)))]
impl<T: Copy + PartialEq> SceneEvent<T> {
    fn update(self, inactive: &mut Vec<Option<T>>) {
        match self {
            Self::Inactive(id) if !inactive.contains(&id) => inactive.push(id),
            Self::Active(id) => inactive.retain(|s| *s != id),
            Self::Disconnect(id) => inactive.retain(|s| *s != Some(id)),
            _ => {}
        }
    }

    fn away(self, inactive: &[Option<T>], scene: Option<T>, state: isize) -> Option<bool> {
        match self {
            Self::Disconnect(id) if Some(id) == scene => None,
            Self::Active(id) if id == scene => Some(false),
            _ => Some(state != 0 || inactive.contains(&scene)),
        }
    }
}

#[cfg(any(target_os = "ios", all(test, desktop)))]
fn needs_cover(armed: bool, inactive: bool, recording: bool, shielded: bool) -> bool {
    (armed && inactive) || (recording && !shielded)
}

#[cfg(any(target_os = "ios", all(test, desktop)))]
fn attached(has_home: bool, contains_window: bool) -> bool {
    has_home && contains_window
}

#[cfg(target_os = "ios")]
fn refresh() {
    refresh_for(SceneEvent::Refresh);
}

#[cfg(target_os = "ios")]
fn refresh_for(event: SceneEvent<*mut AnyObject>) {
    INACTIVE.with(|scenes| event.update(&mut scenes.borrow_mut()));
    let blocked = CAPTURE_BLOCK.load(Ordering::Relaxed);
    let armed = ARMED.load(Ordering::Relaxed);
    let mut old = SHIELDS.with(|slot| slot.take());
    let mut current = Vec::new();
    for window in all_windows() {
        // SAFETY: UIKit delivers these window and scene transitions on the main thread.
        unsafe {
            let hidden: Bool = msg_send![&*window, isHidden];
            let level: f64 = msg_send![&*window, windowLevel];
            if hidden.as_bool() || level != 0.0 {
                uncover(&window);
                continue;
            }
            let scene: *mut AnyObject = msg_send![&*window, windowScene];
            // Will-deactivate arrives before activationState necessarily changes.
            let state: isize = if scene.is_null() {
                let Some(class) = AnyClass::get(c"UIApplication") else { continue };
                let app: *mut AnyObject = msg_send![class, sharedApplication];
                msg_send![app, applicationState]
            } else {
                msg_send![scene, activationState]
            };
            let id = (!scene.is_null()).then_some(scene);
            let Some(away) = INACTIVE.with(|scenes| event.away(&scenes.borrow(), id, state)) else { continue };
            let recorded = blocked && screen_captured(&window);
            let shield = blocked.then(|| shield_on(&window, &mut old)).flatten();
            if needs_cover(armed, away, recorded, shield.is_some()) {
                cover(&window);
            } else {
                uncover(&window);
            }
            current.extend(shield);
        }
    }
    for stale in old { shield_off(stale); }
    SHIELDS.with(|slot| { slot.replace(current); });
}

#[cfg(all(test, target_os = "macos"))]
#[link(name = "QuartzCore", kind = "framework")]
extern "C" {}

#[cfg(any(target_os = "ios", all(test, target_os = "macos")))]
struct Attachment {
    layer: Retained<AnyObject>,
    home: Retained<AnyObject>,
    index: usize,
}

#[cfg(any(target_os = "ios", all(test, target_os = "macos")))]
impl Attachment {
    fn save(layer: Retained<AnyObject>) -> Option<Self> {
        // SAFETY: the live layer owns a position in its parent's sublayers on this thread.
        unsafe {
            let home: Option<Retained<AnyObject>> = msg_send![&*layer, superlayer];
            let home = home?;
            let siblings: *mut AnyObject = msg_send![&*home, sublayers];
            if siblings.is_null() { return None; }
            let index: usize = msg_send![siblings, indexOfObjectIdenticalTo: &*layer];
            let count: usize = msg_send![siblings, count];
            (index < count).then_some(Self { layer, home, index })
        }
    }

    fn valid(&self, field: &AnyObject) -> bool {
        // SAFETY: retained layers and the field are live on this thread.
        unsafe {
            let home: *mut AnyObject = msg_send![field, superlayer];
            attached(std::ptr::eq(home, &*self.home), has_ancestor_layer(&self.layer, field))
        }
    }

    fn restore(&self, field: &AnyObject) {
        // SAFETY: the original parent stays retained even if UIKit removes the
        // field. A window already moved elsewhere belongs to its new parent.
        unsafe {
            let parent: *mut AnyObject = msg_send![&*self.layer, superlayer];
            if !parent.is_null() && !has_ancestor_layer(&self.layer, field) { return; }
            let home: *mut AnyObject = msg_send![field, superlayer];
            if std::ptr::eq(home, &*self.home) {
                let _: () = msg_send![&*self.home, insertSublayer: &*self.layer, below: field];
            } else {
                let siblings: *mut AnyObject = msg_send![&*self.home, sublayers];
                let count: usize = if siblings.is_null() { 0 } else { msg_send![siblings, count] };
                let index = u32::try_from(self.index.min(count)).unwrap_or(u32::MAX);
                let _: () = msg_send![&*self.home, insertSublayer: &*self.layer, atIndex: index];
            }
        }
    }
}

#[cfg(target_os = "ios")]
fn shield_on(window: &AnyObject, old: &mut Vec<Shield>) -> Option<Shield> {
    // SAFETY: UIKit owns the window and its layer throughout this main-thread refresh.
    unsafe {
        let bounds: NSRect = msg_send![window, bounds];
        let layer: *mut AnyObject = msg_send![window, layer];
        if let Some(i) = old.iter().position(|s| std::ptr::eq(Retained::as_ptr(&s.attachment.layer), layer)) {
            let existing = old.swap_remove(i);
            let _: () = msg_send![&*existing.field, setFrame: bounds];
            let field: &AnyObject = msg_send![&*existing.field, layer];
            if existing.attachment.valid(field) { return Some(existing); }
            shield_off(existing);
        }
        let class = AnyClass::get(c"UITextField")?;
        let attachment = Attachment::save(Retained::retain(layer)?)?;
        let field: Retained<AnyObject> = msg_send![class, new];
        let _: () = msg_send![&*field, setFrame: bounds];
        let _: () = msg_send![&*field, setUserInteractionEnabled: Bool::NO];
        let _: () = msg_send![&*field, setSecureTextEntry: Bool::YES];
        if let Some(black) = black() {
            let _: () = msg_send![&*field, setBackgroundColor: &*black];
        }
        let field_layer: &AnyObject = msg_send![&*field, layer];
        let _: () = msg_send![&*attachment.home, insertSublayer: field_layer, above: layer];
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
            return None;
        }
        let _: () = msg_send![canvas, addSublayer: layer];
        let valid = attachment.valid(field_layer);
        let shield = Shield { attachment, field };
        if valid { return Some(shield); }
        shield_off(shield);
        None
    }
}

#[cfg(any(target_os = "ios", all(test, target_os = "macos")))]
/// True when `ancestor` appears in `layer`'s superlayer chain (bounded so a
/// corrupted cycle can never loop forever).
unsafe fn has_ancestor_layer(layer: &AnyObject, ancestor: &AnyObject) -> bool {
    let mut cursor: *mut AnyObject = msg_send![layer, superlayer];
    for _ in 0..8 {
        if cursor.is_null() {
            return false;
        }
        if std::ptr::eq(cursor, ancestor) {
            return true;
        }
        cursor = msg_send![cursor, superlayer];
    }
    false
}

#[cfg(target_os = "ios")]
fn shield_off(shield: Shield) {
    // SAFETY: restore only our own layer before UIKit tears down the secure canvas.
    unsafe {
        let field: &AnyObject = msg_send![&*shield.field, layer];
        shield.attachment.restore(field);
        let _: () = msg_send![&*shield.field, setSecureTextEntry: Bool::NO];
        let _: () = msg_send![field, removeFromSuperlayer];
    }
}

#[cfg(target_os = "ios")]
/// True while the screen is recorded, mirrored or sent over AirPlay.
/// `isCaptured` is marked for a future deprecation in favour of the scene trait
/// `sceneCaptureState`. It still answers on every iOS this app supports, and it
/// pairs with a plain notification, where the trait needs a trait observer.
fn screen_captured(window: &AnyObject) -> bool {
    // SAFETY: the live UIWindow owns the screen for this main-thread query.
    unsafe {
        let screen: *mut AnyObject = msg_send![window, screen];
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
    // SAFETY: NSNotificationCenter.defaultCenter is a public Foundation class method.
    unsafe { Some(msg_send![class, defaultCenter]) }
}

#[cfg(target_os = "ios")]
/// The queue argument is null on purpose: UIKit posts both notifications on the
/// main thread, so the block already runs where UIKit requires it, and asking
/// for the main queue would defer the work to a later run loop turn, which this
/// cannot be. The returned observer token is deliberately leaked: dropping it
/// would unregister the observer, which we never want.
fn add_observer(centre: &Retained<AnyObject>, name: &str, action: fn(Option<*mut AnyObject>)) {
    let name = NSString::from_str(name);
    let block = RcBlock::new(move |note: *mut AnyObject| {
        // SAFETY: the notification retains its sender for this synchronous callback.
        let sender: *mut AnyObject = unsafe { msg_send![note, object] };
        action((!sender.is_null()).then_some(sender));
    });
    // SAFETY: centre is a live NSNotificationCenter; token and block are deliberately leaked so the observer lives for process lifetime.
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
fn cover(window: &AnyObject) {
    let Some(class) = AnyClass::get(c"UIView") else {
        return;
    };
    // SAFETY: Runs on the main thread; window is a live UIWindow and UIView new/setters/addSubview are public UIKit APIs.
    unsafe {
        // Already covered: two notifications can both fire before the app comes
        // back, and a second view over the first would never be removed.
        let existing: *mut AnyObject = msg_send![window, viewWithTag: COVER_TAG];
        if !existing.is_null() {
            return;
        }
        // `new` then `setFrame:`, not `alloc` + `initWithFrame:`: objc2 models
        // the allocated-but-uninitialised state as its own type, which an
        // `AnyObject` binding cannot hold. `print.rs` builds its webview the
        // same way, for the same reason.
        let bounds: NSRect = msg_send![window, bounds];
        let view: Retained<AnyObject> = msg_send![class, new];
        let _: () = msg_send![&*view, setFrame: bounds];
        let _: () = msg_send![&*view, setTag: COVER_TAG];
        let _: () = msg_send![&*view, setAutoresizingMask: FLEXIBLE_SIZE];
        if let Some(black) = black() {
            let _: () = msg_send![&*view, setBackgroundColor: &*black];
        }
        let _: () = msg_send![window, addSubview: &*view];
    }
}

#[cfg(target_os = "ios")]
fn uncover(window: &AnyObject) {
    // SAFETY: the view belongs to this window on the main thread and the tag is app-specific.
    unsafe {
        for _ in 0..8 {
            let existing: *mut AnyObject = msg_send![window, viewWithTag: COVER_TAG];
            if existing.is_null() { break; }
            let _: () = msg_send![existing, removeFromSuperview];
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
    // SAFETY: UIColor.blackColor is a public UIKit class method returning a valid UIColor.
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
        // SAFETY: ptr is a non-null UIWindow pointer enumerated from UIKit on the main thread; Retained::retain increments its refcount.
        if let Some(retained) = unsafe { Retained::retain(ptr) } {
            seen.push(ptr as *const AnyObject);
            out.push(retained);
        }
    };
    // SAFETY: Runs on the main thread; UIApplication connectedScenes, keyWindow, and windows are public UIKit APIs with null checks.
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

/// Nothing to watch anywhere else: Android sets a window property of its own
/// from MainActivity.kt, and no desktop leaves a stored picture behind.
#[cfg(not(target_os = "ios"))]
pub fn observe() {}

#[cfg(all(test, desktop))]
mod tests {
    use super::{set_main_block, take_pending_block};
    use std::sync::Mutex;

    #[test]
    fn each_scene_keeps_its_own_cover_and_rechecks_its_field() {
        use super::SceneEvent::*;
        let mut inactive = Vec::new();
        Inactive(Some(1)).update(&mut inactive);
        assert_eq!(Refresh.away(&inactive, Some(1), 0), Some(true));
        assert_eq!(Refresh.away(&inactive, Some(2), 0), Some(false));
        Active(Some(2)).update(&mut inactive);
        assert_eq!(Active(Some(2)).away(&inactive, Some(1), 0), Some(true));
        assert_eq!(Refresh.away(&inactive, Some(2), 2), Some(true));
        Active(Some(1)).update(&mut inactive);
        assert_eq!(Active(Some(1)).away(&inactive, Some(1), 1), Some(false));
        Inactive(Some(2)).update(&mut inactive);
        Disconnect(2).update(&mut inactive);
        assert_eq!(Disconnect(2).away(&inactive, Some(2), 0), None);
        assert_eq!(Refresh.away(&inactive, Some(2), 0), Some(false));
        Inactive(None).update(&mut inactive);
        assert_eq!(Refresh.away(&inactive, None, 0), Some(true));
        assert_eq!(Refresh.away(&inactive, Some(2), 0), Some(false));
        assert!(super::needs_cover(true, true, false, true));
        assert!(!super::needs_cover(true, false, false, true));
        assert!(!super::needs_cover(false, true, false, false));
        assert!(super::needs_cover(false, false, true, false));
        assert!(!super::needs_cover(true, false, true, true));
        assert!(super::attached(true, true));
        assert!(!super::attached(false, true));
        assert!(!super::attached(true, false));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_detached_field_restores_the_window_before_reconnect_and_disable() {
        use super::*;
        objc2::rc::autoreleasepool(|_| {
            let class = AnyClass::get(c"CALayer").unwrap();
            // SAFETY: isolated Core Animation layers, with no view or screen.
            unsafe {
                let make = || -> Retained<AnyObject> { msg_send![class, new] };
                let (home, before, window, after) = (make(), make(), make(), make());
                for layer in [&before, &window, &after] {
                    let _: () = msg_send![&*home, addSublayer: &**layer];
                }
                let other = make();
                for step in ["detach", "disable", "orphan", "reparent"] {
                    let field = make();
                    let canvas = make();
                    let _: () = msg_send![&*field, addSublayer: &*canvas];
                    let attachment = Attachment::save(window.clone()).unwrap();
                    let _: () = msg_send![&*home, insertSublayer: &*field, above: &*window];
                    let _: () = msg_send![&*canvas, addSublayer: &*window];
                    assert!(attachment.valid(&field));
                    if step == "detach" {
                        let _: () = msg_send![&*field, removeFromSuperlayer];
                        assert!(!attachment.valid(&field));
                    } else if step == "orphan" {
                        let _: () = msg_send![&*window, removeFromSuperlayer];
                        assert!(!attachment.valid(&field));
                    } else if step == "reparent" {
                        let _: () = msg_send![&*other, addSublayer: &*window];
                        assert!(!attachment.valid(&field));
                    }
                    attachment.restore(&field);
                    let _: () = msg_send![&*field, removeFromSuperlayer];
                    let parent: *mut AnyObject = msg_send![&*window, superlayer];
                    if step == "reparent" {
                        assert!(std::ptr::eq(parent, &*other));
                    } else {
                        assert!(std::ptr::eq(parent, &*home));
                        let siblings: *mut AnyObject = msg_send![&*home, sublayers];
                        let index: usize = msg_send![siblings, indexOfObjectIdenticalTo: &*window];
                        assert_eq!(index, 1);
                    }
                }
            }
        });
    }

    #[test]
    fn native_prompt_follows_the_capture_switch() {
        let mut actions = vec![];
        for enabled in [false, true] {
            super::protect_prompt_if(enabled, || actions.push(enabled));
        }
        assert_eq!(actions, [true]);
    }

    #[test]
    fn visible_update_clears_stale_pending_block() {
        let pending = Mutex::new(None);
        // Stashed while main is hidden (e.g. minimized or hidden to tray).
        assert_eq!(set_main_block(&pending, false, true), None);
        // Main returns via the OS and the user turns capture block off.
        assert_eq!(set_main_block(&pending, true, false), Some(false));
        // A later tray reveal flush must not replay the stale `true`.
        assert_eq!(take_pending_block(&pending), None);
    }

    #[test]
    fn hidden_updates_coalesce_and_flush_once() {
        let pending = Mutex::new(None);
        assert_eq!(set_main_block(&pending, false, true), None);
        assert_eq!(set_main_block(&pending, false, false), None);
        assert_eq!(take_pending_block(&pending), Some(false));
        assert_eq!(take_pending_block(&pending), None);
    }

    #[test]
    fn visible_update_applies_immediately_without_pending_state() {
        let pending = Mutex::new(None);
        assert_eq!(set_main_block(&pending, true, true), Some(true));
        assert_eq!(take_pending_block(&pending), None);
    }
}
