import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, trainPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18ZM3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18');

const SITES = [
  { host: 'alps.example', initial: 'A', kind: 'shell:tagsRail.bookmarks', path: 'M3 18 9 7l4 6 3-4 5 9Z' },
  { host: 'rail.example', initial: 'R', kind: 'shell:vaultItem.badgeLogin', path: trainPath },
  { host: 'bistro.example', initial: 'B', kind: 'shell:tagsRail.bookmarks', path: 'M5 10h14a7 7 0 0 1-14 0M9 5v3m6-3v3' },
] as const;

export function render(t: Translate) {
  const title = t('settings:appearance.faviconsTitle');
  const on = t('settings:appearance.spellCheckOn');
  const off = t('settings:appearance.spellCheckOff');
  const proxy = t('settings:appearance.faviconsProxy');
  const cache = t('trackers:healthSync.preset90d');
  const initials = t('common:personaForm.avatarStyles.initials');
  const deviceOnly = t('settings:appearance.deviceOnly');
  return frame(t, {
    symbol, title, subtitle: t('settings:appearance.faviconsDesc'),
    hint: `${on} · ${proxy}`, action: off, actionIcon: icon(swapPath),
    body: `<div class="ex-layout" data-on="${esc(on)}" data-off="${esc(off)}"
      data-proxy="${esc(proxy)}" data-initials="${esc(initials)}">
      ${switcher(title, [on, off])}
      <div class="ex-note" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px">
        <span class="ex-badge" data-tone="ok" data-policy-on>${esc(proxy)}</span>
        <span class="ex-badge" data-cache-on><bdi dir="ltr">${esc(cache)}</bdi></span>
        <span class="ex-badge" data-policy-off hidden>${esc(initials)}</span>
        <span class="ex-badge" data-device-off hidden>${esc(deviceOnly)}</span>
      </div>
      <div class="ex-rows">
        ${SITES.map(site =>
          `<div data-site style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding-block:8px">
            <span data-icon-tile style="display:grid;place-items:center;flex:none;width:30px;height:30px;border-radius:8px;background:var(--tint-wash);color:var(--tint-ink)">${icon(site.path)}</span>
            <span data-letter-tile hidden style="display:grid;place-items:center;flex:none;width:30px;height:30px;border-radius:8px;background:var(--paper);color:var(--ink-2);border:1px solid var(--rule);font-weight:700;font-size:.88em">${site.initial}</span>
            <span style="flex:1;min-width:0;font-weight:600;color:var(--ink)"><bdi dir="ltr">${site.host}</bdi></span>
            <span class="ex-badge">${esc(t(site.kind))}</span>
          </div>`).join('')}
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding-block:8px">
          <span aria-hidden="true" style="display:grid;place-items:center;flex:none;width:30px;height:30px;border-radius:8px;border:1px dashed var(--rule);color:var(--ink-3);font-size:.82em">-</span>
          <span style="flex:1;min-width:0;font-weight:600;color:var(--ink-2)">${esc(t('alpineExamples.burn.title'))}</span>
          <span class="ex-badge">${esc(off)}</span>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-layout')!;
  const sites = Array.from(panel.querySelectorAll<HTMLElement>('[data-site]'));
  const policyOn = panel.querySelector<HTMLElement>('[data-policy-on]')!;
  const cacheOn = panel.querySelector<HTMLElement>('[data-cache-on]')!;
  const policyOff = panel.querySelector<HTMLElement>('[data-policy-off]')!;
  const deviceOff = panel.querySelector<HTMLElement>('[data-device-off]')!;
  const actionLabel = action.querySelector('span')!;
  let iconsOn = true;

  function update() {
    policyOn.hidden = cacheOn.hidden = !iconsOn;
    policyOff.hidden = deviceOff.hidden = iconsOn;
    for (const row of sites) {
      row.querySelector<HTMLElement>('[data-icon-tile]')!.hidden = !iconsOn;
      row.querySelector<HTMLElement>('[data-letter-tile]')!.hidden = iconsOn;
    }
    actionLabel.textContent = iconsOn ? panel.dataset.off! : panel.dataset.on!;
    status.textContent = iconsOn
      ? `${panel.dataset.on} · ${panel.dataset.proxy}`
      : `${panel.dataset.off} · ${panel.dataset.initials}`;
  }

  const select = bindSwitcher(panel, index => { iconsOn = index === 0; update(); });
  action.addEventListener('click', () => select(iconsOn ? 1 : 0));
  update();
}
