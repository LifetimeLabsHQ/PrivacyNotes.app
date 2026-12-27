//! macOS + iOS: the bound key. A Secure Enclave P-256 key whose private half
//! is usable only after a biometric check by the fingers or faces enrolled
//! when it was made (`.biometryCurrentSet`: adding or removing one, or a Face
//! ID reset, makes it unusable for good), in the `WhenPasscodeSetThisDeviceOnly`
//! class, so removing the device passcode destroys it. The enclave gives no
//! documented error for a changed set, so the handle also carries the set's
//! hash (`evaluatedPolicyDomainState`, per app, no secret): when it differs,
//! a failed open answers Gone instead of a failure the lock screen retries.
//! The hash is only a hint; the enclave's rule is what refuses a new finger,
//! and a key that still opens under a changed hash opens. The key is never put in the keychain: the notarized macOS build
//! carries no keychain entitlement, and a permanent enclave key fails there
//! with -34018. The enclave hands back its own sealed copy of the key (the
//! `toid` attribute, the same bytes CryptoKit calls `dataRepresentation`),
//! which only this device's enclave can use and only under the biometric rule,
//! and the handle carries that copy with the ECIES-GCM ciphertext of a random
//! 32-byte secret. The iOS Simulator refuses a biometric enclave key (LAError
//! -1020), so it answers Unsupported there, and the web side enrolls nothing
//! (#842).
//! Raw `msg_send!` and Security calls, for the reason the presence gate gives:
//! no new package.

use super::{from_hex, to_hex, KeyFailure};
use objc2::msg_send;
use objc2::rc::{autoreleasepool, Allocated, Retained};
use objc2::runtime::{AnyClass, AnyObject, Bool};
use objc2_foundation::{NSError, NSString};
use std::ffi::c_void;

type CFTypeRef = *const c_void;
type CFErrorRef = *mut c_void;

#[link(name = "Security", kind = "framework")]
extern "C" {
    static kSecAttrKeyType: CFTypeRef;
    static kSecAttrKeyTypeECSECPrimeRandom: CFTypeRef;
    static kSecAttrKeySizeInBits: CFTypeRef;
    static kSecAttrTokenID: CFTypeRef;
    static kSecAttrTokenIDSecureEnclave: CFTypeRef;
    static kSecPrivateKeyAttrs: CFTypeRef;
    static kSecAttrIsPermanent: CFTypeRef;
    static kSecAttrAccessControl: CFTypeRef;
    static kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly: CFTypeRef;
    static kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly: CFTypeRef;
    static kSecUseAuthenticationContext: CFTypeRef;
    static kSecKeyAlgorithmECIESEncryptionCofactorVariableIVX963SHA256AESGCM: CFTypeRef;
    fn SecAccessControlCreateWithFlags(
        allocator: CFTypeRef,
        protection: CFTypeRef,
        flags: usize,
        error: *mut CFErrorRef,
    ) -> CFTypeRef;
    fn SecKeyCreateRandomKey(parameters: CFTypeRef, error: *mut CFErrorRef) -> CFTypeRef;
    fn SecKeyCopyPublicKey(key: CFTypeRef) -> CFTypeRef;
    fn SecKeyCopyAttributes(key: CFTypeRef) -> CFTypeRef;
    fn SecKeyCreateEncryptedData(
        key: CFTypeRef,
        algorithm: CFTypeRef,
        plaintext: CFTypeRef,
        error: *mut CFErrorRef,
    ) -> CFTypeRef;
    fn SecKeyCreateDecryptedData(
        key: CFTypeRef,
        algorithm: CFTypeRef,
        ciphertext: CFTypeRef,
        error: *mut CFErrorRef,
    ) -> CFTypeRef;
    fn SecRandomCopyBytes(rnd: CFTypeRef, count: usize, bytes: *mut u8) -> i32;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: CFTypeRef);
}

