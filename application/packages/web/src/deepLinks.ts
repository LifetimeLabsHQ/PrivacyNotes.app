import { invoke } from '@tauri-apps/api/core';
import { detectPlatform } from './devices';
import {
  allowLegacyShortcut,
  boundedLinkCall,
  discardShortcut,
  freshLegacyShortcut,
  missingLinkCommand,
  pendingShortcutClear,
} from './shortcutCleanup';
import { parseShortcut } from './noteShortcut';
import { parseCollabDeepLink } from './collab/joinLink';

/**
 * The one listener of the deep-link plugin: hands each address the OS opens to
 * its handler (`deepLinkOwner`), dropped if that handler is not listening.
 */
export type DeepLinkOwner = 'totp' | 'shortcut' | 'collab' | 'connection' | 'signIn';
const isStampedOwner = (owner: DeepLinkOwner) => owner === 'shortcut' || owner === 'collab';
/**
 * `launch`: the start address, read once per handler that asks. `open`: delivered
 * to the running app. `resume`: read when the app returns to the front, because
 * Android skips `open`. `getCurrent()` repeats, so a handler may see one twice.
 */
export type DeepLinkWay = 'launch' | 'open' | 'resume';
export type DeepLinkTaker = (url: string, way: DeepLinkWay, delivery?: number) => void;

/**
 * The handler an address belongs to. `otpauth://` goes to `'totp'` first so it
 * never reaches the OAuth or connection handlers, then a note shortcut
 * (`parseShortcut` is its only guard), then a connection return (`pn_connect`,
 * never for sign-in); the rest is sign-in's, which refuses a foreign callback.
 */
export function deepLinkOwner(url: string): DeepLinkOwner {
  if (/^otpauth(?:-migration)?:\/\//i.test(url.trim())) return 'totp';
  if (parseShortcut(url)) return 'shortcut';
  if (parseCollabDeepLink(url)) return 'collab';
  try {
    if (new URL(url).searchParams.has('pn_connect')) return 'connection';
  } catch {
    /* not an address: the sign-in handler refuses it */
  }
  return 'signIn';
}

type Plugin = typeof import('@tauri-apps/plugin-deep-link');
type Entry = { owner: DeepLinkOwner; take: DeepLinkTaker };

const entries = new Set<Entry>();
let wiring: Promise<Plugin> | null = null;
let unwire: (() => void) | null = null;
let generation = 0;

function deliver(urls: readonly string[] | null | undefined, way: DeepLinkWay, only?: Entry, delivery?: number): void {
  const present = (urls ?? []).filter((url): url is string => typeof url === 'string' && url !== '');
  const owned = present.map((url) => ({ url, owner: deepLinkOwner(url) }));
  for (const entry of only ? [only] : [...entries]) {
    if (!entries.has(entry)) continue;
    const mine = owned.find((item) => item.owner === entry.owner);
    if (!mine) continue;
    // One handler that throws must not skip the others, nor leave an
    // unhandled rejection on the resume path. The log names the handler
    // only: the address, and an error that may quote it, came from outside.
    try {
      if (delivery === undefined) entry.take(mine.url, way);
      else entry.take(mine.url, way, delivery);
    } catch {
      console.error('Deep-link handler failed:', entry.owner);
    }
  }
}

let suppressedLaunchPromise: Promise<boolean> | null = null;

/** True on a desktop updater restart whose replayed startup argv was suppressed
 *  in Rust (`lib.rs`). Blocks both `'launch'` and `'resume'` `getCurrent()`
 *  replays while leaving live `onOpenUrl` (`'open'`) arrivals untouched. */
function launchArgsSuppressed(): Promise<boolean> {
  if (detectPlatform() !== 'desktop') return Promise.resolve(false);
  if (!suppressedLaunchPromise) {
    suppressedLaunchPromise = import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke<{ relaunchSuppressedArgs?: unknown }>('updater_target_info'))
      .then((info) => info?.relaunchSuppressedArgs === true)
      .catch(() => false);
  }
  return suppressedLaunchPromise;
}

type Delivery = { urls: string[]; delivery: number };
let numbered = false;

async function readLinks(action: 'current' | 'activate' | 'take', opened?: string[]) {
  try {
    return await invoke<Delivery | string[]>('take_deep_links', { action });
  } catch (error) {
    if (!missingLinkCommand(error)) throw error;
    return opened ?? (await (await import('@tauri-apps/plugin-deep-link')).getCurrent()) ?? [];
  }
}

async function current(way: 'resume' | 'launch', only?: Entry) {
  if (only?.owner === 'totp') return takeTotp('launch', only);
  const recipients = only ? [only] : [...entries].filter((entry) => entry.owner !== 'totp');
  const shortcut = recipients.find((entry) => entry.owner === 'shortcut');
  const cutoff = shortcut && pendingShortcutClear();
  // Shortcut retirement must neither stall a sign-in nor let the pre-clear
  // snapshot reach the shortcut handler (deepLinkRouting.test.ts).
  if (shortcut && cutoff) {
    void discardShortcut(cutoff).then((ok) => {
      if (ok && entries.has(shortcut)) return readCurrent(way, [shortcut]);
    }).catch(() => {});
  }
  const ready = cutoff ? recipients.filter((entry) => entry.owner !== 'shortcut') : recipients;
  if (ready.length) await readCurrent(way, ready);
}

