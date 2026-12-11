/**
 * The passkey relay, the extension's isolated world in each frame the page script runs in: it
 * carries a request to the background and takes answers only from our own pages, by address.
 * No ack (so the page uses the browser) when a guard refuses or the runtime is gone.
 */
import { browser } from 'wxt/browser';
import { passkeysReleased } from '../src/passkeyRelease';
import {
  fromOwnPage,
  isOurOrigin,
  REQUEST_MAX_CHARS,
  REQUEST_MAX_MS,
  type DoorReply,
  type PageMessage,
  type PasskeyAnswerMessage,
  type PasskeyKind,
  type PasskeyRequestMessage,
  type PasskeyResult,
  type PasskeyUnloadMessage,
} from '../src/passkeyWire';

export default defineContentScript({
  // The pages are the background's registration (`syncPasskeyScripts`,
  // PASSKEY_MATCHES): none here, so the manifest gains no host permission.
  matches: [],
  runAt: 'document_start',
  allFrames: true,
  // Registered by the background only while the switch is on.
  registration: 'runtime',
  // WXT's own "started" message would reach the page's listeners.
  noScriptStartedPostMessage: true,
  main() {
    if (!passkeysReleased()) return;
    if (self.origin === 'null' || !isSecureContext || isOurOrigin(location.origin)) return;
    const g = globalThis as { __pnPasskeyRelay?: boolean };
    if (g.__pnPasskeyRelay) return;
    g.__pnPasskeyRelay = true;
    relay();
  },
});

/** Send to the background, or null when the runtime is gone (an orphaned
 *  script throws at once in Chrome and Edge). */
function trySend<T>(message: unknown): Promise<T> | null {
  try {
    if (!browser.runtime?.id) return null;
    return browser.runtime.sendMessage(message) as Promise<T>;
  } catch {
    return null;
  }
}

/** The options' length as JSON, as the door measures them; a value with no
 *  JSON form counts as too large. */
function jsonSize(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? Infinity;
  } catch {
    return Infinity;
  }
}

