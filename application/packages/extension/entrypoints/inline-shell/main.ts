/**
 * Extension-origin bridge frame (`inline-shell.html`). Holds the authenticated
 * `browser.runtime.Port` to the background and mounts the sandboxed UI iframe
 * (`origin: null`), enforcing a session-token and command allowlist between them.
 */
import { browser } from 'wxt/browser';
import {
  INLINE_CLICK_GUARD_MS,
  supportsTrackVisibility,
  VISIBILITY_OBSERVER_DELAY_MS,
} from '../../src/inlineSecurity';
import {
  ALLOWED_BUTTON_COMMANDS,
  ALLOWED_LIST_COMMANDS,
  ALLOWED_NOTIFY_COMMANDS,
  INLINE_PORT_BUTTON,
  INLINE_PORT_LIST,
  INLINE_PORT_NOTIFY,
  VISIBILITY_GUARDED_COMMANDS,
} from '../../src/inlineTypes';

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const rawHash = location.hash.replace(/^#/, '');
const hashParams = new URLSearchParams(rawHash);
const rolePart = decodeURIComponent(rawHash.split('&', 1)[0] ?? '');
const role: 'button' | 'list' | 'notify' | null =
  rolePart === 'button' || rolePart === 'list' || rolePart === 'notify' ? rolePart : null;
const nonce = hashParams.get('nonce') ?? '';

const ALLOWED_BY_ROLE: Record<'button' | 'list' | 'notify', ReadonlySet<string>> = {
  button: ALLOWED_BUTTON_COMMANDS,
  list: ALLOWED_LIST_COMMANDS,
  notify: ALLOWED_NOTIFY_COMMANDS,
};

if (role && (role === 'notify' ? nonce.length >= 16 : /^[a-f0-9]{32}$/.test(nonce))) {
  const sessionToken = randomToken();
  let portKey = '';
  let innerReady = false;
  const pendingToInner: unknown[] = [];
  const pendingToBg: Record<string, unknown>[] = [];

  const inner = document.createElement('iframe');
  inner.src =
    role === 'button'
      ? 'inline-button.html'
      : role === 'list'
        ? 'inline-list.html'
        : 'inline-notify.html';
  inner.setAttribute('sandbox', 'allow-scripts');
  inner.setAttribute('credentialless', '');
  inner.setAttribute('allow', "clipboard-write 'none'");
  inner.tabIndex = role === 'button' ? -1 : 0;
  inner.title =
    role === 'button'
      ? 'PrivacyNotes autofill'
      : role === 'list'
        ? 'PrivacyNotes suggestions'
        : 'PrivacyNotes save login';
  document.body.appendChild(inner);

  const portName =
    role === 'button'
      ? INLINE_PORT_BUTTON
      : role === 'list'
        ? INLINE_PORT_LIST
        : INLINE_PORT_NOTIFY;

  let port: ReturnType<typeof browser.runtime.connect> | null = null;
  let verified = false;
  let reconnecting = false;

  // Chromium IntersectionObserver v2 catches pointer-events:none and closed-shadow
  // overlays directly in the compositor; fail closed until confirmed visible.
  const tracksVisibility = (role === 'list' || role === 'notify') && supportsTrackVisibility();
  let seenVisibility = false;
  let shellVisible = !tracksVisibility;
  let visibleAfterMs = 0;
  if (tracksVisibility) {
    try {
      const io = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const visible =
              Boolean((entry as IntersectionObserverEntry & { isVisible?: boolean }).isVisible) &&
              entry.intersectionRatio >= 0.99;
            if (visible) {
              if (!shellVisible && seenVisibility) {
                const hold = Math.max(0, INLINE_CLICK_GUARD_MS - VISIBILITY_OBSERVER_DELAY_MS);
                visibleAfterMs = Math.max(visibleAfterMs, Date.now() + hold);
              }
              shellVisible = true;
            } else {
              shellVisible = false;
            }
            seenVisibility = true;
          }
        },
        {
          threshold: [0, 0.99, 1],
          trackVisibility: true,
          delay: VISIBILITY_OBSERVER_DELAY_MS,
        } as IntersectionObserverInit,
      );
      io.observe(document.documentElement);
    } catch {
      shellVisible = false;
    }
  }

  const postToInner = (msg: unknown) => {
    if (!innerReady || !inner.contentWindow) {
      pendingToInner.push(msg);
      return;
    }
    inner.contentWindow.postMessage(msg, '*');
  };

  const flushPendingToBg = (activePort: ReturnType<typeof browser.runtime.connect>) => {
    if (!portKey || !verified) return;
    while (pendingToBg.length) {
      const nextPayload = pendingToBg.shift();
      try {
        activePort.postMessage({ portKey, payload: nextPayload });
      } catch {
        if (nextPayload) pendingToBg.unshift(nextPayload);
        break;
      }
    }
  };

  const connectPort = () => {
    if (port || reconnecting) return;
    reconnecting = true;
    try {
      const next = browser.runtime.connect({ name: portName });
      port = next;
      portKey = '';
      verified = false;
      next.onMessage.addListener((msg: unknown) => {
        if (port !== next) return;
        const m = msg as { type?: string; portKey?: string; data?: unknown; key?: string; focus?: boolean } | null;
        if (!m || typeof m !== 'object') return;
        if (m.type === 'init' && typeof m.portKey === 'string') {
          portKey = m.portKey;
          try {
            next.postMessage({ portKey, payload: { cmd: role === 'notify' ? 'notifyHello' : 'inlineHello', nonce } });
          } catch {
            port = null;
            portKey = '';
          }
          return;
        }
        if (m.type === 'render' || m.type === 'key' || m.type === 'layout') {
          if (!verified) {
            // Only a verified port receives a render. Keep early UI events queued until then.
            if (!portKey || m.type !== 'render') return;
            verified = true;
            flushPendingToBg(next);
          }
          if (m.type === 'key' && m.focus) {
            try { inner.focus(); } catch { /* ignore */ }
          }
          postToInner(m);
        }
      });
      next.onDisconnect.addListener(() => {
        if (port === next) {
          port = null;
          portKey = '';
          verified = false;
        }
      });
    } catch {
      port = null;
      portKey = '';
      verified = false;
    } finally {
      reconnecting = false;
    }
  };

  connectPort();

  const allowedCmds = ALLOWED_BY_ROLE[role];
  window.addEventListener('message', (event) => {
    // Inner frame runs inside sandbox="allow-scripts" -> guaranteed opaque 'null' origin.
    if (event.source !== inner.contentWindow || event.origin !== 'null') return;
    const data = event.data as Record<string, unknown> | null;
    if (!data || typeof data !== 'object') return;

    if (data.pnInnerReady === true && !innerReady) {
      innerReady = true;
      inner.contentWindow?.postMessage({ type: 'init', token: sessionToken }, '*');
      while (pendingToInner.length) {
        inner.contentWindow?.postMessage(pendingToInner.shift(), '*');
      }
      return;
    }

    if (data.token !== sessionToken) return;
    const cmd = data.cmd;
    if (typeof cmd !== 'string' || !allowedCmds.has(cmd)) return;

    if (tracksVisibility && VISIBILITY_GUARDED_COMMANDS.has(cmd)) {
      if (!shellVisible || Date.now() < visibleAfterMs) {
        if (seenVisibility && !shellVisible && port && portKey && verified) {
          try {
            port.postMessage({ portKey, payload: { cmd: role === 'notify' ? 'notifyClose' : 'closeList' } });
          } catch {
            // ignore
          }
        }
        return;
      }
    }

    const payload: Record<string, unknown> = { cmd };
    if (cmd === 'listNavigation') {
      if (typeof data.guardUntilMs !== 'number' || !Number.isFinite(data.guardUntilMs)) return;
      payload.guardUntilMs = data.guardUntilMs;
    }
    if (role === 'notify' && data.spaceId !== undefined) {
      if (typeof data.spaceId !== 'string' || !data.spaceId) return;
      payload.spaceId = data.spaceId;
      payload.shareConfirmed = data.shareConfirmed === true;
    }
    if (typeof data.itemId === 'string') payload.itemId = data.itemId;
    if (typeof data.requestId === 'string') payload.requestId = data.requestId;
    if (Number.isSafeInteger(data.index)) payload.index = data.index;
    if (typeof data.credentialId === 'string') payload.credentialId = data.credentialId;
    if (typeof data.height === 'number' && Number.isFinite(data.height)) payload.height = data.height;
    if (typeof data.over === 'boolean') payload.over = data.over;
    if (typeof data.down === 'boolean') payload.down = data.down;
    if (typeof data.refocus === 'boolean') payload.refocus = data.refocus;
    if (typeof data.saveGenerated === 'boolean') payload.saveGenerated = data.saveGenerated;
    if (data.direction === 'next' || data.direction === 'prev') payload.direction = data.direction;

    // Reconnect transparently if the MV3 service worker / Firefox event page
    // slept and dropped the port while the bar or inline button stayed on screen.
    if (!port) {
      pendingToBg.push(payload);
      connectPort();
      return;
    }

    if (!portKey || !verified) {
      pendingToBg.push(payload);
      return;
    }

    try {
      port.postMessage({ portKey, payload });
    } catch {
      port = null;
      portKey = '';
      verified = false;
      pendingToBg.push(payload);
      connectPort();
    }
  });
}
