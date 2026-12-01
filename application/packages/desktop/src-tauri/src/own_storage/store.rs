//! The storage secret on this device (own-storage.md, PR 4, rule 14).
//!
//! The secret is sealed with AES-256-GCM under a key derived from a device key
//! of its own purpose (on Linux the Secret Service item `own-storage-secret-v1`,
//! handle `so1.`), which `device_key_open` cannot open: its parsers read only the
//! device wrap's handles. The derivation and the additional data both name the
//! exact pin, so a secret saved for one storage never opens for another. The
//! handle and the sealed secret are kept by the command in a file of the app's
//! local data folder, which no command reads back to the web view.
//!
//! Where the device has no such store (a locked or missing keyring), `seal`
//! answers `unsupported` and the command keeps the secret in memory only.

use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
use ring::hmac;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};

use super::pin::Pin;

/// The derivation's info: the device key seals nothing but a storage secret.
const INFO: &[u8] = b"privacynotes-own-storage-seal-v1";

/// What the command stores for a pin: the device key's handle and the sealed secret.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Sealed {
    pub handle: String,
    pub nonce: String,
    pub sealed: String,
}

// Where `seal_on` reaches a plugin's key (Android), these two and the fallback
// below go unused.
#[cfg_attr(target_os = "android", allow(dead_code))]
pub fn seal(pin: &Pin, secret: &str) -> Result<Sealed, &'static str> {
    seal_with(pin, secret, device_create)
}

#[cfg_attr(target_os = "android", allow(dead_code))]
pub fn open(pin: &Pin, sealed: &Sealed) -> Result<String, &'static str> {
    open_with(pin, sealed, device_open)
}

/// What the command calls: Android's key lives behind the app's plugin, which
/// needs the app handle; every other platform reaches its store directly.
pub fn seal_on(app: &tauri::AppHandle, pin: &Pin, secret: &str) -> Result<Sealed, &'static str> {
    #[cfg(target_os = "android")]
    {
        seal_with(pin, secret, || crate::biometric::own_storage_create(app).map_err(|e| e.code()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        seal(pin, secret)
    }
}

pub fn open_on(app: &tauri::AppHandle, pin: &Pin, sealed: &Sealed) -> Result<String, &'static str> {
    #[cfg(target_os = "android")]
    {
        open_with(pin, sealed, |handle| crate::biometric::own_storage_open(app, handle).map_err(|e| e.code()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        open(pin, sealed)
    }
}

fn seal_with(pin: &Pin, secret: &str, create: impl Fn() -> Result<(String, String), &'static str>) -> Result<Sealed, &'static str> {
    let (handle, device_secret) = create()?;
    let key = seal_key(&device_secret, pin)?;
    let mut nonce = [0u8; NONCE_LEN];
    SystemRandom::new().fill(&mut nonce).map_err(|_| "failed")?;
    let mut data = secret.as_bytes().to_vec();
    key.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(pin_bytes(pin)?), &mut data).map_err(|_| "failed")?;
    Ok(Sealed { handle, nonce: hex(&nonce), sealed: hex(&data) })
}

fn open_with(pin: &Pin, sealed: &Sealed, open: impl Fn(&str) -> Result<String, &'static str>) -> Result<String, &'static str> {
    let device_secret = open(&sealed.handle)?;
    let key = seal_key(&device_secret, pin)?;
    let nonce: [u8; NONCE_LEN] = unhex(&sealed.nonce).and_then(|n| n.try_into().ok()).ok_or("failed")?;
    let mut data = unhex(&sealed.sealed).ok_or("failed")?;
    let plain = key.open_in_place(Nonce::assume_unique_for_key(nonce), Aad::from(pin_bytes(pin)?), &mut data).map_err(|_| "failed")?;
    String::from_utf8(plain.to_vec()).map_err(|_| "failed")
}

/// The pin as the bytes the derivation and the additional data name.
fn pin_bytes(pin: &Pin) -> Result<Vec<u8>, &'static str> {
    serde_json::to_vec(pin).map_err(|_| "failed")
}

fn seal_key(device_secret_hex: &str, pin: &Pin) -> Result<LessSafeKey, &'static str> {
    let device_secret = unhex(device_secret_hex).filter(|s| s.len() == 32).ok_or("failed")?;
    let mut message = INFO.to_vec();
    message.extend_from_slice(&pin_bytes(pin)?);
    let derived = hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, &device_secret), &message);
    Ok(LessSafeKey::new(UnboundKey::new(&AES_256_GCM, derived.as_ref()).map_err(|_| "failed")?))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) || !text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return None;
    }
    text.as_bytes().chunks(2).map(|pair| std::str::from_utf8(pair).ok().and_then(|p| u8::from_str_radix(p, 16).ok())).collect()
}

