import { normalizeTag } from '../notesRepo';
import { TEXT_COLORS, HIGHLIGHT_COLORS } from '../editorColors';
import { BARE_LINKABLE_RE, linkifyLiteralText } from './linkify';
import { escapeMarkdownText, guardMarkdownLineStart } from '../markdownEscape';
import { markdownCodeSpan, splitMarkText } from './standardNotesSuper';
import { noteLinkTarget } from '../noteLinks';
import { escapeHtml } from '../escapeHtml';
import {
  ALIGN_RE,
  codeTicks,
  formatMarkdownLinkTarget,
  isUnsafeUrl,
  sanitizeBlockLatex,
  sanitizeInlineLatex,
} from './importHelpers';
import { mapOutsideFences } from './codeSegments';

/* ------------------------------------------------------------------ */
/* HTML -> markdown                                                   */
/* ------------------------------------------------------------------ */

/** UpNote's text-color classes, mapped onto the editor's own palette so
 *  imported colors match what the toolbar swatches produce. UpNote has no
 *  teal, so that palette entry simply goes unused. */
const SHINE_TEXT_COLOR: Record<string, string> = Object.fromEntries(
  TEXT_COLORS.map((c) => [c.name.toLowerCase(), c.value])
);

const BLOCK_TAGS = new Set([
  'div', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'blockquote', 'pre', 'hr', 'table',
]);

/** Formatting we noticed while converting, surfaced as transforms. */
export interface ConvFlags {
  underline: number;
  highlights: number;
  colors: number;
  checklists: number;
  tables: number;
  codeBlocks: number;
  callouts: number;
  math: number;
  noteLinks: number;
  aligned: number;
  droppedStyling: number;
  missingFiles: number;
  /** Bare URLs and emails this converter made into links. */
  bareLinks: number;
}

export interface ConvCtx {
  mediaToken: (href: string) => string | undefined;
  /** UpNote file id ("uuid__ext", lowercased) -> blob placeholder token. */
  fileIdTokens: Map<string, string>;
  /** Note id -> title, for [[note link]] resolution. */
  noteTitles: Map<string, string>;
  /**
   * True while rendering a table cell: attachments and images flatten to
   * their visible text there, because the blob rewrite (blobImport.ts)
   * later replaces an attachment link's text with `name|size|mime`, whose
   * raw pipes would split the markdown table.
   */
  plainMedia: boolean;
  /** True while rendering a link's label: a link cannot hold another. */
  inLink?: boolean;
  /** Per-note HTML export: collects explicit `<a data-upnote-tag>` tags. */
  htmlTags?: string[];
  flags: ConvFlags;
}

export function normalizeText(s: string): string {
  return s.replace(/\u00a0/g, ' ');
}

/** Collapse an inline run onto one line. */
export function inlineOnly(text: string): string {
  return text.replace(/\s*\n+\s*/g, ' ').trim();
}

/**
 * Wrap an inline run in markers, expelling boundary whitespace OUTSIDE
 * them. UpNote keeps the space between two runs INSIDE the first run's tag
 * (`<i>velit est </i><u>sint...`) and markdown emphasis breaks on inner
 * boundary whitespace, so trimming and wrapping would glue the words.
 */
function wrapMark(inner: string, open: string, close: string): string {
  const [lead, core, trail] = splitMarkText(inner);
  return core ? `${lead}${open}${core}${close}${trail}` : inner;
}

/**
 * The basename of a media reference. Two shapes reach this: the backup
 * snapshot's HTML uses localhost content URLs
 * ("http://localhost:9425/files/x.png"), and the per-note HTML export
 * writes bare relative paths ("SCR-1.png") to the media zipped beside it.
 */
