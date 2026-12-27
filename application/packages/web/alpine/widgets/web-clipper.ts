import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { formatBytes } from '../../src/formatBytes.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 4h18v16H3zM3 9h18M6 6.5h.1M9 6.5h.1M9 14l2 2 4-4');

export function render(t: Translate, locale: string) {
  const title = t('alpineExamples.ninja.name');
  const trail = t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, '');
  const modes = [t('alpineExamples.clipper.page'), t('extension:clip.selection'),
    t('notes:newMenu.bookmark'), t('alpineExamples.clipper.quick')];
  const drafts = [
    { title, body: `# ${title}\n\n${trail}\n\n- ${t('alpineExamples.markdown.boots')}\n- ${t('alpineExamples.kanban.snacks')}` },
    { title, body: `> ${trail}` },
    { title, body: `[${title}](https://example.org/oeschinen)` },
    { title: t('alpineExamples.ninja.picnic'), body: `- [ ] ${t('alpineExamples.kanban.snacks')}` },
  ];
  return frame(t, {
    symbol, title: t('shell:extensionConnect.clips'), subtitle: t('extension:clip.whatToSave'),
    hint: t('settings:devices.extensionClips'), action: t('alpineExamples.clipper.save'),
    actionIcon: icon('M5 12l5 5L20 7'),
    body: `<div class="ex-clipper" lang="${esc(locale)}" data-drafts="${esc(JSON.stringify(drafts))}">
      ${switcher(t('extension:clip.whatToSave'), modes)}
      <div class="ex-note">
        <label class="ex-text">${esc(t('shell:listPrefs.title'))}<input dir="auto" autocomplete="off" placeholder="${esc(t('common:state.untitled'))}"></label>
        <b>${esc(t('shell:markdown.title'))}</b> <span class="ex-badge" dir="ltr"></span>
        <label class="ex-text"><textarea rows="4" dir="auto" aria-label="${esc(t('shell:markdown.title'))}"></textarea></label>
        <div hidden><span class="ex-badge" data-tone="ok">${esc(t('shell:checkIn.saved'))}</span> <bdi></bdi></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const clipper = root.querySelector<HTMLElement>('.ex-clipper')!;
  const drafts: { title: string; body: string }[] = JSON.parse(clipper.dataset.drafts!);
  const title = clipper.querySelector('input')!;
  const body = clipper.querySelector('textarea')!;
  const size = clipper.querySelector('.ex-badge')!;
  const toast = clipper.querySelector<HTMLElement>('.ex-note > div')!;
  const encoder = new TextEncoder();
  const number = new Intl.NumberFormat(clipper.lang);
  const clips = status.textContent;
  let count = 0;
  let current = 0;
  function update() {
    drafts[current] = { title: title.value, body: body.value };
    size.textContent = formatBytes(encoder.encode(body.value).length);
    toast.hidden = true;
    action.disabled = !title.value.trim() && !body.value.trim();
    if (action.disabled) action.setAttribute('aria-disabled', 'true');
    else action.removeAttribute('aria-disabled');
  }
  title.oninput = body.oninput = update;
  const select = bindSwitcher(clipper, index => {
    current = index;
    title.value = drafts[index]!.title;
    body.value = drafts[index]!.body;
    update();
  });
  select(0);
  action.onclick = () => {
    toast.querySelector('bdi')!.textContent = title.value.trim() || title.placeholder;
    toast.hidden = false;
    status.textContent = `${clips} · ${number.format(++count)}`;
  };
}
