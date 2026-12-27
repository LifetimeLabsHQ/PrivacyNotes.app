import { BARE_LINKABLE_RE, linkifyLiteralText } from './linkify';
import { escapeMarkdownText, guardMarkdownLineStart } from '../markdownEscape';
import { markdownCodeSpan } from './standardNotesSuper';
import { DEFAULT_HIGHLIGHT, FONT_SIZES } from '../editorColors';
import { nearestHighlight, nearestTextColor } from './paletteColor';
import { IMAGE_WIDTH_MAX, clampImageWidth } from '../imageWidth';
import { escapeHtml } from '../escapeHtml';
import {
  ALIGN_RE,
  codeTicks,
  isUnsafeUrl,
  safeFenceLanguage,
  appendMathSafe,
  containsMarkdownBlock,
  escapePipeCell,
  formatMarkdownLinkTarget,
  joinMathSafe,
  noteLink,
  orderedListStart,
  sanitizeBlockLatex,
  sanitizeInlineLatex,
  shouldUseHtmlMark,
  sublistNeedsBlankLine,
} from './importHelpers';
import {
  HTML_EXT,
  MD_EXT,
  resolveRelative,
  attachmentName,
  type ConvCtx,
  noteLinkTarget,
  attachmentToken,
} from './notesnookLinks';

/**
 * Language for a code block's markdown fence. Notesnook names it in the class on the <pre>
 * ("language-Plaintext"), capitalized; fences want a lowercase token, and an explicit "plaintext"
 * collapses to an unlabelled fence.
 */
function codeLanguage(pre: Element): string {
  const raw =
    pre.getAttribute('data-language') ??
    (`${pre.getAttribute('class') ?? ''} ${pre.querySelector('code')?.getAttribute('class') ?? ''}`.match(
      /(?:^|\s)language-([A-Za-z0-9+#-]+)/
    )?.[1] ??
      '');
  const lang = safeFenceLanguage(raw).toLowerCase();
  return lang === 'plaintext' || lang === 'text' || lang === 'none' ? '' : lang;
}

/**
 * The width of Notesnook's text column in pixels: the editor is capped at
 * 850px with 30px of padding on each side, and a picture is never drawn
 * wider. A stored `width` is pixels against this column.
 */
const NOTESNOOK_COLUMN_PX = 790;

/**
 * The editor's `{width=N align=X}` suffix for a Notesnook picture, or ''.
 * The pixel width becomes a percent of the column; `data-align` keeps
 * center and right (left is the default and writes nothing).
 */
function imageSuffix(el: Element): string {
  const attrs: string[] = [];
  const px = parseFloat(el.getAttribute('width') ?? '');
  const width = px > 0 ? clampImageWidth((px / NOTESNOOK_COLUMN_PX) * 100) : null;
  if (width !== null && width < IMAGE_WIDTH_MAX) attrs.push(`width=${width}`);
  const align = el.getAttribute('data-align')?.toLowerCase();
  if (align === 'center' || align === 'right') attrs.push(`align=${align}`);
  return attrs.length > 0 ? `{${attrs.join(' ')}}` : '';
}

/** Block-level tags an aligned HTML block cannot contain. */
const ALIGN_BLOCKERS = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'table', 'pre', 'blockquote', 'hr', 'img', 'iframe', 'embed',
]);

/**
 * Marks a single-spaced paragraph (Shift+Enter in Notesnook) while the note
 * converts; `htmlToMarkdown` turns it into a line break at the end. A control
 * character, so no typed text can hold it.
 */
const SINGLE_SPACED = '\u0001';

/** Blocks inside a list item that go underneath the item line. */
const ITEM_BLOCKS = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'pre', 'blockquote', 'hr',
]);

/**
 * Can this aligned block be emitted as an aligned HTML block? Only simple inline content qualifies:
 * markdown inside an HTML block is not parsed, so note-links, attachments or math force the plain
 * path and drop the alignment. A bare URL or email disqualifies too: the mandatory linkify pass would
 * wrap it in `<...>`, which inside an HTML block eats the address (BARE_LINKABLE_RE, linkify.ts).
 */
function isSimpleAlignable(el: Element, ctx: ConvCtx): boolean {
  if (BARE_LINKABLE_RE.test(el.textContent ?? '')) return false;
  return Array.from(el.childNodes).every((c) => isSimpleInline(c, ctx));
}

