//! Windows: `UserConsentVerifier` (Windows Hello). Both crates are already in the
//! tree via tauri/tao, so this adds features, not packages.

use tauri::Manager;
use windows::core::{factory, HSTRING};
use windows::Security::Credentials::UI::{
    UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::System::WinRT::IUserConsentVerifierInterop;
use windows_future::IAsyncOperation;

/// `Available` means Hello is set up with enrolled biometrics. Every other
/// value (no sensor, not configured, disabled by policy, device busy) is a
/// no, and correctly leaves the toggle hidden.
pub fn available(_app: &tauri::AppHandle) -> bool {
    init_apartment();
    UserConsentVerifier::CheckAvailabilityAsync()
        .and_then(|op| op.join())
        .map(|availability| availability == UserConsentVerifierAvailability::Available)
        .unwrap_or(false)
}

/// The cancel label is unused here: Hello draws the button and localizes it
/// itself.
pub fn authenticate(
    app: &tauri::AppHandle,
    reason: String,
    _cancel_label: String,
) -> Result<bool, String> {
    let hwnd = app
        .get_webview_window("main")
        .ok_or_else(|| "No main window to attach the Windows Hello prompt to.".to_owned())?
        .hwnd()
        .map_err(|e| e.to_string())?;

    init_apartment();
    let interop = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()
        .map_err(|e| e.to_string())?;

    // A Win32 process MUST go through the interop: the plain
    // UserConsentVerifier::RequestVerificationAsync expects a CoreWindow and
    // fails outside a UWP app. The HWND is what parents the dialog, which is
    // also why this does not have to run on the UI thread - and must not,
    // since awaiting the operation blocks the calling thread.
    // SAFETY: hwnd is a valid owner window handle, interop is a live COM proxy, and the HSTRING outlives the call.
    let operation: IAsyncOperation<UserConsentVerificationResult> =
        unsafe { interop.RequestVerificationForWindowAsync(hwnd, &HSTRING::from(reason)) }
            .map_err(|e| e.to_string())?;

    let result = operation.join().map_err(|e| e.to_string())?;
    Ok(result == UserConsentVerificationResult::Verified)
}

// The bound key: a Windows Hello key credential (KeyCredentialManager)
// under a fresh name per enrollment. Hello gives a signing key, not a wrap
// key, so the secret is the RSA PKCS#1 v1.5 signature (deterministic) over a
// random 32-byte challenge the handle carries; the web side runs HKDF over
// it. Hello accepts its own PIN as well as a biometric, as the presence gate
// above does. Removing Windows Hello deletes every key credential, which
// `OpenAsync` reports as NotFound: Gone. Enrollment shows two prompts
// (create, then sign). The windows crate has no window-parented entry
// point for these calls (the `ForWindow` versions are Windows 11 24H2
// only), so the dialog is the system's own and can open behind other
// windows (#768); `in_front` brings it forward while the app has the focus.
use super::{from_hex, to_hex, KeyFailure};
use windows::Security::Credentials::{
    KeyCredential, KeyCredentialCreationOption, KeyCredentialManager, KeyCredentialStatus,
};
use windows::Security::Cryptography::CryptographicBuffer;
use windows::Storage::Streams::IBuffer;
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowW, GetForegroundWindow, GetWindowThreadProcessId, SetForegroundWindow,
};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

const NAME_PREFIX: &str = "PrivacyNotes-bio-";
/// The random part of a name: 16 bytes as lower-case hex.
const NAME_SUFFIX_CHARS: usize = 32;
const HANDLE_PREFIX: &str = "wh1.";
const CHALLENGE_BYTES: u32 = 32;
const MIN_SIGNATURE_BYTES: usize = 32;

fn random(count: u32) -> Result<Vec<u8>, KeyFailure> {
    use ring::rand::{SecureRandom, SystemRandom};
    let mut bytes = vec![0; count as usize];
    SystemRandom::new().fill(&mut bytes).map_err(|_| KeyFailure::Unsupported)?;
    Ok(bytes)
}

fn bytes_of(buffer: &IBuffer) -> Option<Vec<u8>> {
    let mut out = windows::core::Array::<u8>::new();
    CryptographicBuffer::CopyToByteArray(buffer, &mut out).ok()?;
    Some(out.to_vec())
}

