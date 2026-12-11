#![cfg(all(test, target_os = "macos"))]

use super::*;

#[test]
#[ignore = "needs a Secure Enclave; CI's macOS runners are VMs without one"]
fn a_sealed_secret_round_trips_through_its_handle() {
    // SAFETY: kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly is an immutable Security framework constant.
    let bound = || unsafe {
        seal_new_secret(kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, ACCESS_FLAGS, HANDLE_PREFIX, &[])
    };
    let (handle, secret) = bound().expect("this Mac has a Secure Enclave");
    let (sealed, ciphertext, _) = parse_handle(&with_set(handle.clone(), &[])).expect("the handle parses");
    assert!(sealed.len() > 100, "the enclave's sealed key is in the handle");
    assert!(ciphertext.len() > SECRET_BYTES);
    assert!(!handle.contains(&to_hex(&secret)), "the secret is not in the handle");
    let (_, other) = bound().unwrap();
    assert_ne!(secret, other, "every key seals a fresh secret");
}

#[test]
#[ignore = "needs a Secure Enclave; CI's macOS runners are VMs without one"]
fn the_device_key_opens_with_no_prompt() {
    let open = |h: &str| device_open_secret(h).map(|s| to_hex(&s));
    let (handle, secret) = create_device_key().expect("this Mac has a Secure Enclave");
    assert!(handle.starts_with(DEVICE_HANDLE_PREFIX));
    assert!(!handle.contains(&secret), "the secret is not in the handle");
    assert_eq!(open(&handle), Ok(secret.clone()));
    // A flipped byte of the sealed key or the ciphertext opens nothing.
    let mut flipped = handle.into_bytes();
    let last = flipped.len() - 1;
    flipped[last] = if flipped[last] == b'0' { b'1' } else { b'0' };
    assert!(open(&String::from_utf8(flipped).unwrap()).is_err());
    let (_, other) = create_device_key().unwrap();
    assert_ne!(secret, other, "every key seals a fresh secret");
}

#[test]
#[ignore = "needs a Secure Enclave; CI's macOS runners are VMs without one"]
fn a_relabelled_biometric_key_opens_nothing_and_never_prompts() {
    // SAFETY: kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly is an immutable Security framework constant.
    let (handle, _) = unsafe {
        seal_new_secret(kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, ACCESS_FLAGS, HANDLE_PREFIX, &[])
    }
    .expect("this Mac has a Secure Enclave");
    let relabelled = handle.replacen(HANDLE_PREFIX, DEVICE_HANDLE_PREFIX, 1);
    // A prompt here would hang the test; the context forbids one.
    assert_eq!(device_open_secret(&relabelled), Err(KeyFailure::Failed));
    let as_own = handle.replacen(HANDLE_PREFIX, OWN_STORAGE_HANDLE_PREFIX, 1);
    assert_eq!(own_storage_open_secret(&as_own), Err(KeyFailure::Failed));
}

#[test]
#[ignore = "needs a Secure Enclave; CI's macOS runners are VMs without one"]
fn own_storage_key_round_trips_and_never_crosses_with_device_key() {
    let (handle, secret) = own_storage_create().expect("this Mac has a Secure Enclave");
    // A Mac with an enclave never takes the keychain fallback (#1276).
    assert!(enclave_present());
    assert!(handle.starts_with(OWN_STORAGE_HANDLE_PREFIX));
    assert!(!handle.contains(&secret), "the secret is not in the handle");
    assert_eq!(own_storage_open(&handle), Ok(secret.clone()));
    // Relabelling an own-storage handle as a device wrap handle fails closed
    // because its authenticated ECIES plaintext is tagged (50 bytes != 32).
    let as_device = handle.replacen(OWN_STORAGE_HANDLE_PREFIX, DEVICE_HANDLE_PREFIX, 1);
    assert_eq!(device_open_secret(&as_device), Err(KeyFailure::Failed));
    // Symmetrically, a device wrap handle relabelled as own-storage fails the tag check.
    let (dev_handle, _) = create_device_key().expect("this Mac has a Secure Enclave");
    let dev_as_own = dev_handle.replacen(DEVICE_HANDLE_PREFIX, OWN_STORAGE_HANDLE_PREFIX, 1);
    assert_eq!(own_storage_open_secret(&dev_as_own), Err(KeyFailure::Failed));
    // A flipped byte of the ciphertext opens nothing.
    let mut flipped = handle.into_bytes();
    let last = flipped.len() - 1;
    flipped[last] = if flipped[last] == b'0' { b'1' } else { b'0' };
    assert_eq!(own_storage_open(&String::from_utf8(flipped).unwrap()), Err(KeyFailure::Failed));
}

