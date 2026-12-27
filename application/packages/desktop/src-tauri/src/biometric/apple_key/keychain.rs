//! A Mac with no Secure Enclave (Intel before the T2 chip, #1276): the own storage key falls back to
//! the login keychain, as Windows falls back to DPAPI and Linux keeps a Secret Service item. One
//! generic password holds a random master, and each seal derives a fresh secret from it and a nonce
//! that only the handle carries. The file-based login keychain needs no entitlement (the data
//! protection keychain does, and fails with -34018); its item trusts this signed app alone.

use super::{bytes_of, data, dictionary, from_hex, number_bool, obj, random_secret, set, to_hex, CFTypeRef, KeyFailure, Owned, SecretBytes, SECRET_BYTES};
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_foundation::NSString;
use std::ffi::c_void;

extern "C" {
    fn CCHmac(algorithm: u32, key: *const c_void, key_len: usize, data: *const c_void, len: usize, out: *mut c_void);
}

#[link(name = "Security", kind = "framework")]
extern "C" {
    static kSecClass: CFTypeRef;
    static kSecClassGenericPassword: CFTypeRef;
    static kSecAttrService: CFTypeRef;
    static kSecAttrAccount: CFTypeRef;
    static kSecAttrLabel: CFTypeRef;
    static kSecValueData: CFTypeRef;
    static kSecReturnData: CFTypeRef;
    static kSecMatchLimit: CFTypeRef;
    static kSecMatchLimitOne: CFTypeRef;
    fn SecItemAdd(attributes: CFTypeRef, result: *mut CFTypeRef) -> i32;
    fn SecItemCopyMatching(query: CFTypeRef, result: *mut CFTypeRef) -> i32;
    #[cfg(test)]
    fn SecItemDelete(query: CFTypeRef) -> i32;
}

/// The handle: `kc1.<nonce>`. `device_open` reads only `sd1.`, so it never opens one.
pub(super) const PREFIX: &str = "kc1.";
const SERVICE: &str = "app.privacynotes";
const ACCOUNT: &str = "own-storage-secret-v1";
const LABEL: &str = "PrivacyNotes own storage key";
/// The HMAC message starts with this, so the master keys nothing else.
const INFO: &[u8] = b"privacynotes-own-storage-keychain-v1";
const ERR_DUPLICATE_ITEM: i32 = -25299;
const ERR_ITEM_NOT_FOUND: i32 = -25300;

pub(super) fn create() -> Result<(String, SecretBytes), KeyFailure> {
    create_in(ACCOUNT)
}

pub(super) fn open(handle: &str) -> Result<SecretBytes, KeyFailure> {
    open_in(ACCOUNT, handle)
}

fn create_in(account: &str) -> Result<(String, SecretBytes), KeyFailure> {
    let master = match read_master(account)? {
        Some(master) => master,
        None => {
            let fresh = random_secret().ok_or(KeyFailure::Unsupported)?;
            match add_master(account, &fresh) {
                0 => fresh,
                // Another seal made it first: use that one.
                ERR_DUPLICATE_ITEM => read_master(account)?.ok_or(KeyFailure::Unsupported)?,
                _ => return Err(KeyFailure::Unsupported),
            }
        }
    };
    let nonce = random_secret().ok_or(KeyFailure::Unsupported)?;
    let secret = derive(&master, &nonce)?;
    let handle = format!("{PREFIX}{}", to_hex(&nonce));
    // The read-back: a handle that does not open again is no key.
    match open_in(account, &handle) {
        Ok(again) if again == secret => Ok((handle, secret)),
        _ => Err(KeyFailure::Unsupported),
    }
}

fn open_in(account: &str, handle: &str) -> Result<SecretBytes, KeyFailure> {
    let nonce = handle.strip_prefix(PREFIX).and_then(from_hex).filter(|n| n.len() == SECRET_BYTES).ok_or(KeyFailure::Failed)?;
    let master = read_master(account).map_err(|_| KeyFailure::Failed)?.ok_or(KeyFailure::Failed)?;
    derive(&master, &nonce).map_err(|_| KeyFailure::Failed)
}

fn derive(master: &[u8], nonce: &[u8]) -> Result<SecretBytes, KeyFailure> {
    if master.len() != SECRET_BYTES {
        return Err(KeyFailure::Unsupported);
    }
    let mut message = INFO.to_vec();
    message.extend_from_slice(nonce);
    // CommonCrypto writes directly into the buffer we can wipe on drop.
    const HMAC_SHA256: u32 = 2;
    let mut secret = SecretBytes(vec![0; 32]);
    // SAFETY: the slices stay live and kCCHmacAlgSHA256 writes exactly 32 bytes.
    unsafe {
        CCHmac(HMAC_SHA256, master.as_ptr().cast(), master.len(), message.as_ptr().cast(),
            message.len(), secret.0.as_mut_ptr().cast());
    }
    Ok(secret)
}

