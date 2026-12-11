//! Android: `BiometricPrompt` through `androidx.biometric`, reached with the
//! official Tauri biometric plugin. The other two backends call the OS from Rust;
//! this one cannot, because the API is Kotlin and the prompt has to attach to an
//! Activity, so the plugin ships the native half and this module only maps its
//! result onto the shared contract. The plugin's own commands are never granted
//! to the webview - nothing but these two functions reaches it.

use tauri_plugin_biometric::{AuthOptions, BiometricExt};

/// Usable biometrics right now? False on hardware without a sensor, with no
/// finger or face enrolled, while the sensor is locked out after too many
/// failed attempts, or when a pending security update has disabled it. The
/// question asks for the same class of biometric the prompt below requests,
/// so this answer cannot promise a prompt that then refuses to appear.
pub fn available(app: &tauri::AppHandle) -> bool {
    app.biometric()
        .status()
        .map(|status| status.is_available)
        .unwrap_or(false)
}

pub fn authenticate(
    app: &tauri::AppHandle,
    reason: String,
    cancel_label: String,
) -> Result<bool, String> {
    let options = AuthOptions {
        // The prompt puts its title in the one line the user actually reads,
        // and falls back to an untranslated English "Fingerprint
        // Authentication" when there is none - so the caller's translated
        // reason goes here, and the description below it stays empty rather
        // than repeating it.
        title: Some(reason),
        cancel_title: Some(cancel_label),
        // Biometrics only, the same policy as the Apple backend: the device
        // PIN or pattern is a weaker gate than the app's own, and the app
        // already offers its PIN and the recovery phrase when biometrics
        // will not play.
        allow_device_credential: false,
        ..Default::default()
    };
    // Every "no" arrives as a rejection - cancelled, wrong finger, locked
    // out, no prompt at all - with no way to tell a refusal from a fault.
    // The caller does the same thing for all of them, so they collapse into
    // one answer here and none of them is an Err.
    Ok(app.biometric().authenticate(String::new(), options).is_ok())
}

// The bound key: plugins/biometric-key (Kotlin) holds an RSA Keystore key
// that a strong biometric releases through a CryptoObject. The plugin
// rejects with the same codes KeyFailure carries.
use tauri_plugin_biometric_key::BiometricKeyExt;

fn failure(code: String) -> super::KeyFailure {
    match code.as_str() {
        "unsupported" => super::KeyFailure::Unsupported,
        "cancelled" => super::KeyFailure::Cancelled,
        "gone" => super::KeyFailure::Gone,
        "unenrolled" => super::KeyFailure::Unenrolled,
        _ => super::KeyFailure::Failed,
    }
}

pub fn key_create(
    app: &tauri::AppHandle,
    reason: String,
    cancel_label: String,
) -> Result<(String, String), super::KeyFailure> {
    app.biometric_key()
        .create(&reason, &cancel_label)
        .map(|created| (created.handle, created.secret))
        .map_err(failure)
}

pub fn key_open(
    app: &tauri::AppHandle,
    handle: String,
    reason: String,
    cancel_label: String,
) -> Result<String, super::KeyFailure> {
    app.biometric_key().open(&handle, &reason, &cancel_label).map_err(failure)
}

pub fn key_delete(app: &tauri::AppHandle, handle: String) {
    app.biometric_key().delete(&handle);
}

// The device key: a Keystore AES key that needs no user, in the same
// plugin (`deviceCreate`, `deviceOpen`).
pub fn device_create(app: &tauri::AppHandle) -> Result<(String, String), super::KeyFailure> {
    app.biometric_key()
        .device_create()
        .map(|created| (created.handle, created.secret))
        .map_err(failure)
}

pub fn device_open(app: &tauri::AppHandle, handle: String) -> Result<String, super::KeyFailure> {
    app.biometric_key().device_open(&handle).map_err(failure)
}

/// The own storage key: a Keystore key of its own (`pn-own-storage-1`,
/// `ko1.`), whose handles the device wrap never opens (src/own_storage/store.rs).
pub fn own_storage_create(app: &tauri::AppHandle) -> Result<(String, String), super::KeyFailure> {
    app.biometric_key().device_create_for("own-storage").map(|c| (c.handle, c.secret)).map_err(failure)
}

pub fn own_storage_open(app: &tauri::AppHandle, handle: &str) -> Result<String, super::KeyFailure> {
    app.biometric_key().device_open_for("own-storage", handle).map_err(failure)
}
