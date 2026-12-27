import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, type Controls, type Translate, switcher } from '../widgetParts.ts';

export const symbol = icon('M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM12 7v5l3 2');

const logins = [
  { email: 'ana@example.com', codes: ['482910', '051382', '716405', '293864'] },
  { email: 'ana+stay@example.com', codes: ['395028', '864137', '027594', '541672'] },
];

export function render(t: Translate, locale: string) {
  const sample = t('alpineTour.vault.sample');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.vault-totp'), subtitle: sample,
    body: switcher(sample, [t('alpineTour.vault.railway'), t('alpineTour.board.cabin')]) +
      `<div class="ex-note ex-totp" data-locale="${esc(locale)}" data-copied="${esc(t('security:twoFactor.copied'))}"
          data-error="${esc(t('common:ninja.lorem.copyFailed'))}">
        <bdi dir="ltr"></bdi>
        <div>
          <strong dir="ltr" aria-live="polite" translate="no"></strong>
          <svg viewBox="0 0 48 48" width="52" height="52" role="timer">
            <g fill="none" stroke="currentColor" stroke-width="3">
              <circle cx="24" cy="24" r="21" opacity=".16"/>
              <circle cx="24" cy="24" r="21" pathLength="30" stroke-dasharray="30 30" transform="rotate(-90 24 24)"/>
            </g>
            <text x="24" y="28" text-anchor="middle" fill="currentColor"></text>
          </svg>
          <button type="button" class="ex-btn-sm">${esc(t('common:actions.copy'))}</button>
        </div>
      </div>`,
    hint: t('security:mfaPrompt.codeLabel'), action: t('alpineExamples.totp.next'),
    actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-totp')!;
  const code = panel.querySelector('strong')!;
  const ring = panel.querySelector('[pathLength]')!;
  const readout = panel.querySelector('text')!;
  const seconds = new Intl.NumberFormat(panel.dataset.locale, { style: 'unit', unit: 'second', unitDisplay: 'narrow' });
  const hint = status.textContent;
  let login = logins[0]!;
  let index = 0;
  let remaining = 22;
  function showCode() {
    const digits = login.codes[index]!;
    code.textContent = digits.slice(0, 3) + ' ' + digits.slice(3);
    panel.querySelector('bdi')!.textContent = login.email;
    status.textContent = hint;
  }
  function showTime() {
    ring.setAttribute('stroke-dashoffset', String(30 - remaining));
    const label = seconds.format(remaining);
    readout.textContent = label;
    readout.setAttribute('font-size', label.length > 5 ? '9' : '12');
  }
  function next() {
    index = (index + 1) % login.codes.length;
    remaining = 30;
    showCode();
    showTime();
  }
  bindSwitcher(root, i => {
    login = logins[i]!;
    showCode();
  });
  showCode();
  showTime();
  panel.querySelector('button')!.addEventListener('click', async () => {
    const digits = login.codes[index]!;
    try {
      await navigator.clipboard.writeText(digits);
      if (login.codes[index] === digits) status.textContent = panel.dataset.copied!;
    } catch {
      if (login.codes[index] !== digits || !code.isConnected) return;
      window.getSelection()?.selectAllChildren(code);
      status.textContent = panel.dataset.error!;
    }
  });

  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let visible = false;
  let disposed = false;
  let anim: Animation | undefined;
  function stopAnim() {
    if (!anim) return;
    anim.onfinish = null;
    anim.cancel();
    anim = undefined;
  }
  function schedule() {
    stopAnim();
    if (disposed || !visible || motion.matches || document.hidden || typeof ring.animate !== 'function') return;
    anim = ring.animate(
      [{ strokeDashoffset: String(30 - remaining) }, { strokeDashoffset: '30' }],
      { duration: remaining * 1000, easing: 'linear' },
    );
    anim.onfinish = () => {
      if (disposed || !visible || motion.matches || document.hidden) return;
      next();
      schedule();
    };
  }
  action.addEventListener('click', () => {
    next();
    schedule();
  });
  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    visible = entries.at(-1)!.isIntersecting;
    schedule();
  });
  observer?.observe(panel);
  motion.addEventListener?.('change', schedule);
  document.addEventListener('visibilitychange', schedule);
  return () => {
    disposed = true;
    observer?.disconnect();
    motion.removeEventListener?.('change', schedule);
    document.removeEventListener('visibilitychange', schedule);
    stopAnim();
  };
}