fn status_failure(status: KeyCredentialStatus) -> KeyFailure {
    match status {
        KeyCredentialStatus::NotFound => KeyFailure::Gone,
        KeyCredentialStatus::UserCanceled | KeyCredentialStatus::SecurityDeviceLocked => {
            KeyFailure::Cancelled
        }
        _ => KeyFailure::Failed,
    }
}

fn sign(app: &tauri::AppHandle, credential: &KeyCredential, challenge: &[u8]) -> Result<Vec<u8>, KeyFailure> {
    let data = CryptographicBuffer::CreateFromByteArray(challenge).map_err(|_| KeyFailure::Failed)?;
    let result = in_front(app, || credential.RequestSignAsync(&data).and_then(|op| op.join()))
        .map_err(|_| KeyFailure::Failed)?;
    let status = result.Status().map_err(|_| KeyFailure::Failed)?;
    if status != KeyCredentialStatus::Success {
        return Err(status_failure(status));
    }
    let signature = result.Result().ok().and_then(|b| bytes_of(&b)).ok_or(KeyFailure::Failed)?;
    if signature.len() < MIN_SIGNATURE_BYTES {
        return Err(KeyFailure::Failed);
    }
    Ok(signature)
}

/// The class of the Windows Hello dialog's window, from Chromium's
/// workaround for the same bug (`crypto/user_verifying_key_win.cc`).
const HELLO_DIALOG_CLASS: PCWSTR = w!("Credential Dialog Xaml Host");
const DIALOG_POLL: Duration = Duration::from_millis(100);

/// Runs a key credential call while a second thread waits for its dialog
/// and brings it to the front once, at a moment when a window of this app
/// is the foreground window. Windows refuses the move while another app
/// has the focus, so then the dialog comes forward when the user returns
/// to the app. Windows also refuses it from a thread that does not own the
/// focused window, so the move itself runs on the main (UI) thread. The
/// waiting thread stops when the call returns.
fn in_front<T>(app: &tauri::AppHandle, call: impl FnOnce() -> T) -> T {
    let done = Arc::new(AtomicBool::new(false));
    let watcher = {
        let done = Arc::clone(&done);
        let app = app.clone();
        std::thread::spawn(move || {
            let own = std::process::id();
            while !done.load(Ordering::Relaxed) {
                // SAFETY: HELLO_DIALOG_CLASS is a NUL-terminated static wide string and null window name is documented.
                if let Ok(dialog) = unsafe { FindWindowW(HELLO_DIALOG_CLASS, PCWSTR::null()) } {
                    // SAFETY: GetForegroundWindow takes no pointers and is safe to call from any thread.
                    let front = unsafe { GetForegroundWindow() };
                    if front == dialog {
                        return;
                    }
                    let mut owner = 0u32;
                    // SAFETY: owner is a valid stack u32 out-pointer; GetWindowThreadProcessId handles any HWND safely.
                    unsafe { GetWindowThreadProcessId(front, Some(&mut owner)) };
                    if owner == own {
                        // HWND is not Send; the raw value crosses the thread.
                        let raw = dialog.0 as isize;
                        // SAFETY: Runs on the UI thread; SetForegroundWindow validates the HWND and fails harmlessly if stale.
                        let _ = app.run_on_main_thread(move || unsafe {
                            let _ = SetForegroundWindow(HWND(raw as *mut _));
                        });
                    }
                }
                std::thread::sleep(DIALOG_POLL);
            }
        })
    };
    let result = call();
    done.store(true, Ordering::Relaxed);
    let _ = watcher.join();
    result
}

/// Only a name this app made can be deleted.
fn delete_name(name: &str) {
    if name.starts_with(NAME_PREFIX) {
        let _ = KeyCredentialManager::DeleteAsync(&HSTRING::from(name)).and_then(|op| op.join());
    }
}

/// `wh1.<name>.<hex challenge>`; a name this code did not make, or a
/// short challenge, is no handle.
fn parse_handle(handle: &str) -> Option<(String, Vec<u8>)> {
    let (name, challenge) = handle.strip_prefix(HANDLE_PREFIX)?.rsplit_once('.')?;
    let suffix = name.strip_prefix(NAME_PREFIX)?;
    if suffix.len() != NAME_SUFFIX_CHARS || !suffix.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return None;
    }
    let challenge = from_hex(challenge)?;
    (challenge.len() == CHALLENGE_BYTES as usize).then(|| (name.to_owned(), challenge))
}