export function localFileBasename(href: string): string | null {
  let raw: string | null = null;
  const m = href.match(/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/(?:files|images)\/([^/?#]+)/i);
  if (m) {
    raw = m[1]!;
  } else if (
    href &&
    !/^[a-z][a-z0-9+.-]*:/i.test(href) &&
    !href.startsWith('/') &&
    !href.startsWith('#')
  ) {
    raw = href.split('#')[0]!.split('?')[0]!.split('/').pop() || null;
  }
  if (!raw) return null;
  try {
    return decodeURIComponent(raw).toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

/** Resolve an <img>/<a> reference to a blob token, or null. */
function tokenFor(ctx: ConvCtx, el: Element): string | null {
  const fileId = el.getAttribute('data-file-id');
  if (fileId) {
    const hit = ctx.fileIdTokens.get(fileId.toLowerCase());
    if (hit) return hit;
  }
  const href = el.getAttribute('href') ?? el.getAttribute('src') ?? '';
  return ctx.mediaToken(href) ?? null;
}

/** True when the reference points into the backup but the bytes are absent. */
function isLocalRef(el: Element): boolean {
  if (el.getAttribute('data-file-id')) return true;
  const href = el.getAttribute('href') ?? el.getAttribute('src') ?? '';
  return localFileBasename(href) !== null;
}

/**
 * Can this aligned block be emitted as an aligned HTML block? Only simple
 * inline content: markdown inside an HTML block is not parsed, so anything
 * that must become markdown (note-links, tags, images, math) or a bare URL
 * or email (linkify's `<...>` would eat it there) drops the alignment.
 */
function isSimpleAlignable(el: Element): boolean {
  if (BARE_LINKABLE_RE.test(el.textContent ?? '')) return false;
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const c = child as Element;
    const tag = c.tagName.toLowerCase();
    if (tag === 'br') continue;
    if (tag === 'img' || BLOCK_TAGS.has(tag)) return false;
    if (c.hasAttribute('data-upnote-formula')) return false;
    if (tag === 'a') {
      if (c.hasAttribute('data-note-id') || c.hasAttribute('data-upnote-tag') || isLocalRef(c)) {
        return false;
      }
    } else if (!['b', 'strong', 'i', 'em', 'u', 's', 'del', 'strike', 'code', 'span', 'sub', 'sup', 'mark'].includes(tag)) {
      return false;
    }
    if (!isSimpleAlignable(c)) return false;
  }
  return true;
}

/** Render simple inline content as sanitized HTML for an aligned block. */
function renderInlineHtml(node: Node, ctx: ConvCtx): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtml(normalizeText(node.textContent ?? ''));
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
      return `<code>${children()}</code>`;
    case 'sub':
      return `<sub>${children()}</sub>`;
    case 'sup':
      return `<sup>${children()}</sup>`;
    case 'mark':
      ctx.flags.highlights++;
      return `<mark>${children()}</mark>`;
    case 'a': {
      const href = el.getAttribute('href') ?? '';
      if (!/^(?:https?:|mailto:)/i.test(href)) return children();
      return `<a href="${escapeHtml(href)}">${children()}</a>`;
    }
    case 'span': {
      const color = shineColor(el);
      if (color) {
        ctx.flags.colors++;
        return `<span style="color: ${color}">${children()}</span>`;
      }
      const hl = shineHighlight(el);
      if (hl) {
        ctx.flags.highlights++;
        return hl.color
          ? `${markOpen(hl.color)}${children()}</mark>`
          : `<mark>${children()}</mark>`;
      }
      return children();
    }
    default:
      return children();
  }
}

function shineColor(el: Element): string | null {
  const m = (el.getAttribute('class') ?? '').match(/(?:^|\s)shine-text-([a-z]+)/i);
  if (!m) return null;
  const name = m[1]!.toLowerCase();
  return Object.hasOwn(SHINE_TEXT_COLOR, name) ? SHINE_TEXT_COLOR[name]! : null;
}

/**
 * UpNote names highlight colors in the class (`shine-highlight-yellow`), so
 * they map onto HIGHLIGHT_COLORS by name like SHINE_TEXT_COLOR does. Yellow
 * is our default and carries no stored color, so values are nullable and
 * lookups test membership, not truthiness.
 */
const SHINE_HIGHLIGHT_COLOR: Record<string, string | null> = Object.fromEntries(
  HIGHLIGHT_COLORS.map((c) => [c.name.toLowerCase(), c.value])
);

/**
 * The highlight a `shine-highlight*` class asks for, or null when the
 * element is not a highlight. `{ color: null }` is our DEFAULT color: the
 * unsuffixed class, or a color name we lack, which degrades to a plain
 * highlight rather than dropping the emphasis.
 */
function shineHighlight(el: Element): { color: string | null } | null {
  const cls = el.getAttribute('class') ?? '';
  const m = cls.match(/(?:^|\s)shine-highlight(?:-([a-z]+))?(?=\s|$)/i);
  if (!m) return null;
  const name = m[1]?.toLowerCase();
  return { color: (name && Object.hasOwn(SHINE_HIGHLIGHT_COLOR, name) && SHINE_HIGHLIGHT_COLOR[name]) || null };
}

/** The opening tag for a colored highlight; `==` has no color to carry. */
function markOpen(color: string): string {
  return `<mark style="background-color: ${color}">`;
}

/** Inline walker for the normal (markdown) path. */
function walkInline(node: Node, ctx: ConvCtx): string {
  if (node.nodeType === Node.TEXT_NODE) {
    // Pretty-printed HTML (UpNote's stock notes, web-clipper captures)
    // carries per-line indentation inside text nodes. Left in place, four
    // spaces after a newline become an indented code block once the run
    // is quoted or emitted, so the markdown shows literal `**` markers.
    const text = normalizeText(node.textContent ?? '').replace(/\n[ \t]+/g, '\n');
    // Typed text as markdown; outside a link, a bare URL or email becomes an autolink.
    if (ctx.inLink) return escapeMarkdownText(text);
    const linked = linkifyLiteralText(text, escapeMarkdownText);
    ctx.flags.bareLinks += linked.links;
    return linked.markdown;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  // Inline math. A formula alone in its block is handled by the block
  // walker before this runs, so anything reaching here is truly inline.
  const formula = el.getAttribute('data-upnote-formula');
  if (formula !== null) {
    const latex = sanitizeInlineLatex(formula);
    if (!latex) return '';
    ctx.flags.math++;
    return `$${latex}$`;
  }

  const children = () =>
    Array.from(el.childNodes).map((c) => walkInline(c, ctx)).join('');

  switch (tag) {
    case 'script':
    case 'style':
      return '';

    case 'br':
      return '\n';

    case 'b':
    case 'strong': {
      const inner = children();
      return inner.trim() ? wrapMark(inner, '**', '**') : inner;
    }
    case 'i':
    case 'em': {
      const inner = children();
      return inner.trim() ? wrapMark(inner, '*', '*') : inner;
    }
    case 'u': {
      const inner = children();
      if (!inner.trim()) return inner;
      ctx.flags.underline++;
      return wrapMark(inner, '<u>', '</u>');
    }
    case 's':
    case 'del':
    case 'strike': {
      const inner = children();
      return inner.trim() ? wrapMark(inner, '~~', '~~') : inner;
    }
    case 'sub': {
      const inner = children();
      return inner.trim() ? wrapMark(inner, '<sub>', '</sub>') : inner;
    }
    case 'sup': {
      const inner = children();
      return inner.trim() ? wrapMark(inner, '<sup>', '</sup>') : inner;
    }
    case 'code': {
      // Code shows its text as typed, so the text is not escaped.
      const inner = inlineOnly(normalizeText(el.textContent ?? ''));
      return inner ? markdownCodeSpan(inner) : '';
    }
    case 'mark': {
      const inner = children();
      if (!inner.trim()) return inner;
      ctx.flags.highlights++;
      return wrapMark(inner, '==', '==');
    }

    case 'span': {
      const color = shineColor(el);
      if (color) {
        const inner = children();
        if (!inner.trim()) return inner;
        ctx.flags.colors++;
        return wrapMark(inner, `<span style="color: ${color}">`, '</span>');
      }
      const hl = shineHighlight(el);
      if (hl) {
        const inner = children();
        if (!inner.trim()) return inner;
        ctx.flags.highlights++;
        return hl.color
          ? wrapMark(inner, markOpen(hl.color), '</mark>')
          : wrapMark(inner, '==', '==');
      }
      return children();
    }

    case 'a':
      return renderAnchor(el, ctx);

    case 'img':
      return renderImage(el, ctx);

    default:
      return children();
  }
}

function renderAnchor(el: Element, ctx: ConvCtx): string {
  const outer = ctx.inLink;
  ctx.inLink = true;
  const label = inlineOnly(
    Array.from(el.childNodes).map((c) => walkInline(c, ctx)).join('')
  );
  ctx.inLink = outer;
  // A tag, a note-link label and an attachment name are read as plain text.
  const text = inlineOnly(normalizeText(el.textContent ?? ''));
  // For an attachment's [label](target) the label must not carry brackets:
  // a "]" ends the link early AND breaks blobImport's rewrite regex, which
  // would leave the raw upnatt: token as dead text in the note.
  const fileLabel = escapeMarkdownText(text.replace(/[[\]]/g, ''));

  // Inline hashtag. The tag itself already arrived via tagLinks; the body
  // keeps the literal #text so the note reads the way it did in UpNote
  // (matching how the Obsidian importer leaves inline tags in place).
  const tagAttr = el.getAttribute('data-upnote-tag');
  if (tagAttr) {
    if (ctx.htmlTags) {
      const tag = normalizeTag(tagAttr).replace(/\/+$/, '');
      if (tag && !ctx.htmlTags.includes(tag)) ctx.htmlTags.push(tag);
    }
    return escapeMarkdownText(text || inlineOnly(tagAttr));
  }

  // Note link: resolve the target id to that note's real title.
  const noteId =
    el.getAttribute('data-note-id') ??
    (el.getAttribute('href') ?? '').match(/^upnote:\/\/[^?]*openNote\?noteId=([^&]+)/i)?.[1] ??
    null;
  if (noteId) {
    ctx.flags.noteLinks++;
    const title = noteLinkTarget(ctx.noteTitles.get(noteId) ?? '');
    const l = noteLinkTarget(text);
    if (!title) return l ? `[[${l}]]` : '';
    if (!l || l === title) return `[[${title}]]`;
    return `[[${title}|${l}]]`;
  }

  // Attachment shipped in the backup's files/ folder.
  const token = tokenFor(ctx, el);
  if (token) {
    // Inside a table cell the attachment flattens to its visible text
    // (see ConvCtx.plainMedia); the blob rewrite's pipes would split the
    // table otherwise.
    if (ctx.plainMedia) return label;
    return `[${fileLabel}](${token})`;
  }
  if (isLocalRef(el)) {
    // Referenced but not in the backup (UpNote had not downloaded it to
    // this device). A localhost link would be dead; keep the visible text.
    ctx.flags.missingFiles++;
    return label;
  }

  const href = el.getAttribute('href') ?? '';
  if (!href || isUnsafeUrl(href) || /^upnote:/i.test(href)) return label;
  const target = formatMarkdownLinkTarget(href);
  return target ? `[${label || escapeMarkdownText(href)}](${target})` : label;
}

function renderImage(el: Element, ctx: ConvCtx): string {
  const alt = escapeMarkdownText(inlineOnly(el.getAttribute('alt') ?? '').replace(/[[\]]/g, ''));
  // Images cannot live inside a markdown table cell; keep the alt text.
  if (ctx.plainMedia) return alt;
  const token = tokenFor(ctx, el);
  if (token) return `\n\n![${alt}](${token})\n\n`;
  if (isLocalRef(el)) {
    ctx.flags.missingFiles++;
    return '';
  }
  const src = el.getAttribute('src') ?? '';
  const target = /^https?:/i.test(src) ? formatMarkdownLinkTarget(src) : '';
  return target ? `\n\n![${alt}](${target})\n\n` : '';
}

/** True when the element contains block-level structure. */
function hasBlockChildren(el: Element): boolean {
  return Array.from(el.children).some((c) => {
    const tag = c.tagName.toLowerCase();
    return BLOCK_TAGS.has(tag) || /(?:^|\s)shine-(?:collapsible-section|table-wrapper)/.test(c.getAttribute('class') ?? '');
  });
}

function renderList(el: Element, ctx: ConvCtx, indent: string): string {
  const ordered = el.tagName.toLowerCase() === 'ol';
  const children = Array.from(el.children);
  const items = children.filter((c) => c.tagName.toLowerCase() === 'li');
  // UpNote marks checklists per item (data-checked on the <li>), not on
  // the list element.
  const isChecklist = items.some((li) => li.hasAttribute('data-checked'));
  if (isChecklist) ctx.flags.checklists++;

  const lines: string[] = [];
  let n = Number(el.getAttribute('start') ?? '1');
  if (!Number.isFinite(n) || n < 1) n = 1;
  // A nested list must indent past its parent item's MARKER, because
  // CommonMark measures nesting from the content column: two spaces sit
  // inside a "- " item but NOT inside a "1. " one, whose child list would
  // silently split into flat sibling lists.
  let prevMarkerWidth = 2;

  const pushNested = (list: Element) => {
    const block = renderList(list, ctx, indent + ' '.repeat(prevMarkerWidth)).replace(/\n+$/, '');
    if (block) lines.push(block);
  };

  for (const child of children) {
    const tag = child.tagName.toLowerCase();
    if (tag === 'ul' || tag === 'ol') {
      // UpNote serializes a nested list as a SIBLING of its parent <li>,
      // after it has closed - not inside it. It belongs to the item above;
      // skipping non-li children here silently dropped every nested list.
      pushNested(child);
      continue;
    }
    if (tag !== 'li') continue;
    const li = child;

    const marker = isChecklist
      ? li.getAttribute('data-checked') === 'true'
        ? '- [x] '
        : '- [ ] '
      : ordered
        ? `${n++}. `
        : '- ';
    prevMarkerWidth = marker.length;

    const nested: Element[] = [];
    let inline = '';
    for (const sub of Array.from(li.childNodes)) {
      const subTag =
        sub.nodeType === Node.ELEMENT_NODE
          ? (sub as Element).tagName.toLowerCase()
          : '';
      if (subTag === 'ul' || subTag === 'ol') {
        nested.push(sub as Element);
      } else {
        inline += walkInline(sub, ctx);
      }
    }

    let text = inlineOnly(inline);
    // An empty checklist line ("- [ ]" with nothing after it) parses as a
    // plain bullet showing literal "[ ]". The editor repairs that shape on
    // load (fixEmptyTaskItems), but only at line start, which a callout
    // body's "> " prefix defeats - so carry the same zero-width space the
    // repair would insert.
    if (isChecklist && !text) text = '​';
    else text = guardMarkdownLineStart(text);
    lines.push(indent + marker + text);
    for (const list of nested) pushNested(list);
  }
  return lines.length > 0 ? `${lines.join('\n')}\n\n` : '';
}

/**
 * UpNote has no header-cell semantics (every cell is a <td>); its header
 * row convention is every non-empty cell of the first row wrapped whole in
 * <b>. Promote that row to the real header, else it renders an empty first
 * row under a synthesized blank header.
 */
function isAllBoldRow(tr: Element): boolean {
  let sawText = false;
  for (const cell of Array.from(tr.children)) {
    if (!/^(td|th)$/i.test(cell.tagName)) continue;
    for (const node of Array.from(cell.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) {
        if ((node.textContent ?? '').trim()) return false;
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const tag = (node as Element).tagName.toLowerCase();
        if (tag !== 'b' && tag !== 'strong') return false;
        if ((node.textContent ?? '').trim()) sawText = true;
      }
    }
  }
  return sawText;
}

function renderTable(el: Element, ctx: ConvCtx): string {
  const rows = Array.from(el.querySelectorAll('tr'));
  if (rows.length === 0) return '';
  ctx.flags.tables++;

  const cellsOf = (tr: Element) => {
    const cells: string[] = [];
    for (const c of Array.from(tr.children)) {
      if (!/^(td|th)$/i.test(c.tagName)) continue;
      ctx.plainMedia = true;
      // A typed pipe is already escaped; one inside a link or note-link is not.
      const text = inlineOnly(walkInline(c, ctx)).replace(/(?<!\\)((?:\\\\)*)\|/g, '$1\\|').replace(/^$/, ' ');
      ctx.plainMedia = false;
      cells.push(text);
      // Markdown has no cell spans; empty placeholder cells keep the later
      // cells of a colspanned row in their original columns. rowspan is
      // not represented - those cells drift up, which is the inherent
      // degradation of flattening to a grid.
      let span = Number(c.getAttribute('colspan') ?? '1');
      if (!Number.isFinite(span)) span = 1;
      for (let s = 1; s < Math.min(span, 10); s++) cells.push(' ');
    }
    return cells;
  };

  const grid = rows.map(cellsOf).filter((r) => r.length > 0);
  if (grid.length === 0) return '';
  const width = Math.max(...grid.map((r) => r.length));
  const pad = (r: string[]) => {
    const copy = [...r];
    while (copy.length < width) copy.push(' ');
    return copy;
  };

  // A first row of all-bold cells is UpNote's header convention and
  // becomes the real header row. Otherwise a blank header is synthesized
  // (GFM requires one) so every row survives as data.
  const firstIsHeader = rows[0]!.querySelector('th') !== null || isAllBoldRow(rows[0]!);
  const header = firstIsHeader ? pad(grid[0]!) : Array.from({ length: width }, () => ' ');
  const bodyRows = (firstIsHeader ? grid.slice(1) : grid).map(pad);

  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${Array.from({ length: width }, () => '---').join(' | ')} |`,
    ...bodyRows.map((r) => `| ${r.join(' | ')} |`),
  ];
  return `\n${lines.join('\n')}\n\n`;
}

/** A collapsible section becomes a Fold callout, keeping its fold state. */
function renderCollapsible(el: Element, ctx: ConvCtx): string {
  ctx.flags.callouts++;
  const collapsed = /(?:^|\s)shine-section-collapsed(?:\s|$)/.test(el.getAttribute('class') ?? '');
  const titleEl = el.querySelector('.shine-section-title-inner');
  const contentEl = el.querySelector('.shine-section-content-inner');

  const title = titleEl ? inlineOnly(normalizeText(titleEl.textContent ?? '')) : '';
  const body = contentEl ? renderBlocks(contentEl, ctx).trim() : '';

  const head = `> [!fold]${collapsed ? '-' : '+'}${title ? ` ${escapeMarkdownText(title)}` : ''}`;
  if (!body) return `\n${head}\n\n`;
  const quoted = body
    .split('\n')
    .map((l) => (l.trim() ? `> ${l}` : '>'))
    .join('\n');
  return `\n${head}\n${quoted}\n\n`;
}

/** One block element to markdown. */
function renderBlock(el: Element, ctx: ConvCtx): string {
  const tag = el.tagName.toLowerCase();
  const cls = el.getAttribute('class') ?? '';
  const style = el.getAttribute('style') ?? '';

  if (/(?:^|\s)shine-collapsible-section(?:\s|$)/.test(cls)) {
    return renderCollapsible(el, ctx);
  }
  if (/(?:^|\s)shine-table-wrapper(?:\s|$)/.test(cls)) {
    return renderBlocks(el, ctx);
  }

  switch (tag) {
    case 'hr':
      return '\n---\n\n';

    case 'pre': {
      const code = normalizeText(el.textContent ?? '').replace(/\n+$/, '');
      if (!code.trim()) return '';
      ctx.flags.codeBlocks++;
      const lang =
        (`${cls} ${el.querySelector('code')?.getAttribute('class') ?? ''}`.match(
          /(?:^|\s)language-([A-Za-z0-9+#-]+)/
        )?.[1] ?? '').toLowerCase();
      const fenceLang = lang === 'plaintext' || lang === 'text' || lang === 'none' ? '' : lang;
      const fence = codeTicks(code);
      return `\n${fence}${fenceLang}\n${code}\n${fence}\n\n`;
    }

    case 'ul':
    case 'ol':
      return renderList(el, ctx, '');

    case 'blockquote': {
      const inner = hasBlockChildren(el)
        ? renderBlocks(el, ctx).trim()
        : guardMarkdownLineStart(walkInline(el, ctx).trim());
      if (!inner) return '';
      const quoted = inner
        .split('\n')
        .map((l) => (l.trim() ? `> ${l}` : '>'))
        .join('\n');
      return `\n${quoted}\n\n`;
    }

    case 'table':
      return renderTable(el, ctx);

    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const align = style.match(ALIGN_RE)?.[1]?.toLowerCase();
      if (align && isSimpleAlignable(el)) {
        const inner = inlineOnly(
          Array.from(el.childNodes).map((c) => renderInlineHtml(c, ctx)).join('')
        );
        if (!inner.replace(/<br>/g, '').trim()) return '';
        ctx.flags.aligned++;
        return `\n<${tag} style="text-align: ${align};">${inner}</${tag}>\n\n`;
      }
      if (align) ctx.flags.droppedStyling++;
      const text = inlineOnly(walkInline(el, ctx));
      if (!text) return '';
      return `\n${'#'.repeat(Number(tag[1]))} ${text}\n\n`;
    }

    case 'div':
    case 'p': {
      if (hasBlockChildren(el)) {
        return renderBlocks(el, ctx);
      }
      // A formula alone in its block reads as display math.
      const lone = el.childElementCount === 1 ? el.firstElementChild! : null;
      const loneFormula = lone?.getAttribute('data-upnote-formula');
      if (
        loneFormula &&
        loneFormula.trim() &&
        inlineOnly(normalizeText(el.textContent ?? '')) ===
          inlineOnly(normalizeText(lone!.textContent ?? ''))
      ) {
        ctx.flags.math++;
        return `\n$$${sanitizeBlockLatex(loneFormula)}$$\n\n`;
      }
      const align = style.match(ALIGN_RE)?.[1]?.toLowerCase();
      if (align && isSimpleAlignable(el)) {
        const inner = inlineOnly(
          Array.from(el.childNodes).map((c) => renderInlineHtml(c, ctx)).join('')
        );
        if (!inner.replace(/<br>/g, '').trim()) return '';
        ctx.flags.aligned++;
        return `\n<p style="text-align: ${align};">${inner}</p>\n\n`;
      }
      if (align) ctx.flags.droppedStyling++;
      // Inline content only, so block syntax at its start was typed.
      const inner = walkInline(el, ctx).trim();
      if (!inner) return '\n';
      return `${guardMarkdownLineStart(inner)}\n\n`;
    }

    default:
      return `${walkInline(el, ctx).trim()}\n\n`;
  }
}

/**
 * Walk a container's children, accumulating loose inline runs (UpNote's
 * body can open with a bare text node) into paragraphs between blocks.
 */
function renderBlocks(container: Element, ctx: ConvCtx): string {
  const parts: string[] = [];
  let inlineRun = '';

  const flush = () => {
    const text = inlineRun.trim();
    inlineRun = '';
    if (text) parts.push(`${guardMarkdownLineStart(text)}\n\n`);
  };

  for (const node of Array.from(container.childNodes)) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      const tag = el.tagName.toLowerCase();
      const cls = el.getAttribute('class') ?? '';
      if (
        BLOCK_TAGS.has(tag) ||
        /(?:^|\s)shine-(?:collapsible-section|table-wrapper)/.test(cls)
      ) {
        flush();
        parts.push(renderBlock(el, ctx));
        continue;
      }
    }
    inlineRun += walkInline(node, ctx);
  }
  flush();

  return parts.join('');
}

export function htmlToMarkdown(html: string, title: string, ctx: ConvCtx): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const body = doc.body;
  if (!body) return '';

  stripLeadingTitle(body, title);

  // Trailing spaces and blank lines are significant inside code examples.
  return mapOutsideFences(renderBlocks(body, ctx), (prose) => prose
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')).trim();
}

/**
 * UpNote has no separate title field in the editor - the first line of a
 * note IS its title, and the snapshot repeats it at the top of the HTML
 * (as a bare text run, a <div>, or a heading). Remove that first line so
 * the note does not open with its own name; it lives in our title field.
 */
function stripLeadingTitle(body: Element, title: string): void {
  const want = inlineOnly(normalizeText(title));
  if (!want) return;

  // Leading run of inline nodes (bare text, spans, marks) up to the first
  // block element.
  const leading: Node[] = [];
  let firstBlock: Element | null = null;
  for (const node of Array.from(body.childNodes)) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = (node as Element).tagName.toLowerCase();
      if (BLOCK_TAGS.has(tag) || /(?:^|\s)shine-/.test((node as Element).getAttribute('class') ?? '')) {
        firstBlock = node as Element;
        break;
      }
    }
    leading.push(node);
  }

  const leadingText = inlineOnly(
    normalizeText(leading.map((n) => n.textContent ?? '').join(''))
  );
  if (leadingText && leadingText === want) {
    for (const n of leading) body.removeChild(n);
    return;
  }
  if (leadingText) return; // Real content before any block: not a title line.

  if (
    firstBlock &&
    !hasBlockChildren(firstBlock) &&
    inlineOnly(normalizeText(firstBlock.textContent ?? '')) === want
  ) {
    firstBlock.remove();
  }
}