/// `kSecAccessControlPrivateKeyUsage`.
const PRIVATE_KEY_USAGE: usize = 1 << 30;
/// `kSecAccessControlBiometryCurrentSet | kSecAccessControlPrivateKeyUsage`.
const ACCESS_FLAGS: usize = (1 << 3) | PRIVATE_KEY_USAGE;
const LA_POLICY_BIOMETRICS: isize = 1;
const SECRET_BYTES: usize = 32;
/// Read tagged handles, but keep writing the format supported by older shells.
/// Legacy handles need the silent check before an interactive open.
const HANDLE_PREFIX: &str = "se3.";
const LEGACY_CURRENT_SET: &str = "se2.";
const BIO_TAG: &[u8] = b"pn-bio-v1:";
const DEVICE_TAG: &[u8] = b"pn-device-v1:";
const BIO_WRITE: (&str, &[u8]) = (LEGACY_CURRENT_SET, &[]);
const DEVICE_WRITE: (&str, &[u8]) = (LEGACY_DEVICE, &[]);
/// A key made under `.biometryAny`, before the current-set rule. It still
/// opens, and the web side replaces it at its next unlock.
const ANY_SET_HANDLE_PREFIX: &str = "se1.";
/// The device key's handle prefix (`device_create`), so neither kind of
/// handle opens through the other kind's call.
const DEVICE_HANDLE_PREFIX: &str = "sd2.";
const LEGACY_DEVICE: &str = "sd1.";
/// The own storage device key's handle prefix (`own_storage_create`). Its
/// ECIES-GCM plaintext carries `OWN_STORAGE_PAYLOAD_TAG` in front of the
/// 32-byte secret, so a handle moved between purposes fails
/// the authenticated tag and length check in `decrypt_with_sealed_key`.
const OWN_STORAGE_HANDLE_PREFIX: &str = "so1.";
const OWN_STORAGE_PAYLOAD_TAG: &[u8] = b"pn-own-storage-v1:";

// LAError codes (LAError.h).
const LA_AUTHENTICATION_FAILED: isize = -1;
const LA_USER_CANCEL: isize = -2;
const LA_USER_FALLBACK: isize = -3;
const LA_SYSTEM_CANCEL: isize = -4;
const LA_PASSCODE_NOT_SET: isize = -5;
const LA_BIOMETRY_NOT_ENROLLED: isize = -7;
const LA_BIOMETRY_LOCKOUT: isize = -8;
const LA_APP_CANCEL: isize = -9;
const LA_NOT_INTERACTIVE: isize = -1004;
/// errSecUserCanceled
const SEC_USER_CANCELED: isize = -128;
const SEC_INTERACTION_NOT_ALLOWED: isize = -25308;

/// A +1 Core Foundation reference, released on drop.
struct Owned(CFTypeRef);
impl Owned {
    fn new(ptr: CFTypeRef) -> Option<Self> {
        // Lazily: an `Owned(null)` built and dropped would call
        // CFRelease(NULL), which aborts the process.
        (!ptr.is_null()).then(|| Self(ptr))
    }
    fn obj(&self) -> &AnyObject {
        // Every CF type used here is toll-free bridged to its NS twin.
        // SAFETY: self.0 is a non-null Core Foundation object toll-free bridged to an Objective-C AnyObject.
        unsafe { &*(self.0 as *const AnyObject) }
    }
}
impl Drop for Owned {
    fn drop(&mut self) {
        // SAFETY: Owned::new rejects null, so self.0 is a valid +1 Core Foundation reference released exactly once.
        unsafe { CFRelease(self.0) }
    }
}

/// The domain and code of a CFError the call handed back (+1), released here.
fn take_error(err: CFErrorRef) -> Option<(String, isize)> {
    let err = Owned::new(err as CFTypeRef)?;
    // SAFETY: err is a non-null CFErrorRef toll-free bridged to NSError and kept alive by Owned for this borrow.
    let ns: &NSError = unsafe { &*(err.0 as *const NSError) };
    Some((ns.domain().to_string(), ns.code()))
}

fn obj(ptr: CFTypeRef) -> &'static AnyObject {
    // SAFETY: Callers pass only non-null Security framework constant CFTypeRefs valid for process lifetime.
    unsafe { &*(ptr as *const AnyObject) }
}

fn dictionary() -> Retained<AnyObject> {
    let class = AnyClass::get(c"NSMutableDictionary").expect("Foundation is linked");
    // SAFETY: NSMutableDictionary is linked in Foundation and dictionary returns a valid autoreleased instance.
    unsafe { msg_send![class, dictionary] }
}

fn set(dict: &AnyObject, key: CFTypeRef, value: &AnyObject) {
    // SAFETY: dict is a valid NSMutableDictionary, value is a live object, and key is a non-null CFString constant.
    let _: () = unsafe { msg_send![dict, setObject: value, forKey: obj(key)] };
}

fn data(bytes: &[u8]) -> Retained<AnyObject> {
    let class = AnyClass::get(c"NSData").expect("Foundation is linked");
    // SAFETY: alloc returns an uninitialized NSData. init copies the live slice and consumes the allocation.
    unsafe {
        let allocated: Allocated<AnyObject> = msg_send![class, alloc];
        msg_send![allocated, initWithBytes: bytes.as_ptr() as *const c_void, length: bytes.len()]
    }
}

#[derive(PartialEq, Eq)]
struct SecretBytes<T: AsMut<[u8]> = Vec<u8>>(T);