/** Whether every ancestor frame shares `origin` with this document. */
function isSameOriginWithAncestors(origin: string): boolean {
  if (window.top === window) return true;
  const ancestors = (location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins;
  if (ancestors && ancestors.length > 0) {
    for (let i = 0; i < ancestors.length; i++) if (ancestors[i] !== origin) return false;
    return true;
  }
  try {
    let w: Window = window;
    while (w !== w.parent) {
      w = w.parent;
      if (w.location.origin !== origin) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Whether this frame is allowed by Permissions Policy to run WebAuthn. Checked
 *  in the isolated world via native `Document.prototype` getters so page scripts
 *  and `<img name="permissionsPolicy">` DOM clobbering cannot bypass it. */
function frameAllowed(kind: PasskeyKind): boolean {
  if (window.top === window) return true;
  const readPolicy = (prop: 'permissionsPolicy' | 'featurePolicy') => {
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, prop);
    const val = desc?.get?.call(document) as { allowsFeature?: (feature: string) => boolean } | undefined;
    return val && typeof val.allowsFeature === 'function' ? val : null;
  };
  const policy = readPolicy('permissionsPolicy') ?? readPolicy('featurePolicy');
  if (!policy) return true;
  const feature = kind === 'create' ? 'publickey-credentials-create' : 'publickey-credentials-get';
  try {
    return policy.allowsFeature!(feature);
  } catch {
    return true;
  }
}

/** Max time to wait for a visible top-frame document to finish receiving focus
 *  after a redirect or inline-dropdown click before dropping a passive `get`. */
const FOCUS_SETTLE_MS = 120;

function relay(): void {
  const origin = location.origin;
  /** Requests in flight, each with the timer that ends it. */
  const open = new Map<string, ReturnType<typeof setTimeout>>();
  /** The background's reply to each open `passkey-request`; at most one. */
  const replies = new Map<string, Promise<unknown>>();
  /** Passive `get` requests briefly waiting for document focus to settle. */
  const settling = new Map<string, () => void>();
  const post = (msg: PageMessage) => window.postMessage(msg, origin);
  const answer = (id: string, result: PasskeyResult) => {
    const timer = open.get(id);
    if (timer === undefined) return;
    clearTimeout(timer);
    open.delete(id);
    replies.delete(id);
    post({ pn: 'passkey-answer', id, result });
  };
  const armTimeout = (id: string) => {
    open.set(id, setTimeout(() => answer(id, { kind: 'error', name: 'NotAllowedError' }), REQUEST_MAX_MS));
  };
  /** Ack only a request that went out; the time-out answers what the
   *  browser's own prompt says when it times out. */
  const start = (id: string, sent: Promise<unknown>, onReply: (reply: unknown) => PasskeyResult) => {
    armTimeout(id);
    post({ pn: 'passkey-ack', id });
    sent.then((reply) => answer(id, onReply(reply)), () => answer(id, { kind: 'fallback', waitFocus: false }));
  };

  const forwardRequest = (
    id: string,
    kind: PasskeyKind,
    options: PasskeyRequestMessage['options'],
    active: boolean,
    hasBeenActive: boolean,
    visible: boolean,
    focused: boolean,
  ) => {
    if (open.has(id) || replies.size > 0 || jsonSize(options) > REQUEST_MAX_CHARS) return;
    const sameOriginWithAncestors = isSameOriginWithAncestors(origin);
    const request: PasskeyRequestMessage = {
      type: 'passkey',
      id,
      kind,
      options,
      active,
      ...(hasBeenActive ? { hasBeenActive: true } : {}),
      visible,
      focused,
      ...(sameOriginWithAncestors ? {} : { sameOriginWithAncestors: false }),
    };
    const sent = trySend<DoorReply | undefined>(request);
    // No runtime: no ack, so the page script calls the browser at once.
    if (!sent) return;
    // A refusal or no answer: the browser's prompt. A prompt: the popup answers.
    replies.set(id, sent);
    armTimeout(id);
    post({ pn: 'passkey-ack', id });
    sent.then(
      (reply) => {
        if (reply?.kind !== 'prompt') answer(id, { kind: 'fallback', waitFocus: false });
      },
      () => answer(id, { kind: 'fallback', waitFocus: false }),
    );
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== origin) return;
    const msg = event.data as PageMessage | null;
    if (!msg || typeof msg !== 'object' || typeof msg.id !== 'string' || msg.id.length > 64) return;
    if (msg.pn === 'passkey-abort') {
      const cancelSettle = settling.get(msg.id);
      if (cancelSettle) {
        cancelSettle();
        return;
      }
      if (!open.has(msg.id)) return;
      clearTimeout(open.get(msg.id));
      open.delete(msg.id);
      // After the request's reply: an abort the door reads while it still
      // decides the request would find nothing and be lost.
      const id = msg.id;
      const send = () => void trySend({ type: 'passkey-abort', id })?.catch(() => undefined);
      (replies.get(id) ?? Promise.resolve()).then(send, send);
      replies.delete(id);
      return;
    }
    if (open.has(msg.id) || settling.has(msg.id)) return;
    if (msg.pn === 'passkey-uvpa') {
      const sent = trySend<{ available?: boolean }>({ type: 'passkey-uvpa' });
      if (sent) start(msg.id, sent, (r) => ((r as { available?: boolean } | undefined)?.available === true ? { kind: 'available' } : { kind: 'fallback', waitFocus: false }));
      return;
    }
    if (msg.pn !== 'passkey-request' || (msg.kind !== 'create' && msg.kind !== 'get')) return;
    if (!frameAllowed(msg.kind)) return;
    const topFrame = window.top === window;
    // A site may not open the save prompt on its own. A top-level
    // visible, focused page whose transient activation expired during a slow
    // server round-trip still passes if the user already interacted with it.
    const active = navigator.userActivation?.isActive === true;
    const hasBeenActive = navigator.userActivation?.hasBeenActive === true;
    const visible = document.visibilityState === 'visible';
    const focused = document.hasFocus();
    if (msg.kind === 'create' && !active && (!topFrame || !hasBeenActive || !visible || !focused)) return;
    // A sign-in with no user activation only leaves a visible, focused top
    // document (a background, hidden or framed document never wakes the door).
    // On a visible top-frame redirect (or just after an inline dropdown click),
    // wait briefly inside the ack window for focus to settle before dropping.
    if (msg.kind === 'get' && !active) {
      if (!topFrame || !visible) return;
      if (!focused) {
        if (replies.size > 0 || jsonSize(msg.options) > REQUEST_MAX_CHARS) return;
        const id = msg.id;
        const options = msg.options;
        const cleanup = () => {
          window.removeEventListener('focus', check);
          clearTimeout(deadline);
          settling.delete(id);
        };
        const check = () => {
          if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
          cleanup();
          forwardRequest(id, 'get', options, navigator.userActivation?.isActive === true, navigator.userActivation?.hasBeenActive === true, true, true);
        };
        const deadline = setTimeout(cleanup, FOCUS_SETTLE_MS);
        settling.set(id, cleanup);
        window.addEventListener('focus', check);
        return;
      }
    }
    // One request at a time per document, and none the door would refuse for
    // its size, so a page cannot keep the background's queue busy.
    forwardRequest(msg.id, msg.kind, msg.options, active, hasBeenActive, visible, focused);
  });

  // A real unload (trusted `pagehide`) ends the open requests as `passkey-unload`, so the background
  // never drops a live prompt on Firefox's noisy `status=loading`, and an unload is no abort strike.
  // Trusted events only: a page that fakes `pagehide` would dodge the abort strikes.
  window.addEventListener('pagehide', (e) => {
    if (!e.isTrusted) return;
    for (const cancel of settling.values()) cancel();
    settling.clear();
    for (const [id, timer] of open) {
      clearTimeout(timer);
      const send = () => void trySend({ type: 'passkey-unload', id } satisfies PasskeyUnloadMessage)?.catch(() => undefined);
      (replies.get(id) ?? Promise.resolve()).then(send, send);
    }
    open.clear();
    replies.clear();
  });

  browser.runtime.onMessage.addListener((msg: PasskeyAnswerMessage, sender) => {
    if (msg?.type !== 'passkey-answer' || !fromOwnPage(sender, browser.runtime.id, browser.runtime.getURL('/'))) return;
    if (typeof msg.id === 'string' && msg.result && typeof msg.result === 'object') answer(msg.id, msg.result);
  });
}
