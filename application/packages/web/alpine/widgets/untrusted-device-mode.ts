import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 5h18v11H3zM8 20h8M12 16v4');
const closeIcon = icon('M18 6 6 18M6 6l12 12');

export function render(t: Translate, locale: string) {
  const trusted = t('auth:trustDevice.label');
  const shared = t('shell:spaces.sharedMode');
  const closeTab = t('shell:contextMenu.closeTab');
  const signedIn = t('security:connectedAccounts.signedInNow');
  const signedOut = t('alpineExamples.pin.signedOut');
  const rows: [string, string, string][] = [
    [t('security:lockScreen.recoveryPhrase'), t('shell:markdown.localTitle'), t('settings:syncStatus.notSaved')],
    [`${t('security:biometricTab.appLockHeading')} / ${t('security:biometricTab.setupBiometrics')}`,
      t('collab:seats.statusAvailable'), t('security:twoFactor.offBadge')],
    [closeTab, signedIn, signedOut],
  ];
  const rowStyle = 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 10px;padding-block:8px';
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.untrusted-device-mode'),
    subtitle: t('auth:trustDevice.description'),
    hint: trusted,
    action: closeTab,
    actionIcon: closeIcon,
    body: `<div class="ex-layout" lang="${esc(locale)}" data-trusted="${esc(trusted)}" data-shared="${esc(shared)}"
      data-close="${esc(closeTab)}" data-in="${esc(signedIn)}" data-out="${esc(signedOut)}"
      data-desc-trusted="${esc(t('auth:trustDevice.description'))}"
      data-desc-shared="${esc(t('security:appLock.untrustedSignIn'))}">
      ${switcher(t('alpineFeatures.name.untrusted-device-mode'), [trusted, shared])}
      <div class="ex-note ex-rows" style="padding-block:4px">
        ${rows.map(([label, onVal, offVal]) => `<div style="${rowStyle}">
          <span style="font-weight:600;color:var(--ink)">${esc(label)}</span>
          <span class="ex-badge" data-tone="ok" data-on="${esc(onVal)}" data-off="${esc(offVal)}">${esc(onVal)}</span>
        </div>`).join('')}
      </div>
      <div class="ex-note" data-kind="outcome" aria-live="polite" style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:.88em;color:var(--ink-2)">
        <span class="ex-badge" data-kind="pill" data-tone="ok" hidden></span>
        <span data-kind="detail">${esc(t('auth:trustDevice.description'))}</span>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-layout')!;
  const badges = Array.from(panel.querySelectorAll<HTMLElement>('.ex-rows .ex-badge'));
  const rowsBox = panel.querySelector<HTMLElement>('.ex-rows')!;
  const pill = panel.querySelector<HTMLElement>('[data-kind="pill"]')!;
  const detail = panel.querySelector<HTMLElement>('[data-kind="detail"]')!;
  let shared = false;
  let wiped = false;

  function renderState(reportStatus: boolean) {
    badges.forEach(badge => {
      badge.textContent = shared ? badge.dataset.off! : badge.dataset.on!;
      badge.dataset.tone = shared ? 'warn' : 'ok';
    });
    rowsBox.style.opacity = wiped ? '.55' : '';
    pill.hidden = !wiped && !panel.dataset.tested;
    if (!pill.hidden) {
      pill.textContent = shared ? panel.dataset.out! : panel.dataset.in!;
      pill.dataset.tone = shared ? 'warn' : 'ok';
    }
    detail.textContent = shared ? panel.dataset.descShared! : panel.dataset.descTrusted!;
    if (reportStatus) {
      status.textContent = panel.dataset.tested
        ? `${panel.dataset.close!} · ${shared ? panel.dataset.out! : panel.dataset.in!}`
        : (shared ? panel.dataset.shared! : panel.dataset.trusted!);
    }
  }

  bindSwitcher(root, index => {
    shared = index === 1;
    wiped = false;
    delete panel.dataset.tested;
    renderState(true);
  });

  action.addEventListener('click', () => {
    if (panel.dataset.tested) {
      delete panel.dataset.tested;
      wiped = false;
    } else {
      panel.dataset.tested = '1';
      wiped = shared;
    }
    renderState(true);
  });
}
