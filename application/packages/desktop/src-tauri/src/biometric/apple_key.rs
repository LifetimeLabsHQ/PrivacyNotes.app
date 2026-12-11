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
use objc2::rc::Retained;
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
/// The handle's version prefix: `se2.<sealed>.<ciphertext>.<set hash>`.
/// A handle with neither prefix opens nothing.
const HANDLE_PREFIX: &str = "se2.";
/// A key made under `.biometryAny`, before the current-set rule. It still
/// opens, and the web side replaces it at its next unlock.
const ANY_SET_HANDLE_PREFIX: &str = "se1.";
/// The device key's handle prefix (`device_create`), so neither kind of
/// handle opens through the other kind's call.
const DEVICE_HANDLE_PREFIX: &str = "sd1.";
/// The own storage device key's handle prefix (`own_storage_create`). Its
/// ECIES-GCM plaintext carries `OWN_STORAGE_PAYLOAD_TAG` in front of the
/// 32-byte secret, so a handle relabelled between `so1.` and `sd1.` fails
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
    // SAFETY: bytes is valid for bytes.len() bytes and NSData dataWithBytes:length: copies the buffer.
    unsafe { msg_send![class, dataWithBytes: bytes.as_ptr() as *const c_void, length: bytes.len()] }
}

fn bytes_of(data: &AnyObject) -> Vec<u8> {
    // SAFETY: data is a valid NSData instance and length returns its byte count.
    let len: usize = unsafe { msg_send![data, length] };
    // SAFETY: data is a valid NSData instance and bytes returns a pointer valid for its length.
    let ptr: *const u8 = unsafe { msg_send![data, bytes] };
    if len == 0 || ptr.is_null() {
        return Vec::new();
    }
    // SAFETY: ptr is non-null and points to len initialized bytes owned by data for the duration of this copy.
    unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec()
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

fn random_secret() -> Option<[u8; SECRET_BYTES]> {
    let mut out = [0u8; SECRET_BYTES];
    // SAFETY: out is a valid mutable buffer of SECRET_BYTES and null selects kSecRandomDefault.
    let status = unsafe { SecRandomCopyBytes(std::ptr::null(), SECRET_BYTES, out.as_mut_ptr()) };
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

/// A sealed `se2.` handle with the set hash it was made under appended.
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

pub fn key_create(
    _app: &tauri::AppHandle,
    reason: String,
    _cancel_label: String,
) -> Result<(String, String), KeyFailure> {
    let context = new_context().ok_or(KeyFailure::Unsupported)?;
    if biometric_blocker(&context).is_some() {
        return Err(KeyFailure::Unsupported);
    }
    let set = enrolled_set(&context);
    let (handle, secret) = seal_new_secret(
        // SAFETY: kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly is an immutable Security framework constant.
        unsafe { kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly },
        ACCESS_FLAGS,
        HANDLE_PREFIX,
        &[],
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
) -> Result<(String, [u8; SECRET_BYTES]), KeyFailure> {
    let attrs = enclave_key_attributes(protection, flags).ok_or(KeyFailure::Unsupported)?;
    let mut err: CFErrorRef = std::ptr::null_mut();
    // SAFETY: attrs is a valid CFDictionary-bridged NSMutableDictionary and err is a valid out-pointer.
    let key = Owned::new(unsafe {
        SecKeyCreateRandomKey(&*attrs as *const AnyObject as CFTypeRef, &mut err)
    });
    let Some(key) = key else {
        take_error(err);
        return Err(KeyFailure::Unsupported);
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
    let mut payload = Vec::with_capacity(payload_tag.len() + SECRET_BYTES);
    payload.extend_from_slice(payload_tag);
    payload.extend_from_slice(&secret);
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
        take_error(err);
        return Err(KeyFailure::Unsupported);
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
    create_device_key()
}

pub fn device_open(_app: &tauri::AppHandle, handle: String) -> Result<String, KeyFailure> {
    device_open_secret(&handle).map(|secret| to_hex(&secret))
}

fn create_device_key() -> Result<(String, String), KeyFailure> {
    let (handle, secret) = seal_new_secret(
        // SAFETY: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly is an immutable Security framework constant.
        unsafe { kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly },
        PRIVATE_KEY_USAGE,
        DEVICE_HANDLE_PREFIX,
        &[],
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
fn device_open_secret(handle: &str) -> Result<Vec<u8>, KeyFailure> {
    let (sealed, ciphertext) = parse_handle_with(handle, DEVICE_HANDLE_PREFIX).ok_or(KeyFailure::Failed)?;
    let context = new_context().ok_or(KeyFailure::Failed)?;
    // SAFETY: context is a live LAContext and setInteractionNotAllowed: takes a Bool.
    let _: () = unsafe { msg_send![&*context, setInteractionNotAllowed: Bool::YES] };
    decrypt_with_sealed_key(&sealed, &ciphertext, Some(&*context), &[]).map_err(|_| KeyFailure::Failed)
}

/// Own storage's device key (src/own_storage/store.rs): an enclave key
/// bound to its own purpose via `OWN_STORAGE_HANDLE_PREFIX` and the
/// authenticated `OWN_STORAGE_PAYLOAD_TAG`, so `device_key_open` never
/// opens it even if the handle prefix is rewritten.
pub fn own_storage_create() -> Result<(String, String), KeyFailure> {
    let made = own_storage_enclave_create();
    #[cfg(target_os = "macos")]
    if made == Err(KeyFailure::Unsupported) && !enclave_present() {
        return keychain::create().map(|(handle, secret)| (handle, to_hex(&secret)));
    }
    made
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
    #[cfg(target_os = "macos")]
    if handle.starts_with(keychain::PREFIX) {
        return keychain::open(handle).map(|secret| to_hex(&secret));
    }
    own_storage_open_secret(handle).map(|secret| to_hex(&secret))
}

/// Whether this Mac can make an enclave key at all: only a Mac that cannot
/// takes the keychain, so a passing failure never moves a key off the enclave.
#[cfg(target_os = "macos")]
fn enclave_present() -> bool {
    // SAFETY: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly is an immutable Security framework constant.
    let Some(attrs) = enclave_key_attributes(unsafe { kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly }, PRIVATE_KEY_USAGE) else {
        return false;
    };
    let mut err: CFErrorRef = std::ptr::null_mut();
    // SAFETY: attrs is a valid CFDictionary-bridged NSMutableDictionary and err is a valid out-pointer.
    let key = Owned::new(unsafe { SecKeyCreateRandomKey(&*attrs as *const AnyObject as CFTypeRef, &mut err) });
    take_error(err);
    key.is_some()
}

fn own_storage_open_secret(handle: &str) -> Result<Vec<u8>, KeyFailure> {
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
    open_secret(&handle, &reason).map(|secret| to_hex(&secret))
}

/// Nothing to delete: the key lives only in the handle the web side drops.
pub fn key_delete(_app: &tauri::AppHandle, _handle: String) {}

/// A bound handle: the sealed key, the ciphertext, and the set hash of a
/// current-set key (None for an `se1.` key, which has no set to compare).
#[allow(clippy::type_complexity)]
fn parse_handle(handle: &str) -> Option<(Vec<u8>, Vec<u8>, Option<Vec<u8>>)> {
    if let Some(rest) = handle.strip_prefix(HANDLE_PREFIX) {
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

/// Rebuild the enclave key from its sealed copy and decrypt the secret.
/// Blocks while the biometric prompt is up, so never on the main thread.
fn open_secret(handle: &str, reason: &str) -> Result<Vec<u8>, KeyFailure> {
    let (sealed, ciphertext, made_for) = parse_handle(handle).ok_or(KeyFailure::Failed)?;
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
    let check = set_check(made_for.as_deref(), &enrolled_set(&context));
    // SAFETY: context is a live LAContext and both setters accept valid NSString references.
    unsafe {
        let _: () = msg_send![&*context, setLocalizedReason: &*NSString::from_str(reason)];
        // An empty title hides the "Enter Password" button: the app's own
        // PIN and phrase are the fallback, and the rule refuses a password.
        let _: () = msg_send![&*context, setLocalizedFallbackTitle: &*NSString::from_str("")];
    }
    decrypt_with_sealed_key(&sealed, &ciphertext, Some(&*context), &[])
        .map_err(|failure| after_set_check(failure, check))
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
) -> Result<Vec<u8>, KeyFailure> {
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
        // The enclave would not take its sealed copy back. That alone does
        // not prove the key is destroyed, and `gone` removes a door, so
        // only the checks above (no biometric enrolled, no passcode) say
        // `gone`; this says `failed`, and the record stays.
        take_error(err);
        return Err(KeyFailure::Failed);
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
        Some(plaintext) => {
            let plain = bytes_of(plaintext.obj());
            match plain.strip_prefix(expected_tag) {
                Some(secret) if secret.len() == SECRET_BYTES => Ok(secret.to_vec()),
                _ => Err(KeyFailure::Failed),
            }
        }
        None => Err(classify(take_error(err))),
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
        Some((_, SEC_USER_CANCELED)) => KeyFailure::Cancelled,
        _ => KeyFailure::Failed,
    }
}

#[cfg(target_os = "macos")]
mod keychain;

// Runs on a Mac with a Secure Enclave; nothing here shows a prompt.
#[cfg(all(test, target_os = "macos"))]
mod tests;