#[test]
fn the_two_kinds_of_handle_never_cross() {
    assert!(parse_handle("sd1.00.00").is_none());
    assert!(parse_handle("so1.00.00").is_none());
    assert!(parse_handle_with("se1.00.00", DEVICE_HANDLE_PREFIX).is_none());
    assert!(parse_handle_with("so1.00.00", DEVICE_HANDLE_PREFIX).is_none());
    assert!(parse_handle_with("sd1.00.00", OWN_STORAGE_HANDLE_PREFIX).is_none());
    assert_eq!(device_open_secret("se1.00.00"), Err(KeyFailure::Failed));
    assert_eq!(device_open_secret("so1.00.00"), Err(KeyFailure::Failed));
    assert_eq!(own_storage_open_secret("sd1.00.00"), Err(KeyFailure::Failed));
    assert_eq!(own_storage_open_secret("se1.00.00"), Err(KeyFailure::Failed));
}

#[test]
fn a_null_reference_is_never_released() {
    // Every failed Security call hands back NULL; releasing it aborts.
    assert!(Owned::new(std::ptr::null()).is_none());
    assert!(take_error(std::ptr::null_mut()).is_none());
}

#[test]
fn a_malformed_handle_opens_nothing() {
    for bad in [
        "", "se1.", "se1.zz.00", "se1.00", "se1..00", "se1.0.00", "se1.00.00.00", "se3.00.00.00",
        "se2.", "se2.00.00", "se2.00.00.0", "se2.00.00.zz", "se2..00.00", "se2.00..00", "se2.00.00.00.00",
    ] {
        assert!(parse_handle(bad).is_none(), "{bad:?} parsed");
    }
    assert_eq!(open_secret("se1.zz.00", "reason"), Err(KeyFailure::Failed));
    assert_eq!(open_secret("se2.00.00.zz", "reason"), Err(KeyFailure::Failed));
}

#[test]
fn a_current_set_handle_carries_its_set_and_an_older_one_has_none() {
    assert_eq!(parse_handle("se2.0a.0b.0c"), Some((vec![0x0a], vec![0x0b], Some(vec![0x0c]))));
    assert_eq!(parse_handle("se2.0a.0b."), Some((vec![0x0a], vec![0x0b], Some(vec![]))));
    assert_eq!(parse_handle("se1.0a.0b"), Some((vec![0x0a], vec![0x0b], None)));
    let made = with_set("se2.0a.0b".to_owned(), &[0xce, 0x84]);
    assert_eq!(parse_handle(&made), Some((vec![0x0a], vec![0x0b], Some(vec![0xce, 0x84]))));
}

#[test]
fn new_keys_take_only_the_biometric_set_enrolled_now() {
    // kSecAccessControlBiometryAny and kSecAccessControlBiometryCurrentSet
    // (SecAccessControl.h), written out here so a change of
    // ACCESS_FLAGS cannot carry its test along.
    const BIOMETRY_ANY: usize = 1 << 1;
    const BIOMETRY_CURRENT_SET: usize = 1 << 3;
    assert_eq!(ACCESS_FLAGS & BIOMETRY_CURRENT_SET, BIOMETRY_CURRENT_SET);
    assert_eq!(ACCESS_FLAGS & BIOMETRY_ANY, 0);
    assert_eq!(ACCESS_FLAGS & PRIVATE_KEY_USAGE, PRIVATE_KEY_USAGE);
}