#[cfg(target_os = "linux")]
fn device_create() -> Result<(String, String), &'static str> {
    crate::device_key_linux::create_for(&crate::device_key_linux::OWN_STORAGE)
}

#[cfg(target_os = "linux")]
fn device_open(handle: &str) -> Result<String, &'static str> {
    crate::device_key_linux::open_for(&crate::device_key_linux::OWN_STORAGE, handle, false)
}

/// Windows: a TPM key and a DPAPI entropy of their own (`to1.`, `do1.`).
#[cfg(target_os = "windows")]
fn device_create() -> Result<(String, String), &'static str> {
    crate::biometric::device_create_for(&crate::biometric::OWN_STORAGE_KEY).map_err(|e| e.code())
}

#[cfg(target_os = "windows")]
fn device_open(handle: &str) -> Result<String, &'static str> {
    crate::biometric::device_open_for(&crate::biometric::OWN_STORAGE_KEY, handle).map_err(|e| e.code())
}

/// Apple (macOS and iOS): a Secure Enclave key bound to its own purpose
/// (`so1.` with an authenticated payload tag, so `device_key_open` refuses it
/// even if the handle prefix is rewritten).
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn device_create() -> Result<(String, String), &'static str> {
    crate::biometric::own_storage_create().map_err(|e| e.code())
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn device_open(handle: &str) -> Result<String, &'static str> {
    crate::biometric::own_storage_open(handle).map_err(|e| e.code())
}

// Android's key is reached through `seal_on` and `open_on`, which have the
// app handle its plugin needs.
#[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos", target_os = "ios")))]
#[cfg_attr(target_os = "android", allow(dead_code))]
fn device_create() -> Result<(String, String), &'static str> {
    Err("unsupported")
}

#[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos", target_os = "ios")))]
#[cfg_attr(target_os = "android", allow(dead_code))]
fn device_open(_handle: &str) -> Result<String, &'static str> {
    Err("unsupported")
}

/// On macOS the store's round trip against the Secure Enclave.
#[cfg(all(test, target_os = "macos"))]
mod macos_tests {
    use super::*;
    use crate::own_storage::pin::{PinRequest, Style};

    #[test]
    #[ignore = "needs a Secure Enclave; CI's macOS runners are VMs without one"]
    fn the_macos_store_round_trips() {
        let pin = Pin::parse(&PinRequest::S3 {
            account: "d17e432722fd2da0334dc89e653f70726cf4b948b8d31619490ab86075a31a85".into(),
            endpoint: "https://nas.example.net:9000".into(),
            bucket: "privacynotes".into(),
            region: "us-east-1".into(),
            style: Style::Path,
            key_id: "PN7QK3M2H8XD4T6W".into(),
        })
        .unwrap();
        let sealed = seal(&pin, "wJalrXUtnFEMI/K7MDENG").expect("this Mac has a Secure Enclave");
        assert!(sealed.handle.starts_with("so1."), "{}", sealed.handle);
        assert_eq!(open(&pin, &sealed).as_deref(), Ok("wJalrXUtnFEMI/K7MDENG"));
    }
}

/// On Windows the store's round trip and the device wrap's refusal, against the
/// TPM (or DPAPI where the PC has none). Runs on a Windows PC only.
#[cfg(all(test, target_os = "windows"))]
mod windows_tests {
    use super::*;
    use crate::own_storage::pin::{PinRequest, Style};

