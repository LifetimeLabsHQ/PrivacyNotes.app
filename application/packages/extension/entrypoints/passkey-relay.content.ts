/**
 * The passkey relay, the extension's isolated world in each frame the page script runs in: it
 * carries a request to the background and takes answers only from our own pages, by address.
 * No ack (so the page uses the browser) when a guard refuses or the runtime is gone.
 */
import { browser } from 'wxt/browser';
import type { ConditionalRelayMessage } from '../src/passkeyConditional';
import { passkeysReleased } from '../src/passkeyRelease';
import { checkDocumentIframeAllow } from '../src/passkeyFrameAllow';
import {
  fromOwnPage,
  isOurOrigin,
  PAGE_SKIPS,
  passkeyChannel,
  REQUEST_MAX_CHARS,
  REQUEST_MAX_MS,
  type ConditionalDoorReply,
  type DoorReply,
  type PageMessage,
  type PasskeyAbortMessage,
  type PasskeyAnswerMessage,
  type PasskeyCheckFrameAllowMessage,
  type PasskeyConditionalAbortMessage,
  type PasskeyKind,
  type PasskeyRequestMessage,
  type PasskeyResult,
  type PasskeySkipMessage,
  type PasskeyUnloadMessage,
  type WireGetOptions,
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
    if (document.contentType && document.contentType !== 'text/html' && document.contentType !== 'application/xhtml+xml') return;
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
  const readPolicy = (prop: 'permissionsPolicy' | 'featurePolicy') => {
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, prop);
    const val = desc?.get?.call(document) as { allowsFeature?: (feature: string) => boolean } | undefined;
    return val && typeof val.allowsFeature === 'function' ? val : null;
  };
  const feature = kind === 'create' ? 'publickey-credentials-create' : 'publickey-credentials-get';
  try {
    const policy = readPolicy('permissionsPolicy') ?? readPolicy('featurePolicy');
    return policy ? policy.allowsFeature!(feature) : true;
  } catch {
    return false;
  }
}

/** Max time to wait for a visible top-frame document to finish receiving focus
 *  after a redirect or inline-dropdown click before dropping a passive `get`. */
const FOCUS_SETTLE_MS = 120;

// Firefox exposes frame IDs for WindowProxy objects in the isolated world.
// A missing or detached frame leaves delegation unconfirmed.
function frameId(win: Window): number | undefined {
  try {
    return (browser.runtime as { getFrameId?: (win: Window) => number }).getFrameId?.(win);
  } catch {
    return undefined;
  }
}

