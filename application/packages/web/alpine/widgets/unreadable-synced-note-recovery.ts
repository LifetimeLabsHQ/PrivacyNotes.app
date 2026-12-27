import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

const resendPath = 'M22 2 11 13M22 2l-7 20-4-9-9-4z';
const alertPath = 'M12 3 2 20h20zM12 9v5m0 3h.01';
export const symbol = icon(alertPath);

export function render(t: Translate, locale: string) {
  const synced = t('settings:syncStatus.synced');
  const resend = t('settings:syncPanel.unopenedResend');
  const del = t('common:actions.delete');
  const affected = t('alpineTour.history.title');
  const normal = [t('alpine.weekend'), t('alpine.sampleLake')];
  const rowStyle = 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 10px;padding:8px 0';
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.unreadable-synced-note-recovery'),
    subtitle: t('settings:syncPanel.unopenedTitle'),
    hint: t('settings:syncPanel.unopenedHelp'),
    action: resend,
    actionIcon: icon(resendPath),
    body: `<div class="ex-layout" lang="${esc(locale)}" data-widget-box="unopened"
      data-synced="${esc(synced)}"
      data-deleted="${esc(del)}"
      data-title="${esc(affected)}">
      <div class="ex-rows" data-healthy>
        ${normal.map(name => `<div style="${rowStyle}">
          <span style="min-width:0;font-weight:550">${esc(name)}</span>
          <span class="ex-badge" data-tone="ok">${esc(synced)}</span>
        </div>`).join('')}
        <div data-recovered hidden style="${rowStyle}">
          <span style="min-width:0;font-weight:550">${esc(affected)}</span>
          <span class="ex-badge" data-tone="ok">${esc(synced)}</span>
        </div>
      </div>
      <div class="ex-note" data-isolated style="display:grid;gap:8px;border-color:var(--rule);background:var(--paper)">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px">
          <strong style="font-size:.92em;color:var(--ink)">${esc(t('settings:syncPanel.unopenedTitle'))}</strong>
          <span class="ex-badge" data-tone="warn"><bdi dir="ltr">1</bdi></span>
        </div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
          <div style="min-width:0">
            <div style="font-weight:600;color:var(--ink)">${esc(affected)}</div>
            <small style="color:var(--ink-3)">${esc(t('settings:syncPanel.unopenedSeen').replace('{{ago}}', t('landing:cli.justNow')))}</small>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px">
            <button type="button" class="ex-btn-sm" data-op="resend">${esc(resend)}</button>
            <button type="button" class="ex-btn-sm" data-op="delete">${esc(del)}</button>
          </div>
        </div>
      </div>
      <div class="ex-empty" data-cleared hidden style="color:var(--ink-3);font-size:.9em">
        <span class="ex-badge" data-tone="ok">${esc(synced)}</span>
        <span style="margin-inline-start:6px">${esc(t('settings:syncPanel.passNothing'))}</span>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('[data-widget-box="unopened"]')!;
  const isolated = box.querySelector<HTMLElement>('[data-isolated]')!;
  const recovered = box.querySelector<HTMLElement>('[data-recovered]')!;
  const cleared = box.querySelector<HTMLElement>('[data-cleared]')!;
  const resendBtn = box.querySelector<HTMLButtonElement>('[data-op="resend"]')!;
  const deleteBtn = box.querySelector<HTMLButtonElement>('[data-op="delete"]')!;

  function resolve(mode: 'resend' | 'delete') {
    isolated.hidden = true;
    cleared.hidden = false;
    recovered.hidden = mode !== 'resend';
    status.textContent = mode === 'resend'
      ? `${box.dataset.synced} - ${box.dataset.title}`
      : `${box.dataset.deleted} - ${box.dataset.title}`;
    action.disabled = true;
    action.setAttribute('aria-disabled', 'true');
  }

  resendBtn.addEventListener('click', () => resolve('resend'));
  deleteBtn.addEventListener('click', () => resolve('delete'));
  action.addEventListener('click', () => resolve('resend'));
}