    #[test]
    #[ignore = "creates a key in this Windows account's TPM or DPAPI store"]
    fn the_windows_store_round_trips() {
        let pin = Pin::parse(&PinRequest::S3 {
            account: "d17e432722fd2da0334dc89e653f70726cf4b948b8d31619490ab86075a31a85".into(),
            endpoint: "https://nas.example.net:9000".into(),
            bucket: "privacynotes".into(),
            region: "us-east-1".into(),
            style: Style::Path,
            key_id: "PN7QK3M2H8XD4T6W".into(),
        })
        .unwrap();
        let sealed = seal(&pin, "wJalrXUtnFEMI/K7MDENG").expect("a TPM or DPAPI");
        assert!(sealed.handle.starts_with("to1.") || sealed.handle.starts_with("do1."), "{}", sealed.handle);
        assert_eq!(open(&pin, &sealed).as_deref(), Ok("wJalrXUtnFEMI/K7MDENG"));
        // device_key_open's path reads only the device wrap's prefixes.
        assert!(crate::biometric::device_open_for(&crate::biometric::DEVICE_WRAP_KEY, &sealed.handle).is_err());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::own_storage::pin::{PinRequest, Style};

    const ACCOUNT: &str = "d17e432722fd2da0334dc89e653f70726cf4b948b8d31619490ab86075a31a85";
    const DEVICE: &str = "0707070707070707070707070707070707070707070707070707070707070707";

    fn pin(key_id: &str) -> Pin {
        Pin::parse(&PinRequest::S3 {
            account: ACCOUNT.into(),
            endpoint: "https://nas.example.net:9000".into(),
            bucket: "privacynotes".into(),
            region: "us-east-1".into(),
            style: Style::Path,
            key_id: key_id.into(),
        })
        .unwrap()
    }

    fn fake_create() -> Result<(String, String), &'static str> {
        Ok(("so1.fake".into(), DEVICE.into()))
    }

    fn fake_open(handle: &str) -> Result<String, &'static str> {
        if handle == "so1.fake" {
            Ok(DEVICE.into())
        } else {
            Err("failed")
        }
    }

    #[test]
    fn a_sealed_secret_opens_for_its_pin_only() {
        let a = pin("PN7QK3M2H8XD4T6W");
        let sealed = seal_with(&a, "wJalrXUtnFEMI/K7MDENG", fake_create).unwrap();
        assert!(!sealed.sealed.contains("774a616c"), "the secret is not stored in the clear");
        assert_eq!(open_with(&a, &sealed, fake_open).as_deref(), Ok("wJalrXUtnFEMI/K7MDENG"));
        assert_eq!(open_with(&pin("R4T9WQ6LZ2MB8YEA"), &sealed, fake_open), Err("failed"), "another pin");
        let mut other_style = a.clone();
        if let crate::own_storage::pin::Target::S3 { style, .. } = &mut other_style.target {
            *style = Style::Host;
        }
        assert_eq!(open_with(&other_style, &sealed, fake_open), Err("failed"), "even a change of style");
    }

    #[test]
    fn a_changed_byte_or_handle_opens_nothing() {
        let a = pin("PN7QK3M2H8XD4T6W");
        let sealed = seal_with(&a, "secret", fake_create).unwrap();
        let mut flipped = sealed.clone();
        let first = flipped.sealed.chars().next().unwrap();
        flipped.sealed.replace_range(0..1, if first == '0' { "1" } else { "0" });
        assert_eq!(open_with(&a, &flipped, fake_open), Err("failed"));
        let mut moved = sealed.clone();
        moved.handle = "ss1.fake".into();
        assert_eq!(open_with(&a, &moved, fake_open), Err("failed"));
        assert_eq!(open_with(&a, &Sealed { nonce: "zz".into(), ..sealed.clone() }, fake_open), Err("failed"));
    }

    #[test]
    fn every_seal_has_a_fresh_nonce() {
        let a = pin("PN7QK3M2H8XD4T6W");
        let one = seal_with(&a, "secret", fake_create).unwrap();
        let two = seal_with(&a, "secret", fake_create).unwrap();
        assert_ne!(one.nonce, two.nonce);
        assert_ne!(one.sealed, two.sealed);
    }

    // Needs a Secret Service: a throwaway gnome-keyring-daemon under dbus-run-session does.
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "needs a Secret Service on the session bus"]
    fn the_keyring_store_round_trips() {
        let a = pin("PN7QK3M2H8XD4T6W");
        let sealed = seal(&a, "wJalrXUtnFEMI/K7MDENG").expect("a Secret Service is running");
        assert!(sealed.handle.starts_with("so1."));
        assert_eq!(open(&a, &sealed).as_deref(), Ok("wJalrXUtnFEMI/K7MDENG"));
        assert_eq!(crate::device_key_linux::open(&sealed.handle, false), Err("failed"), "device_key_open's path refuses the handle");
    }
}