// Chromium reports parents in order, with the top document last.
// Firefox verifies each parent through its isolated relay instead.
function intermediateOrigins(): string[] | undefined {
  if (window.parent === window.top) return [];
  const chain = (location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins;
  return chain && chain.length > 1 ? Array.from(chain).slice(0, -1) : undefined;
}

function relay(): void {
  const origin = location.origin;
  // A page can forge or repeat window messages. Send only fixed codes, once
  // per kind and reason in this document, with no options or request ID.
  const reported = new Set<string>();
  const skip = (kind: PasskeyKind, reason: PasskeySkipMessage['reason']) => {
    const key = kind + ':' + reason;
    if (reported.has(key)) return;
    reported.add(key);
    void trySend({ type: 'passkey-skip', kind, reason } satisfies PasskeySkipMessage)?.catch(() => undefined);
  };
  const readHasFocus = () => {
    try { return document.hasFocus(); } catch { return false; }
  };
  /** Requests in flight, each with its timeout and kind. */
  const open = new Map<string, { timer: ReturnType<typeof setTimeout>; kind: PasskeyKind | null }>();
  /** The background's reply to each open `passkey-request`; at most one. */
  const replies = new Map<string, Promise<unknown>>();
  /** Silent `mediation: 'conditional'` get requests active in this frame. */
  const conditionalOpen = new Set<string>();
  /** Passive requests briefly waiting for document focus to settle. */
  const settling = new Map<string, () => void>();
  /** Recently timed-out focus-settle IDs so page retries do not re-arm them. */
  const droppedSettle = new Set<string>();
  const post = passkeyChannel(onMessage);
  const answer = (id: string, result: PasskeyResult) => {
    if (conditionalOpen.delete(id)) {
      post({ pn: 'passkey-answer', id, result });
      return;
    }
    const entry = open.get(id);
    if (entry === undefined) return;
    clearTimeout(entry.timer);
    open.delete(id);
    replies.delete(id);
    post({ pn: 'passkey-answer', id, result });
  };
  const armTimeout = (id: string, kind: PasskeyKind | null) => {
    open.set(id, {
      kind,
      timer: setTimeout(() => {
        if (kind) skip(kind, 'relay_timeout');
        answer(id, { kind: 'error', name: 'NotAllowedError' });
      }, REQUEST_MAX_MS),
    });
  };
  /** Ack only a request that went out; the time-out answers what the
   *  browser's own prompt says when it times out. */
  const start = (id: string, sent: Promise<unknown>, onReply: (reply: unknown) => PasskeyResult) => {
    armTimeout(id, null);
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
    if (open.has(id)) return;
    if (replies.size > 0) return skip(kind, 'relay_busy');
    if (jsonSize(options) > REQUEST_MAX_CHARS) return skip(kind, 'relay_too_large');
    const topFrame = window.top === window;
    const sameOriginWithAncestors = topFrame || isSameOriginWithAncestors(origin);
    const parentId = topFrame ? undefined : frameId(window.parent);
    const request: PasskeyRequestMessage = {
      type: 'passkey',
      id,
      kind,
      options,
      active,
      ...(hasBeenActive ? { hasBeenActive: true } : {}),
      visible,
      focused,
      ...(parentId !== undefined ? { parentFrameId: parentId } : {}),
      ...(sameOriginWithAncestors ? {} : { sameOriginWithAncestors: false, intermediateOrigins: intermediateOrigins() }),
    };
    const sent = trySend<DoorReply | undefined>(request);
    // No runtime: no ack, so the page script calls the browser at once.
    if (!sent) return;
    // A refusal or no answer: the browser's prompt. A prompt: the popup answers.
    replies.set(id, sent);
    armTimeout(id, kind);
    post({ pn: 'passkey-ack', id });
    sent.then(
      (reply) => {
        if (reply?.kind !== 'prompt') answer(id, { kind: 'fallback', waitFocus: false });
      },
      () => {
        skip(kind, 'relay_send_failed');
        answer(id, { kind: 'fallback', waitFocus: false });
      },
    );
  };

  function onMessage(msg: PageMessage): void {
    if (msg.pn === 'passkey-skip') {
      if ((msg.kind === 'get' || msg.kind === 'create') && PAGE_SKIPS.includes(msg.reason)) skip(msg.kind, msg.reason);
      return;
    }
    if (typeof msg.id !== 'string' || msg.id.length > 64) return;
    if (msg.pn === 'passkey-abort') {
      const cancelSettle = settling.get(msg.id);
      if (cancelSettle) {
        cancelSettle();
        return;
      }
      if (conditionalOpen.delete(msg.id)) {
        // Forward immediately so in-flight ROR or frame-policy checks cancel at once.
        void trySend({ type: 'passkey-conditional-abort', id: msg.id } satisfies PasskeyConditionalAbortMessage)?.catch(() => undefined);
        return;
      }
      const entry = open.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      open.delete(msg.id);
      replies.delete(msg.id);
      const reason = msg.reason === 'ack_timeout' ? 'ack_timeout' as const : undefined;
      // Forward immediately so in-flight ROR fetches or refreshes abort before opening a prompt.
      void trySend({ type: 'passkey-abort', id: msg.id, ...(reason ? { reason } : {}) } satisfies PasskeyAbortMessage)?.catch(() => undefined);
      return;
    }
    if (open.has(msg.id) || settling.has(msg.id) || conditionalOpen.has(msg.id) || droppedSettle.has(msg.id)) return;
    if (msg.pn === 'passkey-uvpa') {
      const sent = trySend<{ available?: boolean }>({ type: 'passkey-uvpa' });
      if (sent) start(msg.id, sent, (r) => ((r as { available?: boolean } | undefined)?.available === true ? { kind: 'available' } : { kind: 'fallback', waitFocus: false }));
      return;
    }
    if (msg.pn !== 'passkey-request' || (msg.kind !== 'create' && msg.kind !== 'get')) return;
    if (!frameAllowed(msg.kind)) return skip(msg.kind, 'relay_policy');
    if (msg.kind === 'get' && msg.mediation === 'conditional') {
      if (conditionalOpen.size >= 4) return skip(msg.kind, 'relay_cond_busy');
      if (jsonSize(msg.options) > REQUEST_MAX_CHARS) return skip(msg.kind, 'relay_cond_too_large');
      const topFrame = window.top === window;
      const sameOriginWithAncestors = topFrame || isSameOriginWithAncestors(origin);
      const parentId = topFrame ? undefined : frameId(window.parent);
      const req: ConditionalRelayMessage = {
        type: 'passkey-conditional',
        id: msg.id,
        options: msg.options as WireGetOptions,
        visible: document.visibilityState === 'visible',
        focused: readHasFocus(),
        ...(parentId !== undefined ? { parentFrameId: parentId } : {}),
        ...(sameOriginWithAncestors ? {} : { sameOriginWithAncestors: false, intermediateOrigins: intermediateOrigins() }),
      };
      const sent = trySend<ConditionalDoorReply | undefined>(req);
      if (!sent) return;
      conditionalOpen.add(msg.id);
      post({ pn: 'passkey-ack', id: msg.id });
      sent.then(
        (reply) => {
          if (reply?.kind !== 'armed') answer(msg.id, { kind: 'fallback', waitFocus: false });
        },
        () => {
          skip(msg.kind, 'relay_send_failed');
          answer(msg.id, { kind: 'fallback', waitFocus: false });
        },
      );
      return;
    }
    const topFrame = window.top === window;
    // A site may not open the save prompt on its own. A top-level
    // visible, focused page whose transient activation expired during a slow
    // server round-trip still passes if the user already interacted with it.
    const active = navigator.userActivation?.isActive === true;
    const hasBeenActive = navigator.userActivation?.hasBeenActive === true;
    const visible = document.visibilityState === 'visible';
    const focused = readHasFocus();
    const waitForFocusSettle = (id: string, kind: PasskeyKind, options: PasskeyRequestMessage['options']) => {
      if (replies.size > 0 || settling.size > 0) return skip(kind, 'relay_busy');
      if (jsonSize(options) > REQUEST_MAX_CHARS) return skip(kind, 'relay_too_large');
      const cleanup = () => {
        window.removeEventListener('focus', check);
        clearTimeout(deadline);
        settling.delete(id);
      };
      const check = () => {
        if (document.visibilityState !== 'visible' || !readHasFocus()) return;
        cleanup();
        forwardRequest(id, kind, options, navigator.userActivation?.isActive === true, navigator.userActivation?.hasBeenActive === true, true, true);
      };
      const deadline = setTimeout(() => {
        if (document.visibilityState === 'visible' && readHasFocus()) {
          cleanup();
          forwardRequest(id, kind, options, navigator.userActivation?.isActive === true, navigator.userActivation?.hasBeenActive === true, true, true);
          return;
        }
        cleanup();
        if (droppedSettle.size >= 32) droppedSettle.clear();
        droppedSettle.add(id);
        skip(kind, 'relay_unfocused');
      }, FOCUS_SETTLE_MS);
      settling.set(id, cleanup);
      window.addEventListener('focus', check);
      check();
    };
    // A site may not open the save prompt on its own. A visible frame whose
    // transient activation expired during a slow server round-trip still passes
    // if the user already interacted with it (waiting briefly if focus is
    // settling right after a modal closes); the door restricts subframes without
    // live activation to same-site frames only.
    if (msg.kind === 'create' && !active) {
      if (!visible) return skip(msg.kind, 'relay_hidden');
      if (!hasBeenActive) return skip(msg.kind, 'relay_inactive');
      if (!focused) {
        if (!topFrame) return skip(msg.kind, 'relay_unfocused');
        waitForFocusSettle(msg.id, 'create', msg.options);
        return;
      }
    }
    // A sign-in with no user activation leaves a visible, focused top document
    // (or a visible, focused subframe the user already interacted with; the door
    // restricts subframes to same-site only). On a visible top-frame redirect,
    // wait briefly inside the ack window for focus to settle before dropping.
    if (msg.kind === 'get' && !active) {
      if (!visible) return skip(msg.kind, 'relay_hidden');
      if (!topFrame) {
        if (!hasBeenActive) return skip(msg.kind, 'relay_inactive');
        if (!focused) return skip(msg.kind, 'relay_unfocused');
      } else if (!focused) {
        waitForFocusSettle(msg.id, 'get', msg.options);
        return;
      }
    }
    // One request at a time per document, and none the door would refuse for
    // its size, so a page cannot keep the background's queue busy.
    forwardRequest(msg.id, msg.kind, msg.options, active, hasBeenActive, visible, focused);
  }

  // A real unload (trusted `pagehide`) ends the open requests as `passkey-unload`, so the background
  // never drops a live prompt on Firefox's noisy `status=loading`, and an unload is no abort strike.
  // Trusted events only: a page that fakes `pagehide` would dodge the abort strikes.
  window.addEventListener('pagehide', (e) => {
    if (!e.isTrusted) return;
    for (const cancel of settling.values()) cancel();
    settling.clear();
    for (const [id, entry] of open) {
      clearTimeout(entry.timer);
      void trySend({ type: 'passkey-unload', id } satisfies PasskeyUnloadMessage)?.catch(() => undefined);
    }
    open.clear();
    replies.clear();
    for (const id of conditionalOpen) {
      void trySend({ type: 'passkey-conditional-abort', id } satisfies PasskeyConditionalAbortMessage)?.catch(() => undefined);
    }
    conditionalOpen.clear();
  });

  browser.runtime.onMessage.addListener((msg: PasskeyAnswerMessage | PasskeyCheckFrameAllowMessage, sender, sendResponse) => {
    if (!fromOwnPage(sender, browser.runtime.id, browser.runtime.getURL('/'))) return;
    if (msg?.type === 'passkey-check-frame-allow') {
      if (typeof msg.frameOrigin === 'string' && (msg.kind === 'create' || msg.kind === 'get')) {
        sendResponse({
          allowed: checkDocumentIframeAllow(document, msg.frameOrigin, msg.kind, { id: msg.childFrameId, frameId }),
          origin, parentFrameId: frameId(window.parent),
        });
      }
      return;
    }
    if (msg?.type === 'passkey-answer' && typeof msg.id === 'string' && msg.result && typeof msg.result === 'object') {
      answer(msg.id, msg.result);
    }
  });
}
