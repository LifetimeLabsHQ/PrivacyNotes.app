import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M9 4h6v3H9zM7 6H5v15h14V6h-2M9 12h6M9 16h4');

export function render(t: Translate) {
  const md = t('settings:appearance.copyFormatMarkdown');
  const plain = t('settings:appearance.copyFormatPlain');
  const title = t('alpineExamples.ninja.name');
  const tickets = t('alpine.tickets');
  const boots = t('alpine.boots');
  const mdText = `## ${title}\n\n- [x] **${tickets}**\n- [ ] *${boots}*`;
  const plainText = `${title}\n\n${tickets}\n${boots}`;
  return frame(t, {
    symbol,
    title: t('settings:appearance.copyFormatTitle'),
    subtitle: t('settings:appearance.copyFormatDesc'),
    hint: md,
    action: t('common:actions.copy'),
    actionIcon: icon('M8 8h11v13H8zM5 16H4V4h11v1'),
    body: `<div class="ex-copyfmt" data-md="${esc(mdText)}" data-plain="${esc(plainText)}" data-copied="${esc(t('auth:createPhrase.copied'))}">
      ${switcher(t('settings:appearance.copyFormatTitle'), [md, plain])}
      <div class="ex-note"><pre dir="auto">${esc(mdText)}</pre></div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-copyfmt')!;
  const pre = wrap.querySelector('pre')!;
  const tabs = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-choices button'));
  const outputs = [wrap.dataset.md!, wrap.dataset.plain!];
  let mode = 0;

  bindSwitcher(wrap, i => {
    mode = i;
    pre.textContent = outputs[i]!;
    status.textContent = tabs[i]!.textContent!;
  });
  action.addEventListener('click', () => {
    void navigator.clipboard?.writeText(outputs[mode]!).catch(() => {});
    status.textContent = `${wrap.dataset.copied} · ${tabs[mode]!.textContent}`;
  });
}
