/**
 * The clipboard, from the background: Chrome's offscreen document or
 * Firefox's background page. A copied secret is cleared on the chosen schedule, only
 * if the clipboard still holds it; session storage keeps a hash, never the value.
 */
import { browser } from 'wxt/browser';
import { hashHex } from '@notes/shared/extension';
import type { OffscreenMessage } from './messages';
import { withClipboard } from './accountStore';
import { readPrefs } from './prefs';

export const CLEAR_ALARM = 'clear-clipboard';
const CLEAR_KEY = 'clipboardHash';

const hasDom = () => typeof document !== 'undefined' && typeof DOMParser === 'function';

let offscreenPending: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  const chromeApi = (globalThis as { chrome?: typeof browser & { offscreen?: { createDocument: (o: unknown) => Promise<void> }; runtime: { getContexts?: (f: unknown) => Promise<unknown[]> } } }).chrome;
  if (!chromeApi?.offscreen) return;
  if (offscreenPending) return offscreenPending;
  offscreenPending = (async () => {
    const url = browser.runtime.getURL('/offscreen.html');
    const open = (await chromeApi.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })) ?? [];
    if (open.length) return;
    await chromeApi.offscreen!.createDocument({
      url,
      reasons: ['DOM_PARSER', 'CLIPBOARD'],
      justification: 'Turn a page the person clips into a note, and copy or clear a value they asked to copy.',
    }).catch(() => undefined);
  })().finally(() => {
    offscreenPending = null;
  });
  return offscreenPending;
}

export function offscreen<T>(msg: OffscreenMessage): Promise<T> {
  return ensureOffscreen().then(() => browser.runtime.sendMessage(msg) as Promise<T>);
}

export async function writeClipboard(text: string): Promise<boolean> {
  if (hasDom()) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  try {
    return Boolean(await offscreen<boolean>({ target: 'offscreen', type: 'copy', text }));
  } catch {
    return false;
  }
}

async function readClipboard(): Promise<string | null> {
  try {
    if (hasDom()) return await navigator.clipboard.readText();
    return await offscreen<string>({ target: 'offscreen', type: 'read' });
  } catch {
    return null;
  }
}

const rawHash = (text: string) => hashHex(new TextEncoder().encode(`pn-clipboard:${text}`));
const valueHash = (text: string) => rawHash(text.replace(/\r\n?/g, '\n'));
type Marker = { hash: string; id: string; when: number };

async function marker(): Promise<Marker | undefined> {
  const saved = (await browser.storage.session.get(CLEAR_KEY))[CLEAR_KEY];
  if (typeof saved === 'string') return { hash: saved, id: saved, when: 0 };
  return saved as Marker | undefined;
}

async function scheduleClear(text: string): Promise<void> {
  const seconds = (await readPrefs()).clearClipboard;
  if (!seconds) {
    await browser.storage.session.remove(CLEAR_KEY);
    await browser.alarms.clear(CLEAR_ALARM);
    return;
  }
  const id = crypto.randomUUID();
  const when = Date.now() + seconds * 1000;
  await browser.storage.session.set({ [CLEAR_KEY]: { hash: valueHash(text), id, when } });
  // Chrome can defer short alarms. Keep the alarm for worker restarts.
  if (seconds < 30) {
    AbortSignal.timeout(seconds * 1000).addEventListener('abort', () => {
      void withClipboard(() => clearMatching(id)).catch(() => undefined);
    }, { once: true });
  }
  await browser.alarms.create(CLEAR_ALARM, { when });
}

export function copySecret(text: string): Promise<boolean> {
  return withClipboard(async () => {
    const ok = await writeClipboard(text);
    if (ok) await scheduleClear(text);
    return ok;
  });
}

async function clearMatching(id?: string, scheduledTime?: number): Promise<void> {
  const want = await marker();
  if (!want || (id && want.id !== id) || (scheduledTime !== undefined && scheduledTime < want.when)) return;
  const now = await readClipboard();
  if ((await marker())?.id !== want.id) return;
  if (now !== null && (want.when === 0 ? rawHash(now) : valueHash(now)) === want.hash) await writeClipboard('');
  if ((await marker())?.id === want.id) await browser.storage.session.remove(CLEAR_KEY);
}

export function clearIfStill(scheduledTime?: number): Promise<void> {
  return withClipboard(() => clearMatching(undefined, scheduledTime));
}
