import { sanitizeColor, sanitizeFontFamily, sanitizeFontSize, stripUrlControls } from '../markdownRender/safeValues';
import { codeTicks, escapePipeCell, isUnsafeUrl } from './importHelpers';
import { mediaTooLarge, type ImportBudget } from './zipEntry';
import { utf8ByteLength } from '../vaultStorage';
import { noteLinkTarget } from '../noteLinks';
import { linkifyLiteralText } from './linkify';
import type { ImportBlob } from './types';
import { escapeMarkdownText, guardMarkdownLineStart } from '../markdownEscape';
import { escapeHtml } from '../escapeHtml';

/**
 * Standard Notes "Super" note -> the markdown our editor stores. An snfile
 * becomes a marker line: a backup holds the file's key, never its bytes.
 * Lexical node types and fields are what Standard Notes' `exportJSON`
 * writes.
 */

type LexNode = {
  type?: string;
  children?: LexNode[];
  text?: string;
  format?: number | string;
  style?: string;
  tag?: string;
  listType?: string;
  start?: number;
  checked?: boolean;
  language?: string | null;
  url?: string;
  open?: boolean;
  headerState?: number;
  src?: string;
  alt?: string;
  mimeType?: string;
  fileName?: string;
  fileUuid?: string;
  itemUuid?: string;
  videoID?: string;
  id?: string;
};

/** Another item in the same backup, as a Super note can point at it. */
export type SnLinkedItem =
  | { kind: 'note'; title: string }
  | { kind: 'tag'; title: string }
  | { kind: 'file'; name: string };

export interface SuperContext {
  mediaBudget: ImportBudget;
  items: Map<string, SnLinkedItem>;
  /** Shared across the whole import, so every blob key is unique. */
  blobs: Map<string, ImportBlob>;
}

export interface SuperResult {
  tooLarge: number;
  markdown: string;
  hashtags: string[];
  /** Uploaded files the note embedded, which the backup cannot carry. */
  missingFiles: number;
  /** Bare URLs and emails in the typed text that became autolinks. */
  links: number;
}

export function linkTarget(url: string): string {
  return url.trim().replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\|/g, '%7C')
    // Markdown refuses a control character or an angle bracket in a link
    // destination, and the rest of the line would then read as markdown.
    // eslint-disable-next-line no-control-regex -- percent-encode ASCII control characters in URL
    .replace(/[\x00-\x1f\x7f<>]/g, (c) => encodeURIComponent(c));
}

// Lexical's text format bitmask.
const BOLD = 1;
const ITALIC = 2;
const STRIKE = 4;
const UNDERLINE = 8;
const CODE = 16;
const SUBSCRIPT = 32;
const SUPERSCRIPT = 64;
const HIGHLIGHT = 128;

const ALIGNED = new Set(['center', 'right', 'justify']);

function parseState(text: string): LexNode | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const root = (JSON.parse(trimmed) as { root?: LexNode })?.root;
    return root?.type === 'root' && Array.isArray(root.children) ? root : null;
  } catch {
    return null;
  }
}

/** Emphasis markers must sit inside a run's boundary whitespace. */
export function splitMarkText(raw: string): [string, string, string] {
  const rest = raw.trimStart();
  const core = rest.trimEnd();
  return [raw.slice(0, raw.length - rest.length), core, rest.slice(core.length)];
}

