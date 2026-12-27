import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 3h16v18H4zM4 8h16M8 12h8M8 16h5');

export function render(t: Translate, locale: string) {
  const lake = t('alpineExamples.ninja.name');
  const alt = t('alpine.lakeAlt');
  const pages = [
    ['https://example.org/lake-trail', lake, t('alpineExamples.ninja.trail').replace(/<\/?mark>/g, '')],
    ['https://example.org/docs/img', 'HTML · <img>', alt],
  ] as const;
  const filters = [t('shell:cli.localActPictures'), t('shell:markdown.chipTables'), t('searchIntel:filter.codeBlocks')];
  const markdown = t('shell:markdown.title');
  return frame(t, {
    symbol, title: t('alpineFeatures.name.save-page-as-note'), subtitle: t('shell:extensionConnect.clips'),
    hint: t('settings:appearance.editorFormatted'), action: markdown, actionIcon: icon(swapPath),
    body: `<div class="ex-spage" lang="${esc(locale)}">
      <select dir="ltr" aria-label="${esc(t('shell:clipper.addressLabel'))}">
        ${pages.map(([url, title, text]) => `<option data-title="${esc(title)}" data-text="${esc(text)}">${url}</option>`).join('')}
      </select>
      <div class="ex-chips">${filters.map(label => `<label class="ex-task"><input type="checkbox" checked>${esc(label)}</label>`).join('')}</div>
      <div class="ex-split">
        <div class="ex-note">
          <div class="ex-badge">example.org · ${esc(t('header.menuLabel'))}</div>
          <aside>${esc(t('shell:contacts.groupRelated'))}<br>${esc(t('wontFind.noAds'))}<br>−30%</aside>
          <div><b></b><div></div></div>
          <img src="/onboarding/alpine-lake.webp" loading="lazy" alt="${esc(alt)}">
          <table><thead><tr><th>${esc(t('shell:quickAdd.syntax.length.label'))}</th><th>${esc(t('trackers:custom.typeLabels.duration'))}</th></tr></thead>
            <tbody><tr><td>6.4 km</td><td>2 h</td></tr></tbody></table>
          <pre dir="ltr"><code>${esc(`<img src="lake.webp" alt="${alt}">`)}</code></pre>
        </div>
        <div class="ex-note">
          <b class="ex-badge">${esc(t('notes:newMenu.note'))}</b>
          <div class="ex-text"><textarea rows="4" dir="auto" maxlength="2000" aria-label="${esc(t('common:actions.edit'))}"></textarea></div>
          <div data-preview></div>
          <pre hidden aria-label="${esc(markdown)}" dir="auto"></pre>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-spage')!;
  const picker = box.querySelector('select')!;
  const checks = box.querySelectorAll('input');
  const source = box.querySelector('.ex-note')!;
  const title = source.querySelector('b')!;
  const picture = source.querySelector('img')!;
  const table = source.querySelector('table')!;
  const code = source.querySelector('pre')!;
  const editor = box.querySelector('textarea')!;
  const preview = box.querySelector<HTMLElement>('[data-preview]')!;
  const markdown = box.querySelector<HTMLElement>('[data-preview] + pre')!;
  const label = action.querySelector('span')!;
  const drafts = new Map<string, string>();

  function update() {
    drafts.set(picker.value, editor.value);
    const [heading, ...body] = editor.value.split('\n');
    const blocks = ['# ' + heading, body.join('\n').trim()];
    const strong = root.ownerDocument.createElement('b');
    strong.textContent = heading!;
    preview.replaceChildren(strong, '\n', body.join('\n').trim());
    if (checks[0]!.checked) {
      preview.append(picture.cloneNode(true));
      blocks.push(`![${picture.alt}](lake.webp)`);
    }
    if (!table.hidden && checks[1]!.checked) {
      preview.append(table.cloneNode(true));
      const rows = Array.from(table.rows, row => '| ' + Array.from(row.cells, cell => cell.textContent).join(' | ') + ' |');
      rows.splice(1, 0, '| --- | --- |');
      blocks.push(rows.join('\n'));
    }
    if (!code.hidden && checks[2]!.checked) {
      preview.append(code.cloneNode(true));
      blocks.push('```html\n' + code.textContent + '\n```');
    }
    markdown.textContent = blocks.join('\n\n');
  }

  function load() {
    const page = picker.options[picker.selectedIndex]!.dataset;
    title.textContent = page.title!;
    title.nextElementSibling!.textContent = page.text!;
    table.hidden = checks[1]!.disabled = picker.selectedIndex !== 0;
    code.hidden = checks[2]!.disabled = picker.selectedIndex !== 1;
    editor.value = drafts.get(picker.value) ?? page.title + '\n' + page.text;
    update();
  }

  picker.onchange = load;
  checks.forEach(check => check.onchange = update);
  editor.oninput = update;
  action.onclick = () => {
    preview.hidden = !preview.hidden;
    markdown.hidden = !preview.hidden;
    [status.textContent, label.textContent] = [label.textContent, status.textContent];
  };
  load();
}
