/**
 * Release switch for Phone Autofill & Passkeys (iOS AutoFill Credential
 * Provider + Android AutofillService & Credential Manager).
 * Enabled by default across iOS and Android builds.
 */

const PHONE_AUTOFILL_RELEASED = true;

/** True when built for iOS or Android native shell. */
export function isPhoneAutofillPlatform(): boolean {
  const platform = typeof __PN_BUILD_PLATFORM__ === 'string' ? __PN_BUILD_PLATFORM__ : '';
  return platform === 'ios' || platform === 'android';
}

/** True when Phone autofill UI may be shown (including the Demo info callout). */
export function isPhoneAutofillShown(): boolean {
  return isPhoneAutofillPlatform() && PHONE_AUTOFILL_RELEASED;
}
