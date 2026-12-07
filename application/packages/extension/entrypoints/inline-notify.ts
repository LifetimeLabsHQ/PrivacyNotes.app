/**
 * Sandboxed post-submit Save / Update / Unlock notification bar UI
 * (classic IIFE, zero React, `origin: null`).
 *
 * Enforces `event.isTrusted` and `guardUntilMs` (`INLINE_CLICK_GUARD_MS`) on
 * every activation, renders `<kbd>` hotkey hints and instant dark CSS `.pn-tip`
 * tooltips, and never receives vault passwords or TOTP seeds.
 * Spec: docs/internal/specs/save-login-parity.md (sections 1.1 and 1.7)
 */
import { INLINE_CLICK_GUARD_MS, INLINE_REPOSITION_GUARD_PX } from '../src/inlineSecurity';
import { buildBrandSvg, svgEl, type InlineNotifyRender } from '../src/inlineTypes';

function makeCloseIcon(): SVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 16 16', width: '14', height: '14', fill: 'none', 'aria-hidden': 'true' });
  svg.appendChild(svgEl('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round' }));
  return svg;
}

function makeEditIcon(): SVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 16 16', width: '13', height: '13', fill: 'none', 'aria-hidden': 'true' });
  svg.appendChild(
    svgEl('path', {
      d: 'M11.3 2.5a1.5 1.5 0 0 1 2.1 2.1L5.6 12.4l-2.9.8.8-2.9 7.8-7.8Z',
      stroke: 'currentColor',
      'stroke-width': '1.4',
      'stroke-linejoin': 'round',
    }),
  );
  return svg;
}

function makeCheckIcon(): SVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 20 20', width: '18', height: '18', fill: 'none', 'aria-hidden': 'true' });
  svg.appendChild(
    svgEl('path', {
      d: 'M4.5 10.5l3.5 3.5 7.5-8',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }),
  );
  return svg;
}

