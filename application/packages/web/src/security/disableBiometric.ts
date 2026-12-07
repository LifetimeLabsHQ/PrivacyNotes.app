import {
  hasPinWrappedPhrase,
  localPinWrapOpens,
  removeBiometricCredential,
  unlockWithBiometricDetailed,
} from '../biometric';
import { persistStoredPhrase } from '../phraseAtRest';
import type { UserSettings } from '../userSettings';

export type DisableBiometricResult =
  | { ok: true }
  | { ok: false; errorKey: 'lockScreen.biometricFailed' | 'appLock.phraseNotSaved' };

/**
 * Disable biometric unlock on this device in the one safe order:
 * verify the biometric (unless the OS already destroyed the key), put the
 * phrase back at rest first when the fingerprint was this device's last door,
 * and only then remove the enrollment and clear appLockEnabled if needed.
 *
 * Shared by BiometricTab and PinTab's duress-PIN warning callout so both keep
 * the exact same persistence invariant (tests/appLockSwitchOrder.test.ts).
 */
export async function disableBiometricUnlock({
  phrase,
  userSettings,
  onSettingsChange,
  promptLabel,
  cancelLabel,
}: {
  phrase: string;
  userSettings: UserSettings;
  onSettingsChange: (next: UserSettings, base: UserSettings) => void;
  promptLabel: string;
  cancelLabel: string;
}): Promise<DisableBiometricResult> {
  const proof = await unlockWithBiometricDetailed(promptLabel, cancelLabel);
  if (!proof.phrase && proof.failure !== 'gone') {
    return { ok: false, errorKey: 'lockScreen.biometricFailed' };
  }
  // Evaluate after the interactive prompt (and re-check after the device-key
  // await) so a concurrent PIN-wrap removal while the OS dialog was open still
  // puts the phrase back at rest before dropping the biometric credential.
  const lastDoor = !hasPinWrappedPhrase() || !(await localPinWrapOpens()) || !hasPinWrappedPhrase();
  if (lastDoor && !(await persistStoredPhrase(phrase))) {
    return { ok: false, errorKey: 'appLock.phraseNotSaved' };
  }
  removeBiometricCredential('user-disable');
  if (lastDoor) {
    onSettingsChange({ ...userSettings, appLockEnabled: false }, userSettings);
  }
  return { ok: true };
}