/// The item's query: this app's generic password of `account`.
fn query(account: &str) -> Retained<AnyObject> {
    let q = dictionary();
    // SAFETY: q is a live NSMutableDictionary and every kSec* extern static is a valid Security constant.
    unsafe {
        set(&q, kSecClass, obj(kSecClassGenericPassword));
        set(&q, kSecAttrService, &NSString::from_str(SERVICE));
        set(&q, kSecAttrAccount, &NSString::from_str(account));
    }
    q
}

/// The master, `None` when there is none yet; any other refusal is `Unsupported`.
fn read_master(account: &str) -> Result<Option<SecretBytes>, KeyFailure> {
    let q = query(account);
    // SAFETY: q is a live NSMutableDictionary and the kSec* extern statics are valid Security constants.
    unsafe {
        set(&q, kSecReturnData, &number_bool(true));
        set(&q, kSecMatchLimit, obj(kSecMatchLimitOne));
    }
    let mut out: CFTypeRef = std::ptr::null();
    // SAFETY: q is a valid CFDictionary-bridged query and out is a valid out-pointer for a +1 CFData.
    let status = unsafe { SecItemCopyMatching(&*q as *const AnyObject as CFTypeRef, &mut out) };
    let found = Owned::new(out);
    match (status, found) {
        (0, Some(found)) => Ok(Some(SecretBytes(bytes_of(found.obj())))),
        (ERR_ITEM_NOT_FOUND, _) => Ok(None),
        _ => Err(KeyFailure::Unsupported),
    }
}

fn add_master(account: &str, master: &[u8]) -> i32 {
    let q = query(account);
    // SAFETY: q is a live NSMutableDictionary and the kSec* extern statics are valid Security constants.
    unsafe {
        set(&q, kSecAttrLabel, &NSString::from_str(LABEL));
        set(&q, kSecValueData, &data(master));
    }
    // SAFETY: q is a valid CFDictionary-bridged attribute set and a null result pointer is documented.
    unsafe { SecItemAdd(&*q as *const AnyObject as CFTypeRef, std::ptr::null_mut()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_keychain_secret_matches_existing_handles() {
        let master = [7; SECRET_BYTES];
        let nonce = [9; SECRET_BYTES];
        let expected = from_hex("dc0b8645d78d0eaf774c05095c6cb6b5f0c8f963f18b427eb6b20ff7ece463e2").unwrap();
        assert_eq!(&*derive(&master, &nonce).unwrap(), expected);
        assert_eq!(derive(&[], &nonce), Err(KeyFailure::Unsupported));
    }

    /// Writes to this Mac's login keychain under a test account, and removes it.
    #[test]
    #[ignore = "writes to the login keychain; run by hand on a Mac"]
    fn the_keychain_fallback_round_trips() {
        let account = "own-storage-secret-test";
        let remove = || {
            let q = query(account);
            // SAFETY: q is a valid CFDictionary-bridged query.
            unsafe { SecItemDelete(&*q as *const AnyObject as CFTypeRef) };
        };
        remove();
        let (handle, secret) = create_in(account).expect("the login keychain takes the master");
        assert!(handle.starts_with(PREFIX));
        assert!(!handle.contains(&to_hex(&secret)), "the secret is not in the handle");
        assert_eq!(open_in(account, &handle), Ok(SecretBytes(secret.to_vec())));
        let (other, again) = create_in(account).unwrap();
        assert_ne!(other, handle, "every seal has its own nonce");
        assert_ne!(again, secret, "and its own secret");
        assert_eq!(open_in(account, &handle), Ok(SecretBytes(secret.to_vec())), "a second seal leaves the first one opening");
        let mut flipped = handle.clone().into_bytes();
        let last = flipped.len() - 1;
        flipped[last] = if flipped[last] == b'0' { b'1' } else { b'0' };
        assert_ne!(open_in(account, std::str::from_utf8(&flipped).unwrap()), Ok(SecretBytes(secret.to_vec())));
        assert_eq!(open_in(account, &handle.replacen(PREFIX, "sd1.", 1)), Err(KeyFailure::Failed));
        remove();
        assert_eq!(open_in(account, &handle), Err(KeyFailure::Failed), "no master, nothing opens");
    }
}
