//! Cross-platform biometric gate, hardware-bound biometric key, and device-key Tauri commands.

/// Whether this PC offers Windows no TPM, so Windows Hello keeps the key of
/// biometric unlock in software. No prompt. False on every other desktop.
#[cfg(desktop)]
#[tauri::command]
pub async fn biometric_tpm_missing() -> bool {
    #[cfg(target_os = "windows")]
    {
        tauri::async_runtime::spawn_blocking(crate::biometric::tpm_missing).await.unwrap_or(false)
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

/// Whether this device can gate on the OS biometric (Touch ID, Face ID, Hello,
/// or an Android fingerprint or face).
///
/// The webview's own check is useless in a native build: embedded webviews expose
/// no WebAuthn platform authenticator, so `isUserVerifyingPlatformAuthenticator-
/// Available()` resolves false even on a Mac with Touch ID, which is why
/// Security > Biometric Lock claimed "not available on this device". False where
/// the OS has no gate to offer (Linux); the frontend then falls back to the
/// WebAuthn check. Async so the OS round trip never stalls the main thread
/// (a sync command would run there); it touches no UI.
#[tauri::command(async)]
pub fn biometric_available(app: tauri::AppHandle) -> bool {
    #[cfg(native_biometric)]
    {
        crate::biometric::available(&app)
    }
    #[cfg(not(native_biometric))]
    {
        let _ = app;
        false
    }
}

/// Presents the OS biometric prompt and resolves true only if it succeeded.
///
/// `Ok(false)` is every flavour of "no" (cancelled, wrong finger, fell back,
/// system interrupt) - the caller just keeps the app locked and offers PIN or
/// phrase. `Err` means no prompt could be shown at all. The wait always happens
/// on a blocking task; each platform backend then does its own thread hop, since
/// LAContext wants the main thread and Hello must not have it.
///
/// Both strings are rendered by the OS, so the frontend sends them translated:
/// the reason for the prompt, and the label for the cancel button that Android
/// draws itself.
#[tauri::command]
pub async fn biometric_authenticate(
    app: tauri::AppHandle,
    reason: String,
    cancel_label: String,
) -> Result<bool, String> {
    #[cfg(native_biometric)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let _dialog = crate::gate::dialog();
            crate::biometric::authenticate(&app, reason, cancel_label)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(native_biometric))]
    {
        let _ = (app, reason, cancel_label);
        Err("Native biometric authentication is not available on this platform.".to_owned())
    }
}

/// The bound biometric key: what `biometric_key_create`
/// hands the web side. `handle` is all it stores; `secret` (hex) is what it
/// derives the wrap key from, and it is never stored.
#[derive(serde::Serialize)]
pub struct BiometricKey {
    handle: String,
    secret: String,
}

/// Makes a fresh key in the device's secure hardware (Secure Enclave, Android
/// Keystore, Windows Hello), seals a secret to it, and opens it once behind
/// the biometric prompt. Errors are the plain codes `unsupported` (said before
/// any prompt: this device cannot bind now, and the web side enrolls nothing,
/// #842), `cancelled` and `failed`. A caller gets nothing it could not get by
/// passing the prompt itself, and every call makes a new key under a new name,
/// so no call can replace or open an existing enrollment.
#[tauri::command]
pub async fn biometric_key_create(
    app: tauri::AppHandle,
    reason: String,
    cancel_label: String,
) -> Result<BiometricKey, String> {
    #[cfg(native_biometric)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let _dialog = crate::gate::dialog();
            crate::biometric::key_create(&app, reason, cancel_label)
                .map(|(handle, secret)| BiometricKey { handle, secret })
                .map_err(|failure| failure.code().to_owned())
        })
        .await
        .map_err(|_| "failed".to_owned())?
    }
    #[cfg(not(native_biometric))]
    {
        let _ = (app, reason, cancel_label);
        Err("unsupported".to_owned())
    }
}

