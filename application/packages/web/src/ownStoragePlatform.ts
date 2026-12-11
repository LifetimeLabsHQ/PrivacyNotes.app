/**
 * Where this build can take a storage's secret: every native app, not the web
 * app (only its developer build has a field for it). The setup, the restore's
 * entry and S5's notice follow this.
 */
import { inNativeShell } from './appShell';

/** Whether this build can ask for a storage's secret in a window or sheet of its own. */
export function storageSecretPromptHere(): boolean {
  return inNativeShell();
}
