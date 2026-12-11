//! Native biometric gate for the platforms whose OS actually exposes one:
//! Touch ID / Face ID via LocalAuthentication on macOS + iOS, Windows Hello via
//! UserConsentVerifier on Windows, BiometricPrompt via androidx.biometric on
//! Android.
//!
//! Why this exists at all: the app renders in an embedded webview (WKWebView,
//! WebView2), and those expose no WebAuthn platform authenticator, so
//! `isUserVerifyingPlatformAuthenticatorAvailable()` resolves to false and the
//! web biometric path is dead in every native build. Security > Biometric Lock
//! claimed "not available on this device" on hardware that very much has it.
//!
//! Two levels. Where the device can bind, the wrap key comes from a key held in
//! its secure hardware (the bound key, below). Where it cannot, biometrics are a
//! *presence gate*, not a key source: the phrase stays wrapped with a random
//! AES-GCM key held in the webview's localStorage (packages/web/src/biometric.ts),
//! and `authenticate` only decides whether that unwrap may proceed.
//!
//! build.rs sets the `native_biometric` cfg for exactly the targets below, so
//! lib.rs never repeats the target list and Linux keeps reporting "unavailable"
//! through the same commands. Each backend implements the same two functions,
//! and owns its own threading etiquette because the platforms want opposite
//! things (LAContext needs the main thread, Hello must not block it):
//!
//!   available(&AppHandle) -> bool                                     cheap, no UI
//!   authenticate(&AppHandle, String, String) -> Result<bool, String>  blocking
//!
//! Both strings are translated by the caller, because the OS renders them: the
//! reason for the prompt, then the label for its cancel button. Only Android
//! draws that button itself and so is the only backend that reads the second
//! string; macOS, iOS and Windows get one from the system, in the system's own
//! language.
//!
//! `authenticate` is always called from a blocking task, never the main thread.
//! `Ok(false)` is every flavour of "no" a user or the OS can produce (cancelled,
//! wrong finger, fell back, system interrupt); the caller only has to keep the
//! app locked. `Err` means no prompt could be shown at all.

#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "android")]
pub use android::{authenticate, available, device_create, device_open, key_create, key_delete, key_open};
/// The own storage device key (src/own_storage/store.rs).
#[cfg(target_os = "android")]
pub use android::{own_storage_create, own_storage_open};
#[cfg(any(target_os = "macos", target_os = "ios"))]
mod apple;
#[cfg(any(target_os = "macos", target_os = "ios"))]
mod apple_key;
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub use apple::{authenticate, available};
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub use apple_key::{device_create, device_open, key_create, key_delete, key_open, own_storage_create, own_storage_open};
#[cfg(target_os = "windows")]
mod windows_hello;
#[cfg(target_os = "windows")]
pub use windows_hello::{
    authenticate, available, device_create, device_open, key_create, key_delete, key_open, tpm_missing,
};
/// The own storage device key (src/own_storage/store.rs).
#[cfg(target_os = "windows")]
pub use windows_hello::{create_for as device_create_for, open_for as device_open_for, OWN_STORAGE as OWN_STORAGE_KEY};
#[cfg(all(test, target_os = "windows"))]
pub use windows_hello::DEVICE_WRAP as DEVICE_WRAP_KEY;

// The device key: a key the OS keeps out of the app's own storage, opened
// with no prompt, that wraps the stored phrase while the app lock is off.
// Each backend implements:
//
//   device_create(&AppHandle) -> Result<(handle, secret), KeyFailure>
//   device_open(&AppHandle, handle) -> Result<secret, KeyFailure>
//
// The same handle and secret shape as the bound key below: the web side
// stores the handle in the envelope and derives the wrap key from the
// secret. `create` answers Unsupported where the device has no such store,
// and the web side keeps its own key.

// ---------------------------------------------------------------------------
// The bound key. The presence gate above only decides whether
// the web side may read a wrap key it stores itself; these three functions
// keep the key in the device's secure hardware instead, so a copy of the app's
// storage holds only ciphertext. Each backend implements:
//
//   key_create(&AppHandle, reason, cancel) -> Result<(handle, secret), KeyFailure>
//   key_open(&AppHandle, handle, reason, cancel) -> Result<secret, KeyFailure>
//   key_delete(&AppHandle, handle)
//
// `create` makes a fresh hardware key, seals a secret to it and opens it once
// behind the biometric prompt (the person's consent and the proof that the key
// opens). `handle` is opaque to the web side and is all it stores; the secret
// never touches storage: the web side derives the wrap key from it and drops
// it. `create` answers Unsupported before any prompt where the device cannot
// bind, and the web side then enrolls nothing (#842). `open` answers Gone only
// when the OS has destroyed the key for good, which the lock screen turns into
// "set up again" while the PIN and the phrase stay.
// ---------------------------------------------------------------------------

/// Why a key operation gave no secret. The string is what the web side reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyFailure {
    /// This device cannot hold a bound key; said before any prompt.
    Unsupported,
    /// The person or the system cancelled the prompt, or biometrics are locked out.
    Cancelled,
    /// The OS destroyed the key (the device passcode removed, the key invalidated).
    Gone,
    /// No biometric is enrolled now: the key cannot open, but may again once
    /// one is. Windows Hello has no such state: its PIN always opens the key.
    #[cfg_attr(target_os = "windows", allow(dead_code))]
    Unenrolled,
    /// Anything else.
    Failed,
}

impl KeyFailure {
    pub fn code(self) -> &'static str {
        match self {
            KeyFailure::Unsupported => "unsupported",
            KeyFailure::Cancelled => "cancelled",
            KeyFailure::Gone => "gone",
            KeyFailure::Unenrolled => "unenrolled",
            KeyFailure::Failed => "failed",
        }
    }
}

/// Lower-case hex, the form every secret crosses to the web side in.
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "windows"))]
fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(any(target_os = "macos", target_os = "ios", target_os = "windows"))]
fn from_hex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(text.get(i..i + 2)?, 16).ok())
        .collect()
}