pub fn key_create(
    app: &tauri::AppHandle,
    _reason: String,
    _cancel_label: String,
) -> Result<(String, String), KeyFailure> {
    init_apartment();
    let supported = KeyCredentialManager::IsSupportedAsync()
        .and_then(|op| op.join())
        .unwrap_or(false);
    if !supported {
        return Err(KeyFailure::Unsupported);
    }
    let name = format!("{NAME_PREFIX}{}", to_hex(&random(16)?));
    let challenge = random(CHALLENGE_BYTES)?;
    let created = in_front(app, || {
        KeyCredentialManager::RequestCreateAsync(
            &HSTRING::from(&name),
            KeyCredentialCreationOption::FailIfExists,
        )
        .and_then(|op| op.join())
    })
    .map_err(|_| KeyFailure::Failed)?;
    let status = created.Status().map_err(|_| KeyFailure::Failed)?;
    if status != KeyCredentialStatus::Success {
        return Err(match status {
            KeyCredentialStatus::UserCanceled | KeyCredentialStatus::SecurityDeviceLocked => {
                KeyFailure::Cancelled
            }
            _ => KeyFailure::Failed,
        });
    }
    let credential = created.Credential().map_err(|_| KeyFailure::Failed)?;
    match sign(app, &credential, &challenge) {
        Ok(signature) => Ok((
            format!("{HANDLE_PREFIX}{name}.{}", to_hex(&challenge)),
            to_hex(&signature),
        )),
        Err(failure) => {
            delete_name(&name);
            Err(if failure == KeyFailure::Cancelled {
                KeyFailure::Cancelled
            } else {
                KeyFailure::Failed
            })
        }
    }
}

pub fn key_open(
    app: &tauri::AppHandle,
    handle: String,
    _reason: String,
    _cancel_label: String,
) -> Result<String, KeyFailure> {
    let (name, challenge) = parse_handle(&handle).ok_or(KeyFailure::Failed)?;
    init_apartment();
    let opened = KeyCredentialManager::OpenAsync(&HSTRING::from(&name))
        .and_then(|op| op.join())
        .map_err(|_| KeyFailure::Failed)?;
    let status = opened.Status().map_err(|_| KeyFailure::Failed)?;
    if status != KeyCredentialStatus::Success {
        return Err(status_failure(status));
    }
    let credential = opened.Credential().map_err(|_| KeyFailure::Failed)?;
    sign(app, &credential, &challenge).map(|signature| to_hex(&signature))
}

pub fn key_delete(_app: &tauri::AppHandle, handle: String) {
    if let Some((name, _)) = parse_handle(&handle) {
        init_apartment();
        delete_name(&name);
    }
}

// The device key. First the PC's TPM: one RSA-2048 key per Windows
// account under a fixed name in the Microsoft Platform Crypto Provider,
// whose private half never leaves the chip, seals a random 32-byte secret
// with RSA-OAEP (SHA-256). A copy of the disk or of the profile opens
// nothing on another PC, even with the Windows password. A PC without a
// usable TPM gets DPAPI in user scope instead, which ties the secret to
// the Windows account: a copy opens nothing on another machine or under
// another account, unless it comes with that account's password. No
// prompt either way (NCRYPT_SILENT_FLAG, CRYPTPROTECT_UI_FORBIDDEN). Code
// that runs as this user can use both, as it can use the app itself. A
// cleared TPM loses the key: the open answers `failed`, and the app asks
// for the phrase once.
use windows::Win32::Foundation::{LocalFree, HLOCAL, NTE_BAD_KEYSET, NTE_EXISTS, TBS_E_TPM_NOT_FOUND};
use windows::Win32::System::TpmBaseServices::{Tbsi_GetDeviceInfo, TPM_DEVICE_INFO};
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, NCryptCreatePersistedKey, NCryptDecrypt, NCryptDeleteKey,
    NCryptEncrypt, NCryptFinalizeKey, NCryptFreeObject, NCryptOpenKey, NCryptOpenStorageProvider,
    NCryptSetProperty, BCRYPT_OAEP_PADDING_INFO, BCRYPT_RSA_ALGORITHM, BCRYPT_SHA256_ALGORITHM, CERT_KEY_SPEC,
    CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB, MS_PLATFORM_CRYPTO_PROVIDER, NCRYPT_FLAGS, NCRYPT_HANDLE,
    NCRYPT_KEY_HANDLE, NCRYPT_LENGTH_PROPERTY, NCRYPT_PAD_OAEP_FLAG, NCRYPT_PROV_HANDLE, NCRYPT_SILENT_FLAG,
};

