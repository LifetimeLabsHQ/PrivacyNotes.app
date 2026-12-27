import { bytesToBase64, encryptNote } from '../../shared/src/crypto';

function previewNote() {
  const title = document.querySelector<HTMLInputElement>('#demo-title')!;
  const body = document.querySelector<HTMLTextAreaElement>('#demo-body')!;
  const encrypted = document.querySelector<HTMLElement>('#security .sealed samp')!;
  const size = document.querySelector<HTMLOutputElement>('#security [data-size]')!;
  const updated = document.querySelector<HTMLOutputElement>('#security [data-updated]')!;
  const action = document.querySelector<HTMLButtonElement>('.editor-heading button')!;
  const pencil = action.querySelector('svg:first-of-type')!;
  const reset = action.querySelector('svg:last-of-type')!;
  const label = action.querySelector('span')!;
  const idle = label.textContent;
  const lock = document.querySelector<HTMLElement>('.seal')!;
  // A disposable sample row. The browser never opens a vault or contacts sync.
  const key = crypto.getRandomValues(new Uint8Array(32));
  const id = crypto.randomUUID();
  const tags = document.querySelector('.note-tags')!.textContent.match(/#[\p{L}\p{M}\p{N}_-]+/gu)!.map(tag => tag.slice(1));
  const clock = new Intl.DateTimeFormat(document.documentElement.lang, {
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZone: 'UTC', timeZoneName: 'short',
  });
  const edited = () => title.value !== title.defaultValue || body.value !== body.defaultValue;
  function render() {
    const at = new Date();
    const { ciphertext, nonce } = encryptNote(
      { title: title.value, body: body.value, tags, starred: false, trashed: false },
      key, { id, kind: 'note', at: at.toISOString() },
    );
    encrypted.textContent = bytesToBase64(ciphertext.subarray(0, 120)) + '…';
    size.value = (ciphertext.length + nonce.length).toLocaleString(document.documentElement.lang, { style: 'unit', unit: 'byte', unitDisplay: 'long' });
    updated.value = clock.format(at);
    const changed = edited();
    pencil.toggleAttribute('hidden', changed);
    reset.toggleAttribute('hidden', !changed);
    label.textContent = changed ? action.dataset.reset! : idle;
  }

  function keepPreviewVisible() {
    if (document.activeElement !== title && document.activeElement !== body) return;
    const viewport = window.visualViewport;
    if (viewport && viewport.scale !== 1) return;
    const height = viewport?.height ?? innerHeight;
    if (innerWidth > 720 && height > 440) return;
    const offset = viewport?.offsetTop ?? 0;
    const top = Math.max(offset, document.querySelector('.site-header')!.getBoundingClientRect().bottom) + 10;
    const ledger = action.closest('.ledger')!.getBoundingClientRect();
    const start = ledger.top - top;
    const bottom = height + offset - 10;
    const end = ledger.height <= bottom - top ? ledger.bottom - bottom
      : Math.max(encrypted.parentElement!.getBoundingClientRect().bottom, body.getBoundingClientRect().bottom) - bottom;
    // Fit the button and both fields when possible. On short screens prioritize the caret and the output.
    const limit = document.activeElement.getBoundingClientRect().top - top;
    const delta = Math.min(limit, Math.max(end, Math.min(start, 0)));
    if (Math.abs(delta) > 1) scrollBy({ top: delta, behavior: 'instant' });
  }
  function onEdit() {
    render();
    lock.classList.add('pulse');
  }
  lock.addEventListener('animationend', event => {
    if (event.animationName === 'seal-key') lock.classList.remove('pulse');
  });
  action.addEventListener('click', () => {
    if (edited()) {
      title.value = title.defaultValue;
      body.value = body.defaultValue;
      onEdit();
    } else {
      body.focus({ preventScroll: true });
      body.select();
    }
  });
  // Safari pans while the keyboard opens. Fit once after it settles, then leave scrolling to the reader.
  let timer = 0;
  function stopFit() {
    clearTimeout(timer);
    window.visualViewport?.removeEventListener('resize', scheduleFit);
  }
  function scheduleFit() {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      stopFit();
      keepPreviewVisible();
    }, 350);
  }
  for (const field of [title, body]) {
    field.addEventListener('input', onEdit);
    field.addEventListener('focus', () => {
      window.visualViewport?.addEventListener('resize', scheduleFit);
      scheduleFit();
    });
    field.addEventListener('blur', stopFit);
  }
  window.addEventListener('touchmove', stopFit, { passive: true });
  window.addEventListener('wheel', stopFit, { passive: true });
  render();
  action.hidden = false;
}

previewNote();
