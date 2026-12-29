/**
 * Browser-side real PrivacyNotes Markdown renderer for the `/templates` page.
 * Bundled into `/marketing/alpine/templates-preview.js` via `marketing-shell.ts`
 * so `/templates` renders every preview through the exact same `templateEngine`
 * + `markdownRender` + `tableFormula` pipeline as the live app.
 */
import { GALLERY_TEMPLATES } from './src/templates/templateGallery.ts';
import { resolveTemplate } from './src/templates/templateEngine.ts';
import { prepareRender, renderMarkdown } from './src/markdownRender.ts';

const SAMPLE_DATE = new Date(2026, 11, 29, 9, 30, 0);
const BY_ID = new Map(GALLERY_TEMPLATES.map((t) => [t.id, t]));

async function renderSheetHost(host: HTMLElement): Promise<void> {
  if (host.dataset.rendered === '1') return;
  const id = host.dataset.tplRender;
  const tpl = id ? BY_ID.get(id) : undefined;
  if (!tpl) return;
  host.dataset.rendered = '1';

  const resolved = resolveTemplate(
    tpl.defaultTitle,
    tpl.body,
    {
      referenceDate: SAMPLE_DATE,
      weekStart: 'mon',
      title: tpl.name,
      folder: '',
      tags: [...tpl.tags],
      createdAt: SAMPLE_DATE.toISOString(),
      noteId: `site-${tpl.id}`,
      clipboard: '',
      answers: tpl.previewAnswers ?? {},
    },
    { emitCursorSentinel: false },
  );

  await prepareRender(resolved.body);
  let html = renderMarkdown(resolved.body, document.documentElement.lang || 'en');
  html = html.replace(/<img\b[^>]*\bsrc="\/favicon\?[^"]*"[^>]*>/gi, '');
  html = html.replace(/<table\b/g, '<div class="tpl-table-wrap"><table').replace(/<\/table>/g, '</table></div>');

  const titleEl = host.querySelector<HTMLElement>('.pn-tpl-sheet-title');
  if (titleEl) titleEl.textContent = resolved.title.trim() || tpl.name;
  const bodyEl = host.querySelector<HTMLElement>('.pn-tpl-sheet-body');
  if (bodyEl) bodyEl.innerHTML = html;
}

const hosts = Array.from(document.querySelectorAll<HTMLElement>('[data-tpl-render]'));
for (const host of hosts) {
  void renderSheetHost(host);
}