impl<T: AsMut<[u8]>> Drop for SecretBytes<T> {
    fn drop(&mut self) {
        for byte in self.0.as_mut() {
            // SAFETY: byte is exclusively borrowed and remains live for the volatile store.
            unsafe { std::ptr::write_volatile(byte, 0) };
        }
    }
}

impl std::ops::Deref for SecretBytes {
    type Target = [u8];
    fn deref(&self) -> &[u8] { &self.0 }
}

#[cfg(test)]
impl std::fmt::Debug for SecretBytes {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SecretBytes")
    }
}

fn bytes_of(data: &AnyObject) -> Vec<u8> {
    // SAFETY: data is a valid NSData instance and length returns its byte count.
    let len: usize = unsafe { msg_send![data, length] };
    // SAFETY: NSData returns const void *, which objc2 checks before the slice cast.
    let ptr: *const c_void = unsafe { msg_send![data, bytes] };
    if len == 0 || ptr.is_null() {
        return Vec::new();
    }
    // SAFETY: ptr is non-null and points to len initialized bytes owned by data for the duration of this copy.
    unsafe { std::slice::from_raw_parts(ptr.cast::<u8>(), len) }.to_vec()
}

fn number_int(value: i32) -> Retained<AnyObject> {
    let class = AnyClass::get(c"NSNumber").expect("Foundation is linked");
    // SAFETY: NSNumber is linked in Foundation and numberWithInt: takes an i32 and returns a valid NSNumber.
    unsafe { msg_send![class, numberWithInt: value] }
}

fn number_bool(value: bool) -> Retained<AnyObject> {
    let class = AnyClass::get(c"NSNumber").expect("Foundation is linked");
    // SAFETY: NSNumber is linked in Foundation and numberWithBool: takes a Bool and returns a valid NSNumber.
    unsafe { msg_send![class, numberWithBool: Bool::new(value)] }
}

fn random_secret() -> Option<SecretBytes> {
    let mut out = SecretBytes(vec![0; SECRET_BYTES]);
    // SAFETY: out is a valid mutable buffer of SECRET_BYTES and null selects kSecRandomDefault.
    let status = unsafe { SecRandomCopyBytes(std::ptr::null(), SECRET_BYTES, out.0.as_mut_ptr()) };
    (status == 0).then_some(out)
}

fn new_context() -> Option<Retained<AnyObject>> {
    let class = AnyClass::get(c"LAContext")?;
    // SAFETY: LAContext is a valid Objective-C class and new returns an owned +1 instance.
    Some(unsafe { msg_send![class, new] })
}

/// The LAError code that keeps this device from a biometric check right
/// now, or None when one can run.
fn biometric_blocker(context: &AnyObject) -> Option<isize> {
    // SAFETY: context is a valid LAContext and canEvaluatePolicy:error: matches LocalAuthentication's signature.
    let can: Result<(), Retained<NSError>> =
        unsafe { msg_send![context, canEvaluatePolicy: LA_POLICY_BIOMETRICS, error: _] };
    can.err().map(|e| e.code())
}

/// The hash of the biometric set enrolled now, filled by a
/// `canEvaluatePolicy` that passed (`biometric_blocker`), so it needs no
/// prompt. Empty where the OS gives none.
fn enrolled_set(context: &AnyObject) -> Vec<u8> {
    // SAFETY: context is a valid LAContext and evaluatedPolicyDomainState returns a nullable NSData.
    let state: Option<Retained<AnyObject>> = unsafe { msg_send![context, evaluatedPolicyDomainState] };
    state.map(|d| bytes_of(&d)).unwrap_or_default()
}

/// The set hash helps classify a failed open without replacing the enclave check.
fn with_set(handle: String, set: &[u8]) -> String {
    format!("{handle}.{}", to_hex(set))
}

/// What the set hashes say about a key before its prompt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SetCheck {
    /// An `se1.` key: any biometric opens it, there is no set to compare.
    AnySet,
    Same,
    Changed,
    /// A side without a hash: nothing is known.
    Unknown,
}

fn set_check(at_create: Option<&[u8]>, now: &[u8]) -> SetCheck {
    match at_create {
        None => SetCheck::AnySet,
        Some(made) if made.is_empty() || now.is_empty() => SetCheck::Unknown,
        Some(made) if made == now => SetCheck::Same,
        Some(_) => SetCheck::Changed,
    }
}