async function readCurrent(way: 'resume' | 'launch', recipients: Entry[]) {
  const result = await boundedLinkCall(readLinks('current'));
  if (!result || !recipients.some((entry) => entries.has(entry))) return;
  const urls = Array.isArray(result) ? result : result.urls;
  if (!Array.isArray(result)) numbered = true;
  for (const entry of recipients) {
    if (!isStampedOwner(entry.owner)) deliver(urls, way, entry);
  }
  for (const entry of recipients) {
    if (!isStampedOwner(entry.owner)) continue;
    if (Array.isArray(result)) {
      const url = urls.find((item) => deepLinkOwner(item) === entry.owner);
      if (url && await allowLegacyShortcut(url)) deliver([url], way, entry);
    } else deliver(urls, way, entry, result.delivery);
  }
}

async function takeTotp(way: DeepLinkWay, entry = [...entries].find((item) => item.owner === 'totp'), opened?: string[]) {
  if (!entry) return;
  const action = way === 'launch' ? 'activate' : 'take';
  const result = await readLinks(action, opened);
  if (Array.isArray(result)) deliver(result, way, entry);
  else deliver(result.urls, way, entry, result.delivery);
}

function wire(): Promise<Plugin> {
  if (wiring) return wiring;
  const mine = ++generation;
  wiring = (async () => {
    const plugin = await import('@tauri-apps/plugin-deep-link');
    // The plugin listener stays usable if the shell lacks numbered events
    // or the event subscription never completes (deepLinkRouting.test.ts).
    let off: (() => void) | undefined;
    let closed = false;
    const close = () => { closed = true; off?.(); };
    void import('@tauri-apps/api/event').then(({ listen }) =>
      listen<Delivery>('pn-shortcut-open', ({ payload }) => {
        if (!off || !numbered || mine !== generation) return;
        for (const entry of entries) {
          if (isStampedOwner(entry.owner)) deliver(payload.urls, 'open', entry, payload.delivery);
        }
      }),
    ).then((stop) => {
      if (closed) stop();
      else off = stop;
    }).catch(() => {});
    const unlisten = await plugin.onOpenUrl((urls) => {
      const ordinary = urls.filter((url) => typeof url === 'string' && deepLinkOwner(url) !== 'totp');
      const stamped = numbered && off;
      if (!stamped && ordinary.some((url) => isStampedOwner(deepLinkOwner(url)))) freshLegacyShortcut();
      deliver(stamped ? ordinary.filter((url) => !isStampedOwner(deepLinkOwner(url))) : ordinary, 'open');
      if (ordinary.length !== urls.length) void takeTotp('open', undefined, urls).catch(() => {});
    }).catch((error) => { close(); throw error; });
    if (mine !== generation) {
      close();
      unlisten();
      return plugin;
    }
    const onResume = () => {
      if (document.hidden) return;
      void launchArgsSuppressed().then((suppressed) => {
        if (suppressed || mine !== generation) return;
        return Promise.all([current('resume'), takeTotp('resume')]);
      }).catch(() => {
        /* transient plugin failure: the next resume asks again */
      });
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    unwire = () => {
      close();
      unlisten();
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
    return plugin;
  })();
  wiring.catch((e) => {
    console.error('Deep-link listener setup failed:', e);
    if (mine === generation) wiring = null;
  });
  return wiring;
}

function stopWhenEmpty(): void {
  if (entries.size > 0) return;
  generation++;
  wiring = null;
  numbered = false;
  suppressedLaunchPromise = null;
  unwire?.();
  unwire = null;
}

/**
 * Start handing `owner`'s addresses to `take`; with `launch`, the start address
 * comes first if it is `owner`'s. `ready` settles once the plugin listens (it
 * rejects when it cannot). `stop` ends this handler's turn; the last to stop
 * unregisters the plugin.
 */
export function takeDeepLinks(
  owner: DeepLinkOwner,
  take: DeepLinkTaker,
  options: { launch?: boolean } = {},
): { ready: Promise<void>; stop: () => void } {
  const entry: Entry = { owner, take };
  entries.add(entry);
  const plugin = wire();
  const ready = plugin.then(() => undefined);
  // A caller that does not wait for `ready` must not see an unhandled
  // rejection; one that waits still gets it.
  ready.catch(() => {});
  if (options.launch) {
    void plugin.then(async () => {
      if (!entries.has(entry)) return;
      if (await launchArgsSuppressed()) return;
      if (!entries.has(entry)) return;
      await current('launch', entry);
    }).catch(() => {
      /* logged by wire(), or the launch address could not be read */
    });
  }
  return {
    ready,
    stop: () => {
      if (!entries.delete(entry)) return;
      stopWhenEmpty();
    },
  };
}
