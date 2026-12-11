import {
  hasPinWrappedPhrase,
  localPinWrapOpens,
  removeBiometricCredential,
  unlockWithBiometricDetailed,
} from '../biometric';
import { holdLockReload } from '../lockReload';
import { persistStoredPhrase } from '../phraseAtRest';
import type { UserSettings } from '../userSettings';

export type DisableBiometricResult =
  | { ok: true }
  | { ok: false; errorKey: 'lockScreen.biometricFailed' | 'appLock.phraseNotSaved' };

/**
 * Disables biometric unlock in the one safe order: verify the biometric (unless
 * the OS destroyed the key), put the phrase back at rest when this was the
 * device's last door, only then drop the enrollment and, in that last-door case,
 * appLockEnabled. BiometricTab and PinTab share it.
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
  // A lock that fires while the prompt waits for a finger holds its reload
  // until the change is stored (lockReload.ts); the lock screen still comes up.
  const releaseLockReload = holdLockReload();
  try {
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
  } finally {
    releaseLockReload();
  }
}