/** One node of a simple inline run: text, a mark, or a plain external link. */
function isSimpleInline(child: Node, ctx: ConvCtx): boolean {
  if (child.nodeType !== Node.ELEMENT_NODE) {
    return true;
  }
  const c = child as Element;
  const tag = c.tagName.toLowerCase();
  if (tag === 'br') return true;
  if (ALIGN_BLOCKERS.has(tag)) return false;
  if (/math-(?:block|inline)/i.test(c.getAttribute('class') ?? '')) return false;
  if (tag === 'a') {
    // Only plain external links can ride along as HTML; anything that
    // resolves inside the export becomes markdown syntax.
    const href = c.getAttribute('href') ?? '';
    if (!/^(?:https?:|mailto:)/i.test(href)) return false;
    if (attachmentToken(ctx, href) || noteLinkTarget(ctx, href)) return false;
  } else if (!['b', 'strong', 'i', 'em', 'u', 's', 'del', 'strike', 'code', 'kbd', 'span', 'sub', 'sup', 'mark'].includes(tag)) {
    return false;
  }
  return Array.from(c.childNodes).every((n) => isSimpleInline(n, ctx));
}

/** Blocks a table cell can carry into an HTML table. */
const CELL_BLOCKS = new Set(['p', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote']);

/**
 * Can a pipe row hold this cell? Only one line of inline content: no span,
 * and at most one paragraph. A list or a second paragraph needs the HTML
 * table the editor itself writes for such a cell.
 */
function fitsPipeCell(cell: Element): boolean {
  if (Number(cell.getAttribute('colspan') ?? 1) > 1 || Number(cell.getAttribute('rowspan') ?? 1) > 1) return false;
  const blocks = Array.from(cell.children).filter((c) => CELL_BLOCKS.has(c.tagName.toLowerCase()));
  return blocks.length === 0 || (blocks.length === 1 && blocks[0]!.tagName.toLowerCase() === 'p');
}

/**
 * Can this cell go into an HTML table? Same contract as an aligned block,
 * one level down: blocks of simple inline content, since markdown inside
 * an HTML block is not parsed. A checklist has no plain HTML form.
 */
function isSimpleCell(el: Element, ctx: ConvCtx): boolean {
  return Array.from(el.childNodes).every((child) => {
    if (child.nodeType !== Node.ELEMENT_NODE) {
      return true;
    }
    const c = child as Element;
    if (!CELL_BLOCKS.has(c.tagName.toLowerCase())) return isSimpleInline(c, ctx);
    if (/checklist/i.test(c.getAttribute('class') ?? '')) return false;
    return isSimpleCell(c, ctx);
  });
}

/** A simple cell's content as sanitized HTML. */
function renderCellHtml(node: Node, ctx: ConvCtx): string {
  if (node.nodeType === Node.ELEMENT_NODE) {
    const tag = (node as Element).tagName.toLowerCase();
    if (CELL_BLOCKS.has(tag)) {
      const inner = Array.from(node.childNodes).map((c) => renderCellHtml(c, ctx)).join('');
      return `<${tag}>${inner}</${tag}>`;
    }
  }
  return renderInlineHtml(node, ctx);
}

// `background-color` must not match as `color`: the group start keeps the `-` out.
const COLOR_RE = /(?:^|[;\s])color\s*:\s*([^;]+)/i;
const BACKGROUND_RE = /background-color\s*:\s*([^;]+)/i;
const FONT_SIZE_RE = /font-size\s*:\s*([\d.]+)\s*(px|pt)\b/i;

/**
 * The editor size nearest to a Notesnook font size, or null for body size.
 * Notesnook writes 12 to 14 px for ordinary text and an explicit size only
 * when the person picked one, so a smaller value is Small and a larger one
 * Large, or Huge from 24 px.
 */
function editorFontSize(style: string): string | null {
  const m = style.match(FONT_SIZE_RE);
  if (!m) return null;
  const px = Number(m[1]) * (m[2]?.toLowerCase() === 'pt' ? 4 / 3 : 1);
  if (!Number.isFinite(px)) return null;
  const name = px < 12 ? 'Small' : px >= 24 ? 'Huge' : px > 15 ? 'Large' : null;
  return name ? (FONT_SIZES.find((s) => s.name === name)?.value ?? null) : null;
}

/** Phrasing and inline-heading wrappers whose children must stay single-line inline tokens. */
const INLINE_WRAPPER_TAGS = new Set([
  'span', 'font', 'small', 'big', 'q', 'cite', 'ins', 'label', 'abbr',
  'dfn', 'var', 'samp', 'bdi', 'bdo', 'time', 'data', 'output',
  'figcaption', 'summary', 'dt',
]);

/**
 * Wrap a styled run in the palette color nearest to each of its colors and the editor size nearest to
 * its font size, in the editor's own form: one span for color and size outside, the highlight inside,
 * the whitespace outside both. `html` is the aligned-block path, where markdown does not parse, so
 * the default highlight is a bare `<mark>`; a `<mark>` with no color of its own is that highlight.
 */
function paletteRun(inner: string, style: string, ctx: ConvCtx, html: boolean, isMark = false): string {
  if (!inner.trim()) return inner;
  const colorCss = style.match(COLOR_RE)?.[1];
  const backgroundCss = style.match(BACKGROUND_RE)?.[1];
  const color = colorCss ? nearestTextColor(colorCss) : null;
  const mapped = backgroundCss ? nearestHighlight(backgroundCss) : null;
  if ((colorCss && !color) || (backgroundCss && !mapped && !isMark)) ctx.flags.droppedColors++;
  const highlight = mapped ?? (isMark ? DEFAULT_HIGHLIGHT : null);
  const size = editorFontSize(style);
  if (!color && !highlight && !size) return inner;

  const [, lead = '', body = '', trail = ''] = inner.match(/^(\s*)([\s\S]*?)(\s*)$/) ?? [];
  // An inline tag cannot hold a paragraph break or Markdown block delimiters:
  // the blocks keep their own structure and drop the outer inline style.
  if (/\n\s*\n/.test(body) || (!html && containsMarkdownBlock(body))) {
    if (color || highlight) ctx.flags.droppedColors++;
    if (size) ctx.flags.droppedStyling++;
    return inner;
  }
  let out = body;
  if (highlight) {
    ctx.flags.highlights++;
    out = highlight.value
      ? `<mark style="background-color: ${highlight.value}">${out}</mark>`
      : html || shouldUseHtmlMark(out)
        ? `<mark>${out}</mark>`
        : `==${out}==`;
  }
  const css: string[] = [];
  if (color) {
    ctx.flags.colors++;
    css.push(`color: ${color}`);
  }
  if (size) {
    ctx.flags.fontSizes++;
    css.push(`font-size: ${size}`);
  }
  if (css.length > 0) out = `<span style="${css.join('; ')}">${out}</span>`;
  return lead + out + trail;
}

/** Render simple inline content as sanitized HTML for an aligned block. */
function renderInlineHtml(node: Node, ctx: ConvCtx): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtml(node.textContent ?? '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  const children = () =>
    Array.from(el.childNodes).map((c) => renderInlineHtml(c, ctx)).join('');

  switch (tag) {
    case 'br':
      return '<br>';
    case 'b':
    case 'strong':
      return `<strong>${children()}</strong>`;
    case 'i':
    case 'em':
      return `<em>${children()}</em>`;
    case 'u':
      ctx.flags.underline++;
      return `<u>${children()}</u>`;
    case 's':
    case 'del':
    case 'strike':
      return `<s>${children()}</s>`;
    case 'code':
    case 'kbd':
      return `<code>${children()}</code>`;
    case 'sub':
      return `<sub>${children()}</sub>`;
    case 'sup':
      return `<sup>${children()}</sup>`;
    case 'mark':
      return paletteRun(children(), el.getAttribute('style') ?? '', ctx, true, true);
    case 'a': {
      const href = el.getAttribute('href') ?? '';
      if (!/^(?:https?:|mailto:)/i.test(href)) return children();
      return `<a href="${escapeHtml(href)}">${children()}</a>`;
    }
    default:
      // Styling wrappers: colors and sizes move onto the editor's own,
      // a font family is dropped, keeping the text.
      return paletteRun(children(), el.getAttribute('style') ?? '', ctx, true);
  }
}

/* ------------------------------------------------------------------ */
/* HTML -> markdown                                                   */
/* ------------------------------------------------------------------ */

/**
 * Convert one exported Notesnook note body (tiptap HTML) to the markdown our editor stores.
 * Handled: headings, marks, palette colors and sizes, code blocks, lists and checklists, quotes,
 * callouts (`div.callout[data-callout-type]`), tables (GFM, or HTML when a cell holds blocks),
 * attachment and note links (`nnatt:`, `[[Title]]`), iframes and math. Font-family spans keep their text.
 */
export function htmlToMarkdown(bodyEl: Element, ctx: ConvCtx): string {
  // Lists, rich cells and inline styles all walk descendants. Bound them together
  // before any of the renderers run, retaining the text at the limit.
  function boundDepth(root: Element, depth = 0): void {
    if (depth >= 64) {
      for (const hidden of root.querySelectorAll('script,style,head,title')) hidden.remove();
      // Tables and lists only render rows or items. A bare text child of
      // the container would disappear.
      if (root.matches('ul,ol,table')) root.replaceWith(root.textContent ?? '');
      else root.replaceChildren(root.textContent ?? '');
      return;
    }
    for (let child = root.firstElementChild; child;) {
      const next = child.nextElementSibling;
      boundDepth(child, depth + 1);
      child = next;
    }
  }
  boundDepth(bodyEl);

  function inlineOnly(text: string): string {
    return text.replace(/\s*\n+\s*/g, ' ').trim();
  }

  // Inside a link's label a bare URL is only text: a link cannot hold another.
  let linkDepth = 0;
  let inlineDepth = 0;

  const walkInline = (node: Node, indent: string): string => {
    inlineDepth++;
    try {
      return walk(node, indent);
    } finally {
      inlineDepth--;
    }
  };

  const childrenInline = (el: Element, indent: string): string =>
    joinMathSafe(Array.from(el.childNodes).map((c) => walkInline(c, indent)));

  /** The marker each list got (`-` or `*`, `.` or `)`), for the list after it. */
  const listMarks = new WeakMap<Element, string>();

  /** Typed text as markdown; outside a link, a bare URL or email becomes an autolink. */
  function literal(s: string): string {
    if (linkDepth > 0) return escapeMarkdownText(s);
    const linked = linkifyLiteralText(s, escapeMarkdownText);
    ctx.flags.bareLinks += linked.links;
    return linked.markdown;
  }

  /** Does the block open with typed text, which could look like block syntax? */
  function opensWithText(el: Element): boolean {
    const first = Array.from(el.childNodes).find(
      (c) => c.nodeType === Node.ELEMENT_NODE || (c.textContent ?? '').trim(),
    );
    return first?.nodeType === Node.TEXT_NODE;
  }

  /** LaTeX source out of a KaTeX render, which embeds it in MathML. */
  function latexOf(el: Element): string {
    const ann = el.querySelector('annotation[encoding="application/x-tex"]');
    const src = (ann?.textContent ?? el.textContent ?? '').trim();
    return src;
  }

  /**
   * Is this checklist item ticked? Notesnook marks it differently per flavor: a bare `checked` class on
   * `.checklist` items, a BEM `--checked` suffix on `.simple-checklist` ones. The word-boundary test
   * catches both (not "unchecked"); the data attribute and input fallback cover other renderings.
   */
  function isChecked(li: Element): boolean {
    if (/\bchecked\b/i.test(li.getAttribute('class') ?? '')) return true;
    if (li.getAttribute('data-checked') === 'true') return true;
    const box = li.querySelector('input[type="checkbox"]');
    return box !== null && box.hasAttribute('checked');
  }

  function renderList(el: Element, indent: string): string {
    const cls = el.getAttribute('class') ?? '';
    const isChecklist = /checklist/i.test(cls);
    const ordered = el.tagName.toLowerCase() === 'ol';
    if (isChecklist) ctx.flags.checklists++;
    // A Notesnook task list can carry a title the person typed above it.
    const listTitle = (el.getAttribute('data-title') ?? '').trim();

    const items = Array.from(el.children).filter(
      (c) => c.tagName.toLowerCase() === 'li'
    );
    // A blank line does not end a list: a list right after a list of the
    // same kind (a checklist after a bullet list, too) would join it. The
    // other marker, `*` or `1)`, starts a new list.
    // An empty paragraph between them writes no text, so it does not count.
    let prev = el.previousElementSibling;
    while (prev?.tagName === 'P' && !prev.textContent?.trim() && !prev.querySelector('img')) {
      prev = prev.previousElementSibling;
    }
    const swap = !!prev && prev.tagName === el.tagName && listMarks.get(prev) === (ordered ? '.' : '-');
    const mark = ordered ? (swap ? ')' : '.') : swap ? '*' : '-';
    listMarks.set(el, mark);
    const lines: string[] = [];
    let n = orderedListStart(el.getAttribute('start'), items.length);

    for (const li of items) {
      const marker = isChecklist
        ? isChecked(li)
          ? `${mark} [x] `
          : `${mark} [ ] `
        : ordered
          ? `${n++}${mark} `
          : `${mark} `;

      // The item's first paragraph (or loose inline text) is the item line. Every later block (second
      // paragraph, code block, quote, table) goes underneath at the item's content column after a
      // blank line, so it stays inside the item. A nested list must start at that column too: two
      // spaces under `- `, three under `1. `, four under `10. `; two under a number flattens the list.
      const column = indent + ' '.repeat(ordered ? marker.length : 2);
      const nested: string[] = [];
      let inline = '';
      for (const child of Array.from(li.childNodes)) {
        const tag =
          child.nodeType === Node.ELEMENT_NODE
            ? (child as Element).tagName.toLowerCase()
            : '';
        if (tag === 'ul' || tag === 'ol') {
          const sub = renderList(child as Element, column);
          if (sub) {
            const hasPreceding = Boolean(inline.trim()) || nested.length > 0;
            nested.push(hasPreceding && sublistNeedsBlankLine(sub) ? `\n${sub}` : sub);
          }
        } else if (
          ITEM_BLOCKS.has(tag) &&
          (tag !== 'p' || inline.trim() || nested.length > 0) &&
          !(
            isChecklist &&
            !inline.trim() &&
            nested.length === 0 &&
            /math-block/i.test((child as Element).getAttribute('class') ?? '')
          )
        ) {
          const block = walk(child, '').replace(/^\n+|\n+$/g, '');
          if (block.trim()) {
            nested.push(
              '\n' + block.split('\n').map((l) => (l ? column + l : l)).join('\n'),
            );
          }
        } else if (nested.length > 0) {
          // Loose text after a block is a paragraph of its own.
          const text = inlineOnly(walkInline(child, indent));
          if (text) nested.push(`\n${column}${text}`);
        } else {
          inline = appendMathSafe(inline, walkInline(child, indent));
        }
      }

      const text = inlineOnly(inline);
      if (!isChecklist && !text && nested[0]?.startsWith(`\n${column}`)) {
        // An item that opens with a block: the block starts on the marker
        // line, as an item cannot open with a blank line and go on.
        lines.push(indent + marker + nested.shift()!.slice(column.length + 1));
      } else {
        lines.push(indent + marker + (opensWithText(li) ? guardMarkdownLineStart(text) : text));
      }
      for (const block of nested) {
        const trimmed = block.replace(/\n+$/, '');
        if (trimmed) lines.push(trimmed);
      }
    }
    if (lines.length === 0) return '';
    const titleLine = listTitle ? `${guardMarkdownLineStart(escapeMarkdownText(listTitle))}\n\n` : '';
    const afterBr = el.previousSibling?.nodeName === 'BR';
    const lead = indent
      ? ''
      : titleLine || sublistNeedsBlankLine(lines[0]!)
        ? '\n\n'
        : afterBr
          ? ''
          : '\n';
    return `${lead}${titleLine}${lines.join('\n')}\n\n`;
  }

  /** Prefix every line with `> `, an empty line with a bare `>`. */
  function quoteLines(text: string): string {
    return text
      .split('\n')
      .map((l) => (l.trim() ? `> ${l}` : '>'))
      .join('\n');
  }

  /**
   * A Notesnook callout: `div.callout`, its keyword in `data-callout-type`, a `collapsed` class when
   * folded, and an `<h4>` title as first child (the type name in capitals). The keyword is written
   * as found: the editor maps it onto its own type and keeps it.
   */
  function renderCallout(el: Element): string {
    const raw = (el.getAttribute('data-callout-type') ?? '').trim().toLowerCase();
    const keyword = /^[\w-]+$/.test(raw) ? raw : 'info';
    const folded = /(?:^|\s)collapsed(?:\s|$)/.test(el.getAttribute('class') ?? '');
    const first = el.firstElementChild;
    const heading = first && /^h[1-6]$/i.test(first.tagName) ? first : null;
    const title = heading
      ? inlineOnly(childrenInline(heading, ''))
      : '';
    const body = joinMathSafe(
      Array.from(el.childNodes)
        .filter((c) => c !== heading)
        .map((c) => walk(c, '')),
    )
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    ctx.flags.callouts++;
    const head = `> [!${keyword}]${folded ? '-' : '+'}${title ? ` ${title}` : ''}`;
    return `\n${head}${body ? `\n${quoteLines(body)}` : ''}\n\n`;
  }

  function renderTable(el: Element): string {
    // Descendant rows belong to nested tables, which render inside their own cell.
    const rows = Array.from(el.children).flatMap((section) =>
      section.tagName === 'TR' ? [section] : /^(THEAD|TBODY|TFOOT)$/.test(section.tagName)
        ? Array.from(section.children).filter((row) => row.tagName === 'TR') : []);
    if (rows.length === 0) return '';
    ctx.flags.tables++;

    const cellsOf = (tr: Element) =>
      Array.from(tr.children)
        .filter((c) => /^(td|th)$/i.test(c.tagName))
        .map((c) => escapePipeCell(inlineOnly(walkInline(c, ''))));

    const cells = rows.flatMap((tr) =>
      Array.from(tr.children).filter((c) => /^(td|th)$/i.test(c.tagName))
    );
    if (
      !cells.every(fitsPipeCell) &&
      !BARE_LINKABLE_RE.test(el.textContent ?? '') &&
      cells.every((c) => isSimpleCell(c, ctx))
    ) {
      return `\n${renderHtmlTable(rows)}\n\n`;
    }

    const grid = rows.map(cellsOf).filter((r) => r.length > 0);
    if (grid.length === 0) return '';
    let width = 0;
    for (const row of grid) width = Math.max(width, row.length);
    const pad = (r: string[]) => {
      const copy = [...r];
      while (copy.length < width) copy.push(' ');
      return copy;
    };

    // GFM needs a header row. Notesnook emits <th> in the first row; when
    // it does not, synthesize a blank one so the table still parses.
    const firstIsHeader = Array.from(rows[0]!.children).some((cell) => cell.tagName === 'TH');
    const header = firstIsHeader ? pad(grid[0]!) : Array.from({ length: width }, () => ' ');
    const bodyRows = (firstIsHeader ? grid.slice(1) : grid).map(pad);

    const lines = [
      `| ${header.join(' | ')} |`,
      `| ${Array.from({ length: width }, () => '---').join(' | ')} |`,
      ...bodyRows.map((r) => `| ${r.join(' | ')} |`),
    ];
    return `\n${lines.join('\n')}\n\n`;
  }

  /**
   * The table on one line, so no blank line ends the HTML block and a
   * callout can quote it. The editor reads it back as a table whose cells
   * hold their lists and paragraphs.
   */
  function renderHtmlTable(rows: Element[]): string {
    const rowHtml = rows.map((tr) => {
      const cellHtml = Array.from(tr.children)
        .filter((c) => /^(td|th)$/i.test(c.tagName))
        .map((c) => {
          const tag = c.tagName.toLowerCase();
          const spans = ['colspan', 'rowspan']
            .map((a) => [a, Number(c.getAttribute(a) ?? 1)] as const)
            .filter(([, n]) => Number.isInteger(n) && n > 1)
            .map(([a, n]) => ` ${a}="${n}"`)
            .join('');
          const inner = Array.from(c.childNodes).map((n) => renderCellHtml(n, ctx)).join('');
          return `<${tag}${spans}>${inner}</${tag}>`;
        })
        .join('');
      return `<tr>${cellHtml}</tr>`;
    });
    return `<table><tbody>${rowHtml.join('')}</tbody></table>`.replace(/\s*\n\s*/g, ' ');
  }

  function renderAnchor(el: Element, indent: string): string {
    const href = el.getAttribute('href') ?? '';
    if (linkDepth > 0) {
      return inlineOnly(childrenInline(el, indent)) || escapeMarkdownText(href);
    }
    const entry = ctx.entryLink?.(href, el.textContent ?? '');
    if (entry != null) return entry;
    linkDepth++;
    let inner = '';
    try {
      inner = inlineOnly(childrenInline(el, indent));
    } finally {
      linkDepth--;
    }
    const label = inner || escapeMarkdownText(href);
    if (isUnsafeUrl(href)) return label;
    // A note-link label and an attachment name are read as plain text.
    const text = inlineOnly(el.textContent ?? '') || href;

    // Attachment link, e.g. [obsidian.zip](./attachments/<hash>-obsidian.zip)
    const token = attachmentToken(ctx, href);
    if (token) return `[${escapeMarkdownText(text.replace(/[[\]]/g, ''))}](${token})`;

    // Internal note link.
    const target = noteLinkTarget(ctx, href);
    if (target) {
      const nl = noteLink(target, text);
      if (!nl.startsWith('[[')) return label;
      ctx.flags.noteLinks++;
      return nl;
    }

    // A relative .html/.md href we could not resolve still reads as an
    // internal link in Notesnook, so keep it as one rather than emitting
    // a dead file:// style link.
    const resolved = resolveRelative(ctx.baseDir, href);
    if (resolved && (HTML_EXT.test(resolved) || MD_EXT.test(resolved))) {
      const nl = noteLink(text, text);
      if (!nl.startsWith('[[')) return label;
      ctx.flags.noteLinks++;
      return nl;
    }

    const targetUrl = formatMarkdownLinkTarget(href);
    if (!targetUrl) return label;
    return `[${label}](${targetUrl})`;
  }

  function renderAlignedBlock(el: Element, style: string, tag: string): string | null {
    const align = style.match(ALIGN_RE)?.[1]?.toLowerCase();
    if (!align) return null;
    if (isSimpleAlignable(el, ctx)) {
      const html = inlineOnly(Array.from(el.childNodes).map((c) => renderInlineHtml(c, ctx)).join(''));
      if (html.replace(/<br>/g, '').trim()) {
        ctx.flags.aligned++;
        return `\n<${tag} style="text-align: ${align};">${html}</${tag}>\n\n`;
      }
    }
    ctx.flags.droppedAlign++;
    return null;
  }

  function walk(node: Node, indent: string): string {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = literal((node.textContent ?? '').replaceAll(SINGLE_SPACED, ''));
      // Text after a line break, or at the top of the body or a div, starts a
      // Markdown line: "# x" or "- x" typed there must stay text.
      const prev = node.previousSibling;
      const parent = node.parentElement?.tagName;
      const lineStart = prev ? prev.nodeName === 'BR' : parent === 'BODY' || parent === 'DIV';
      return lineStart ? guardMarkdownLineStart(text) : text;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    const cls = el.getAttribute('class') ?? '';
    const style = el.getAttribute('style') ?? '';

    // Math nodes carry their LaTeX inside the KaTeX MathML annotation.
    // The editor has real math nodes ($$..$$ block, $..$ inline), so the
    // source lands there and renders again instead of sitting in a code
    // fence.
    if (/math-block/i.test(cls)) {
      const raw = latexOf(el);
      if (inlineDepth > 0 || tag === 'span') {
        const inline = sanitizeInlineLatex(raw);
        if (!inline) return '';
        ctx.flags.math++;
        return `$${inline}$`;
      }
      const src = sanitizeBlockLatex(raw);
      if (!src) return '';
      ctx.flags.math++;
      return src.includes('\n') ? `\n$$\n${src}\n$$\n\n` : `\n$$${src}$$\n\n`;
    }
    if (/math-inline/i.test(cls)) {
      const src = sanitizeInlineLatex(latexOf(el));
      if (!src) return '';
      ctx.flags.math++;
      return `$${src}$`;
    }

    if (tag === 'div' && /(?:^|\s)callout(?:\s|$)/.test(cls)) return renderCallout(el);

    const children = () =>
      joinMathSafe(Array.from(el.childNodes).map((c) => walk(c, indent)));

    switch (tag) {
      case 'script':
      case 'style':
      case 'head':
      case 'title':
      case 'meta':
      case 'link':
      case 'colgroup':
      case 'col':
        return '';

      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        const aligned = renderAlignedBlock(el, style, tag);
        if (aligned) return aligned;
        const text = inlineOnly(childrenInline(el, indent));
        if (!text) return '';
        return `\n${'#'.repeat(Number(tag[1]))} ${text}\n\n`;
      }

      case 'strong':
      case 'b': {
        const inner = childrenInline(el, indent);
        const core = inner.trim();
        return core && !containsMarkdownBlock(core) ? `**${core}**` : inner;
      }
      case 'em':
      case 'i': {
        const inner = childrenInline(el, indent);
        const core = inner.trim();
        return core && !containsMarkdownBlock(core) ? `*${core}*` : inner;
      }
      case 'u': {
        const inner = childrenInline(el, indent);
        const core = inner.trim();
        if (!core || containsMarkdownBlock(core)) return inner;
        ctx.flags.underline++;
        return `<u>${core}</u>`;
      }
      case 's':
      case 'del':
      case 'strike': {
        const inner = childrenInline(el, indent);
        const core = inner.trim();
        return core && !containsMarkdownBlock(core) ? `~~${core}~~` : inner;
      }
      case 'mark':
        return paletteRun(childrenInline(el, indent), style, ctx, false, true);

      case 'sup':
      case 'sub': {
        const inner = childrenInline(el, indent);
        const core = inner.trim();
        return core && !containsMarkdownBlock(core) ? `<${tag}>${inner}</${tag}>` : inner;
      }
      case 'code':
      case 'kbd': {
        // A <code> inside <pre> is handled by the <pre> branch. Code shows
        // its text as typed, so the text is not escaped.
        const inner = inlineOnly(el.textContent ?? '');
        return inner ? markdownCodeSpan(inner) : '';
      }

      case 'pre': {
        const code = (el.textContent ?? '').replace(/\n+$/, '');
        if (!code.trim()) return '';
        ctx.flags.codeBlocks++;
        const fence = codeTicks(code);
        return `\n${fence}${codeLanguage(el)}\n${code}\n${fence}\n\n`;
      }

      case 'br':
        return '\n';

      case 'hr':
        return '\n---\n\n';

      case 'p':
      case 'div': {
        const aligned = renderAlignedBlock(el, style, 'p');
        if (aligned) return aligned;
        const inner = children().replace(/\n{3,}/g, '\n\n').trim();
        if (!inner) return '\n';
        // A <p> holds no blocks, so only typed text or a link flattened to plain text can open it.
        const firstSig = Array.from(el.childNodes).find(
          (c) => c.nodeType === Node.ELEMENT_NODE || (c.textContent ?? '').trim(),
        );
        const startsPlainAnchor =
          firstSig?.nodeType === Node.ELEMENT_NODE &&
          (firstSig as Element).tagName.toLowerCase() === 'a' &&
          !inner.startsWith('[') &&
          !inner.startsWith('<');
        const text =
          tag === 'p' && (opensWithText(el) || startsPlainAnchor)
            ? guardMarkdownLineStart(inner)
            : inner;
        // Shift+Enter in Notesnook starts a single-spaced paragraph, which
        // shows as the next line of the paragraph above it. It becomes a
        // line break there: SINGLE_SPACED pulls it up when the text is done.
        const prev = el.previousElementSibling;
        const joins =
          tag === 'p' &&
          el.getAttribute('data-spacing') === 'single' &&
          prev?.tagName === 'P' &&
          !!prev.textContent?.trim();
        const lead = joins ? SINGLE_SPACED : '\n\n';
        return `${lead}${text}\n\n`;
      }

      case 'ul':
      case 'ol':
        return renderList(el, indent);

      case 'li':
        // Only reached for a stray <li> outside a list.
        return `\n- ${inlineOnly(childrenInline(el, indent))}\n`;

      case 'blockquote': {
        const inner = children().replace(/\n{3,}/g, '\n\n').trim();
        if (!inner) return '';
        return `\n${quoteLines(inner)}\n\n`;
      }

      case 'table':
        return renderTable(el);

      case 'img': {
        const src = el.getAttribute('src') ?? '';
        if (isUnsafeUrl(src)) return '';
        const alt = escapeMarkdownText(inlineOnly(el.getAttribute('alt') ?? '').replace(/[[\]]/g, ''));
        const token = attachmentToken(ctx, src);
        const targetSrc = token ?? formatMarkdownLinkTarget(src);
        if (!targetSrc) return '';
        return `\n\n![${alt}](${targetSrc})${imageSuffix(el)}\n\n`;
      }

      case 'a':
        return renderAnchor(el, indent);

      case 'iframe':
      case 'embed': {
        // Notesnook writes a web clip as `<iframe src="<path> "width=... />`: a space inside the src and
        // no end tag, so the parser reads the rest of the note as the iframe's raw text, which is parsed
        // again. Every iframe in it is closed first: otherwise each later clip holds the rest again and
        // a note of many clips is parsed once per clip, nested, until the stack runs out.
        const src = (el.getAttribute('src') ?? '').trim();
        let out = '';
        if (!isUnsafeUrl(src)) {
          const token = attachmentToken(ctx, src);
          const targetSrc = formatMarkdownLinkTarget(src);
          if (linkDepth > 0) {
            const label = token ? attachmentName(resolveRelative(ctx.baseDir, src) ?? src) : src;
            out = label ? ` ${escapeMarkdownText(label)} ` : '';
          } else {
            out = token
              ? `\n[${attachmentName(resolveRelative(ctx.baseDir, src) ?? src)}](${token})\n\n`
              : targetSrc ? `\n[${escapeMarkdownText(src)}](${targetSrc})\n\n` : '';
          }
        }
        // Only the original document can need a repair pass.
        const rest = tag === 'iframe' && el.ownerDocument === bodyEl.ownerDocument ? (el.textContent ?? '') : '';
        if (rest.trim()) {
          const closed = closeIframes(rest);
          const doc = new DOMParser().parseFromString(closed, 'text/html');
          boundDepth(doc.body);
          out += joinMathSafe(Array.from(doc.body.childNodes).map((c) => walk(c, indent)));
        }
        return out;
      }

      case 'span':
      default: {
        // Everything else is a styling wrapper. A text color and a
        // background color move onto the palette and a font size onto the
        // editor's sizes; a font family has no node, so the text stays and
        // the family goes.
        const inner = INLINE_WRAPPER_TAGS.has(tag) ? childrenInline(el, indent) : children();
        if (
          inner.trim() &&
          (el.hasAttribute('data-font-family') ||
            /font-family/i.test(style) ||
            (/font-size/i.test(style) && !FONT_SIZE_RE.test(style)))
        ) {
          ctx.flags.droppedStyling++;
        }
        return paletteRun(inner, style, ctx, false);
      }
    }
  }

  const md = joinMathSafe(Array.from(bodyEl.childNodes).map((c) => walk(c, '')));

  return md
    // A single-spaced paragraph joins the line above it, inside a list item
    // or a quote too: the blank line (and its `>`) between them goes.
    // eslint-disable-next-line no-control-regex -- internal single-spaced paragraph sentinel
    .replace(/\n(?:[ \t>]*\n)*([ \t>]*)\u0001/g, '\n$1')
    .replaceAll(SINGLE_SPACED, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Every `<iframe ...>` of `text` followed by its end tag, found with one forward scan: the next
 * `<iframe`, then the next unquoted `>`. A pattern that reads the attributes runs to the end of the text
 * from every tag that never closes, and a bounded one leaves a tag with longer attributes open.
 */
function closeIframes(text: string): string {
  const open = /<iframe\b/gi;
  let out = '';
  let pos = 0;
  for (let m = open.exec(text); m; m = open.exec(text)) {
    let end = open.lastIndex;
    let quote = '';
    for (; end < text.length; end++) {
      const c = text[end]!;
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
    }
    if (end === text.length) break;
    out += text.slice(pos, end + 1) + '</iframe>';
    pos = end + 1;
    open.lastIndex = pos;
  }
  return out + text.slice(pos);
}
