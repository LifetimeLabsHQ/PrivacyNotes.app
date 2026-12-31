/**
 * Sandboxed post-submit Save / Update / Unlock bar UI (classic IIFE, zero
 * React, `origin: null`). Enforces `event.isTrusted` and `guardUntilMs`
 * (`INLINE_CLICK_GUARD_MS`); never receives vault passwords or TOTP seeds.
 */
import { sandboxParent, INLINE_CLICK_GUARD_MS, INLINE_REPOSITION_GUARD_PX } from '../src/inlineSecurity';
import { buildBrandSvg, spacePicker, svgEl, type InlineNotifyLabels, type InlineNotifyRender } from '../src/inlineTypes';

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

function makeChevronIcon(): SVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 16 16', width: '13', height: '13', fill: 'none', class: 'pn-select-chev', 'aria-hidden': 'true' });
  svg.appendChild(
    svgEl('path', {
      d: 'M4.2 6.2L8 10l3.8-3.8',
      stroke: 'currentColor',
      'stroke-width': '1.6',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }),
  );
  return svg;
}

function makeSelectRow(labelText: string, selectEl: HTMLSelectElement): HTMLLabelElement {
  const row = document.createElement('label');
  row.className = 'pn-field-row pn-field-select';
  if (labelText) {
    const label = document.createElement('span');
    label.className = 'pn-field-label';
    label.textContent = labelText;
    row.appendChild(label);
  }
  const wrap = document.createElement('span');
  wrap.className = 'pn-select-wrap';
  wrap.append(selectEl, makeChevronIcon());
  row.appendChild(wrap);
  return row;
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
  if (self.origin !== 'null') return;
  const root = document.getElementById('root');
  if (!root) return;

  const { accept, send } = sandboxParent();
  let acting = false;
  let destination: { id: string; shared: boolean } | undefined;
  let shareConfirmed = false;
  const submit = (payload: Record<string, unknown>) => {
    if (acting) return;
    if (current?.mode === 'update' && (payload.cmd === 'notifyUpdate' || payload.cmd === 'notifyEdit' || payload.cmd === 'notifyConfirmChange')) {
      if (!chosenCandidateId) return;
      payload = { ...payload, itemId: chosenCandidateId, requestId: current.requestId };
    }
    if (current && (current.mode === 'add' || current.mode === 'update') && current.spaces &&
        payload.cmd !== 'notifyClose' && payload.cmd !== 'notifyNever') {
      if (!destination) return;
      if (destination.shared && !shareConfirmed) return;
      const original = current.mode === 'update' && current.candidates.find(c => c.itemId === chosenCandidateId)?.spaceId;
      payload.spaceId = payload.cmd === 'notifySaveAsNew' && destination.id === original ? 'personal' : destination.id;
      if (destination.shared) payload.shareConfirmed = true;
    }
    acting = true;
    for (const button of root.querySelectorAll<HTMLButtonElement>('button:not(.pn-icon-btn)')) button.disabled = true;
    send(payload);
  };
  let current: InlineNotifyRender | null = null;
  let chosenCandidateId = '';
  let ro: ResizeObserver | null = null;
  let lastReportedHeight = 0;
  let localGuardUntilMs = 0;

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

  function makeEditButton(labels: InlineNotifyLabels): HTMLButtonElement {
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'pn-secondary-btn pn-tip';
    editBtn.dataset.tip = labels.editTip;
    editBtn.dataset.tipPos = 'above';
    editBtn.setAttribute('aria-label', labels.editButton);
    editBtn.setAttribute('aria-description', labels.editTip);
    editBtn.append(makeEditIcon(), document.createTextNode(labels.editButton));
    editBtn.addEventListener('click', (e) => {
      if (!e.isTrusted || guardBlocksPointer()) return;
      e.preventDefault();
      submit({ cmd: 'notifyEdit' });
    });
    return editBtn;
  }

  function render(data: InlineNotifyRender): void {
    acting = false;
    const changedMode = current?.mode !== data.mode ||
      (current.mode === 'warning' && data.mode === 'warning' && current.requestId !== data.requestId);
    current = data;
    destination = undefined;
    shareConfirmed = false;
    chosenCandidateId = data.mode === 'update' && data.candidates.length === 1 ? data.chosenItemId : '';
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
    titleEl.textContent = data.mode === 'warning' ? data.title
      : data.mode === 'add'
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

    const actions = document.createElement('div');
    let fieldsCard: HTMLDivElement | null = null;
    const ensureFieldsCard = (): HTMLDivElement => {
      if (!fieldsCard) {
        fieldsCard = document.createElement('div');
        fieldsCard.className = 'pn-fields';
        body.insertBefore(fieldsCard, actions.parentNode === body ? actions : null);
      }
      return fieldsCard;
    };

    let select: HTMLSelectElement | undefined;
    let metaValue: string | undefined;
    if (data.mode === 'warning') {
      const warning = document.createElement('div');
      warning.className = 'pn-meta-box';
      warning.style.overflowWrap = 'anywhere';
      warning.style.overflowY = 'auto';
      warning.style.maxHeight = '120px';
      warning.textContent = data.body;
      body.appendChild(warning);
    } else if (data.mode === 'update' && data.candidates.length > 0) {
      if (data.candidates.length > 1) {
        select = document.createElement('select');
        select.className = 'pn-select';
        select.setAttribute('aria-label', data.labels.chooseLogin);
        const placeholder = new Option(data.labels.chooseLogin, '', true, true);
        placeholder.disabled = true;
        select.appendChild(placeholder);
        for (const c of data.candidates) {
          const opt = document.createElement('option');
          opt.value = c.itemId;
          opt.textContent = c.username ? `${c.name} (${c.username})` : c.name;
          const space = data.spaces?.options.find(s => s.id === c.spaceId);
          if (space) opt.textContent += ' · ' + space.name;
          select.appendChild(opt);
        }
        ensureFieldsCard().appendChild(makeSelectRow(data.labels.loginLabel || data.labels.chooseLogin, select));
      } else {
        const only = data.candidates[0]!;
        metaValue = only.username || only.name;
      }
    } else if (data.username) {
      metaValue = data.username;
    }
    if (metaValue !== undefined) {
      const row = document.createElement('div');
      row.className = 'pn-field-row';
      if (data.labels.usernameLabel) {
        const k = document.createElement('span');
        k.className = 'pn-field-label';
        k.textContent = data.labels.usernameLabel;
        row.appendChild(k);
      }
      const v = document.createElement('span');
      v.className = 'pn-field-val';
      const bdi = document.createElement('bdi');
      bdi.dir = 'ltr';
      bdi.textContent = metaValue;
      v.appendChild(bdi);
      row.appendChild(v);
      ensureFieldsCard().appendChild(row);
    }

    const pickSpace = (save: HTMLButtonElement, edit: HTMLButtonElement) => {
      if ((data.mode !== 'add' && data.mode !== 'update') || !data.spaces) return;
      const candidate = data.mode === 'update' ? data.candidates.find(c => c.itemId === chosenCandidateId) : undefined;
      const original = candidate?.spaceId ?? 'personal';
      const sharedSource = original.startsWith('shared:');
      const options = data.spaces.options.filter(s => s.id === original || (s.shared
        ? data.mode === 'add' || (!sharedSource && candidate?.canMoveShared)
        : !sharedSource || candidate?.canMoveShared));
      const picker = spacePicker({ ...data.spaces, options }, original);
      picker.disabled = data.mode === 'update' && !candidate;
      const warning = document.createElement('label');
      warning.className = 'pn-share';
      const check = document.createElement('input');
      check.type = 'checkbox';
      const update = () => {
        const selected = options.find(s => s.id === picker.value);
        destination = selected;
        shareConfirmed = check.checked;
        warning.hidden = !selected?.shared;
        warning.replaceChildren(check, selected?.confirm ?? '');
        save.disabled = picker.disabled || !selected || (selected.shared && !shareConfirmed);
        edit.disabled = picker.disabled || !!selected?.shared || sharedSource;
      };
      check.addEventListener('change', e => {
        if (!e.isTrusted || guardBlocksPointer() || acting || current !== data) check.checked = false;
        update();
      });
      picker.addEventListener('change', e => {
        if (!e.isTrusted || guardBlocksPointer() || acting || current !== data) {
          picker.value = destination?.id ?? original;
          return;
        }
        check.checked = false;
        update();
      });
      update();
      const card = ensureFieldsCard();
      card.querySelector('.pn-spaces')?.remove();
      const controls = document.createElement('div');
      controls.className = 'pn-spaces';
      controls.append(makeSelectRow(data.spaces.label ?? '', picker), warning);
      card.appendChild(controls);
    };
    actions.className = 'pn-actions';

    if (data.mode === 'warning') {
      const trust = document.createElement('button');
      trust.type = 'button';
      trust.className = 'pn-primary-btn';
      trust.style.overflowWrap = 'anywhere';
      trust.textContent = data.confirm;
      trust.addEventListener('click', (e) => {
        if (current === data && e.isTrusted && !guardBlocksPointer()) send({ cmd: 'notifyTrust', requestId: data.requestId });
      });
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'pn-secondary-btn';
      cancel.textContent = data.cancel;
      cancel.addEventListener('click', (e) => {
        if (current === data && e.isTrusted && !guardBlocksPointer()) send({ cmd: 'notifyClose' });
      });
      actions.append(trust, cancel);
    } else if (data.mode === 'unlock') {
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
        submit({ cmd: 'notifySave' });
      });

      const editBtn = makeEditButton(data.labels);
      pickSpace(saveBtn, editBtn);
      actions.append(saveBtn, editBtn);
    } else if (data.mode === 'update') {
      actions.className = data.guided ? 'pn-actions pn-actions-stack' : 'pn-actions pn-actions-update';
      const updateBtn = document.createElement('button');
      updateBtn.type = 'button';
      updateBtn.className = 'pn-primary-btn';
      updateBtn.append(document.createTextNode(data.labels.updateButton));
      if (data.saveHint) updateBtn.appendChild(makeKbd(data.saveHint));
      updateBtn.addEventListener('click', (e) => {
        if (!e.isTrusted || guardBlocksPointer()) return;
        e.preventDefault();
        submit({ cmd: data.guided ? 'notifyConfirmChange' : 'notifyUpdate' });
      });

      const newBtn = document.createElement('button');
      newBtn.type = 'button';
      newBtn.className = 'pn-secondary-btn';
      newBtn.textContent = data.guided ? data.labels.cancel : data.labels.saveAsNew;
      newBtn.addEventListener('click', (e) => {
        if (!e.isTrusted || guardBlocksPointer()) return;
        e.preventDefault();
        submit({ cmd: data.guided ? 'notifyClose' : 'notifySaveAsNew' });
      });

      const editBtn = makeEditButton(data.labels);
      editBtn.disabled = updateBtn.disabled = !chosenCandidateId;
      select?.addEventListener('change', (e) => {
        if (!e.isTrusted || acting || current !== data) return;
        chosenCandidateId = data.candidates.find((c) => c.itemId === select.value)?.itemId ?? '';
        editBtn.disabled = updateBtn.disabled = !chosenCandidateId;
        pickSpace(updateBtn, editBtn);
      });
      pickSpace(updateBtn, editBtn);
      actions.appendChild(updateBtn);
      if (!data.candidates.some(c => c.itemId.startsWith('shared:'))) actions.appendChild(newBtn);
      if (!data.guided) actions.appendChild(editBtn);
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
      submit({ cmd: 'notifyNever' });
    });
    footerLinks.appendChild(neverBtn);
    if (data.mode !== 'warning' && (data.mode !== 'update' || !data.guided)) body.appendChild(footerLinks);

    shell.appendChild(body);
    root?.replaceChildren(shell);
    // Delivery and mounting can consume the whole background guard.
    if (changedMode) localGuardUntilMs = Date.now() + INLINE_CLICK_GUARD_MS;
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
      if (current.mode === 'add') submit({ cmd: 'notifySave' });
      else if (current.mode === 'update' && !current.guided) submit({ cmd: 'notifyUpdate' });
      else if (current.mode === 'unlock') send({ cmd: 'notifyUnlock' });
    }
  });

  window.addEventListener('message', (event) => {
    if (!accept(event)) return;
    const msg = event.data as { type?: string; token?: string; data?: InlineNotifyRender } | null;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'render' && msg.data) {
      render(msg.data);
    }
  });

  window.parent.postMessage({ pnInnerReady: true }, '*');
});
