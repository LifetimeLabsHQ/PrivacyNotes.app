/**
 * Release switch for Phone Autofill & Passkeys (iOS AutoFill Credential
 * Provider + Android AutofillService & Credential Manager).
 * Enabled by default across iOS and Android builds.
 * Spec: docs/internal/plans/mobile-password-manager.md (decision D12)
 */

const PHONE_AUTOFILL_RELEASED = true;

function phoneAutofillReleased(): boolean {
  const buildFlag = typeof __PN_ENABLE_PHONE_AUTOFILL__ !== 'undefined' && __PN_ENABLE_PHONE_AUTOFILL__;
  return PHONE_AUTOFILL_RELEASED || buildFlag || import.meta.env.DEV;
}

/** True when built for iOS or Android native shell. */
export function isPhoneAutofillPlatform(): boolean {
  const platform = typeof __PN_BUILD_PLATFORM__ === 'string' ? __PN_BUILD_PLATFORM__ : '';
  return platform === 'ios' || platform === 'android';
}

/** True when Phone autofill UI may be shown (including the Demo info callout). */
export function isPhoneAutofillShown(): boolean {
  return isPhoneAutofillPlatform() && phoneAutofillReleased();
}