const TPM_KEY_BITS: u32 = 2048;
const DEVICE_SECRET_BYTES: usize = 32;

/// What a device key is for. Each purpose has its own TPM key, its own
/// DPAPI entropy and its own handle prefixes, so a handle of one purpose
/// never opens through another: `device_open`, which `device_key_open`
/// calls, reads only the device wrap's prefixes, and the own storage key
/// is never one its TPM key or entropy opens.
pub struct Purpose {
    /// One key per Windows account (NCrypt keys are per user without
    /// NCRYPT_MACHINE_KEY_FLAG); every handle seals its own secret with it.
    tpm_key_name: PCWSTR,
    tpm_prefix: &'static str,
    dpapi_prefix: &'static str,
    /// DPAPI's optional entropy: another program that unseals the blob
    /// must also pass it.
    entropy: &'static [u8],
}

/// The key that wraps the stored phrase while the app lock is off.
pub const DEVICE_WRAP: Purpose = Purpose {
    tpm_key_name: w!("PrivacyNotes-device-1"),
    tpm_prefix: "tp1.",
    dpapi_prefix: "dp1.",
    entropy: b"privacynotes-device-wrap-v1",
};

/// The key that seals a person's own storage secret on this device; only
/// the native side opens it (own-storage.md, PR 4, rule 14).
pub const OWN_STORAGE: Purpose = Purpose {
    tpm_key_name: w!("PrivacyNotes-own-storage-1"),
    tpm_prefix: "to1.",
    dpapi_prefix: "do1.",
    entropy: b"privacynotes-own-storage-secret-v1",
};

fn blob(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_ptr() as *mut u8 }
}

/// Copies a blob DPAPI allocated, then frees it.
fn take_blob(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
    if out.pbData.is_null() {
        return Vec::new();
    }
    // SAFETY: out.pbData was checked non-null and allocated by DPAPI with out.cbData initialized bytes.
    let bytes = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize) }.to_vec();
    // SAFETY: out.pbData was allocated via LocalAlloc by CryptProtectData/CryptUnprotectData and is freed once here.
    unsafe {
        let _ = LocalFree(Some(HLOCAL(out.pbData as *mut _)));
    }
    bytes
}

fn unprotect(purpose: &Purpose, sealed: &[u8]) -> Option<Vec<u8>> {
    let input = blob(sealed);
    let entropy = blob(purpose.entropy);
    let mut out = CRYPT_INTEGER_BLOB::default();
    // SAFETY: input and entropy reference live slices for the call, and out is a valid output CRYPT_INTEGER_BLOB.
    unsafe {
        CryptUnprotectData(&input, None, Some(&entropy), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)
    }
    .ok()?;
    Some(take_blob(out))
}

pub fn device_create(_app: &tauri::AppHandle) -> Result<(String, String), KeyFailure> {
    create_for(&DEVICE_WRAP)
}

pub fn device_open(_app: &tauri::AppHandle, handle: String) -> Result<String, KeyFailure> {
    open_for(&DEVICE_WRAP, &handle)
}

/// A fresh secret and its handle for `purpose`: the TPM first, DPAPI without one.
pub fn create_for(purpose: &Purpose) -> Result<(String, String), KeyFailure> {
    tpm_create(purpose).or_else(|_| dpapi_create(purpose))
}

