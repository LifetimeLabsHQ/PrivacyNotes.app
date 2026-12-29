/**
 * A note body to HTML: renderMarkdown, the footnotes and the block loop
 * (fences, raw HTML blocks, headings, quotes and callouts, lists, tables,
 * paragraphs). A quote or a callout renders its body through renderMarkdown
 * again, which is why the three live in one module.
 */
import { parseFenceInfo, parseFenceSize } from '../codeFenceInfo';
import { DOODLE_FENCE, looksLikeDoodle } from '../doodle/doodleFence';
import { ABC_FENCE, parseAbcTab } from '../abc/abcFence';
import { MAP_FENCE, formatCoordinates, osmUrl } from '../noteLocation';
import { formatTrackSummaryLine, parseMapFenceWithTrack } from '../geoTrack';
import { effectiveWidths, widthsFromTableLines } from '../tableColumnWidths';
import { columnContainerStyle, parseColCalloutHeader, parseColumnBorder } from '../columnBorders';
import { fillAt, tableFillsFromMarker, tableWidthFromMarker } from '../tableDelimiterRow';
import { cellFillColor } from '../editorColors';
import { orderFootnotes, replaceMarkers, scanFootnotes } from '../footnoteScan';
import { leadingEmojiText } from '../editorIconSyntax';
import { calloutColorOf, canonicalCalloutType, isCompletedFoldCallout, parseKanbanMeta, type CalloutType } from '../calloutKeywords';
import { MAX_CELLS, normalizeSpans } from '../tableGrid';
import { evaluateTable, formatFormulaValue, isFormulaText } from '../tableFormula';
import { letterDirection, writesPersian } from '../textDirection';
import { escapeHtml } from '../escapeHtml';
import { sanitizeEditorHtml, parsedBody } from './htmlBlock';
import { renderTex, codeLangLabel, calloutIconPaths, doodleHtml, abcHtml, renderFenceCode } from './prepare';
import { MAP_PIN_ICON_PATH, inlineSvg } from './icons';
import { notePersian, setNotePersian, firstLetterOfHtml, dirAttr } from './direction';
import { renderTaskListHtml } from './tasks';
import { renderInline } from './inline';
import { detectListItem, parseListBlock } from './lists';
import { splitUnescapedPipes, replaceFences, replaceDisplayMath } from './blockScan';

// ─── Callout types ──────────────────────────────────────────────────────
//
// A blockquote whose first line is `[!type]` renders as a collapsible
// callout (<details>). Keywords and colors come from calloutKeywords.ts, the
// table the editor reads too; the label below is the default title used when
// a callout has none.

const CALLOUT_LABELS: Record<CalloutType, string> = {
  fold: 'Fold', box: 'Box', panel: 'Panel', info: 'Info', note: 'Note', update: 'Update', tip: 'Tip',
  idea: 'Idea', important: 'Important',
  warning: 'Warning', caution: 'Caution', danger: 'Danger', success: 'Success', failure: 'Failure',
  bug: 'Bug', todo: 'Todo', goal: 'Goal', decision: 'Decision', time: 'Time', steps: 'Steps', place: 'Place', quote: 'Quote', example: 'Example',
  abstract: 'Abstract', question: 'Question', definition: 'Definition', seealso: 'See also',
  kanban: 'Kanban board', matrix: 'Eisenhower matrix', column: 'Column',
};

// A Kanban board lays its columns side by side and wraps them on a narrow
// page; an Eisenhower matrix lays its quadrants in a 2x2 grid.
const KANBAN_BODY_STYLE = 'padding:0.25em 0 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:0.6rem;align-items:start';
const MATRIX_BODY_STYLE = 'padding:0.25em 0 0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0.6rem;align-items:stretch';

// Phosphor caret-down / caret-right (bold weight, 256 viewBox): the fold
// control at the start of the exported summary, as in the editor. The
// :not([open]) rules in export.ts and index.css show the one that fits, and
// the right caret mirrors in a right-to-left document.
const CALLOUT_CARET_DOWN = 'M216.49,104.49l-80,80a12,12,0,0,1-17,0l-80-80a12,12,0,0,1,17-17L128,159l71.51-71.52a12,12,0,0,1,17,17Z';
const CALLOUT_CARET_RIGHT = 'M184.49,136.49l-80,80a12,12,0,0,1-17-17L159,128,87.51,56.49a12,12,0,1,1,17-17l80,80A12,12,0,0,1,184.49,136.49Z';

const COPY_BOX_LANGUAGE = 'copy';

/**
 * Render a markdown string to HTML. Covers the editor's output subset.
 * Inline styles are used for task-list styling so the HTML renders
 * correctly in both the standalone export .html (no Tailwind) and
 * inside the Burn viewer (Tailwind prose) without style coordination.
 */
let footnoteRenders = 0;
let noteLocale: string | undefined = undefined;