/// A current-set key that did not open. `Cancelled` is every prompt answer
/// that says nothing about the key (a cancel, missed touches, a lockout, see
/// `classify`) and stays one, because the hash can change with no set change
/// (LAContext.h: "exceptionally between major OS versions"). Any other
/// failure under a changed set is the enclave refusing a dead key: Gone.
/// With no hash to compare it reads as Unenrolled (the lock screen's line,
/// the record kept), so it never becomes a prompt the lock screen repeats.
fn after_set_check(failure: KeyFailure, check: SetCheck) -> KeyFailure {
    match (check, failure) {
        (SetCheck::Changed, KeyFailure::Failed) => KeyFailure::Gone,
        (SetCheck::Unknown, KeyFailure::Failed) => KeyFailure::Unenrolled,
        _ => failure,
    }
}

/// A key that is never stored, with its private half under `flags` in the
/// `protection` class: the enclave refuses a key with no such rule.
fn enclave_key_attributes(protection: CFTypeRef, flags: usize) -> Option<Retained<AnyObject>> {
    // SAFETY: protection is a valid kSecAttrAccessible* constant and null allocator/error pointers are documented.
    let access = Owned::new(unsafe {
        SecAccessControlCreateWithFlags(std::ptr::null(), protection, flags, std::ptr::null_mut())
    })?;
    let private = dictionary();
    // SAFETY: private is a live NSMutableDictionary and kSecAttr* extern statics are valid Security constants.
    unsafe {
        set(&private, kSecAttrIsPermanent, &number_bool(false));
        set(&private, kSecAttrAccessControl, access.obj());
    }
    let attrs = key_attributes();
    // SAFETY: attrs and private are live NSMutableDictionary instances and kSecPrivateKeyAttrs is a valid constant.
    unsafe { set(&attrs, kSecPrivateKeyAttrs, &private) };
    Some(attrs)
}

/// The common part of the key attributes: an enclave P-256 key, never stored.
fn key_attributes() -> Retained<AnyObject> {
    let attrs = dictionary();
    // SAFETY: attrs is a live NSMutableDictionary and every kSecAttr* extern static is a valid Security constant.
    unsafe {
        set(&attrs, kSecAttrKeyType, obj(kSecAttrKeyTypeECSECPrimeRandom));
        set(&attrs, kSecAttrKeySizeInBits, &number_int(256));
        set(&attrs, kSecAttrTokenID, obj(kSecAttrTokenIDSecureEnclave));
    }
    attrs
}

fn creation_error(error: Option<(String, isize)>) -> KeyFailure {
    match classify(error) {
        KeyFailure::Cancelled => KeyFailure::Cancelled,
        _ => KeyFailure::Unsupported,
    }
}

fn check_creation(blocker: Option<isize>) -> Result<(), KeyFailure> {
    match blocker {
        Some(LA_BIOMETRY_LOCKOUT) => Err(KeyFailure::Cancelled),
        Some(_) => Err(KeyFailure::Unsupported),
        None => Ok(()),
    }
}

pub fn key_create(
    _app: &tauri::AppHandle,
    reason: String,
    _cancel_label: String,
) -> Result<(String, String), KeyFailure> {
    autoreleasepool(|_| {
        let context = new_context().ok_or(KeyFailure::Unsupported)?;
        check_creation(biometric_blocker(&context))?;
        let set = enrolled_set(&context);
        let (handle, secret) = seal_new_secret(
            // SAFETY: kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly is an immutable Security framework constant.
            unsafe { kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly },
            ACCESS_FLAGS,
            BIO_WRITE.0,
            BIO_WRITE.1,
        )?;
        let handle = with_set(handle, &set);
        // The read-back: the prompt the person answers, and the proof that the
        // enclave opens what was sealed to it.
        match open_secret(&handle, &reason) {
            Ok(opened) if opened == secret => Ok((handle, to_hex(&secret))),
            Ok(_) => Err(KeyFailure::Failed),
            Err(KeyFailure::Cancelled) => Err(KeyFailure::Cancelled),
            Err(_) => Err(KeyFailure::Failed),
        }
    })
}

