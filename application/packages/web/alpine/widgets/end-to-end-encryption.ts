import { bytesToBase64, bytesToHex, encryptBytesAad } from '../../../shared/src/crypto.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3');

export function render(t: Translate, locale: string) {
  return frame(t, {
    symbol, title: t('auth:chooseMode.trustEncrypted'), subtitle: t('alpine.localDemo'),
    hint: t('alpine.tryTyping'), action: t('alpineExamples.seal.again'),
    actionIcon: icon('M21 4v6h-6M3 20v-6h6M21 10a9 9 0 0 0-16-4M3 14a9 9 0 0 0 16 4'),
    body: `<div class="ex-split ex-seal" lang="${esc(locale)}" data-updated="${esc(t('alpine.updated'))}">
      <label class="ex-note"><b>${esc(t('alpine.onDevice'))}</b>
        <span class="ex-text"><textarea rows="4" maxlength="256" dir="auto" spellcheck="false" autocomplete="off">${esc(t('alpine.sampleTrip'))}</textarea></span>
      </label>
      <div class="ex-note"><b>${esc(t('alpineExamples.seal.server'))}</b>
        <samp dir="ltr" translate="no"></samp>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-seal')!;
  const input = panel.querySelector('textarea')!;
  const record = panel.querySelector('samp')!;
  const key = crypto.getRandomValues(new Uint8Array(32));
  const aes = crypto.subtle?.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  let revision = 0;

  function seal() {
    const current = ++revision;
    const data = new TextEncoder().encode(input.value);
    function show(cipher: string, iv: Uint8Array, bytes: Uint8Array) {
      record.textContent = `cipher: ${cipher}\niv: ${bytesToHex(iv)}\nciphertext: ${bytesToBase64(bytes)}`;
    }
    // Show a real local record immediately, even where Web Crypto is unavailable.
    const { nonce, ciphertext } = encryptBytesAad(data, key, 'demo');
    show('XChaCha20-Poly1305', nonce, ciphertext);
    if (!aes) return;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    void aes.then(secret => crypto.subtle.encrypt({ name: 'AES-GCM', iv }, secret, data))
      .then(result => {
        if (current === revision) show('AES-256-GCM', iv, new Uint8Array(result));
      }).catch(() => { /* Keep the synchronous record. */ });
  }

  input.addEventListener('input', seal);
  action.addEventListener('click', () => {
    seal();
    status.textContent = panel.dataset.updated!;
  });
  seal();
}