export function renderMarkdown(md: string, locale?: string): string {
  // Strip control characters used as internal sentinels to prevent
  // crafted input from colliding with the stash/restore mechanism.
  // eslint-disable-next-line no-control-regex -- scrub internal placeholder sentinels from input
  const text = md.replace(/\r\n?/g, '\n').replace(/[\x01\x02]/g, '');
  const render = () => (/\[\^|\^\[/.test(text) ? renderWithFootnotes(text) : renderBlocks(text));
  const prevLocale = noteLocale;
  if (locale !== undefined) noteLocale = locale;
  const ownPersian = notePersian === null;
  if (ownPersian) setNotePersian(writesPersian(text));
  try {
    return render();
  } finally {
    if (ownPersian) setNotePersian(null);
    noteLocale = prevLocale;
  }
}

/**
 * Footnotes, the way the editor reads them (footnotes.ts): markers numbered
 * in the order they appear, the definitions in a numbered list at the end,
 * links both ways. Each marker becomes a sentinel before the blocks render,
 * because renderInline escapes everything it does not know. The ids carry a
 * per-render prefix, so two notes in one HTML export never share `#fn-1`.
 */
function renderWithFootnotes(text: string): string {
  const scan = scanFootnotes(text);
  const { used, unused } = orderFootnotes(scan);
  if (!used.length && !unused.length) return renderBlocks(text);
  const prefix = `fn${++footnoteRenders}`;
  const numbers = new Map(used.map((d, i) => [d.label, i + 1]));
  const counts = new Map<string, number>();
  const labels: string[] = [];
  // Only a reference that actually reaches the page can receive the backlink.
  // eslint-disable-next-line no-control-regex -- restore stashed footnote placeholder sentinel
  const token = /\x01N(\d+)\x01/g;
  const literal = (raw: string) => raw.replace(token, (_, i: string) => `[^${labels[Number(i)]}]`);
  const render = (md: string) => {
    const marked = replaceMarkers(md, (label) => {
      if (!numbers.has(label)) return `\\[^${label}\\]`;
      labels.push(label);
      return `\x01N${labels.length - 1}\x01`;
    });
    return renderBlocks(marked, literal).replace(token, (_, i: string) => {
      const label = labels[Number(i)]!;
      const n = numbers.get(label);
      if (n === undefined) return '';
      const k = (counts.get(label) ?? 0) + 1;
      counts.set(label, k);
      return `<sup class="footnote-ref"><a href="#${prefix}-${n}" id="${prefix}-ref-${n}-${k}">${n}</a></sup>`;
    });
  };
  const bodyHtml = render(scan.body);
  const definitions = [...used, ...unused].map((d) => ({ label: d.label, body: render(d.body) }));
  const items = definitions.map((d, i) => {
    const n = i + 1;
    let html = d.body;
    if (counts.has(d.label) && numbers.get(d.label) === n) {
      const back = ` <a href="#${prefix}-ref-${n}-1" class="footnote-backref" role="doc-backlink">\u21a9\uFE0E</a>`;
      html = /<\/p>\s*$/.test(html) ? html.replace(/<\/p>\s*$/, `${back}</p>`) : html + back;
    }
    return `<li id="${prefix}-${n}">${html}</li>`;
  });
  const notes = items.join('\n');
  return `${bodyHtml}\n<section class="footnotes" role="doc-endnotes"${dirAttr(firstLetterOfHtml(notes))}><hr>\n<ol>\n${notes}\n</ol>\n</section>`;
}

/** Match the editor's hard breaks and paragraph separators, including in HTML tables. */
function cellText(cell: HTMLElement): string {
  const copy = cell.cloneNode(true) as HTMLElement;
  for (const br of copy.querySelectorAll('br')) br.replaceWith('\n');
  for (const block of copy.querySelectorAll('p, div, li, pre, blockquote, h1, h2, h3, h4, h5, h6')) block.after('\n');
  return copy.textContent?.trim() ?? '';
}

function shownText(cell: string): string {
  // A second multiplication sign can pair with the first as Markdown emphasis.
  if (isFormulaText(cell)) return cell.replace(/\\([*+\-.=()])/g, '$1');
  return cellText(parsedBody(new DOMParser().parseFromString(`<body>${renderInline(cell)}</body>`, 'text/html')));
}

const MAX_MERGE_EXPANSION = 20_000;

/** Keep alignment, fills and links in place. Only a plain formula gets painted. */
function renderHtmlTable(block: string): string {
  const root = parsedBody(new DOMParser().parseFromString(`<body>${block}</body>`, 'text/html'));
  for (const table of root.querySelectorAll('table')) {
    if (!table.hasAttribute('style')) table.setAttribute('style', 'border-collapse:collapse;width:100%;margin:1em 0');
    if (!normalizeSpans(table)) continue;
    const rows = Array.from(table.rows, (row) => Array.from(row.cells));
    for (const row of rows) {
      for (const cell of row) {
        const letter = firstLetterOfHtml(cell.innerHTML);
        if (letter && !cell.dir) cell.dir = letterDirection(letter);
        const style = cell.getAttribute('style');
        if (style !== null && (!cell.hasAttribute('data-fill') || style.startsWith('border'))) continue;
        const heading = cell.tagName === 'TH' ? `;text-align:${cell.dir === 'rtl' ? 'right' : cell.dir === 'ltr' ? 'left' : 'start'};font-weight:600` : '';
        cell.setAttribute('style', `border:1px solid var(--pn-table-border,#e5e5e5);padding:6px 10px${heading}${style ? ';' + style : ''}`);
      }
    }
    if (table.querySelector('table')) continue;
    if (!rows.some((row) => row.some((cell) => isFormulaText(cell.textContent ?? '')))) continue;
    const grid = rows.map((): string[] => []);
    const targets = new Map<HTMLTableCellElement, number>();
    let valid = true;
    let expansion = 0;
    rows.forEach((row, r) => {
      if (!valid) return;
      let col = 0;
      for (const cell of row) {
        while (grid[r]![col] !== undefined) col++;
        const end = Math.min(rows.length, r + cell.rowSpan);
        expansion += (end - r) * cell.colSpan - 1;
        if (!cell.rowSpan || expansion > MAX_MERGE_EXPANSION) {
          valid = false;
          return;
        }
        targets.set(cell, col);
        const text = cellText(cell);
        for (let y = r; y < end; y++) {
          for (let x = col; x < col + cell.colSpan; x++) {
            if (grid[y]![x] !== undefined) {
              valid = false;
              return;
            }
            grid[y]![x] = text;
          }
        }
        col += cell.colSpan;
      }
    });
    if (!valid) continue;
    const results = evaluateTable(grid);
    rows.forEach((row, r) => row.forEach((cell) => {
      const result = results[r]?.[targets.get(cell)!];
      if (!result || !('value' in result)) return;
      const target = cell.childElementCount === 1 && cell.firstElementChild?.tagName === 'P' ? cell.firstElementChild : cell;
      if (target.childElementCount || !isFormulaText(target.textContent ?? '')) return;
      const span = root.ownerDocument.createElement('span');
      span.className = 'pn-formula-value';
      span.dir = 'ltr';
      span.style.unicodeBidi = 'isolate';
      span.textContent = formatFormulaValue(result.value, noteLocale, result.currency);
      target.replaceChildren(span);
    }));
  }
  return root.innerHTML;
}

function renderBlocks(text: string, literalNotes = (raw: string) => raw): string {

  // Pull fenced code blocks out of the flow first so nothing inside
  // them gets treated as markdown. A language tag goes through lowlight
  // when prepareRender has loaded it (hljs token spans, the same classes
  // the editor emits); a bare fence, an unknown language, or an unloaded
  // highlighter all fall back to the plain escaped block.
  const fences: string[] = [];
  // The markdown each placeholder stood for, for a callout or a quote whose
  // body goes through renderMarkdown again: that call drops the sentinel
  // bytes, so it is handed the fence itself instead.
  const fenceSource: string[] = [];
  const originals: string[] = [];
  // eslint-disable-next-line no-control-regex -- restore stashed fence placeholder sentinel
  const unplace = (md: string, sources = fenceSource) => md.replace(/\x02F(\d+)\x02/g, (_m: string, n: string) => sources[Number(n)] ?? '');
  const withoutFences = replaceFences(text,
    (lang, body, prefix, original) => {
      originals.push(original);
      const idx = fences.length;
      // A fence inside a list item, a task, a callout or a card is written
      // with the container's prefix (`  `, `> `) on every line: take it off
      // the code, as the editor shows it.
      const lines = body.split('\n');
      const quotePrefix = prefix.includes('>');
      const trimmedPrefix = prefix.trimEnd();
      const isBlankQuoted = (l: string) => {
        if (l.trim() === '') return true;
        if (!quotePrefix) return false;
        const t = l.trimEnd();
        return t.length <= trimmedPrefix.length && trimmedPrefix.startsWith(t) && /^[ \t>]+$/.test(t);
      };
      const dedent = /^[ \t>]+$/.test(prefix) && lines.every((l) => l.startsWith(prefix) || isBlankQuoted(l));
      const code = dedent ? lines.map((l) => (l.startsWith(prefix) ? l.slice(prefix.length) : '')).join('\n') : lines.join('\n');
      const tick = '`'.repeat(Math.max(3, ...(code.match(/`+/g) ?? []).map((r) => r.length + 1)));
      fenceSource.push(tick + lang.replace(/`/g, '') + '\n' + code + '\n' + tick);
      // A title (```bash title="x", codeFenceInfo.ts) heads the panel, set
      // off by a rule as in the editor. A block saved closed prints open:
      // a page cannot be clicked.
      const info = parseFenceInfo(lang);
      // A map from Insert > Location prints as a link to the place: a page,
      // an export and a burn note load no map (note-location.md, section 4b).
      // A doodle block prints as its drawing (doodleExport.ts), never as its
      // stroke data; a fence that is no doodle prints as code.
      const doodle = info.language === DOODLE_FENCE && looksLikeDoodle(code)
        ? (doodleHtml ? doodleHtml(code, parseFenceSize(lang).height) : '<p><em>Doodle</em></p>')
        : null;
      if (doodle) {
        fences.push(doodle);
        return `\x02F${idx}\x02`;
      }
      if (info.language?.toLowerCase() === ABC_FENCE && abcHtml) {
        const renderedAbc = abcHtml(code, { tab: parseAbcTab(lang) });
        if (renderedAbc) {
          fences.push(renderedAbc);
          return `\x02F${idx}\x02`;
        }
      }
      const parsedMap = info.language === MAP_FENCE ? parseMapFenceWithTrack(code) : undefined;
      if (parsedMap) {
        const { place, track } = parsedMap;
        const at = `<bdi dir="ltr">${formatCoordinates(place)}</bdi>`;
        const summary = track ? formatTrackSummaryLine(track) : '';
        const text = place.label
          ? (summary ? `${escapeHtml(place.label)} (${escapeHtml(summary)})` : `${escapeHtml(place.label)} (${at})`)
          : (summary ? `${at} (${escapeHtml(summary)})` : at);
        const pin = inlineSvg([MAP_PIN_ICON_PATH], '16');
        fences.push(
          `<p class="pn-map-card" dir="auto"><a class="pn-map-link" href="${escapeHtml(osmUrl(place.lat, place.lng))}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:0.45em;padding:0.45em 0.8em;border-radius:8px;border:1px solid var(--pn-table-border,rgba(128,128,128,0.25));background:rgba(128,128,128,0.06);text-decoration:none">${pin}<span dir="auto">${text}</span></a></p>`,
        );
        return `\x02F${idx}\x02`;
      }
      if (info.language?.toLowerCase() === COPY_BOX_LANGUAGE) {
        fences.push(`<pre class="pn-copybox"><code>${escapeHtml(code)}</code></pre>`);
        return `\x02F${idx}\x02`;
      }
      const highlighted = renderFenceCode(code, info.language ?? '');
      const langLabel = codeLangLabel ? codeLangLabel(info.language) : null;
      const langAttr = langLabel ? ` data-lang="${escapeHtml(langLabel)}"` : '';
      const title = info.title
        ? `<span class="code-title"${langAttr} style="display:flex;align-items:baseline;justify-content:space-between;gap:1em;font-weight:600;padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid #3a3a3a"><span dir="auto">${escapeHtml(info.title)}</span></span>`
        : '';
      fences.push(`<pre${info.title ? '' : langAttr}>${title}<code>${highlighted ?? escapeHtml(code)}</code></pre>`);
      return `\x02F${idx}\x02`;
    }
  );

  // Display math `$$..$$`, both the one-line form our serializer writes and
  // the multi-line form Obsidian and pandoc write (blockMathRule in
  // editorInlineSyntax.ts reads both, so this has to as well). It runs AFTER
  // the fence pass, so a `$$` inside a code block is already behind a
  // sentinel and stays literal. Scanned line by line so unclosed or non-EOL
  // `$$` lines never re-scan the rest of the body. The result is pushed into
  // the same `fences` array: both are block HTML that is finished before the
  // line loop starts, so the placeholder the loop already understands is the
  // whole mechanism.
  const withoutMath = replaceDisplayMath(withoutFences, (whole: string, tex: string) => {
    const html = renderTex(tex.trim(), true);
    if (!html) return null;
    const idx = fences.length;
    // A block-level wrapper, centered inline because the exported document
    // has no stylesheet of ours to lean on.
    fences.push(`<div dir="ltr" style="text-align:center;margin:1em 0;unicode-bidi:isolate">${html}</div>`);
    fenceSource.push(whole);
    originals.push(whole);
    return `\x02F${idx}\x02`;
  });

  const lines = withoutMath.split('\n');
  const out: string[] = [];
  let i = 0;

  const isTableRow = (line: string): boolean => /^\|.+\|$/.test(line.trim());
  const isTableSep = (line: string): boolean => /^\|[\s:|-]+\|$/.test(line.trim());

  // Block-level HTML the editor writes for what markdown cannot express.
  // p / h1-6 / ul / ol joined the original four when alignment shipped:
  // an aligned block is stored as `<p style="text-align: center">…</p>`
  // and an aligned checklist as one `<ul data-type="taskList">` block, and
  // without them here both exported as their own literal tags.
  const isHtmlBlock = (line: string): boolean =>
    /^<(table|div|details|figure|p|h[1-6]|ul|ol)\b/i.test(line.trim());

  const isOrphanClose = (line: string): boolean =>
    /^\s*<\/(table|div|details|figure|thead|tbody|tfoot|tr|th|td)>\s*$/i.test(line);

  const isBlockStart = (line: string): boolean =>
    /^(#{1,6})\s+/.test(line) ||
    /^>\s?/.test(line) ||
    /^\s*[-*+]\s+/.test(line) ||
    /^\s*\d+\.\s+/.test(line) ||
    /^\s*(---+|\*\*\*+|___+)\s*$/.test(line) ||
    // eslint-disable-next-line no-control-regex -- match fence placeholder sentinel
    /^\x02F\d+\x02$/.test(line) ||
    isTableRow(line) ||
    isHtmlBlock(line) ||
    isOrphanClose(line);

  while (i < lines.length) {
    const line = lines[i] ?? '';

    // Fence placeholder - emit as-is, it's already rendered.
    // eslint-disable-next-line no-control-regex -- extract fence placeholder sentinel
    const fenceMatch = line.match(/^\x02F(\d+)\x02$/);
    if (fenceMatch && fenceMatch[1]) {
      out.push(fences[Number(fenceMatch[1])] ?? '');
      i++;
      continue;
    }

    // Indented code block (4 spaces or a tab), the other spelling of a code
    // block an imported file or a burn note can carry. Guarded on the nearest
    // preceding non-blank line NOT being a list item: a nested item's
    // continuation text is indented this deep too, and per CommonMark it
    // belongs to the list, not to a code block. An indented line directly
    // after a paragraph never reaches here either - the paragraph collector
    // below absorbs it, which is also CommonMark's rule. It is asked before
    // the HTML block test, as markdown-it asks it: an indented `<div` after a
    // blank line is code there, so it must not be drawn here (beta #216 item 1).
    if (/^(?: {4}|\t)/.test(line) && line.trim() !== '') {
      let prev: string | null = null;
      for (let k = i - 1; k >= 0; k--) {
        const s = lines[k] ?? '';
        if (s.trim() !== '') { prev = s; break; }
      }
      if (prev === null || !detectListItem(prev)) {
        const buf: string[] = [];
        while (i < lines.length) {
          const cur = lines[i] ?? '';
          if (/^(?: {4}|\t)/.test(cur)) { buf.push(cur.replace(/^(?: {4}|\t)/, '')); i++; continue; }
          if (cur.trim() === '') {
            // A blank line stays inside the block only when more indented
            // code follows; otherwise the block ends before it.
            let ahead = i;
            while (ahead < lines.length && (lines[ahead] ?? '').trim() === '') ahead++;
            if (ahead < lines.length && /^(?: {4}|\t)/.test(lines[ahead] ?? '')) {
              for (let k = i; k < ahead; k++) buf.push('');
              i = ahead;
              continue;
            }
          }
          break;
        }
        out.push(`<pre><code>${escapeHtml(buf.join('\n'))}</code></pre>`);
        continue;
      }
    }

    // HTML block pass-through (e.g. tables serialized as HTML by tiptap-markdown).
    if (isHtmlBlock(line)) {
      const tagMatch = line.trim().match(/^<(\w+)/);
      const tag = tagMatch?.[1]?.toLowerCase() ?? '';
      const closeRe = new RegExp(`</${tag}>`, 'i');
      const htmlBuf: string[] = [line];
      if (!closeRe.test(line)) {
        i++;
        while (i < lines.length) {
          htmlBuf.push(lines[i] ?? '');
          if (closeRe.test(lines[i] ?? '')) { i++; break; }
          i++;
        }
      } else {
        i++;
      }
      let block = sanitizeEditorHtml(literalNotes(unplace(htmlBuf.join('\n'), originals)));
      // An aligned checklist comes through here as one <ul> block; give it
      // the same inline-styled markup the `- [ ] item` path produces so it
      // exports as a checklist rather than as app-CSS-dependent markup.
      if (tag === 'ul') {
        const tasks = renderTaskListHtml(block);
        if (tasks) {
          out.push(tasks);
          continue;
        }
      }
      if (tag === 'table') block = renderHtmlTable(block);
      out.push(block);
      continue;
    }

    // Orphaned closing HTML block tags (e.g. </table> left over when
    // tiptap-markdown serializes tables and the closing tag lands outside
    // the block collector above). Strip silently - they have no semantic
    // value and would otherwise render as visible escaped text.
    if (isOrphanClose(line)) {
      i++;
      continue;
    }

    // Heading.
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h && h[1] && h[2] !== undefined) {
      const level = h[1].length;
      out.push(`<h${level}>${renderInline(h[2].trim(), { inlineTags: false })}</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule (allow leading whitespace - tiptap-markdown indents
    // HRs inside list items by the list continuation indent).
    if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) {
      out.push('<hr />');
      i++;
      continue;
    }

    // Blockquote (recursively render the quoted content). A blockquote
    // whose first de-prefixed line is `[!type]` is an Obsidian callout and
    // renders as a collapsible <details> instead.
    if (/^>\s?/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length) {
        const cur = lines[i] ?? '';
        if (!/^>\s?/.test(cur)) break;
        buf.push(cur.replace(/^>\s?/, ''));
        i++;
      }
      const callout = buf[0]?.match(/^\[!([\w-]+)(?:\|([\w-]+))?\]([+-]?)\s?(.*)$/);
      if (callout) {
        const rawType = callout[1]!.trim().toLowerCase();
        // Side-by-side borderless columns (#647): render as a clean CSS grid
        // with no summary or frame, preserving column width ratios for HTML/PDF export.
        if (rawType === 'columns') {
          const innerLines = buf.slice(1);
          const colWidths: (number | null)[] = [];
          let inBlock = false;
          for (const inner of innerLines) {
            const isQ = /^>\s?/.test(inner);
            if (isQ && !inBlock) {
              const col = parseColCalloutHeader(inner.replace(/^>\s?/, ''));
              if (col) colWidths.push(col.width);
            }
            inBlock = isQ;
          }
          const bodyMd = unplace(innerLines.join('\n'));
          const bodyHtml = bodyMd.trim() === '' ? '' : renderMarkdown(bodyMd);
          const border = parseColumnBorder(callout[2]);
          const styleAttr = columnContainerStyle(effectiveWidths(colWidths), border, {
            mode: 'export',
            columnCount: colWidths.length,
          });
          const borderAttr = border.style === 'none' ? '' : ` data-border-style="${border.style}"`;
          const title = callout[4]!.trim();
          if (title) out.push(`<p>${renderInline(title)}</p>`);
          out.push(`<div class="pn-columns"${borderAttr} style="${styleAttr}">${bodyHtml}</div>`);
          continue;
        }
        if (rawType === 'col') {
          const lead = callout[4]!.trim();
          const bodyLines = lead ? [lead, ...buf.slice(1)] : buf.slice(1);
          const bodyMd = unplace(bodyLines.join('\n'));
          const bodyHtml = bodyMd.trim() === '' ? '' : renderMarkdown(bodyMd);
          out.push(`<div class="pn-columns-col" style="min-width:0">${bodyHtml}</div>`);
          continue;
        }
        const canon = canonicalCalloutType(callout[1]!);
        const { color, rgb } = calloutColorOf(canon, callout[2]);
        const tint = rgb.replace(/ /g, ',');
        const title = callout[4]!.trim();
        const titleHtml = title ? renderInline(title) : escapeHtml(CALLOUT_LABELS[canon]);
        const bodyMd = unplace(buf.slice(1).join('\n'));
        const bodyHtml = bodyMd.trim() === '' ? '' : renderMarkdown(bodyMd);
        const dir = dirAttr(firstLetterOfHtml(title ? `${titleHtml} ${bodyHtml}` : bodyHtml));
        // Kanban boards and their columns are layout containers rather than
        // folded callouts: board shows the Kanban icon (unless the title starts
        // with its own inline icon), and each column gets a 3px top accent bar,
        // a card count badge, and framed task cards.
        if (canon === 'kanban' || canon === 'matrix') {
          const isMatrixBoard = canon === 'matrix';
          const ownIcon = titleHtml.trimStart().startsWith('<svg');
          const boardPaths = !ownIcon ? calloutIconPaths?.[canon] : undefined;
          const boardGlyph = boardPaths
            ? `<span class="pn-kanban-glyph" style="display:inline-flex;align-items:center;opacity:0.65;flex-shrink:0" aria-hidden="true">${inlineSvg(boardPaths, '16')}</span>`
            : '';
          const { checkboxes } = parseKanbanMeta(callout[2], canon);
          const cbAttr = checkboxes ? '' : ' data-kanban-checkboxes="false"';
          const outerClass = isMatrixBoard ? 'pn-callout pn-callout-kanban pn-callout-matrix' : 'pn-callout pn-callout-kanban';
          const bodyClass = isMatrixBoard ? 'pn-callout-body pn-kanban-body pn-matrix-body' : 'pn-callout-body pn-kanban-body';
          const bodyStyleAttr = isMatrixBoard ? MATRIX_BODY_STYLE : KANBAN_BODY_STYLE;
          out.push(
            `<div class="${outerClass}"${cbAttr}${dir} style="margin:1em 0;padding:0.55em 0.65em 0.65em;border:1px solid var(--pn-table-border,rgba(128,128,128,0.25));border-radius:10px;background:rgba(128,128,128,0.03)">` +
              `<div class="pn-kanban-title" style="display:flex;align-items:center;gap:0.45em;padding:0.1em 0.15em 0.45em;font-weight:600;font-size:1.067em">${boardGlyph}<span>${titleHtml}</span></div>` +
              `<div class="${bodyClass}" style="${bodyStyleAttr}">${bodyHtml}</div>` +
            `</div>`
          );
          continue;
        }
        if (canon === 'column') {
          const cardCount = bodyMd.split('\n').filter((l) => /^[-*+]\s+\[[ xX]\]\s+/.test(l)).length;
          const countPill = cardCount > 0
            ? `<span class="pn-column-count" style="flex-shrink:0;min-width:1.5em;padding:0 0.45em;border-radius:999px;background:rgba(${tint},0.16);color:var(--pn-muted,#6a6a6a);font-size:0.78em;font-weight:500;line-height:1.7;text-align:center">${cardCount}</span>`
            : '';
          out.push(
            `<div class="pn-callout pn-callout-column"${dir} style="min-width:0;padding:0.45em 0.5em 0.55em;border:1px solid rgba(${tint},0.3);border-top:3px solid ${color};border-radius:8px;background:rgba(${tint},0.09)">` +
              `<div class="pn-column-head" style="display:flex;align-items:center;justify-content:space-between;gap:0.4em;font-weight:600${color ? `;color:${color}` : ''}"><span style="display:inline-flex;align-items:center;gap:0.35em;min-width:0">${titleHtml}</span>${countPill}</div>` +
              `<div class="pn-callout-body pn-kanban-col-body">${bodyHtml}</div>` +
            `</div>`
          );
          continue;
        }
        // Fold has no box and no accent: the caret and the title in the text
        // color. Box frames it with a gray title strip over a plain body;
        // Panel frames it with one soft wash. Colored types show their
        // Phosphor icon at rest (and in print) and swap to the caret on hover,
        // with body text aligned under the title edge as in the editor.
        const frame = 'margin:1em 0;border:1px solid rgba(128,128,128,0.35);border-radius:6px;overflow:hidden';
        const detailsStyle = canon === 'fold'
          ? 'margin:1em 0'
          : canon === 'box'
            ? frame
            : canon === 'panel'
              ? `${frame};background:rgba(128,128,128,0.06)`
              : `margin:1em 0;border:1px solid rgba(${tint},0.35);border-inline-start:3px solid ${color};border-radius:6px;background:rgba(${tint},0.09);overflow:hidden`;
        const summaryStrip = canon === 'box' ? ';background:rgba(128,128,128,0.09)' : '';
        const summaryPadCss = canon === 'fold'
          ? 'padding:0.15em 0'
          : canon === 'box'
            ? 'padding:0.4em 0.85em'
            : 'padding-block:0.45em 0.2em;padding-inline:0.7em 0.85em';
        const summaryStyle = `cursor:pointer;list-style:none;display:flex;align-items:center;gap:0.45em;${summaryPadCss};font-weight:600${color ? `;color:${color}` : ''}${summaryStrip}`;
        const ownIcon = titleHtml.startsWith('<svg') || leadingEmojiText(title);
        const typePaths = color && !ownIcon ? calloutIconPaths?.[canon] : undefined;
        const typeIcon = typePaths
          ? `<span class="pn-callout-type-icon" style="flex-shrink:0;line-height:0;display:inline-flex;align-items:center" aria-hidden="true">${inlineSvg(typePaths, '16')}</span>`
          : '';
        const caret = `<span class="pn-callout-caret" style="flex-shrink:0;line-height:0" aria-hidden="true"><svg class="pn-caret-down" viewBox="0 0 256 256" width="16" height="16" fill="currentColor"><path d="${CALLOUT_CARET_DOWN}"/></svg><svg class="pn-caret-right" viewBox="0 0 256 256" width="16" height="16" fill="currentColor" style="display:none"><path d="${CALLOUT_CARET_RIGHT}"/></svg></span>`;
        const bodyStyle = canon === 'fold'
          ? 'padding-inline-start:1.5em'
          : canon === 'box'
            ? 'padding:0.5em 0.85em 0.55em;border-top:1px solid rgba(128,128,128,0.25)'
            : 'padding-block:0.15em 0.55em;padding-inline:2.2em 0.85em';
        // The `-` suffix carries the fold state into the export and the burn
        // viewer, the same as the editor: a folded callout starts closed and
        // the reader clicks it open (the :not([open]) rules swap the caret).
        // Print is the exception and handles itself in CSS: the export
        // stylesheet's print block force-shows every callout body, because
        // paper cannot be clicked.
        const folded = callout[3] === '-';
        const typedClass = typePaths ? ' pn-callout-typed' : '';
        const isCompletedFold = isCompletedFoldCallout(canon, callout[2]);
        const completedCount = isCompletedFold
          ? bodyMd.split('\n').filter((l) => /^[-*+]\s+\[[ xX]\]/.test(l)).length
          : 0;
        const completedClass = isCompletedFold ? ' pn-callout-completed' : '';
        const completedSuffix = completedCount > 0
          ? `<span class="pn-callout-count" style="font-weight:400;opacity:0.65;font-variant-numeric:tabular-nums"> (${completedCount})</span>`
          : '';
        out.push(
          `<details class="pn-callout pn-callout-${canon}${typedClass}${completedClass}"${folded ? '' : ' open'}${dir} style="${detailsStyle}">` +
            `<summary class="pn-callout-summary" style="${summaryStyle}">${typeIcon}${caret}<span>${titleHtml}${completedSuffix}</span></summary>` +
            `<div class="pn-callout-body" style="${bodyStyle}">${bodyHtml}</div>` +
          `</details>`
        );
        continue;
      }
      const quoted = renderMarkdown(unplace(buf.join('\n')));
      out.push(`<blockquote${dirAttr(firstLetterOfHtml(quoted))}>${quoted}</blockquote>`);
      continue;
    }

    // List (unordered, ordered, or task) - recursive, handles nesting.
    const listItem = detectListItem(line);
    if (listItem && listItem.indent === 0) {
      const [listHtml, newI] = parseListBlock(lines, i, 0);
      out.push(listHtml);
      i = newI;
      continue;
    }

    // GFM pipe table.
    if (isTableRow(line)) {
      const rows: string[] = [line];
      i++;
      while (i < lines.length && isTableRow(lines[i] ?? '')) {
        rows.push(lines[i] ?? '');
        i++;
      }
      // Parse cells: split on an unescaped `|`, trim, drop empty first/last.
      // An escaped `\|` is a pipe inside the cell, and it is unescaped before
      // the inline passes run, as markdown-it does - so `||spoiler||` written
      // into a cell as `\|\|spoiler\|\|` renders as a spoiler here too.
      const parseCells = (row: string): string[] =>
        splitUnescapedPipes(row)
          .map((c) => c.trim().replace(/\\\|/g, '|'))
          .filter((_, idx, arr) => idx > 0 && idx < arr.length - 1);

      // Row 2 is the separator (|---|---|) - detect it.
      const hasSep = rows.length >= 2 && isTableSep(rows[1]!);
      const headerRow = parseCells(rows[0]!);
      const bodyRows = hasSep ? rows.slice(2) : rows.slice(1);

      const aligns: (string | null)[] = hasSep
        ? parseCells(rows[1]!).map((sep) => {
            const colonLeft = sep.startsWith(':');
            const colonRight = sep.endsWith(':');
            return colonLeft && colonRight ? 'center' : colonRight ? 'right' : colonLeft ? 'left' : null;
          })
        : [];

      // Widths the editor stored as dash counts (tableColumnWidths.ts). The
      // fixed layout goes inline because the burn viewer has no stylesheet
      // rule for it, and without it the cols are only a hint.
      const widths = hasSep ? widthsFromTableLines(rows[0]!, rows[1]!) : null;
      // A table narrower than the note carries its width on the next line,
      // and a table with colored cells their names on the line after it.
      const tableWidth = tableWidthFromMarker(lines[i] ?? '');
      if (tableWidth) i++;
      const fills = tableFillsFromMarker(lines[i] ?? '');
      if (fills) i++;
      // data-fill lets the export stylesheet keep the color in print.
      const fillAttr = (row: number, col: number): string => {
        const name = fillAt(fills, row, col);
        const color = cellFillColor(name);
        return color ? ` data-fill="${name}"` : '';
      };
      const fillStyle = (row: number, col: number): string => {
        const color = cellFillColor(fillAt(fills, row, col));
        return color ? `;background-color:${color}` : '';
      };
      const width = `width:${tableWidth ?? 100}%`;
      const tableHtml: string[] = [
        widths
          ? `<table style="border-collapse:collapse;${width};margin:1em 0;table-layout:fixed"><colgroup>${widths.map((w) => `<col style="width:${w}%">`).join('')}</colgroup>`
          : `<table style="border-collapse:collapse;${width};margin:1em 0">`,
      ];
      const startRows = hasSep ? bodyRows : rows;
      const bodyCells = startRows.map(parseCells);
      const grid = hasSep ? [headerRow, ...bodyCells] : bodyCells;
      const computed = grid.every((row) => row.length * grid.length <= MAX_CELLS) && grid.some((row) => row.some(isFormulaText))
        ? evaluateTable(grid.map((row) => row.map(shownText))) : null;
      // A cell chooses its own base direction. Reversing the entire table
      // would also move columns, including formula references.
      const renderCell = (cell: string, row: number, col: number, tag: 'th' | 'td') => {
        const result = computed?.[row]?.[col];
        const body = result && 'value' in result
          ? `<span class="pn-formula-value" dir="ltr" style="unicode-bidi:isolate">${escapeHtml(formatFormulaValue(result.value, noteLocale, result.currency))}</span>`
          : renderInline(cell);
        const letter = firstLetterOfHtml(body);
        const alignment = aligns[col] ?? (letter ? (letterDirection(letter) === 'rtl' ? 'right' : tag === 'th' ? 'left' : null) : tag === 'th' ? 'start' : null);
        const align = alignment ? `;text-align:${alignment}` : '';
        const weight = tag === 'th' ? ';font-weight:600' : '';
        return `<${tag}${dirAttr(letter)}${fillAttr(row, col)} style="border:1px solid var(--pn-table-border,#e5e5e5);padding:6px 10px${align}${weight}${fillStyle(row, col)}">${body}</${tag}>`;
      };
      if (hasSep) {
        tableHtml.push('<thead><tr>');
        headerRow.forEach((cell, idx) => tableHtml.push(renderCell(cell, 0, idx, 'th')));
        tableHtml.push('</tr></thead>');
      }
      tableHtml.push('<tbody>');
      bodyCells.forEach((cells, rowIdx) => {
        tableHtml.push('<tr>');
        cells.forEach((cell, idx) => tableHtml.push(renderCell(cell, rowIdx + (hasSep ? 1 : 0), idx, 'td')));
        tableHtml.push('</tr>');
      });
      tableHtml.push('</tbody></table>');
      out.push(tableHtml.join(''));
      continue;
    }

    // Blank line - paragraph break.
    if (line.trim() === '') {
      i++;
      continue;
    }

    // Paragraph - collect consecutive non-empty, non-block-start lines.
    const para: string[] = [line];
    i++;
    while (i < lines.length) {
      const cur = lines[i] ?? '';
      if (cur.trim() === '' || isBlockStart(cur)) break;
      para.push(cur);
      i++;
    }
    // EVERY line boundary inside a paragraph is a hard break, because that
    // is what the editor shows: it parses with breaks:true (Editor.tsx), so
    // a bare source newline is a visible new line there, and this renderer
    // joining continuation lines with a space reflowed every never-edited
    // import (and every multi-line blockquote) into one long paragraph in
    // the PDF. The explicit markers are stripped before the break so they
    // never show: a trailing `\` is what the serializer writes, trailing
    // two-spaces is what an imported file carries verbatim.
    // Sentinel \x02B survives renderInline passes without interference.
    const withBreaks = para.map((l, idx) => {
      if (idx < para.length - 1) {
        if (l.endsWith('\\') && !l.endsWith('\\\\')) return l.slice(0, -1) + '\x02B';
        return l.replace(/[ \t]+$/, '') + '\x02B';
      }
      return l;
    }).join(' ');
    // eslint-disable-next-line no-control-regex -- restore hard-break sentinel
    const rendered = renderInline(withBreaks).replace(/\x02B/g, '<br />');
    if (
      rendered.startsWith('<figure ') &&
      rendered.endsWith('</figure>') &&
      !rendered.slice(0, -'</figure>'.length).includes('</figure>')
    ) {
      out.push(rendered);
    } else {
      out.push(`<p>${rendered}</p>`);
    }
  }

  // A placeholder that did not stand on a line of its own (a fence inside a
  // list item, a task, a callout or a Kanban card) reached the paragraph path
  // and printed as `F0` in place of the code (external report, 2026-10-24,
  // bug report 26). Every one left goes back as its block here.
  // eslint-disable-next-line no-control-regex -- restore fence placeholder sentinel
  return out.join('\n').replace(/\x02F(\d+)\x02/g, (_m: string, n: string) => fences[Number(n)] ?? '');
}