/// The secret of a handle of `purpose`; a handle of another purpose is `failed`.
pub fn open_for(purpose: &Purpose, handle: &str) -> Result<String, KeyFailure> {
    let secret = if let Some(sealed) = handle.strip_prefix(purpose.tpm_prefix) {
        tpm_open(purpose, &from_hex(sealed).filter(|s| !s.is_empty()).ok_or(KeyFailure::Failed)?)?
    } else {
        let sealed = handle
            .strip_prefix(purpose.dpapi_prefix)
            .and_then(from_hex)
            .filter(|s| !s.is_empty())
            .ok_or(KeyFailure::Failed)?;
        unprotect(purpose, &sealed).ok_or(KeyFailure::Failed)?
    };
    if secret.len() != DEVICE_SECRET_BYTES {
        return Err(KeyFailure::Failed);
    }
    Ok(to_hex(&secret))
}

/// An NCrypt provider or key handle, freed on drop.
struct NCrypt(usize);
impl Drop for NCrypt {
    fn drop(&mut self) {
        if self.0 != 0 {
            // SAFETY: self.0 is a non-zero owned NCrypt handle freed exactly once on drop.
            let _ = unsafe { NCryptFreeObject(NCRYPT_HANDLE(self.0)) };
        }
    }
}

fn platform_provider() -> Option<NCrypt> {
    let mut provider = NCRYPT_PROV_HANDLE::default();
    // SAFETY: provider is a valid out-pointer and MS_PLATFORM_CRYPTO_PROVIDER is a static wide string constant.
    unsafe { NCryptOpenStorageProvider(&mut provider, MS_PLATFORM_CRYPTO_PROVIDER, 0) }.ok()?;
    Some(NCrypt(provider.0))
}

/// Whether this PC offers Windows no TPM: the TPM service finds none, or
/// the Microsoft Platform Crypto Provider, which the device key uses, does
/// not open. Windows Hello then keeps its keys in software. The service is
/// asked first because an open alone may succeed with no TPM (Chromium's
/// `crypto/unexportable_key_win.cc` asks it first too). No prompt, nothing
/// made or stored. Not `GetAttestationAsync`: a TPM without an attestation
/// certificate (the Windows 11 test VM's) holds keys but cannot attest, so
/// a failed attestation does not prove a software key.
pub fn tpm_missing() -> bool {
    let mut info = TPM_DEVICE_INFO::default();
    // SAFETY: info is a live stack TPM_DEVICE_INFO whose exact byte size is passed as the first argument.
    let found = unsafe {
        Tbsi_GetDeviceInfo(size_of::<TPM_DEVICE_INFO>() as u32, (&mut info as *mut TPM_DEVICE_INFO).cast())
    };
    found == TBS_E_TPM_NOT_FOUND.0 as u32 || platform_provider().is_none()
}

static CREATE: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn with_creation_lock<T>(create: impl FnOnce() -> T) -> T {
    let _guard = CREATE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    create()
}

fn created_or_reopened<T>(
    result: Result<(), windows::core::HRESULT>,
    reopen: impl FnOnce() -> Result<T, KeyFailure>,
) -> Result<Option<T>, KeyFailure> {
    match result {
        Ok(()) => Ok(None),
        Err(NTE_EXISTS) => reopen().map(Some),
        Err(_) => Err(KeyFailure::Unsupported),
    }
}

fn open_tpm_key(purpose: &Purpose, provider: &NCrypt) -> Result<NCrypt, windows::core::HRESULT> {
    let mut key = NCRYPT_KEY_HANDLE::default();
    // SAFETY: the provider and name stay live and the key out-pointer is exclusive.
    unsafe { NCryptOpenKey(NCRYPT_PROV_HANDLE(provider.0), &mut key, purpose.tpm_key_name, CERT_KEY_SPEC(0), NCRYPT_SILENT_FLAG) }
        .map_err(|e| e.code())?;
    Ok(NCrypt(key.0))
}

