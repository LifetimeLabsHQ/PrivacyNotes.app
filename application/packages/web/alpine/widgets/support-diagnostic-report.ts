import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { VERSION } from '../../src/version.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M9 4h6l4 4v12H5V4zM9 12h6M9 16h4');
const copyIcon = icon('M9 9h11v11H9zM5 15H4V4h11v1');

export function render(t: Translate, locale: string) {
  const fmt = new Intl.NumberFormat(locale);
  const includedTab = t('shell:cli.localAgentLocked');
  const strippedTab = t('wontFind.kicker');
  const stripped = t('alpineExamples.photo.stripped');
  const synced = t('settings:syncStatus.synced');
  const passes = `${t('settings:syncPanel.passUp_other').replace('{{count}}', fmt.format(2))} · ${t('settings:syncPanel.passDown_other').replace('{{count}}', fmt.format(4))}`;
  const includedRows: [string, string, boolean][] = [
    [t('about.versionHeading'), `v${VERSION} · web`, true],
    [t('settings:devices.browser'), 'macOS · Safari 18', true],
    [t('settings:tabs.storage'), '18 / 50 MB (36%)', true],
    [t('settings:syncPanel.activity'), passes, false],
    [t('searchIntel:filter.status'), 'E_SYNC_408 (0)', true],
  ];
  const strippedRows = [
    t('notes:templates.tokenPreview.title'),
    t('media:text'),
    t('security:lockScreen.recoveryPhrase'),
    t('common:customForm.fields.secret'),
  ];
  const sampleReport = `app=v${VERSION} (web)\nplatform=macOS Safari 18\nstorage=18/50MB (36%)\nsync=2 up, 4 down | faults=0\nnotes=REDACTED | secrets=REDACTED`;
  const rowStyle = 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 10px;padding-block:7px';
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.support-diagnostic-report'),
    subtitle: t('settings:accountId.report'),
    hint: t('settings:accountId.report'),
    action: t('common:actions.copy'),
    actionIcon: copyIcon,
    body: `<div class="ex-layout" lang="${esc(locale)}" data-copied="${esc(t('settings:accountId.reportCopied'))}"
      data-done="${esc(t('auth:createPhrase.copied'))}" data-copy="${esc(t('common:actions.copy'))}"
      data-error="${esc(t('common:ninja.lorem.copyFailed'))}" data-report="${esc(sampleReport)}">
      ${switcher(t('settings:accountId.report'), [includedTab, strippedTab])}
      <div class="ex-note ex-rows" data-kind="included" style="padding-block:4px">
        ${includedRows.map(([key, value, ltr]) => `<div style="${rowStyle}">
          <span style="color:var(--ink-2);font-size:.9em">${esc(key)}</span>
          <span style="font-weight:600;color:var(--ink)">${ltr ? `<bdi dir="ltr">${esc(value)}</bdi>` : esc(value)}</span>
        </div>`).join('')}
      </div>
      <div class="ex-note ex-rows" data-kind="stripped" hidden style="padding-block:4px">
        ${strippedRows.map(key => `<div style="${rowStyle}">
          <span style="color:var(--ink-2);font-size:.9em">${esc(key)}</span>
          <span class="ex-badge" data-tone="ok">${esc(stripped)}</span>
        </div>`).join('')}
      </div>
      <div class="ex-note" data-kind="preview" style="display:grid;gap:6px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <span style="font-size:.82em;font-weight:600;color:var(--ink-3)">${esc(t('settings:accountId.report'))}</span>
          <span class="ex-badge" data-tone="ok">${esc(synced)}</span>
        </div>
        <pre dir="ltr" style="margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:.8em/1.45 var(--f-type);color:var(--ink-2)">${esc(sampleReport)}</pre>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-layout')!;
  const included = panel.querySelector<HTMLElement>('[data-kind="included"]')!;
  const stripped = panel.querySelector<HTMLElement>('[data-kind="stripped"]')!;
  const preview = panel.querySelector<HTMLElement>('[data-kind="preview"]')!;
  const tabs = root.querySelectorAll<HTMLButtonElement>('.ex-choices button');
  const actionLabel = action.querySelector('span')!;
  let revision = 0;

  bindSwitcher(root, index => {
    revision++;
    included.hidden = index !== 0;
    stripped.hidden = index !== 1;
    preview.style.borderColor = '';
    actionLabel.textContent = panel.dataset.copy!;
    status.textContent = tabs[index]!.textContent;
  });

  action.addEventListener('click', async () => {
    const current = ++revision;
    let copied: boolean;
    try {
      await navigator.clipboard.writeText(panel.dataset.report!);
      copied = true;
    } catch {
      copied = false;
    }
    if (current !== revision) return;
    preview.style.borderColor = copied ? 'var(--tint)' : '';
    actionLabel.textContent = copied ? panel.dataset.done! : panel.dataset.copy!;
    status.textContent = copied ? panel.dataset.copied! : panel.dataset.error!;
  });
}
