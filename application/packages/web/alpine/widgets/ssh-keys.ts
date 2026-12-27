import { createSha256HexHasher } from '../../../shared/src/chunkedBlob.ts';
import { bytesToBase64, hexToBytes } from '../../../shared/src/crypto.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M14 13a6 6 0 1 0-3-3l-8 8v3h4v-3h3v-2zM17 7h.1');

export function render(t: Translate, _locale: string) {
  const field = (key: string) => esc(t('common:sshKeyForm.' + key));
  const show = esc(t('extension:ssh.showPrivateKey'));
  return frame(t, {
    symbol, title: t('alpineFeatures.name.ssh-keys'), subtitle: t('alpineExamples.ssh.demo'),
    hint: t('alpine.onDevice'), action: t('alpineExamples.ssh.generate'),
    actionIcon: icon('M21 4v6h-6M3 20v-6h6M21 10a9 9 0 0 0-16-4M3 14a9 9 0 0 0 16 4'),
    body: switcher(t('common:sshKeyForm.keyType'), ['Ed25519', 'RSA-2048', 'RSA-4096']) +
      `<div class="ex-ssh ex-layout ex-note">
        <label class="ex-layout-row"><span>${esc(t('alpineExamples.ssh.comment'))}</span>
          <span class="ex-text"><input value="laptop@example" dir="ltr" maxlength="80" autocomplete="off" spellcheck="false"></span>
        </label>
        <div class="ex-layout-row"><span>${field('publicKey')}</span>
          <samp dir="ltr" translate="no" data-public tabindex="0"></samp>
          <button type="button" class="ex-btn-sm" data-copied="${esc(t('extension:vault.publicKeyCopied'))}"
            data-error="${esc(t('extension:notice.copyFailed'))}">${field('copyPublicKey')}</button>
        </div>
        <div class="ex-layout-row"><span>${field('fingerprint')}</span><samp dir="ltr" translate="no" data-print></samp></div>
        <div class="ex-layout-row"><span>${field('privateKey')}</span><samp dir="ltr" translate="no" data-private></samp>
          <button type="button" class="ex-btn-sm" data-show="${show}" data-hide="${esc(t('extension:ssh.hidePrivateKey'))}">${show}</button>
        </div>
      </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const comment = root.querySelector('input')!;
  const line = root.querySelector<HTMLElement>('[data-public]')!;
  const fingerprint = root.querySelector<HTMLElement>('[data-print]')!;
  const secret = root.querySelector<HTMLElement>('[data-private]')!;
  const toggle = root.querySelector<HTMLButtonElement>('[data-show]')!;
  const copy = root.querySelector<HTMLButtonElement>('[data-copied]')!;
  const hint = status.textContent;
  let current = 0;
  let publicKey = '';
  let privateKey = '';
  let revealed = false;

  function updateLine() {
    line.textContent = (publicKey + ' ' + comment.value.trim()).trimEnd();
    status.textContent = hint;
  }
  function reveal(value: boolean) {
    revealed = value;
    secret.textContent = value ? privateKey : '••••••••••••••••';
    toggle.textContent = value ? toggle.dataset.hide! : toggle.dataset.show!;
  }
  function generate(index: number) {
    current = index;
    const type = index ? 'ssh-rsa' : 'ssh-ed25519';
    // Simulate the SSH wire fields without generating usable credentials.
    const header = index ? [0, 0, 0, 3, 1, 0, 1, 0, 0, index, 1, 0] : [0, 0, 0, 32];
    const data = crypto.getRandomValues(new Uint8Array(index ? index * 256 : 32));
    if (index) data[0] = data[0]! | 128;
    const blob = Uint8Array.of(0, 0, 0, type.length, ...new TextEncoder().encode(type), ...header, ...data);
    const hash = createSha256HexHasher();
    hash.update(blob);
    fingerprint.textContent = 'SHA256:' + bytesToBase64(hexToBytes(hash.digestHex())).replace(/=+$/, '');
    publicKey = type + ' ' + bytesToBase64(blob);
    privateKey = bytesToBase64(crypto.getRandomValues(new Uint8Array(48)));
    reveal(false);
    updateLine();
    line.scrollTop = 0;
  }
  comment.addEventListener('input', updateLine);
  toggle.addEventListener('click', () => reveal(!revealed));
  copy.addEventListener('click', async () => {
    const text = line.textContent!;
    try {
      await navigator.clipboard.writeText(text);
      if (line.textContent === text) status.textContent = copy.dataset.copied!;
    } catch {
      if (line.textContent === text) status.textContent = copy.dataset.error!;
    }
  });
  bindSwitcher(root, index => { if (index !== current) generate(index); });
  action.addEventListener('click', () => generate(current));
  generate(0);
}
