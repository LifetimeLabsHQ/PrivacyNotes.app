/**
 * Where this build can take a storage's secret (own storage, PR 4; O11): every
 * native app (desktop on macOS, Windows and Linux; iOS; Android direct APK and
 * Google Play). Not the web app (4.4: only its developer build has a field of
 * its own for it; D2). The setup, the restore's entry and S5's notice follow this.
 * Spec: docs/contrib/own-storage.md (O11, D2, 8.2 S5)
 */
import { inNativeShell } from './appShell';

/** Whether this build can ask for a storage's secret in a window or sheet of its own. */
export function storageSecretPromptHere(): boolean {
  return inNativeShell();
}
