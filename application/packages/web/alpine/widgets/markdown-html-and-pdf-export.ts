import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { formatBytes } from '../../src/formatBytes.ts';
import { bindSwitcher, frame, icon, swapPath, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M6 3h8l5 5v13H5V3zM14 3v5h5M12 10v8m-3-3 3 3 3-3');

export function render(t: Translate, locale: string) {
  const formats = [t('settings:appearance.copyFormatMarkdown'), 'HTML', t('shell:fileTypes.pdf')];
  const languages = new Intl.DisplayNames(locale, { type: 'language' });
  const one = new Intl.NumberFormat(locale).format(1);
  const warning = t('importExport:exportProgress.missingFailed_one').replace('{{items}}', 'lake.jpg');
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.markdown-html-and-pdf-export'),
    subtitle: t('importExport:preview.previewLabel'),
    hint: formats[0]!,
    action: t('common:actions.next'),
    actionIcon: icon(swapPath),
    body: `<div class="ex-formats" lang="${esc(locale)}">
      ${switcher(t('notes:settings.dateTabFormat'), formats)}
      <label class="ex-text">${icon('M4 20l4-1L21 6l-3-3L5 16zM15 6l3 3')}
        <input dir="auto" aria-label="${esc(t('notes:templates.tokenPreview.title'))}" value="${esc(t('alpine.weekend'))}">
      </label>
      <div class="ex-note">
        <pre dir="auto"></pre>
        <article hidden>
          <b dir="auto"></b>
          <p>${esc(t('alpine.sampleTrip'))}</p>
          <table>
            <thead><tr><th>${esc(t('notes:settings.languageLabel'))}</th><th>${esc(t('alpine.sampleText'))}</th></tr></thead>
            <tbody>
              <tr><td>${esc(languages.of('fr')!)}</td><td lang="fr" dir="ltr">Bonjour</td></tr>
              <tr><td>${esc(languages.of('ar')!)}</td><td lang="ar" dir="rtl">مرحباً</td></tr>
            </tbody>
          </table>
        </article>
        <small hidden>${one} / ${one}</small>
      </div>
      <div class="ex-chips"><button type="button" aria-pressed="false">${esc(t('alpineExamples.exportWarning'))}</button></div>
      <div role="alert" hidden><span class="ex-badge" data-tone="warn">${esc(warning)}</span></div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-formats')!;
  const input = box.querySelector('input')!;
  const source = box.querySelector('pre')!;
  const doc = box.querySelector('article')!;
  const page = box.querySelector('small')!;
  const toggle = box.querySelector('.ex-chips button')!;
  const warning = box.querySelector<HTMLElement>('[role="alert"]')!;
  const formats = box.querySelectorAll('.ex-choices button');
  const rows = Array.from(doc.querySelectorAll('tr'), row =>
    '| ' + Array.from(row.cells, cell => cell.textContent).join(' | ') + ' |');
  rows.splice(1, 0, '| --- | --- |');
  const encoder = new TextEncoder();
  let current = 0;

  function update(index: number) {
    current = index;
    doc.querySelector('b')!.textContent = input.value;
    source.textContent = `# ${input.value}\n\n${doc.querySelector('p')!.textContent}\n\n${rows.join('\n')}`;
    source.hidden = index !== 0;
    doc.hidden = index === 0;
    page.hidden = index !== 2;
    const bytes = encoder.encode(index === 0 ? source.textContent : doc.outerHTML).length;
    // The print preview estimates PDF overhead without launching the browser's print dialog.
    const size = index === 2 ? '≈ ' + formatBytes(bytes + 24_000) : formatBytes(bytes);
    status.textContent = `${formats[index]!.textContent} · ${size}`;
  }

  const select = bindSwitcher(box, update);
  input.addEventListener('input', () => update(current));
  toggle.addEventListener('click', () => {
    warning.hidden = !warning.hidden;
    toggle.setAttribute('aria-pressed', String(!warning.hidden));
  });
  action.addEventListener('click', () => select((current + 1) % formats.length));
  select(0);
}
