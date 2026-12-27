import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0');
const events = [['Firefox', '09:14'], ['Chrome', '14:22'], ['Safari', '18:05']] as const;
const rowStyle = 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 10px;padding-block:8px';

export function render(t: Translate, locale: string) {
  const fmt = new Intl.NumberFormat(locale);
  const tpl = t('security:releaseNotice.sent');
  const alertWord = t('shell:alerts.label');
  const initialCount = fmt.format(1);
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.custodial-sign-in-alerts'),
    subtitle: t('alpineExamples.custody.managed'),
    hint: `${alertWord} · ${initialCount}`,
    action: t('security:custody.rowDevice'),
    actionIcon: symbol,
    body: `<div class="ex-layout" lang="${esc(locale)}" data-alert="${esc(alertWord)}"
      data-dismissed="${esc(t('common:updateToast.dismiss'))}" data-revoked="${esc(t('settings:revoke.bodyOther'))}"
      data-out="${esc(t('alpineExamples.pin.signedOut'))}" data-new="${esc(t('settings:devices.extensionNew'))}">
      <div class="ex-note" data-kind="banner" style="display:grid;gap:10px;border-color:var(--tint);background:var(--tint-wash)">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px">
          <span class="ex-badge" data-tone="warn">${esc(alertWord)}</span>
          <span class="ex-badge" data-kind="quota"><bdi dir="ltr">${esc(initialCount)} / ${esc(fmt.format(events.length))}</bdi></span>
        </div>
        <p style="margin:0;color:var(--ink);font-size:.92em">${events.map(([b, time], i) =>
          `<span data-msg="${i}"${i ? ' hidden' : ''}>${esc(tpl.replace('{{when}}', `${b} · ${time}`))}</span>`).join('')}</p>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          <button type="button" class="ex-btn-sm" data-kind="review" aria-expanded="false">${esc(t('settings:devices.heading'))}</button>
          <button type="button" class="ex-btn-sm" data-kind="dismiss">${esc(t('common:updateToast.dismiss'))}</button>
        </div>
      </div>
      <div class="ex-note" data-kind="clear" hidden style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
        <span style="color:var(--ink-2);font-size:.9em">${esc(t('alpineExamples.health.done'))}</span>
        <span class="ex-badge" data-tone="ok">${esc(t('common:actions.done'))}</span>
      </div>
      <div class="ex-note ex-rows" data-kind="devices" hidden style="padding-block:4px">
        <div style="${rowStyle}">
          <b>${esc(t('alpineExamples.remote.laptop'))}</b>
          <span class="ex-badge" data-tone="ok">${esc(t('settings:devices.thisDevice'))}</span>
        </div>
        <div style="${rowStyle}">
          <span><b>${esc(t('settings:devices.browser'))}</b> · <bdi dir="ltr" data-kind="peer">${events[0][0]} · ${events[0][1]}</bdi></span>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
            <span class="ex-badge" data-kind="peer-badge" data-tone="warn">${esc(t('settings:devices.extensionNew'))}</span>
            <button type="button" class="ex-btn-sm" data-kind="remove">${esc(t('alpineExamples.remote.remove'))}</button>
          </div>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-layout')!;
  const banner = panel.querySelector<HTMLElement>('[data-kind="banner"]')!;
  const clearBox = panel.querySelector<HTMLElement>('[data-kind="clear"]')!;
  const devices = panel.querySelector<HTMLElement>('[data-kind="devices"]')!;
  const msgs = Array.from(panel.querySelectorAll<HTMLElement>('[data-msg]'));
  const quota = panel.querySelector<HTMLElement>('[data-kind="quota"] bdi')!;
  const peer = panel.querySelector<HTMLElement>('[data-kind="peer"]')!;
  const peerBadge = panel.querySelector<HTMLElement>('[data-kind="peer-badge"]')!;
  const reviewBtn = panel.querySelector<HTMLButtonElement>('[data-kind="review"]')!;
  const removeBtn = panel.querySelector<HTMLButtonElement>('[data-kind="remove"]')!;
  const fmt = new Intl.NumberFormat(panel.lang);
  let index = 0;

  reviewBtn.addEventListener('click', () => {
    devices.hidden = !devices.hidden;
    reviewBtn.setAttribute('aria-expanded', String(!devices.hidden));
    status.textContent = devices.hidden ? `${panel.dataset.alert!} · ${fmt.format(index + 1)}` : reviewBtn.textContent;
  });
  panel.querySelector('[data-kind="dismiss"]')!.addEventListener('click', () => {
    banner.hidden = true;
    clearBox.hidden = false;
    status.textContent = panel.dataset.dismissed!;
  });
  removeBtn.addEventListener('click', () => {
    removeBtn.hidden = true;
    peerBadge.textContent = panel.dataset.out!;
    peerBadge.dataset.tone = 'ok';
    banner.hidden = true;
    clearBox.hidden = false;
    status.textContent = panel.dataset.revoked!;
  });
  action.addEventListener('click', () => {
    index = (index + 1) % events.length;
    msgs.forEach((el, i) => { el.hidden = i !== index; });
    quota.textContent = `${fmt.format(index + 1)} / ${fmt.format(events.length)}`;
    peer.textContent = `${events[index]![0]} · ${events[index]![1]}`;
    peerBadge.textContent = panel.dataset.new!;
    peerBadge.dataset.tone = 'warn';
    removeBtn.hidden = false;
    banner.hidden = false;
    clearBox.hidden = true;
    status.textContent = `${panel.dataset.alert!} · ${fmt.format(index + 1)}`;
  });
}