/// A fresh enclave key and a random secret sealed to its public half, as
/// a handle under `prefix`. `payload_tag` binds the ciphertext to one
/// purpose so handles cannot be relabelled across callers. No prompt: only
/// the private half carries the rule in `flags`.
fn seal_new_secret(
    protection: CFTypeRef,
    flags: usize,
    prefix: &str,
    payload_tag: &[u8],
) -> Result<(String, SecretBytes), KeyFailure> {
    let attrs = enclave_key_attributes(protection, flags).ok_or(KeyFailure::Unsupported)?;
    let mut err: CFErrorRef = std::ptr::null_mut();
    // SAFETY: attrs is a valid CFDictionary-bridged NSMutableDictionary and err is a valid out-pointer.
    let key = Owned::new(unsafe {
        SecKeyCreateRandomKey(&*attrs as *const AnyObject as CFTypeRef, &mut err)
    });
    let Some(key) = key else {
        return Err(creation_error(take_error(err)));
    };

    let sealed = {
        // SAFETY: key.0 is a live SecKeyRef owned by key; SecKeyCopyAttributes returns a +1 CFDictionary or null.
        let attributes =
            Owned::new(unsafe { SecKeyCopyAttributes(key.0) }).ok_or(KeyFailure::Unsupported)?;
        // SAFETY: attributes.obj() is a live NSDictionary and objectForKey: returns a nullable NSData.
        let toid: Option<Retained<AnyObject>> =
            unsafe { msg_send![attributes.obj(), objectForKey: &*NSString::from_str("toid")] };
        let toid = toid.map(|d| bytes_of(&d)).unwrap_or_default();
        if toid.is_empty() {
            return Err(KeyFailure::Unsupported);
        }
        toid
    };

    let secret = random_secret().ok_or(KeyFailure::Unsupported)?;
    // SAFETY: key.0 is a live SecKeyRef; SecKeyCopyPublicKey returns a +1 public SecKeyRef or null.
    let public = Owned::new(unsafe { SecKeyCopyPublicKey(key.0) }).ok_or(KeyFailure::Unsupported)?;
    let mut payload = SecretBytes(Vec::with_capacity(payload_tag.len() + SECRET_BYTES));
    payload.0.extend_from_slice(payload_tag);
    payload.0.extend_from_slice(&secret);
    let plaintext = data(&payload);
    let mut err: CFErrorRef = std::ptr::null_mut();
    // SAFETY: public.0 is a live SecKeyRef, plaintext is a live NSData, algorithm is a valid constant, and err is an out-pointer.
    let ciphertext = Owned::new(unsafe {
        SecKeyCreateEncryptedData(
            public.0,
            kSecKeyAlgorithmECIESEncryptionCofactorVariableIVX963SHA256AESGCM,
            &*plaintext as *const AnyObject as CFTypeRef,
            &mut err,
        )
    });
    let Some(ciphertext) = ciphertext else {
        return Err(creation_error(take_error(err)));
    };
    let handle = format!("{prefix}{}.{}", to_hex(&sealed), to_hex(&bytes_of(ciphertext.obj())));
    Ok((handle, secret))
}

// The device key: the same enclave key without the biometric rule, in
// the `AfterFirstUnlockThisDeviceOnly` class, so it opens with no prompt
// from the first unlock after a restart on (a locked screen or a later
// background start does not stop it) and never leaves this device's
// enclave. Its open carries a context that may not interact, so it can
// never show a prompt, whatever handle it is given.
// It wraps the stored phrase while the app lock is off, so a copy of the
// app's storage, or a backup restored on another device, holds only
// ciphertext. A Mac without a Secure Enclave answers Unsupported, and
// the web side keeps its own key.

pub fn device_create(_app: &tauri::AppHandle) -> Result<(String, String), KeyFailure> {
    autoreleasepool(|_| create_device_key())
}

pub fn device_open(_app: &tauri::AppHandle, handle: String) -> Result<String, KeyFailure> {
    autoreleasepool(|_| device_open_secret(&handle).map(|secret| to_hex(&secret)))
}

fn create_device_key() -> Result<(String, String), KeyFailure> {
    let (handle, secret) = seal_new_secret(
        // SAFETY: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly is an immutable Security framework constant.
        unsafe { kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly },
        PRIVATE_KEY_USAGE,
        DEVICE_WRITE.0,
        DEVICE_WRITE.1,
    )?;
    // The read-back: a key that cannot open what it sealed is no key.
    match device_open_secret(&handle) {
        Ok(opened) if opened == secret => Ok((handle, to_hex(&secret))),
        _ => Err(KeyFailure::Unsupported),
    }
}

/// Every failure is `Failed`: the device path has no prompt to cancel and
/// no door to lose. A biometric key relabelled `sd1.` meets the context
/// that may not interact and opens nothing; an own-storage key relabelled
/// `sd1.` decrypts to a tagged payload longer than `SECRET_BYTES` and fails.
fn device_open_secret(handle: &str) -> Result<SecretBytes, KeyFailure> {
    let (prefix, tag) = if handle.starts_with(LEGACY_DEVICE) { (LEGACY_DEVICE, &[][..]) } else { (DEVICE_HANDLE_PREFIX, DEVICE_TAG) };
    let (sealed, ciphertext) = parse_handle_with(handle, prefix).ok_or(KeyFailure::Failed)?;
    let context = new_context().ok_or(KeyFailure::Failed)?;
    // SAFETY: context is a live LAContext and setInteractionNotAllowed: takes a Bool.
    let _: () = unsafe { msg_send![&*context, setInteractionNotAllowed: Bool::YES] };
    decrypt_with_sealed_key(&sealed, &ciphertext, Some(&*context), tag).map_err(|_| KeyFailure::Failed)
}