/// The account's TPM key, made on first use. `made` says whether this
/// call made it, so a key that fails its first read-back can go.
fn tpm_key(purpose: &Purpose, provider: &NCrypt) -> Result<(NCrypt, bool), KeyFailure> {
    let reopen = || open_tpm_key(purpose, provider).map_err(|_| KeyFailure::Unsupported);
    match open_tpm_key(purpose, provider) {
        Ok(key) => return Ok((key, false)),
        Err(NTE_BAD_KEYSET) => {}
        Err(_) => return Err(KeyFailure::Unsupported),
    }
    let prov = NCRYPT_PROV_HANDLE(provider.0);
    let mut key = NCRYPT_KEY_HANDLE::default();
    // SAFETY: prov is a live NCrypt provider handle and key, algorithm, and key name pointers are valid for the call.
    let created = unsafe {
        NCryptCreatePersistedKey(prov, &mut key, BCRYPT_RSA_ALGORITHM, purpose.tpm_key_name, CERT_KEY_SPEC(0), NCRYPT_FLAGS(0))
    }
    .map_err(|e| e.code());
    if let Some(existing) = created_or_reopened(created, reopen)? {
        return Ok((existing, false));
    }
    let key = NCrypt(key.0);
    let handle = NCRYPT_KEY_HANDLE(key.0);
    // SAFETY: key is an unfinalized owned NCrypt key handle and the 4-byte length slice stays live for the call.
    unsafe {
        NCryptSetProperty(NCRYPT_HANDLE(key.0), NCRYPT_LENGTH_PROPERTY, &TPM_KEY_BITS.to_le_bytes(), NCRYPT_FLAGS(0))
    }
    .map_err(|_| KeyFailure::Unsupported)?;
    // SAFETY: handle is an owned unfinalized NCrypt key handle finalized once here.
    let finalized = unsafe { NCryptFinalizeKey(handle, NCRYPT_SILENT_FLAG) }.map_err(|e| e.code());
    if let Some(existing) = created_or_reopened(finalized, reopen)? {
        return Ok((existing, false));
    }
    Ok((key, true))
}

fn oaep() -> BCRYPT_OAEP_PADDING_INFO {
    BCRYPT_OAEP_PADDING_INFO { pszAlgId: BCRYPT_SHA256_ALGORITHM, pbLabel: std::ptr::null_mut(), cbLabel: 0 }
}

/// RSA-OAEP through NCrypt, sized by a first call with no output buffer.
fn rsa(key: &NCrypt, input: &[u8], decrypt: bool) -> Option<Vec<u8>> {
    let key = NCRYPT_KEY_HANDLE(key.0);
    let padding = oaep();
    let pad = Some(&padding as *const BCRYPT_OAEP_PADDING_INFO as *const core::ffi::c_void);
    let flags = NCRYPT_PAD_OAEP_FLAG | NCRYPT_SILENT_FLAG;
    // SAFETY: key is a live NCrypt key handle, padding outlives the closure call, and input/out/len are valid buffers.
    let call = |out: Option<&mut [u8]>, len: &mut u32| unsafe {
        if decrypt {
            NCryptDecrypt(key, Some(input), pad, out, len, flags)
        } else {
            NCryptEncrypt(key, Some(input), pad, out, len, flags)
        }
    };
    let mut len = 0u32;
    call(None, &mut len).ok()?;
    let mut out = vec![0u8; len as usize];
    call(Some(&mut out), &mut len).ok()?;
    out.truncate(len as usize);
    Some(out)
}

fn tpm_create(purpose: &Purpose) -> Result<(String, String), KeyFailure> {
    // A second writer must not use a fresh key until its first read-back can no longer delete it.
    with_creation_lock(|| create_checked(purpose))
}

fn create_checked(purpose: &Purpose) -> Result<(String, String), KeyFailure> {
    let provider = platform_provider().ok_or(KeyFailure::Unsupported)?;
    let secret = random(DEVICE_SECRET_BYTES as u32)?;
    let (key, made) = tpm_key(purpose, &provider)?;
    let sealed = rsa(&key, &secret, false);
    // The read-back: a key that cannot open what it sealed is no key. A
    // key this call made and that fails here holds no envelope yet, so
    // it goes; an older key may, and stays.
    let opened = sealed.as_deref().and_then(|s| rsa(&key, s, true));
    match (sealed, opened) {
        (Some(sealed), Some(opened)) if opened == secret => {
            Ok((format!("{}{}", purpose.tpm_prefix, to_hex(&sealed)), to_hex(&secret)))
        }
        _ => {
            if made {
                let doomed = std::mem::ManuallyDrop::new(key);
                // NCryptDeleteKey frees the handle itself.
                // SAFETY: doomed is wrapped in ManuallyDrop so NCryptDeleteKey consumes and frees the key handle exactly once.
                let _ = unsafe { NCryptDeleteKey(NCRYPT_KEY_HANDLE(doomed.0), 0) };
            }
            Err(KeyFailure::Unsupported)
        }
    }
}