/// Opens the secret of a key `biometric_key_create` made, behind the biometric
/// prompt. Errors: `cancelled`, `gone` (the OS destroyed the key: the device
/// passcode removed, the key invalidated; it never comes back), `unenrolled`
/// (no biometric enrolled now; the key may open again once one is) and
/// `failed`. Without a passed biometric check the hardware releases nothing,
/// whatever handle a caller sends.
#[tauri::command]
pub async fn biometric_key_open(
    app: tauri::AppHandle,
    handle: String,
    reason: String,
    cancel_label: String,
) -> Result<String, String> {
    #[cfg(native_biometric)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let _dialog = crate::gate::dialog();
            crate::biometric::key_open(&app, handle, reason, cancel_label)
                .map_err(|failure| failure.code().to_owned())
        })
        .await
        .map_err(|_| "failed".to_owned())?
    }
    #[cfg(not(native_biometric))]
    {
        let _ = (app, handle, reason, cancel_label);
        Err("unsupported".to_owned())
    }
}

/// The device key: a key the OS keeps outside the app's own storage (Secure
/// Enclave, Android Keystore, DPAPI), opened with no prompt. The web side
/// wraps the stored phrase under a key it derives from `secret` while the app
/// lock is off, and stores only `handle`, so a copy of the app's storage holds
/// only ciphertext. On Linux the store is the Secret Service
/// (`device_key_linux.rs`). Errors: `unsupported` (no such store here; the web
/// side keeps its own key) and `failed`. Every call seals a fresh
/// secret, so no call replaces or opens an existing one.
#[tauri::command]
pub async fn device_key_create(app: tauri::AppHandle) -> Result<BiometricKey, String> {
    #[cfg(native_biometric)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            crate::biometric::device_create(&app)
                .map(|(handle, secret)| BiometricKey { handle, secret })
                .map_err(|failure| failure.code().to_owned())
        })
        .await
        .map_err(|_| "failed".to_owned())?
    }
    #[cfg(target_os = "linux")]
    {
        let _ = app;
        tauri::async_runtime::spawn_blocking(|| {
            crate::device_key_linux::create()
                .map(|(handle, secret)| BiometricKey { handle, secret })
                .map_err(str::to_owned)
        })
        .await
        .map_err(|_| "failed".to_owned())?
    }
    #[cfg(not(any(native_biometric, target_os = "linux")))]
    {
        let _ = app;
        Err("unsupported".to_owned())
    }
}

/// Opens the secret of a handle `device_key_create` made. No prompt, except
/// the system's unlock dialog for a locked Linux keyring when `interactive`
/// (the boot); that dialog dismissed or left unanswered is `cancelled`.
#[tauri::command]
pub async fn device_key_open(app: tauri::AppHandle, handle: String, interactive: Option<bool>) -> Result<String, String> {
    // Only the Linux keyring has a dialog to allow or forbid.
    #[cfg(native_biometric)]
    let _ = &interactive;
    #[cfg(native_biometric)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            crate::biometric::device_open(&app, handle).map_err(|failure| failure.code().to_owned())
        })
        .await
        .map_err(|_| "failed".to_owned())?
    }
    #[cfg(target_os = "linux")]
    {
        let _ = app;
        let interactive = interactive.unwrap_or(false);
        tauri::async_runtime::spawn_blocking(move || {
            crate::device_key_linux::open(&handle, interactive).map_err(str::to_owned)
        })
        .await
        .map_err(|_| "failed".to_owned())?
    }
    #[cfg(not(any(native_biometric, target_os = "linux")))]
    {
        let _ = (app, handle, interactive);
        Err("unsupported".to_owned())
    }
}

/// Deletes the hardware key of a handle the web side no longer stores. On
/// Apple the key lives only in the handle, so there is nothing to delete; on
/// Android and Windows only a key this app made under its own prefix can be
/// named. Never fails: an orphan key opens nothing.
#[tauri::command]
pub async fn biometric_key_delete(app: tauri::AppHandle, handle: String) {
    #[cfg(native_biometric)]
    {
        let _ = tauri::async_runtime::spawn_blocking(move || crate::biometric::key_delete(&app, handle)).await;
    }
    #[cfg(not(native_biometric))]
    {
        let _ = (app, handle);
    }
}