function makeWarnIcon(): SVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 20 20', width: '18', height: '18', fill: 'none', 'aria-hidden': 'true' });
  svg.appendChild(svgEl('circle', { cx: '10', cy: '10', r: '7.5', stroke: 'currentColor', 'stroke-width': '1.8' }));
  svg.appendChild(svgEl('path', { d: 'M10 6.2v4.6M10 13.6h.01', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round' }));
  return svg;
}

export default defineUnlistedScript(() => {
  const root = document.getElementById('root');
  if (!root) return;

  let token = '';
  let current: InlineNotifyRender | null = null;
  let chosenCandidateId = '';
  let ro: ResizeObserver | null = null;
  let lastReportedHeight = 0;
  let localGuardUntilMs = 0;

  const send = (payload: Record<string, unknown>) => {
    if (!token) return;
    window.parent.postMessage({ ...payload, token }, '*');
  };

  const guardBlocksPointer = (): boolean => {
    if (!current || current.mode === 'confirmed') return true;
    return Date.now() < Math.max(current.guardUntilMs, localGuardUntilMs);
  };

  const makeKbd = (text: string): HTMLElement => {
    const k = document.createElement('kbd');
    k.className = 'pn-kbd';
    k.setAttribute('aria-hidden', 'true');
    k.textContent = text;
    return k;
  };

  function render(data: InlineNotifyRender): void {
    current = data;
    document.documentElement.dataset.theme = data.theme;
    document.documentElement.dir = data.dir;

    const shell = document.createElement('div');
    shell.className = 'pn-notify-shell';
    shell.setAttribute('role', 'dialog');
    shell.setAttribute('aria-label', data.mode === 'confirmed' ? data.message : data.host);

    if (data.mode === 'confirmed') {
      const done = document.createElement('div');
      done.className = data.error ? 'pn-confirmed pn-confirmed-error' : 'pn-confirmed';
      done.append(data.error ? makeWarnIcon() : makeCheckIcon(), document.createTextNode(data.message));
      shell.appendChild(done);
      root?.replaceChildren(shell);
      reportHeight(shell);
      return;
    }

    if (data.insecureHttp) {
      const warn = document.createElement('div');
      warn.className = 'pn-http-banner';
      warn.textContent = data.labels.httpWarning;
      shell.appendChild(warn);
    }

    const body = document.createElement('div');
    body.className = 'pn-body';

    const head = document.createElement('div');
    head.className = 'pn-head';

    const brand = document.createElement('div');
    brand.className = 'pn-brand';
    brand.appendChild(buildBrandSvg(data.mode === 'unlock', 28));

    const titles = document.createElement('div');
    titles.className = 'pn-titles';
    const titleEl = document.createElement('div');
    titleEl.className = 'pn-title';
    titleEl.textContent =
      data.mode === 'add'
        ? data.labels.saveTitle
        : data.mode === 'update'
          ? data.labels.updateTitle
          : data.labels.unlockTitle;
    const subEl = document.createElement('div');
    subEl.className = 'pn-sub';
    subEl.textContent = data.host;
    titles.append(titleEl, subEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'pn-icon-btn pn-tip';
    closeBtn.dataset.tip = `${data.labels.closeTip} (Esc)`;
    closeBtn.setAttribute('aria-label', data.labels.closeTip);
    closeBtn.setAttribute('aria-description', `${data.labels.closeTip} (Esc)`);
    closeBtn.appendChild(makeCloseIcon());
    closeBtn.addEventListener('click', (e) => {
      if (!e.isTrusted || guardBlocksPointer()) return;
      e.preventDefault();
      send({ cmd: 'notifyClose' });
    });

    head.append(brand, titles, closeBtn);
    body.appendChild(head);

    if (data.mode === 'update' && data.candidates.length > 0) {
      if (!data.candidates.some((c) => c.itemId === chosenCandidateId)) {
        chosenCandidateId = data.chosenItemId || data.candidates[0]!.itemId;
      }
      if (data.candidates.length > 1) {
        const select = document.createElement('select');
        select.className = 'pn-select';
        select.setAttribute('aria-label', data.labels.updateTitle);
        for (const c of data.candidates) {
          const opt = document.createElement('option');
          opt.value = c.itemId;
          opt.textContent = c.username ? `${c.name} (${c.username})` : c.name;
          if (c.itemId === chosenCandidateId) opt.selected = true;
          select.appendChild(opt);
        }
        select.addEventListener('change', () => {
          chosenCandidateId = select.value;
        });
        body.appendChild(select);
      } else {
        const only = data.candidates[0]!;
        const metaBox = document.createElement('div');
        metaBox.className = 'pn-meta-box';
        const row = document.createElement('div');
        row.className = 'pn-meta-row';
        const k = document.createElement('span');
        k.className = 'pn-meta-key';
        k.textContent = data.labels.usernameLabel;
        const v = document.createElement('span');
        v.className = 'pn-meta-val';
        v.textContent = only.username || only.name;
        row.append(k, v);
        metaBox.appendChild(row);
        body.appendChild(metaBox);
      }
    } else if (data.username) {
      const metaBox = document.createElement('div');
      metaBox.className = 'pn-meta-box';
      const row = document.createElement('div');
      row.className = 'pn-meta-row';
      const k = document.createElement('span');
      k.className = 'pn-meta-key';
      k.textContent = data.labels.usernameLabel;
      const v = document.createElement('span');
      v.className = 'pn-meta-val';
      v.textContent = data.username;
      row.append(k, v);
      metaBox.appendChild(row);
      body.appendChild(metaBox);
    }

    const actions = document.createElement('div');
    actions.className = 'pn-actions';

    if (data.mode === 'unlock') {
      const unlockBtn = document.createElement('button');
      unlockBtn.type = 'button';
      unlockBtn.className = 'pn-primary-btn';
      unlockBtn.textContent = data.labels.unlockButton;
      unlockBtn.addEventListener('click', (e) => {
        if (!e.isTrusted || guardBlocksPointer()) return;
        e.preventDefault();
        send({ cmd: 'notifyUnlock' });
      });
      actions.appendChild(unlockBtn);
    } else if (data.mode === 'add') {
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'pn-primary-btn';
      saveBtn.append(document.createTextNode(data.labels.saveButton));
      const hint = data.saveHint || data.addLoginKeys;
      if (hint) saveBtn.appendChild(makeKbd(hint));
      saveBtn.addEventListener('click', (e) => {
        if (!e.isTrusted || guardBlocksPointer()) return;
        e.preventDefault();
        send({ cmd: 'notifySave' });
      });

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'pn-secondary-btn pn-tip';
      editBtn.dataset.tip = data.labels.editTip;
      editBtn.dataset.tipPos = 'above';
      editBtn.setAttribute('aria-label', data.labels.editButton);
      editBtn.setAttribute('aria-description', data.labels.editTip);
      editBtn.append(makeEditIcon(), document.createTextNode(data.labels.editButton));
      editBtn.addEventListener('click', (e) => {
        if (!e.isTrusted || guardBlocksPointer()) return;
        e.preventDefault();
        send({ cmd: 'notifyEdit' });
      });

      actions.append(saveBtn, editBtn);
    } else if (data.mode === 'update') {
      actions.className = 'pn-actions pn-actions-update';
      const defaultItemId = data.chosenItemId;
      const updateBtn = document.createElement('button');
      updateBtn.type = 'button';
      updateBtn.className = 'pn-primary-btn';
      updateBtn.append(document.createTextNode(data.labels.updateButton));
      if (data.saveHint) updateBtn.appendChild(makeKbd(data.saveHint));
      updateBtn.addEventListener('click', (e) => {
        if (!e.isTrusted || guardBlocksPointer()) return;
        e.preventDefault();
        send({ cmd: 'notifyUpdate', itemId: chosenCandidateId || defaultItemId });
      });

      const newBtn = document.createElement('button');
      newBtn.type = 'button';
      newBtn.className = 'pn-secondary-btn';
      newBtn.textContent = data.labels.saveAsNew;
      newBtn.addEventListener('click', (e) => {
        if (!e.isTrusted || guardBlocksPointer()) return;
        e.preventDefault();
        send({ cmd: 'notifySaveAsNew' });
      });

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'pn-secondary-btn pn-tip';
      editBtn.dataset.tip = data.labels.editTip;
      editBtn.dataset.tipPos = 'above';
      editBtn.setAttribute('aria-label', data.labels.editButton);
      editBtn.setAttribute('aria-description', data.labels.editTip);
      editBtn.append(makeEditIcon(), document.createTextNode(data.labels.editButton));
      editBtn.addEventListener('click', (e) => {
        if (!e.isTrusted || guardBlocksPointer()) return;
        e.preventDefault();
        send({ cmd: 'notifyEdit', itemId: chosenCandidateId || defaultItemId });
      });

      actions.append(updateBtn, newBtn, editBtn);
    }

    body.appendChild(actions);

    const footerLinks = document.createElement('div');
    footerLinks.className = 'pn-sub-links';
    const neverBtn = document.createElement('button');
    neverBtn.type = 'button';
    neverBtn.className = 'pn-link-btn pn-tip';
    neverBtn.dataset.tip = data.labels.neverTip;
    neverBtn.dataset.tipPos = 'start';
    neverBtn.setAttribute('aria-label', data.labels.neverHere);
    neverBtn.setAttribute('aria-description', data.labels.neverTip);
    neverBtn.textContent = data.labels.neverHere;
    neverBtn.addEventListener('click', (e) => {
      if (!e.isTrusted || guardBlocksPointer()) return;
      e.preventDefault();
      send({ cmd: 'notifyNever' });
    });
    footerLinks.appendChild(neverBtn);
    body.appendChild(footerLinks);

    shell.appendChild(body);
    root?.replaceChildren(shell);
    reportHeight(shell);
  }

  function reportHeight(shell: HTMLElement): void {
    const emit = () => {
      const h = Math.ceil(shell.getBoundingClientRect().height);
      if (h > 0) {
        if (lastReportedHeight > 0 && Math.abs(h - lastReportedHeight) > INLINE_REPOSITION_GUARD_PX) {
          localGuardUntilMs = Math.max(localGuardUntilMs, Date.now() + INLINE_CLICK_GUARD_MS);
        }
        lastReportedHeight = h;
        send({ cmd: 'notifyResize', height: h });
      }
    };
    emit();
    requestAnimationFrame(emit);
    ro?.disconnect();
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(emit);
      ro.observe(shell);
    }
  }

  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted || !current || current.mode === 'confirmed') return;
    if (e.key === 'Escape') {
      e.preventDefault();
      send({ cmd: 'notifyClose' });
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (guardBlocksPointer()) return;
      if (current.mode === 'add') send({ cmd: 'notifySave' });
      else if (current.mode === 'update') send({ cmd: 'notifyUpdate', itemId: chosenCandidateId || current.chosenItemId });
      else if (current.mode === 'unlock') send({ cmd: 'notifyUnlock' });
    }
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const msg = event.data as { type?: string; token?: string; data?: InlineNotifyRender } | null;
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