#[test]
fn only_a_different_set_on_both_sides_reads_as_changed() {
    assert_eq!(set_check(Some(&[1, 2]), &[1, 3]), SetCheck::Changed);
    assert_eq!(set_check(Some(&[1, 2]), &[1, 2]), SetCheck::Same);
    assert_eq!(set_check(None, &[1, 2]), SetCheck::AnySet);
    assert_eq!(set_check(Some(&[]), &[1, 2]), SetCheck::Unknown);
    assert_eq!(set_check(Some(&[1, 2]), &[]), SetCheck::Unknown);
}

#[test]
fn a_dead_current_set_key_never_reads_as_a_failure_to_retry() {
    use KeyFailure::*;
    let la = |code| Some(("com.apple.LocalAuthentication".to_owned(), code));
    let open = |error, check| after_set_check(classify(error), check);
    // A changed set: the enclave's refusal is the dead key.
    assert_eq!(open(Some(("CryptoTokenKit".to_owned(), -9)), SetCheck::Changed), Gone);
    assert_eq!(open(None, SetCheck::Changed), Gone);
    // A prompt answer that says nothing about the key stays a cancel,
    // also under a changed hash: the hash can drift with no set change.
    for code in [LA_USER_CANCEL, LA_SYSTEM_CANCEL, LA_APP_CANCEL, LA_USER_FALLBACK,
        LA_AUTHENTICATION_FAILED, LA_BIOMETRY_LOCKOUT, LA_NOT_INTERACTIVE]
    {
        assert_eq!(open(la(code), SetCheck::Changed), Cancelled, "LAError {code}");
    }
    // No hash to compare: the line, and the record stays.
    assert_eq!(open(None, SetCheck::Unknown), Unenrolled);
    assert_eq!(open(la(LA_USER_CANCEL), SetCheck::Unknown), Cancelled);
    // The same set, and an older key: as before.
    assert_eq!(open(None, SetCheck::Same), Failed);
    assert_eq!(open(None, SetCheck::AnySet), Failed);
    assert_eq!(open(la(LA_BIOMETRY_NOT_ENROLLED), SetCheck::Changed), Unenrolled);
    assert_eq!(open(la(LA_PASSCODE_NOT_SET), SetCheck::Same), Gone);
}

#[test]
#[ignore = "needs Touch ID enrolled on this Mac"]
fn the_enrolled_set_is_read_with_no_prompt_and_is_stable() {
    let read = || {
        let context = new_context().expect("LocalAuthentication is linked");
        assert_eq!(biometric_blocker(&context), None, "Touch ID is enrolled");
        enrolled_set(&context)
    };
    let first = read();
    assert!(!first.is_empty());
    assert_eq!(first, read());
}

#[test]
fn only_a_destroyed_key_reads_as_gone() {
    let la = |code| Some(("com.apple.LocalAuthentication".to_owned(), code));
    assert_eq!(classify(la(LA_BIOMETRY_NOT_ENROLLED)), KeyFailure::Unenrolled);
    assert_eq!(classify(la(LA_PASSCODE_NOT_SET)), KeyFailure::Gone);
    assert_eq!(classify(la(LA_USER_CANCEL)), KeyFailure::Cancelled);
    assert_eq!(classify(la(LA_BIOMETRY_LOCKOUT)), KeyFailure::Cancelled);
    assert_eq!(classify(la(-6)), KeyFailure::Failed);
    assert_eq!(classify(Some(("NSOSStatusErrorDomain".to_owned(), -50))), KeyFailure::Failed);
    assert_eq!(classify(Some(("NSOSStatusErrorDomain".to_owned(), SEC_USER_CANCELED))), KeyFailure::Cancelled);
    assert_eq!(classify(None), KeyFailure::Failed);
}