/// Own storage's device key (src/own_storage/store.rs): an enclave key
/// bound to its own purpose via `OWN_STORAGE_HANDLE_PREFIX` and the
/// authenticated `OWN_STORAGE_PAYLOAD_TAG`, so `device_key_open` never
/// opens it even if the handle prefix is rewritten.
pub fn own_storage_create() -> Result<(String, String), KeyFailure> {
    autoreleasepool(|_| {
        let made = own_storage_enclave_create();
        #[cfg(target_os = "macos")]
        let made = with_keychain_fallback(made, enclave_present, || {
            keychain::create().map(|(handle, secret)| (handle, to_hex(&secret)))
        });
        made
    })
}

#[cfg(target_os = "macos")]
fn with_keychain_fallback<T>(
    made: Result<T, KeyFailure>,
    present: impl FnOnce() -> Result<bool, KeyFailure>,
    create: impl FnOnce() -> Result<T, KeyFailure>,
) -> Result<T, KeyFailure> {
    match made {
        Err(KeyFailure::Unsupported) if !present()? => create(),
        other => other,
    }
}

fn own_storage_enclave_create() -> Result<(String, String), KeyFailure> {
    let (handle, secret) = seal_new_secret(
        // SAFETY: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly is an immutable Security framework constant.
        unsafe { kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly },
        PRIVATE_KEY_USAGE,
        OWN_STORAGE_HANDLE_PREFIX,
        OWN_STORAGE_PAYLOAD_TAG,
    )?;
    match own_storage_open_secret(&handle) {
        Ok(opened) if opened == secret => Ok((handle, to_hex(&secret))),
        _ => Err(KeyFailure::Unsupported),
    }
}

pub fn own_storage_open(handle: &str) -> Result<String, KeyFailure> {
    autoreleasepool(|_| {
        #[cfg(target_os = "macos")]
        if handle.starts_with(keychain::PREFIX) {
            return keychain::open(handle).map(|secret| to_hex(&secret));
        }
        own_storage_open_secret(handle).map(|secret| to_hex(&secret))
    })
}

/// Whether this Mac can make an enclave key at all: only a Mac that cannot
/// takes the keychain, so a passing failure never moves a key off the enclave.
#[cfg(target_os = "macos")]
fn enclave_present() -> Result<bool, KeyFailure> {
    // SAFETY: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly is an immutable Security framework constant.
    let Some(attrs) = enclave_key_attributes(unsafe { kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly }, PRIVATE_KEY_USAGE) else {
        return Ok(false);
    };
    let mut err: CFErrorRef = std::ptr::null_mut();
    // SAFETY: attrs is a valid CFDictionary-bridged NSMutableDictionary and err is a valid out-pointer.
    let key = Owned::new(unsafe { SecKeyCreateRandomKey(&*attrs as *const AnyObject as CFTypeRef, &mut err) });
    let error = take_error(err);
    if key.is_some() { return Ok(true); }
    match creation_error(error) {
        KeyFailure::Unsupported => Ok(false),
        failure => Err(failure),
    }
}

fn own_storage_open_secret(handle: &str) -> Result<SecretBytes, KeyFailure> {
    let (sealed, ciphertext) = parse_handle_with(handle, OWN_STORAGE_HANDLE_PREFIX).ok_or(KeyFailure::Failed)?;
    let context = new_context().ok_or(KeyFailure::Failed)?;
    // SAFETY: context is a live LAContext and setInteractionNotAllowed: takes a Bool.
    let _: () = unsafe { msg_send![&*context, setInteractionNotAllowed: Bool::YES] };
    decrypt_with_sealed_key(&sealed, &ciphertext, Some(&*context), OWN_STORAGE_PAYLOAD_TAG)
        .map_err(|_| KeyFailure::Failed)
}

pub fn key_open(
    _app: &tauri::AppHandle,
    handle: String,
    reason: String,
    _cancel_label: String,
) -> Result<String, KeyFailure> {
    autoreleasepool(|_| open_secret(&handle, &reason).map(|secret| to_hex(&secret)))
}

/// Nothing to delete: the key lives only in the handle the web side drops.
pub fn key_delete(_app: &tauri::AppHandle, _handle: String) {}

