/**
 * A sealed-writer tab announces on this channel at boot; a reader-release tab
 * that hears it reloads once (a one-shot marker stops any loop), and a pagehide
 * flush stash keeps an in-flight edit. A sealed-writer tab never reloads.
 */
import { isDemoMode } from './demo';
import { sealedWritesOn } from './localSeal';

const CHANNEL = 'pn-writer-gen';
const SEALED_ACTIVE = 'sealed-writer-active';
const RELOADED_MARKER = 'pn:writer-gen-reloaded';

export function initWriterGenListener(): void {
  if (isDemoMode()) return;
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (ev: MessageEvent) => {
    if (ev.data !== SEALED_ACTIVE) return;
    // A sealed-writer tab hearing another sealed writer needs nothing:
    // only reader-mode tabs retire themselves. This is also what makes
    // a reload loop between two writer tabs impossible.
    if (sealedWritesOn()) return;
    try {
      if (sessionStorage.getItem(RELOADED_MARKER)) return;
      sessionStorage.setItem(RELOADED_MARKER, '1');
    } catch {
      // Unreadable sessionStorage: reload anyway - the marker only
      // guards against repeats, and one reload is the desired outcome.
    }
    window.location.reload();
  };
}

/** The writer release announces itself once at boot, retiring any
 *  reader-mode tabs of the same origin. */
export function announceSealedWriter(): void {
  if (isDemoMode()) return;
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(SEALED_ACTIVE);
  channel.close();
}