/** Code the user typed as one inline code span, its fence longer than any backtick run inside. */
export function markdownCodeSpan(raw: string): string {
  const fence = codeTicks(raw, 1);
  const pad = raw.startsWith('`') || raw.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${raw}${pad}${fence}`;
}

/** Returns null when the text is not a Super state; the caller keeps it verbatim. */
export function superToMarkdown(text: string, ctx: SuperContext): SuperResult | null {
  const root = parseState(text);
  // Validate before walking any branch, so the plain-text fallback never leaves partial blobs.
  function withinDepth(node: LexNode, depth: number): boolean {
    return depth <= 64 && kids(node).every((child) => withinDepth(child, depth + 1));
  }
  if (!root || !withinDepth(root, 0)) return null;
  let tooLarge = 0;

  const hashtags: string[] = [];
  let missingFiles = 0;
  let links = 0;
  // Inside a link's label a bare URL is only text: a link cannot hold another.
  let linkDepth = 0;

  /** Typed text as markdown; outside a link, a bare URL or email becomes an autolink. */
  function literal(s: string): string {
    if (linkDepth > 0) return escapeMarkdownText(s);
    const res = linkifyLiteralText(s, escapeMarkdownText, autolink);
    links += res.links;
    return res.markdown;
  }

  // Inside a table, a list or quote in a cell included: the row splits on `|`
  // before links are read, even inside an autolink, so there it is escaped.
  let cellDepth = 0;
  function autolink(url: string): string {
    return `<${cellDepth > 0 ? url.replace(/\|/g, '\\|') : url}>`;
  }

  function kids(node: LexNode): LexNode[] {
    return Array.isArray(node.children) ? node.children : [];
  }

  function addBlob(src: string, mimeType: string | undefined, fileName: string | undefined): string | null {
    const m = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/s.exec(src);
    if (!m) return null;
    let data: Uint8Array;
    try {
      if (m[2]!.includes(';base64')) {
        const encoded = m[3]!.replace(/\s/g, '');
        const bytes = Math.floor(encoded.replace(/={1,2}$/, '').length * 3 / 4);
        if (mediaTooLarge(bytes)) { tooLarge++; return null; }
        const bin = atob(encoded);
        data = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
      } else {
        const text = decodeURIComponent(m[3]!);
        if (mediaTooLarge(utf8ByteLength(text))) { tooLarge++; return null; }
        data = new TextEncoder().encode(text);
      }
    } catch {
      return null;
    }
    ctx.mediaBudget.spend(data.byteLength);
    const key = `snatt:${String(ctx.blobs.size + 1).padStart(6, '0')}`;
    const mime = mimeType || m[1] || 'application/octet-stream';
    ctx.blobs.set(key, { data, mime, name: fileName || 'attachment' });
    return key;
  }

  /* ---------------- inline ---------------- */

  /** The inline CSS our editor keeps, split into its text-style and highlight halves. */
  function styleParts(style: string | undefined): { span: string; mark: string } {
    const span: string[] = [];
    let mark = '';
    for (const decl of (style ?? '').split(';')) {
      const i = decl.indexOf(':');
      if (i < 0) continue;
      const prop = decl.slice(0, i).trim().toLowerCase();
      const raw = decl.slice(i + 1).replace(/[\r\n]+/g, ' ').trim();
      const value = prop === 'font-size' ? sanitizeFontSize(raw) ?? (/^\d+(?:\.\d+)?pt$/i.test(raw) ? raw : null)
        : prop === 'font-family' ? sanitizeFontFamily(raw)
        : prop === 'color' || prop === 'background-color' ? sanitizeColor(raw) ?? (/^[a-z]+$/i.test(raw) ? raw : null)
          : null;
      if (!value) continue;
      if (prop === 'background-color') mark = value;
      else span.push(`${prop}: ${escapeHtml(value)}`);
    }
    return { span: span.join('; '), mark };
  }

  function bubble(uuid: string | undefined): string {
    const item = uuid ? ctx.items.get(uuid) : undefined;
    if (!item) return '';
    if (item.kind === 'tag') return `#${item.title.replace(/\s+/g, '-')}`;
    if (item.kind === 'file') return escapeMarkdownText(item.name);
    const target = noteLinkTarget(item.title);
    return target ? `[[${target}]]` : '';
  }

  function textMd(node: LexNode): string {
    const raw = node.text ?? '';
    if (!raw) return '';
    const format = typeof node.format === 'number' ? node.format : 0;
    if (format & CODE) {
      const span = markdownCodeSpan(raw);
      return cellDepth > 0 ? escapePipeCell(span) : span;
    }
    const [lead, core, trail] = splitMarkText(raw);
    if (!core) return raw;
    let out = literal(core);
    if (format & SUBSCRIPT) out = `<sub>${out}</sub>`;
    if (format & SUPERSCRIPT) out = `<sup>${out}</sup>`;
    if (format & UNDERLINE) out = `<u>${out}</u>`;
    const { span, mark } = styleParts(node.style);
    if (mark) out = `<mark style="background-color: ${mark}">${out}</mark>`;
    else if (format & HIGHLIGHT) out = `==${out}==`;
    if (format & STRIKE) out = `~~${out}~~`;
    if (format & ITALIC) out = `*${out}*`;
    if (format & BOLD) out = `**${out}**`;
    if (span) out = `<span style="${span}">${out}</span>`;
    return lead + out + trail;
  }

  function textHtml(node: LexNode): string {
    const format = typeof node.format === 'number' ? node.format : 0;
    let out = escapeHtml(node.text ?? '');
    if (!out) return '';
    if (format & CODE) out = `<code>${out}</code>`;
    if (format & SUBSCRIPT) out = `<sub>${out}</sub>`;
    if (format & SUPERSCRIPT) out = `<sup>${out}</sup>`;
    if (format & UNDERLINE) out = `<u>${out}</u>`;
    const { span, mark } = styleParts(node.style);
    if (mark) out = `<mark style="background-color: ${mark}">${out}</mark>`;
    else if (format & HIGHLIGHT) out = `<mark>${out}</mark>`;
    if (format & STRIKE) out = `<s>${out}</s>`;
    if (format & ITALIC) out = `<em>${out}</em>`;
    if (format & BOLD) out = `<strong>${out}</strong>`;
    if (span) out = `<span style="${span}">${out}</span>`;
    return out;
  }

  /**
   * `html` renders for an aligned block, which our editor stores as HTML.
   * `cell` renders for a table cell, where a line break has to be `<br>`.
   */
  function inline(nodes: LexNode[], mode: 'md' | 'html' | 'cell'): string {
    let out = '';
    for (const n of nodes) {
      switch (n.type) {
        case 'text':
        case 'code-highlight':
          out += mode === 'html' ? textHtml(n) : textMd(n);
          break;
        case 'hashtag': {
          const t = (n.text ?? '').replace(/[\r\n]+/g, ' ');
          const tag = t.replace(/^#/, '');
          if (tag) hashtags.push(tag);
          out += mode === 'html' ? escapeHtml(t) : escapeMarkdownText(t);
          break;
        }
        case 'linebreak':
          out += mode === 'md' ? '\\\n' : '<br>';
          break;
        case 'tab':
          out += ' ';
          break;
        case 'link':
        case 'autolink': {
          const url = n.url ?? '';
          linkDepth++;
          const label = inline(kids(n), mode);
          linkDepth--;
          if (!url || isUnsafeUrl(url)) out += label;
          else if (mode === 'html') out += `<a href="${escapeHtml(url)}">${label}</a>`;
          // eslint-disable-next-line no-control-regex -- reject ASCII control characters in autolink URL
          else if (label === escapeMarkdownText(url) && !/[\s<>\x00-\x1f\x7f]/.test(url)) out += autolink(url);
          else out += `[${label || escapeMarkdownText(url)}](${linkTarget(url)})`;
          break;
        }
        case 'snbubble':
          out += bubble(n.itemUuid);
          break;
        case 'unencrypted-image':
        case 'inline-file':
        case 'snfile':
        case 'youtube':
        case 'tweet':
          out += embed(n);
          break;
        default:
          out += inline(kids(n), mode);
      }
    }
    return out;
  }

  /* ---------------- blocks ---------------- */

  function aligned(node: LexNode): string | null {
    return typeof node.format === 'string' && ALIGNED.has(node.format) ? node.format : null;
  }

  function embed(n: LexNode): string {
    switch (n.type) {
      case 'unencrypted-image':
        return n.src && !isUnsafeUrl(n.src) && !/^pn:/i.test(stripUrlControls(n.src).trim())
          ? `![${escapeMarkdownText((n.alt ?? '').replace(/[\r\n]+/g, ' ').replace(/[[\]]/g, ''))}](${linkTarget(n.src)})` : '';
      case 'inline-file': {
        const name = (n.fileName ?? '').replace(/[[\]]/g, '');
        const key = n.src ? addBlob(n.src, n.mimeType, n.fileName) : null;
        if (!key) return escapeMarkdownText(name);
        return (n.mimeType ?? '').startsWith('image/') ? `![${name}](${key})` : `[${name || 'attachment'}](${key})`;
      }
      case 'snfile': {
        missingFiles++;
        const item = n.fileUuid ? ctx.items.get(n.fileUuid) : undefined;
        const name = item?.kind === 'file' ? item.name : 'file';
        return `\`[attachment: ${name.replace(/`/g, "'")} - not in the Standard Notes backup]\``;
      }
      case 'youtube':
        return n.videoID ? `[YouTube video](https://www.youtube.com/watch?v=${encodeURIComponent(n.videoID)})` : '';
      case 'tweet':
        return n.id ? `[Post on X](https://x.com/i/status/${encodeURIComponent(n.id)})` : '';
      default:
        return '';
    }
  }

  function list(node: LexNode, indent: string): string[] {
    const lines: string[] = [];
    const type = node.listType ?? 'bullet';
    let number = typeof node.start === 'number' ? node.start : 1;
    let childIndent = indent + '  ';
    for (const item of kids(node)) {
      const own = kids(item).filter((c) => c.type !== 'list');
      const nested = kids(item).filter((c) => c.type === 'list');
      if (own.length > 0 || nested.length === 0) {
        const marker =
          type === 'number' ? `${number++}. ` : type === 'check' ? `- [${item.checked ? 'x' : ' '}] ` : '- ';
        childIndent = indent + ' '.repeat(type === 'number' ? marker.length : 2);
        const text = inline(own, 'md').replace(/\n/g, `\n${childIndent}`);
        lines.push(`${indent}${marker}${text}`.trimEnd());
      }
      for (const sub of nested) for (const line of list(sub, childIndent)) lines.push(line);
    }
    return lines;
  }

  function table(node: LexNode): string {
    cellDepth++;
    const rows = kids(node).map((row) =>
      kids(row).map((cell) =>
        kids(cell)
          .map((c) => (c.type === 'paragraph' || c.type === 'heading' ? inline(kids(c), 'cell') : blocks([c]).replace(/\n+/g, '<br>')))
          .filter(Boolean)
          .join('<br>')
          .replace(/\n/g, '<br>')
          .trim(),
      ),
    );
    cellDepth--;
    if (rows.length === 0) return '';
    const width = rows.reduce((max, row) => Math.max(max, row.length), 1);
    const line = (cells: string[]) =>
      `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
    return [line(rows[0]!), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n');
  }

  function code(node: LexNode): string {
    const body = kids(node)
      .map((c) => (c.type === 'linebreak' ? '\n' : c.type === 'tab' ? '\t' : c.text ?? ''))
      .join('');
    const fence = codeTicks(body);
    const label = typeof node.language === 'string' ? node.language.trim() : '';
    const lang = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}+#_./() -]*$/u.test(label) ? label : '';
    return `${fence}${lang}\n${body}\n${fence}`;
  }

  function block(node: LexNode): string {
    switch (node.type) {
      case 'paragraph': {
        const align = aligned(node);
        if (align) {
          const html = inline(kids(node), 'html');
          return html ? `<p style="text-align: ${align}">${html}</p>` : '&nbsp;';
        }
        const text = inline(kids(node), 'md');
        return text.trim() ? guardMarkdownLineStart(text) : '&nbsp;';
      }
      case 'heading': {
        const level = Math.min(6, Math.max(1, Number((node.tag ?? 'h1').slice(1)) || 1));
        const align = aligned(node);
        if (align) return `<h${level} style="text-align: ${align}">${inline(kids(node), 'html')}</h${level}>`;
        return `${'#'.repeat(level)} ${inline(kids(node), 'md')}`;
      }
      case 'quote':
        return inline(kids(node), 'md')
          .split('\n')
          .map((l) => `> ${l}`.trimEnd())
          .join('\n');
      case 'list':
        return list(node, '').join('\n');
      case 'code':
        return code(node);
      case 'horizontalrule':
        return '---';
      case 'table':
        return table(node);
      case 'collapsible-container': {
        const title = kids(node).find((c) => c.type === 'collapsible-title');
        const content = kids(node).find((c) => c.type === 'collapsible-content');
        const titleText = title ? inline(kids(title), 'md').replace(/\s*\\\n\s*/g, ' ') : '';
        const body = content ? blocks(kids(content)) : '';
        const lines = [`> [!fold]${node.open === false ? '-' : '+'} ${titleText}`.trimEnd()];
        if (body) for (const line of body.split('\n')) lines.push(line ? `> ${line}` : '>');
        return lines.join('\n');
      }
      case 'unencrypted-image':
      case 'inline-file':
      case 'snfile':
      case 'youtube':
      case 'tweet':
        return embed(node);
      default: {
        // A node type this converter does not know: keep whatever text it holds.
        const children = kids(node);
        if (children.length === 0) return node.text ? literal(node.text) : '';
        const blockish = children.some((c) => Array.isArray(c.children) && c.type !== 'link' && c.type !== 'autolink');
        return blockish ? blocks(children) : inline(children, 'md');
      }
    }
  }

  function blocks(nodes: LexNode[]): string {
    const out = nodes.map(block).filter((b) => b !== '');
    while (out.length > 0 && out[out.length - 1] === '&nbsp;') out.pop();
    while (out.length > 0 && out[0] === '&nbsp;') out.shift();
    return out.join('\n\n');
  }

  return { markdown: blocks(kids(root)), hashtags, missingFiles, links, tooLarge };
}
