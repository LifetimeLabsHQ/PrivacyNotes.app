/**
 * Sandboxed in-field PrivacyNotes icon button (classic IIFE, zero React,
 * origin: null). Renders the PrivacyNotes Fold Blue emblem (or locked padlock)
 * and forwards only trusted clicks + pointer hover state to `inline-shell`.
 * Spec: docs/internal/specs/inline-autofill-menu.md (sections 2.3 and 8.1)
 */
import { buildBrandSvg, type InlineButtonRender } from '../src/inlineTypes';

export default defineUnlistedScript(() => {
  const root = document.getElementById('root');
  if (!root) return;

  let token = '';

  const send = (payload: Record<string, unknown>) => {
    if (!token) return;
    window.parent.postMessage({ ...payload, token }, '*');
  };

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pn-field-btn';
  btn.setAttribute('aria-label', 'Autofill with PrivacyNotes');
  btn.setAttribute('aria-expanded', 'false');
  btn.appendChild(buildBrandSvg(false));
  root.appendChild(btn);

  btn.addEventListener('mouseenter', () => send({ cmd: 'pointerState', over: true }));
  btn.addEventListener('mouseleave', () => send({ cmd: 'pointerState', over: false, down: false }));
  btn.addEventListener('mousedown', (e) => {
    if (!e.isTrusted) return;
    // Prevent stealing focus from the host page's input before click fires.
    e.preventDefault();
    send({ cmd: 'pointerState', over: true, down: true });
  });
  btn.addEventListener('mouseup', () => send({ cmd: 'pointerState', over: true, down: false }));
  btn.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    e.preventDefault();
    send({ cmd: 'buttonClick' });
  });

  function render(data: InlineButtonRender): void {
    document.documentElement.dataset.theme = data.theme;
    document.documentElement.dir = data.dir;
    btn.title = data.title;
    btn.setAttribute('aria-label', data.title);
    btn.setAttribute('aria-expanded', data.listOpen ? 'true' : 'false');
    btn.replaceChildren(buildBrandSvg(data.state === 'locked'));
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const msg = event.data as { type?: string; token?: string; data?: InlineButtonRender } | null;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'init' && typeof msg.token === 'string') {
      token = msg.token;
      return;
    }
    if (msg.type === 'render' && msg.data) {
      render(msg.data);
    }
  });

  window.parent.postMessage({ pnInnerReady: true }, '*');
});
