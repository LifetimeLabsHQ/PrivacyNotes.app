import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

const sharePath = 'M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M12 3v12m-4-8 4-4 4 4';
const copyPath = 'M8 8h11v12H8zM5 16H4V4h11v1';
export const symbol = icon(sharePath);

export function render(t: Translate, locale: string) {
  const messages = [
    { label: t('landing:rate.shareHeading'), text: t('landing:rate.intro') },
    { label: t('landing:about.tabs.about'), text: `${t('landing:about.tagline')} ${t('landing:hero.badge')}.` },
    { label: t('landing:rate.ratingsHeading'), text: t('landing:rate.outro') },
  ];
  const url = 'https://privacynotes.app';
  const copyLabel = t('landing:rate.copyMessage');
  return frame(t, {
    symbol,
    title: t('landing:rate.shareHeading'),
    subtitle: t('landing:rate.title'),
    hint: copyLabel,
    action: copyLabel,
    actionIcon: icon(copyPath),
    body: `<div class="ex-layout" lang="${esc(locale)}" data-widget-box="tell"
      data-copy="${esc(copyLabel)}"
      data-error="${esc(t('common:ninja.lorem.copyFailed'))}"
      data-copied="${esc(t('shell:vaultItem.copied'))}"
      data-copied-short="${esc(t('auth:createPhrase.copied'))}"
      data-url="${url}">
      ${switcher(t('landing:rate.shareHeading'), messages.map(m => m.label))}
      <div class="ex-note" style="display:grid;gap:8px">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px">
          <strong data-msg-title style="font-size:.9em;color:var(--ink-2)">${esc(messages[0]!.label)}</strong>
          <span class="ex-badge" data-tone="ok" data-copied-badge hidden>${esc(t('shell:vaultItem.copied'))}</span>
        </div>
        <p data-msg-body style="margin:0;color:var(--ink)">${esc(messages[0]!.text)}</p>
        <div style="font-size:.88em;font-weight:600;color:var(--tint-ink)"><bdi dir="ltr">${url}</bdi></div>
      </div>
      <div style="display:none" data-presets>
        ${messages.map((m, i) => `<span data-idx="${i}" data-label="${esc(m.label)}">${esc(m.text)}</span>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('[data-widget-box="tell"]')!;
  const presets = Array.from(box.querySelectorAll<HTMLElement>('[data-presets] span'));
  const titleEl = box.querySelector<HTMLElement>('[data-msg-title]')!;
  const bodyEl = box.querySelector<HTMLElement>('[data-msg-body]')!;
  const copiedBadge = box.querySelector<HTMLElement>('[data-copied-badge]')!;
  const actionLabel = action.querySelector('span')!;
  let active = 0;
  let revision = 0;

  bindSwitcher(root, index => {
    revision++;
    active = index;
    const preset = presets[index]!;
    titleEl.textContent = preset.dataset.label!;
    bodyEl.textContent = preset.textContent!;
    copiedBadge.hidden = true;
    actionLabel.textContent = box.dataset.copy!;
    status.textContent = preset.dataset.label!;
  });

  action.addEventListener('click', async () => {
    const current = ++revision;
    const text = `${presets[active]!.textContent!} ${box.dataset.url!}`;
    let copied: boolean;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = false;
    }
    if (current !== revision) return;
    copiedBadge.hidden = !copied;
    actionLabel.textContent = copied ? box.dataset.copiedShort! : box.dataset.copy!;
    status.textContent = copied ? box.dataset.copied! : box.dataset.error!;
  });
}
