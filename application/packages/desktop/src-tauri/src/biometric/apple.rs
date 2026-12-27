//! macOS + iOS: `LAContext`, bound with raw `msg_send!` rather than the
//! `objc2-local-authentication` bindings so that no new package enters
//! Cargo.lock - objc2, block2 and objc2-foundation are already in the tree via
//! tao/wry on Apple targets.

use block2::RcBlock;
use objc2::msg_send;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool};
use objc2_foundation::{NSError, NSString};
use std::sync::mpsc::Sender;
use std::time::Duration;

/// `LAPolicyDeviceOwnerAuthenticationWithBiometrics` - biometrics only, no
/// device-passcode fallback. The app's own PIN / recovery-phrase fallback
/// covers the "biometrics won't play" case, so offering the OS passcode here
/// would only weaken the gate (any passerby who knows it could pass).
/// Deliberately not `...WithBiometricsOrCompanion` (Apple Watch):
/// availability would flap with whether a watch happens to be nearby.
const LA_POLICY_BIOMETRICS: isize = 1;

/// `LocalAuthentication.framework` is linked in build.rs. Safe to call off the
/// main thread; only `evaluate` needs main-thread scheduling.
fn new_context() -> Option<Retained<AnyObject>> {
    let class = AnyClass::get(c"LAContext")?;
    // SAFETY: LAContext is a valid Objective-C class and new returns an owned +1 instance.
    Some(unsafe { msg_send![class, new] })
}

/// Usable biometrics right now? False on hardware without a sensor, with
/// nothing enrolled, when the user denied the app Face ID access, or while
/// biometry is locked out after too many failed attempts (the OS then wants a
/// passcode unlock first).
pub fn available(_app: &tauri::AppHandle) -> bool {
    objc2::rc::autoreleasepool(|_| {
        let Some(context) = new_context() else {
            return false;
        };
        // SAFETY: context is a valid LAContext and canEvaluatePolicy:error: matches Apple's LocalAuthentication signature.
        let can: Result<(), Retained<NSError>> =
            unsafe { msg_send![&*context, canEvaluatePolicy: LA_POLICY_BIOMETRICS, error: _] };
        can.is_ok()
    })
}

/// The cancel label is unused here: LocalAuthentication draws the button and
/// localizes it itself.
pub fn authenticate(
    app: &tauri::AppHandle,
    reason: String,
    _cancel_label: String,
) -> Result<bool, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || evaluate(&reason, tx))
        .map_err(|e| e.to_string())?;
    // Belt and braces: LocalAuthentication owns the prompt's lifetime, so a
    // reply that never arrives would otherwise park this thread forever.
    rx.recv_timeout(Duration::from_secs(180))
        .map_err(|_| "The biometric prompt closed unexpectedly.".to_owned())?
}

/// Presents the system biometric sheet and reports the outcome through `tx`.
/// MUST run on the main thread: the sheet attaches to the app's key window.
/// Returns as soon as the prompt is up; the reply block fires later, on an
/// arbitrary queue.
fn evaluate(reason: &str, tx: Sender<Result<bool, String>>) {
    let Some(context) = new_context() else {
        let _ = tx.send(Err("LocalAuthentication is unavailable.".to_owned()));
        return;
    };
    let reason = NSString::from_str(reason);

    // Take the pointer before the block swallows `context`: LAContext cancels a
    // pending evaluation when it is released, so the block has to own the only
    // strong reference and outlive the prompt. LocalAuthentication copies the
    // block and releases it after the reply, which frees the context with it.
    let context_ptr: *const AnyObject = &*context;
    let reply = RcBlock::new(move |success: Bool, _error: *mut NSError| {
        let _keep_context_alive = &context;
        let _ = tx.send(Ok(success.as_bool()));
    });

    // SAFETY: Runs on the main thread; context_ptr stays alive inside reply until LocalAuthentication invokes and releases the block.
    unsafe {
        let _: () = msg_send![
            context_ptr,
            evaluatePolicy: LA_POLICY_BIOMETRICS,
            localizedReason: &*reason,
            reply: &*reply,
        ];
    }
}