/// A bound handle: the sealed key, the ciphertext, and the set hash of a
/// current-set key (None for an `se1.` key, which has no set to compare).
#[allow(clippy::type_complexity)]
fn parse_handle(handle: &str) -> Option<(Vec<u8>, Vec<u8>, Option<Vec<u8>>)> {
    if let Some(rest) = handle.strip_prefix(HANDLE_PREFIX).or_else(|| handle.strip_prefix(LEGACY_CURRENT_SET)) {
        let (pair, set) = rest.rsplit_once('.')?;
        let (sealed, ciphertext) = parse_pair(pair)?;
        return Some((sealed, ciphertext, Some(from_hex(set)?)));
    }
    let (sealed, ciphertext) = parse_handle_with(handle, ANY_SET_HANDLE_PREFIX)?;
    Some((sealed, ciphertext, None))
}

fn parse_handle_with(handle: &str, prefix: &str) -> Option<(Vec<u8>, Vec<u8>)> {
    parse_pair(handle.strip_prefix(prefix)?)
}

fn parse_pair(pair: &str) -> Option<(Vec<u8>, Vec<u8>)> {
    let (sealed, ciphertext) = pair.split_once('.')?;
    let sealed = from_hex(sealed)?;
    let ciphertext = from_hex(ciphertext)?;
    (!sealed.is_empty() && !ciphertext.is_empty()).then_some((sealed, ciphertext))
}

fn biometric_tag(handle: &str) -> &'static [u8] {
    if handle.starts_with(HANDLE_PREFIX) { BIO_TAG } else { &[] }
}

fn needs_interaction(error: &Option<(String, isize)>) -> bool {
    matches!(error, Some((domain, LA_NOT_INTERACTIVE)) if domain == "com.apple.LocalAuthentication")
        || matches!(error, Some((domain, SEC_INTERACTION_NOT_ALLOWED)) if domain == "NSOSStatusErrorDomain")
}

/// Rebuild the enclave key from its sealed copy and decrypt the secret.
/// Blocks while the biometric prompt is up, so never on the main thread.
fn open_secret(handle: &str, reason: &str) -> Result<SecretBytes, KeyFailure> {
    let parsed = parse_handle(handle).ok_or(KeyFailure::Failed)?;
    let context = new_context().ok_or(KeyFailure::Failed)?;
    // No passcode: its removal destroyed the key's protection class. No
    // finger or face enrolled: the key cannot open now; an `se1.` key
    // opens again once one is, a current-set key answers Gone below then.
    // Lockout is a wait, not a loss.
    match biometric_blocker(&context) {
        None => {}
        Some(LA_PASSCODE_NOT_SET) => return Err(KeyFailure::Gone),
        Some(LA_BIOMETRY_NOT_ENROLLED) => return Err(KeyFailure::Unenrolled),
        Some(LA_BIOMETRY_LOCKOUT) => return Err(KeyFailure::Cancelled),
        Some(_) => return Err(KeyFailure::Failed),
    }
    open_biometric(handle, parsed, &enrolled_set(&context), check_legacy_interaction, |sealed, ciphertext, tag| {
        // SAFETY: context is live and both setters accept valid NSString references.
        unsafe {
            let _: () = msg_send![&*context, setLocalizedReason: &*NSString::from_str(reason)];
            let _: () = msg_send![&*context, setLocalizedFallbackTitle: &*NSString::from_str("")];
        }
        decrypt_with_sealed_key(sealed, ciphertext, Some(&context), tag)
    })
}

fn check_legacy_interaction(sealed: &[u8], ciphertext: &[u8]) -> Result<Option<Owned>, KeyFailure> {
    let probe = new_context().ok_or(KeyFailure::Failed)?;
    // SAFETY: probe is a fresh LAContext. This attempt must never prompt.
    let _: () = unsafe { msg_send![&*probe, setInteractionNotAllowed: Bool::YES] };
    decrypt_payload(sealed, ciphertext, Some(&probe), true)
}

// A silent success must never reach the interactive path. Release the CFData
// without making a plaintext copy. Only the OS interaction errors yield None.
fn open_biometric<T>(
    handle: &str,
    (sealed, ciphertext, made_for): (Vec<u8>, Vec<u8>, Option<Vec<u8>>),
    enrolled: &[u8],
    probe: impl FnOnce(&[u8], &[u8]) -> Result<Option<T>, KeyFailure>,
    open: impl FnOnce(&[u8], &[u8], &[u8]) -> Result<SecretBytes, KeyFailure>,
) -> Result<SecretBytes, KeyFailure> {
    let check = set_check(made_for.as_deref(), enrolled);
    let classify_failure = |failure| after_set_check(failure, check);
    let tag = biometric_tag(handle);
    if tag.is_empty() && probe(&sealed, &ciphertext).map_err(classify_failure)?.is_some() {
        return Err(KeyFailure::Failed);
    }
    open(&sealed, &ciphertext, tag).map_err(classify_failure)
}

