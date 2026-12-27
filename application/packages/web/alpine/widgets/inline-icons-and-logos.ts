import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, trainPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 3l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z');

const ICONS = [
  { id: 'mountain', path: 'M3 19 9.5 8 14 15l2.5-3.5L21 19z' },
  { id: 'train', path: trainPath },
  { id: 'compass', path: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18m3.2-12.2-1.8 4.6-4.6 1.8 1.8-4.6z' },
  { id: 'spark', path: 'M12 3v4m0 10v4M3 12h4m10 0h4M6 6l2.5 2.5m7 7L18 18m0-12-2.5 2.5m-7 7L6 18' },
  { id: 'star', path: 'M12 3l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8z' },
] as const;

export function render(t: Translate, locale: string) {
  const formatted = t('settings:appearance.editorFormatted');
  const markdown = t('settings:appearance.editorMarkdown');
  const number = new Intl.NumberFormat(locale);
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.inline-icons-and-logos'),
    subtitle: t('shell:noteOptionsMenu.icon'),
    hint: `${formatted} · ${number.format(2)}`,
    action: markdown,
    actionIcon: icon(swapPath),
    body: `<div class="ex-layout" lang="${esc(locale)}" data-fmt="${esc(formatted)}" data-md="${esc(markdown)}"
      data-heading="${esc(t('alpine.weekend'))}" data-sentence="${esc(t('alpine.sampleTrip'))}" data-locale="${esc(locale)}">
      ${switcher(t('common:personaForm.avatarStyles.icons'), [formatted, markdown])}
      <div class="ex-chips" role="group" aria-label="${esc(t('common:personaForm.avatarStyles.icons'))}">
        ${ICONS.map(item => `<button type="button" data-icon="${item.id}" aria-pressed="${item.id === 'mountain' || item.id === 'train'}">${icon(item.path)}<bdi dir="ltr">${item.id}</bdi></button>`).join('')}
      </div>
      <div class="ex-note" data-preview style="display:grid;gap:8px;min-width:0;overflow-wrap:anywhere"></div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-layout')!;
  const preview = wrap.querySelector<HTMLElement>('[data-preview]')!;
  const chips = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-chips button'));
  const actionLabel = action.querySelector('span')!;
  const number = new Intl.NumberFormat(wrap.dataset.locale);
  const paths = new Map<string, string>(ICONS.map(item => [item.id, item.path]));
  const labels = [wrap.dataset.fmt!, wrap.dataset.md!];
  const heading = wrap.dataset.heading!;
  const sentence = wrap.dataset.sentence!;
  let mode = 0;
  let list = ['mountain', 'train'];

  function makeSvg(id: string) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'icon');
    svg.style.cssText = 'display:inline-block;vertical-align:-0.2em;color:var(--tint-ink);margin-inline:2px';
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', paths.get(id)!);
    svg.append(path);
    return svg;
  }

  function makeToken(id: string) {
    const code = document.createElement('code');
    code.style.cssText = 'padding:1px 5px;border-radius:5px;background:var(--tint-wash);color:var(--tint-ink);font:600 .86em ui-monospace,SFMono-Regular,Menlo,monospace';
    const bdi = document.createElement('bdi');
    bdi.dir = 'ltr';
    bdi.textContent = `:icon[${id}]`;
    code.append(bdi);
    return code;
  }

  function draw(last?: string) {
    preview.replaceChildren();
    const head = document.createElement('div');
    head.style.fontWeight = '700';
    const body = document.createElement('div');
    body.style.color = 'var(--ink-2)';
    const [first, ...rest] = list;
    if (mode === 0) {
      head.append(makeSvg(first!), ` ${heading}`);
      body.append(sentence, ' ', ...rest.map(makeSvg));
    } else {
      const hash = document.createElement('bdi');
      hash.dir = 'ltr';
      hash.style.color = 'var(--ink-3)';
      hash.textContent = '# ';
      head.append(hash, heading, ' ', makeToken(first!));
      body.append(sentence);
      rest.forEach(id => body.append(' ', makeToken(id)));
    }
    preview.append(head, body);
    chips.forEach(c => c.setAttribute('aria-pressed', String(list.includes(c.dataset.icon!))));
    actionLabel.textContent = labels[1 - mode]!;
    status.textContent = `${labels[mode]} · ${number.format(list.length)}${last ? ` · :icon[${last}]` : ''}`;
  }

  const selectMode = bindSwitcher(wrap, i => { mode = i; draw(); });
  chips.forEach(chip => chip.addEventListener('click', () => {
    const id = chip.dataset.icon!;
    list = list.length >= 6 ? [list[0]!, id] : [...list, id];
    draw(id);
  }));
  action.addEventListener('click', () => selectMode(1 - mode));
  draw();
}