fn tpm_open(purpose: &Purpose, sealed: &[u8]) -> Result<Vec<u8>, KeyFailure> {
    let provider = platform_provider().ok_or(KeyFailure::Failed)?;
    let key = open_tpm_key(purpose, &provider).map_err(|_| KeyFailure::Failed)?;
    rsa(&key, sealed, true).ok_or(KeyFailure::Failed)
}

fn dpapi_create(purpose: &Purpose) -> Result<(String, String), KeyFailure> {
    let secret = random(DEVICE_SECRET_BYTES as u32)?;
    let input = blob(&secret);
    let entropy = blob(purpose.entropy);
    let mut out = CRYPT_INTEGER_BLOB::default();
    // SAFETY: input and entropy reference live slices for the call, and out is a valid output CRYPT_INTEGER_BLOB.
    unsafe {
        CryptProtectData(&input, PCWSTR::null(), Some(&entropy), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)
    }
    .map_err(|_| KeyFailure::Unsupported)?;
    let sealed = take_blob(out);
    // The read-back: a seal that does not open is no key.
    if unprotect(purpose, &sealed).as_deref() != Some(&secret[..]) {
        return Err(KeyFailure::Unsupported);
    }
    Ok((format!("{}{}", purpose.dpapi_prefix, to_hex(&sealed)), to_hex(&secret)))
}

/// WinRT activation needs an initialized apartment, and this runs on a pooled
/// blocking thread that has none. MTA keeps the wait off any message loop;
/// `RPC_E_CHANGED_MODE` only means the thread was already initialized, which
/// is equally fine, so the HRESULT is deliberately ignored.
fn init_apartment() {
    // SAFETY: CoInitializeEx with COINIT_MULTITHREADED is safe on this pooled blocking thread; RPC_E_CHANGED_MODE is ignored.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

/// The own storage key on both paths, the TPM and DPAPI, each refused by the
/// device wrap even when its handle is relabelled with the device wrap's
/// prefix: another TPM key, another entropy.
#[cfg(test)]
mod own_storage_key {
    use super::*;

    #[test]
    #[ignore = "creates keys in this Windows account's TPM and DPAPI stores"]
    fn a_key_of_its_own_on_both_paths() {
        for (made, prefix, wrap_prefix) in [(tpm_create(&OWN_STORAGE), "to1.", "tp1."), (dpapi_create(&OWN_STORAGE), "do1.", "dp1.")] {
            let (handle, secret) = match made {
                Ok(made) => made,
                // A PC with no usable TPM has only DPAPI.
                Err(e) if prefix == "to1." && tpm_missing() => {
                    eprintln!("no TPM on this PC ({e:?}): DPAPI only");
                    continue;
                }
                Err(e) => panic!("{prefix} key: {e:?}"),
            };
            assert!(handle.starts_with(prefix), "{handle}");
            assert_eq!(open_for(&OWN_STORAGE, &handle), Ok(secret.clone()));
            assert_eq!(open_for(&DEVICE_WRAP, &handle), Err(KeyFailure::Failed), "the device wrap's prefixes only");
            let relabelled = handle.replacen(prefix, wrap_prefix, 1);
            assert_ne!(open_for(&DEVICE_WRAP, &relabelled), Ok(secret), "relabelled, it still does not open");
        }
    }
}

#[test]
fn random_bytes_on_a_fresh_worker() {
    std::thread::spawn(|| {
        let first = random(32).unwrap();
        assert_eq!(first.len(), 32);
        assert_ne!(first, random(32).unwrap());
        assert_eq!(random(16).unwrap().len(), 16);
    }).join().unwrap();
}

#[test]
fn the_first_writer_keeps_ownership_through_read_back() {
    with_creation_lock(|| assert!(CREATE.try_lock().is_err()));
    assert_eq!(with_creation_lock(|| 42), 42);
    assert_eq!(created_or_reopened(Err(NTE_EXISTS), || Ok(42)), Ok(Some(42)));
    assert_eq!(created_or_reopened(Ok(()), || Ok(42)), Ok(None));
    assert_eq!(created_or_reopened(Err(NTE_BAD_KEYSET), || Ok(42)), Err(KeyFailure::Unsupported));
}
