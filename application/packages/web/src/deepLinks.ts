import { detectPlatform } from './devices';
import { parseShortcut } from './noteShortcut';

/**
 * The one listener of the deep-link plugin: hands each address the OS opens to
 * its handler (`deepLinkOwner`), dropped if that handler is not listening.
 */
export type DeepLinkOwner = 'totp' | 'shortcut' | 'connection' | 'signIn';
/**
 * `launch`: the start address, read once per handler that asks. `open`: delivered
 * to the running app. `resume`: read when the app returns to the front, because
 * Android skips `open`. `getCurrent()` repeats, so a handler may see one twice.
 */
export type DeepLinkWay = 'launch' | 'open' | 'resume';
export type DeepLinkTaker = (url: string, way: DeepLinkWay) => void;

/**
 * The handler an address belongs to. `otpauth://` goes to `'totp'` first so it
 * never reaches the OAuth or connection handlers, then a note shortcut
 * (`parseShortcut` is its only guard), then a connection return (`pn_connect`,
 * never for sign-in); the rest is sign-in's, which refuses a foreign callback.
 */
export function deepLinkOwner(url: string): DeepLinkOwner {
  if (/^otpauth(?:-migration)?:\/\//i.test(url.trim())) return 'totp';
  if (parseShortcut(url)) return 'shortcut';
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

function deliver(urls: readonly string[] | null | undefined, way: DeepLinkWay, only?: Entry): void {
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
      entry.take(mine.url, way);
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

function wire(): Promise<Plugin> {
  if (wiring) return wiring;
  const mine = ++generation;
  wiring = (async () => {
    const plugin = await import('@tauri-apps/plugin-deep-link');
    const unlisten = await plugin.onOpenUrl((urls) => deliver(urls, 'open'));
    if (mine !== generation) {
      unlisten();
      return plugin;
    }
    const onResume = () => {
      if (document.hidden) return;
      void launchArgsSuppressed().then((suppressed) => {
        if (suppressed || mine !== generation) return;
        return plugin.getCurrent().then((urls) => deliver(urls, 'resume'));
      }).catch(() => {
        /* transient plugin failure: the next resume asks again */
      });
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    unwire = () => {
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
    void plugin.then(async (p) => {
      if (!entries.has(entry)) return;
      if (await launchArgsSuppressed()) return;
      if (!entries.has(entry)) return;
      deliver(await p.getCurrent(), 'launch', entry);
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
