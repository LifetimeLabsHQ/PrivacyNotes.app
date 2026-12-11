/**
 * Extension-origin bridge frame (`inline-shell.html`). Holds the authenticated
 * `browser.runtime.Port` to the background and mounts the sandboxed UI iframe
 * (`origin: null`), enforcing a session-token and command allowlist between them.
 */
import { browser } from 'wxt/browser';
import {
  ALLOWED_BUTTON_COMMANDS,
  ALLOWED_LIST_COMMANDS,
  ALLOWED_NOTIFY_COMMANDS,
  INLINE_PORT_BUTTON,
  INLINE_PORT_LIST,
  INLINE_PORT_NOTIFY,
} from '../../src/inlineTypes';

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const rawHash = location.hash.replace(/^#/, '');
const hashParams = new URLSearchParams(rawHash.includes('&') ? rawHash : rawHash);
const rolePart = decodeURIComponent(rawHash.split('&', 1)[0] ?? '');
const role: 'button' | 'list' | 'notify' | null =
  rolePart === 'button' || rolePart === 'list' || rolePart === 'notify' ? rolePart : null;
const notifyNonce = role === 'notify' ? (hashParams.get('nonce') ?? '').trim() : '';

const ALLOWED_BY_ROLE: Record<'button' | 'list' | 'notify', ReadonlySet<string>> = {
  button: ALLOWED_BUTTON_COMMANDS,
  list: ALLOWED_LIST_COMMANDS,
  notify: ALLOWED_NOTIFY_COMMANDS,
};

if (role && (role !== 'notify' || notifyNonce.length >= 16)) {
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
  let notifyVerified = role !== 'notify';
  let reconnecting = false;

  const postToInner = (msg: unknown) => {
    if (!innerReady || !inner.contentWindow) {
      pendingToInner.push(msg);
      return;
    }
    inner.contentWindow.postMessage(msg, '*');
  };

  const flushPendingToBg = (activePort: ReturnType<typeof browser.runtime.connect>) => {
    if (!portKey || !notifyVerified) return;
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
      notifyVerified = role !== 'notify';
      next.onMessage.addListener((msg: unknown) => {
        if (port !== next) return;
        const m = msg as { type?: string; portKey?: string; data?: unknown; key?: string; focus?: boolean } | null;
        if (!m || typeof m !== 'object') return;
        if (m.type === 'init' && typeof m.portKey === 'string') {
          portKey = m.portKey;
          if (role === 'notify') {
            // Send `notifyHello` alone first; wait for the background's first
            // post-verification `render` before flushing queued user actions so
            // async `readPendingForTab` verification never disconnects the port.
            try {
              next.postMessage({ portKey, payload: { cmd: 'notifyHello', nonce: notifyNonce } });
            } catch {
              port = null;
              portKey = '';
            }
            return;
          }
          flushPendingToBg(next);
          return;
        }
        if (m.type === 'render' || m.type === 'key') {
          if (role === 'notify' && !notifyVerified) {
            notifyVerified = true;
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
          notifyVerified = role !== 'notify';
        }
      });
    } catch {
      port = null;
      portKey = '';
      notifyVerified = role !== 'notify';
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

    const payload: Record<string, unknown> = { cmd };
    if (typeof data.itemId === 'string') payload.itemId = data.itemId;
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

    if (!portKey || !notifyVerified) {
      pendingToBg.push(payload);
      return;
    }

    try {
      port.postMessage({ portKey, payload });
    } catch {
      port = null;
      portKey = '';
      notifyVerified = role !== 'notify';
      pendingToBg.push(payload);
      connectPort();
    }
  });
}