/// Rebuild an enclave key from its sealed copy and decrypt `ciphertext`
/// with it. `context` carries the biometric prompt for a bound key; the
/// device key has no rule and takes none. `expected_tag` must precede the
/// 32-byte secret inside the authenticated ECIES-GCM plaintext.
fn decrypt_with_sealed_key(
    sealed: &[u8],
    ciphertext: &[u8],
    context: Option<&AnyObject>,
    expected_tag: &[u8],
) -> Result<SecretBytes, KeyFailure> {
    let plaintext = decrypt_payload(sealed, ciphertext, context, false)?.ok_or(KeyFailure::Failed)?;
    secret_bytes(&SecretBytes(bytes_of(plaintext.obj())), expected_tag)
}

fn secret_bytes(plain: &[u8], expected_tag: &[u8]) -> Result<SecretBytes, KeyFailure> {
    match plain.strip_prefix(expected_tag) {
        Some(secret) if secret.len() == SECRET_BYTES => Ok(SecretBytes(secret.to_vec())),
        _ => Err(KeyFailure::Failed),
    }
}

fn decrypt_payload(sealed: &[u8], ciphertext: &[u8], context: Option<&AnyObject>, probe: bool) -> Result<Option<Owned>, KeyFailure> {
    let attrs = key_attributes();
    let private = dictionary();
    // SAFETY: attrs and private are live dictionaries, context if Some is a live LAContext, and kSec* statics are valid constants.
    unsafe {
        set(&private, kSecAttrIsPermanent, &number_bool(false));
        set(&attrs, kSecPrivateKeyAttrs, &private);
        if let Some(context) = context {
            set(&attrs, kSecUseAuthenticationContext, context);
        }
        let _: () = msg_send![&*attrs, setObject: &*data(sealed), forKey: &*NSString::from_str("toid")];
    }
    let mut err: CFErrorRef = std::ptr::null_mut();
    // SAFETY: attrs is a valid CFDictionary-bridged NSMutableDictionary and err is a valid out-pointer.
    let key = Owned::new(unsafe {
        SecKeyCreateRandomKey(&*attrs as *const AnyObject as CFTypeRef, &mut err)
    });
    let Some(key) = key else {
        let error = take_error(err);
        if probe && needs_interaction(&error) {
            return Ok(None);
        }
        return Err(rebuild_error(error));
    };

    let input = data(ciphertext);
    let mut err: CFErrorRef = std::ptr::null_mut();
    // SAFETY: key.0 is a live SecKeyRef, input is a live NSData, algorithm is a valid constant, and err is an out-pointer.
    let plaintext = Owned::new(unsafe {
        SecKeyCreateDecryptedData(
            key.0,
            kSecKeyAlgorithmECIESEncryptionCofactorVariableIVX963SHA256AESGCM,
            &*input as *const AnyObject as CFTypeRef,
            &mut err,
        )
    });
    match plaintext {
        Some(plaintext) => Ok(Some(plaintext)),
        None => {
            let error = take_error(err);
            if probe && needs_interaction(&error) { Ok(None) } else { Err(classify(error)) }
        }
    }
}

// A refused rebuild alone cannot establish loss of the passcode or enrollment.
fn rebuild_error(error: Option<(String, isize)>) -> KeyFailure {
    match classify(error) {
        KeyFailure::Cancelled => KeyFailure::Cancelled,
        _ => KeyFailure::Failed,
    }
}

fn classify(error: Option<(String, isize)>) -> KeyFailure {
    match error {
        Some((domain, code)) if domain == "com.apple.LocalAuthentication" => match code {
            LA_PASSCODE_NOT_SET => KeyFailure::Gone,
            LA_BIOMETRY_NOT_ENROLLED => KeyFailure::Unenrolled,
            LA_USER_CANCEL | LA_SYSTEM_CANCEL | LA_APP_CANCEL | LA_USER_FALLBACK
            | LA_AUTHENTICATION_FAILED | LA_BIOMETRY_LOCKOUT | LA_NOT_INTERACTIVE => {
                KeyFailure::Cancelled
            }
            _ => KeyFailure::Failed,
        },
        Some((domain, SEC_USER_CANCELED | SEC_INTERACTION_NOT_ALLOWED))
            if domain == "NSOSStatusErrorDomain" => KeyFailure::Cancelled,
        _ => KeyFailure::Failed,
    }
}

#[cfg(target_os = "macos")]
mod keychain;

// Runs on a Mac with a Secure Enclave; nothing here shows a prompt.
#[cfg(all(test, target_os = "macos"))]
mod tests;
