import { isUnsafeUrl } from './importHelpers';
import JSZip from 'jszip';
import { TableBudget } from './tableBudget';
import { INLINE_TAG_RE } from '../inlineTags';
import { linkifyLiteralText } from './linkify';
import { noteLinkTarget } from '../noteLinks';
import { FileKeys } from './fileRefs';
import { escapeMarkdownText, guardMarkdownLineStart } from '../markdownEscape';
import { linkTarget, markdownCodeSpan, splitMarkText } from './standardNotesSuper';
import { nearestHighlight, nearestTextColor } from './paletteColor';
import { toLocalIso } from '../notesViewUtils';
import { escapeHtml } from '../escapeHtml';

/** A SiYuan block id: the creation time, then seven random characters. */
const ID_RE = /^\d{14}-[0-9a-z]{7}$/;
export const SY_PATH_RE = /^(?:\d{14}-[0-9a-z]{7}\/)*\d{14}-[0-9a-z]{7}\.sy$/;
/** Recursion bound for a stranger's node tree. */
export const MAX_DEPTH = 64;
const ALIGNED = new Set(['center', 'right', 'justify']);

export type Props = Record<string, unknown>;

export interface SyNode {
  ID?: unknown;
  Type?: unknown;
  Data?: unknown;
  Properties?: unknown;
  Children?: unknown;
  HeadingLevel?: unknown;
  ListData?: unknown;
  TaskListItemChecked?: unknown;
  IsFencedCodeBlock?: unknown;
  CodeBlockInfo?: unknown;
  TableAligns?: unknown;
  TableCellAlign?: unknown;
  TextMarkType?: unknown;
  TextMarkTextContent?: unknown;
  TextMarkAHref?: unknown;
  TextMarkATitle?: unknown;
  TextMarkBlockRefID?: unknown;
  TextMarkInlineMathContent?: unknown;
  TextMarkInlineMemoContent?: unknown;
  TextMarkFileAnnotationRefID?: unknown;
  CalloutType?: unknown;
  CalloutTitle?: unknown;
  TabItemTitle?: unknown;
  AttributeViewID?: unknown;
}

export const str = (v: unknown): string => (typeof v === 'string' ? v : '');
export const typeOf = (n: SyNode): string => str(n.Type);
export const kids = (n: SyNode): SyNode[] =>
  Array.isArray(n.Children) ? (n.Children as unknown[]).filter((c): c is SyNode => !!c && typeof c === 'object') : [];
export const props = (n: SyNode): Props =>
  n.Properties && typeof n.Properties === 'object' && !Array.isArray(n.Properties) ? (n.Properties as Props) : {};
export const prop = (n: SyNode, key: string): string => {
  const p = props(n);
  return Object.hasOwn(p, key) ? str(p[key]) : '';
};

export function startsWithSenc(data: Uint8Array): boolean {
  return data.length >= 4 && data[0] === 0x53 && data[1] === 0x45 && data[2] === 0x4e && data[3] === 0x43;
}

/** Lute stores TextMark content HTML-escaped. */
export function unescapeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function base64Text(b64: string): string {
  try {
    const bin = atob(b64.replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

/** `YYYYMMDDHHmmss` at the start of a string, as local time; null when impossible. */
export function stampDate(raw: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(raw);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const date = new Date(y, mo - 1, d, h, mi, s);
  if (
    date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d ||
    date.getHours() !== h || date.getMinutes() !== mi || date.getSeconds() !== s
  ) return null;
  if (y < 1900 || date.getTime() > Date.now() + 86_400_000) return null;
  return date.toISOString();
}

/**
 * The `assets/...` path a destination names, normalized, or null when it is
 * not a workspace asset. `..`, absolute and backslash paths never become a key.
 */
export function assetPath(dest: string): string | null {
  let p = dest.trim().replace(/\\/g, '/').replace(/[?#].*$/, '');
  try {
    p = decodeURIComponent(p);
  } catch {
    /* keep the raw spelling */
  }
  p = p.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
  if (!p.startsWith('assets/')) return null;
  const segs = p.split('/');
  if (segs.some((s) => s === '..' || s === '.' || s === '')) return null;
  return p;
}

/** SiYuan appends `-<id>` to every uploaded file name; the file keeps its own name. */
export function assetDisplayName(path: string): string {
  const base = path.split('/').pop() ?? path;
  return base.replace(/-\d{14}-[0-9a-z]{7}(?=\.[^.]+$|$)/, '');
}

/* ------------------------------------------------------------------ */
/* Workspace model                                                     */
/* ------------------------------------------------------------------ */

export interface SyDoc {
  id: string;
  parentId: string | null;
  root: SyNode;
  title: string;
  box: SyBox;
}

export interface SyBox {
  name: string | null;
  sortMode: number;
  sort: Map<string, number>;
  docs: SyDoc[];
}

export interface BlockInfo {
  docId: string;
  heading?: string;
}

export interface Flags {
  embeds: number;
  queries: number;
  tabs: number;
  mindmaps: number;
  databases: number;
  avFailed: number;
  flashcards: number;
  memos: number;
  droppedColors: number;
  droppedAlign: number;
  missingAssets: number;
  unknownRefs: number;
  noteLinks: number;
  tooDeep: number;
}

/** Plain text of an inline run, for heading anchors. */
export function plainText(nodes: SyNode[], depth: number): string {
  if (depth > MAX_DEPTH) return '';
  let out = '';
  for (const n of nodes) {
    const t = typeOf(n);
    if (t === 'NodeText') out += str(n.Data);
    else if (t === 'NodeTextMark') out += unescapeEntities(str(n.TextMarkTextContent) || str(n.TextMarkInlineMathContent));
    else if (t === 'NodeKramdownSpanIAL') continue;
    else out += plainText(kids(n), depth + 1);
  }
  return out.replace(/​/g, '').replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------ */
/* .sy tree -> markdown                                                */
/* ------------------------------------------------------------------ */

export interface RenderEnv {
  docs: Map<string, SyDoc>;
  blocks: Map<string, BlockInfo>;
  assets: Map<string, JSZip.JSZipObject>;
  avs: Map<string, unknown>;
  /** The fixed-width key of each asset a note shows (fileRefs.ts). */
  assetKeys: FileKeys;
  flags: Flags;
}

interface DocResult {
  markdown: string;
  tags: string[];
  links: number;
}

export function colorRun(inner: string, style: string, html: boolean, flags: Pick<Flags, 'droppedColors'>): string {
  const colorCss = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style)?.[1]?.trim();
  const bgCss = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i.exec(style)?.[1]?.trim();
  const color = colorCss ? nearestTextColor(colorCss) : null;
  const highlight = bgCss ? nearestHighlight(bgCss) : null;
  if ((colorCss && !color) || (bgCss && !highlight)) flags.droppedColors++;
  let out = inner;
  if (highlight) {
    out = highlight.value
      ? `<mark style="background-color: ${highlight.value}">${out}</mark>`
      : html ? `<mark>${out}</mark>` : `==${out}==`;
  }
  if (color) out = `<span style="color: ${color}">${out}</span>`;
  return out;
}

export function renderDoc(doc: SyDoc, env: RenderEnv): DocResult {
  const { flags } = env;
  const tags: string[] = [];
  let links = 0;
  let linkDepth = 0;
  let cellDepth = 0;

  function autolink(url: string): string {
    return `<${cellDepth > 0 ? url.replace(/\|/g, '\\|') : url}>`;
  }

  function literal(s: string): string {
    if (!s) return '';
    if (linkDepth > 0) return escapeMarkdownText(s);
    const res = linkifyLiteralText(s, escapeMarkdownText, autolink);
    links += res.links;
    return res.markdown;
  }

  function assetLink(label: string, dest: string, image: boolean): string | null {
    const path = assetPath(dest);
    if (!path) return null;
    const name = assetDisplayName(path);
    if (!env.assets.has(path)) {
      flags.missingAssets++;
      return `\`[${image ? 'image' : 'file'}: ${name.replace(/`/g, "'")} - not in the SiYuan export]\``;
    }
    const text = (label || name).replace(/[[\]]/g, '');
    return `${image ? '!' : ''}[${escapeMarkdownText(text)}](${env.assetKeys.keyOf(path)})`;
  }

  /** A block-ref as a note-link, or plain anchor text when the target is not in the export. */
  function blockRef(id: string, anchor: string): string {
    const label = anchor.replace(/[[\]]/g, '').trim();
    const info = env.blocks.get(id);
    const target = info ? env.docs.get(info.docId) : undefined;
    if (!info || !target) {
      flags.unknownRefs++;
      return escapeMarkdownText(anchor.trim());
    }
    const heading = info.heading ? noteLinkTarget(info.heading) : '';
    let link: string;
    if (target.id === doc.id) {
      // A ref inside its own document: a heading is a same-note link, anything else plain text.
      if (!heading) return escapeMarkdownText(anchor.trim());
      link = `#${heading}`;
    } else {
      const title = noteLinkTarget(target.title);
      if (!title) return escapeMarkdownText(label);
      link = title + (heading && info.docId !== id ? `#${heading}` : '');
    }
    flags.noteLinks++;
    // In a table cell the bar would split the row, so the link keeps its target only.
    if (!label || label === link || cellDepth > 0) return `[[${link}]]`;
    return `[[${link}|${label}]]`;
  }

  type Mode = 'md' | 'html' | 'cell';

  function textMark(n: SyNode, mode: Mode): string {
    const types = new Set(str(n.TextMarkType).split(/\s+/).filter(Boolean));
    const raw = unescapeEntities(str(n.TextMarkTextContent));
    const html = mode === 'html';

    if (types.has('inline-math')) {
      const latex = unescapeEntities(str(n.TextMarkInlineMathContent)).trim();
      return latex ? `$${latex}$` : '';
    }

    let core: string;
    let lead = '';
    let trail = '';
    if (types.has('code')) {
      const code = html ? `<code>${escapeHtml(raw)}</code>` : markdownCodeSpan(raw);
      core = mode === 'cell' ? code.replace(/\|/g, '\\|') : code;
    } else {
      let text: string;
      [lead, text, trail] = splitMarkText(raw);
      if (!text) return raw;
      if (types.has('block-ref')) {
        core = blockRef(str(n.TextMarkBlockRefID), text);
      } else if (types.has('tag')) {
        tags.push(text);
        core = html ? escapeHtml(`#${text}`) : INLINE_TAG_RE.test(text) ? `#${text}` : escapeMarkdownText(text);
      } else if (types.has('a')) {
        const href = unescapeEntities(str(n.TextMarkAHref)).trim();
        const title = unescapeEntities(str(n.TextMarkATitle)).trim();
        linkDepth++;
        const label = html ? escapeHtml(text) : escapeMarkdownText(text);
        linkDepth--;
        const asset = href && !isUnsafeUrl(href) ? assetLink(text, href, false) : null;
        if (asset) core = asset;
        else if (!href || isUnsafeUrl(href)) core = label;
        else if (html) core = `<a href="${escapeHtml(href)}">${label}</a>`;
        // eslint-disable-next-line no-control-regex -- reject ASCII control characters in autolink href
        else if (text === href && !title && !/[\s<>\x00-\x1f\x7f]/.test(href)) {
          links++;
          core = autolink(href);
        } else core = `[${label}](${linkTarget(href)}${title ? ` "${title.replace(/[\\"]/g, '\\$&')}"` : ''})`;
      } else if (types.has('file-annotation-ref')) {
        const file = str(n.TextMarkFileAnnotationRefID).replace(/\/[^/]*$/, '');
        core = (env.assets.has(assetPath(file) ?? '') ? assetLink(text, file, false) : null) ?? escapeMarkdownText(text);
      } else {
        core = html ? escapeHtml(text) : linkDepth > 0 ? escapeMarkdownText(text) : literal(text);
      }
      if (types.has('inline-memo')) {
        const memo = unescapeEntities(str(n.TextMarkInlineMemoContent)).trim();
        if (memo) {
          flags.memos++;
          core += ` (${html ? escapeHtml(memo) : escapeMarkdownText(memo)})`;
        }
      }
    }

    if (types.has('sub')) core = `<sub>${core}</sub>`;
    if (types.has('sup')) core = `<sup>${core}</sup>`;
    if (types.has('u')) core = `<u>${core}</u>`;
    if (types.has('kbd')) core = `<kbd>${core}</kbd>`;
    if (types.has('mark')) core = html ? `<mark>${core}</mark>` : `==${core}==`;
    if (types.has('s')) core = html ? `<s>${core}</s>` : `~~${core}~~`;
    if (types.has('em')) core = html ? `<em>${core}</em>` : `*${core}*`;
    if (types.has('strong')) core = html ? `<strong>${core}</strong>` : `**${core}**`;
    const style = prop(n, 'style');
    if (style) core = colorRun(core, style, html, flags);
    return lead + core + trail;
  }

  function image(n: SyNode): string {
    const children = kids(n);
    const alt = str(children.find((c) => typeOf(c) === 'NodeLinkText')?.Data);
    const dest = str(children.find((c) => typeOf(c) === 'NodeLinkDest')?.Data);
    if (!dest || isUnsafeUrl(dest)) return '';
    const asset = assetLink(alt, dest, true);
    if (asset) return asset;
    return `![${escapeMarkdownText(alt.replace(/[[\]]/g, ''))}](${linkTarget(dest)})`;
  }

  function inline(nodes: SyNode[], mode: Mode, depth: number): string {
    if (depth > MAX_DEPTH) {
      flags.tooDeep++;
      return '';
    }
    let out = '';
    nodes.forEach((n, i) => {
      switch (typeOf(n)) {
        case 'NodeText': {
          // SiYuan pads a mark with zero-width spaces; one inside the text is the writer's.
          let t = str(n.Data);
          if (i === 0 || typeOf(nodes[i - 1]!) !== 'NodeText') t = t.replace(/^​+/, '');
          if (i === nodes.length - 1 || typeOf(nodes[i + 1]!) !== 'NodeText') t = t.replace(/​+$/, '');
          out += mode === 'html' ? escapeHtml(t).replace(/\n/g, '<br>') : literal(t);
          break;
        }
        case 'NodeTextMark':
          out += textMark(n, mode);
          break;
        case 'NodeBackslash': {
          const t = kids(n).map((c) => str(c.Data)).join('');
          out += mode === 'html' ? escapeHtml(t) : escapeMarkdownText(t);
          break;
        }
        case 'NodeImage':
          out += image(n);
          break;
        case 'NodeBr':
        case 'NodeHardBreak':
        case 'NodeSoftBreak':
          out += mode === 'html' ? '<br>' : '\n';
          break;
        case 'NodeKramdownSpanIAL':
          break;
        default: {
          const children = kids(n);
          if (children.length > 0) out += inline(children, mode, depth + 1);
          else if (typeof n.Data === 'string') out += mode === 'html' ? escapeHtml(n.Data) : literal(n.Data);
        }
      }
    });
    return out;
  }

  /** Inline content only SiYuan's simple marks: the aligned HTML form can hold it. */
  function htmlSafe(nodes: SyNode[]): boolean {
    return nodes.every((n) => {
      const t = typeOf(n);
      if (t === 'NodeText' || t === 'NodeKramdownSpanIAL' || t === 'NodeBackslash') return true;
      if (t !== 'NodeTextMark') return false;
      return !/inline-math|block-ref|tag|file-annotation-ref/.test(str(n.TextMarkType));
    });
  }

  /** Paragraph markdown: each line kept as a line, none mistaken for block syntax. */
  function lines(md: string): string {
    return md
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => (/^=+$/.test(l) ? `\\${l}` : guardMarkdownLineStart(l)))
      .join('\\\n');
  }

  function quote(body: string): string {
    return body
      .split('\n')
      .map((l) => (l ? `> ${l}` : '>'))
      .join('\n');
  }

  function indentRest(body: string, pad: string): string {
    return body
      .split('\n')
      .map((l, i) => (i === 0 || !l ? l : pad + l))
      .join('\n');
  }

  function list(n: SyNode, depth: number): string {
    const listData = (n.ListData && typeof n.ListData === 'object' ? n.ListData : {}) as Props;
    const typ = Number(listData['Typ']) || 0;
    const items = kids(n).filter((c) => typeOf(c) === 'NodeListItem' || typeOf(c) === 'NodeMindmapItem');
    const first = (items[0]?.ListData && typeof items[0].ListData === 'object' ? items[0].ListData : {}) as Props;
    let num = typ === 1 && Number.isInteger(Number(first['Num'])) && Number(first['Num']) >= 0 ? Number(first['Num']) : 1;
    const out: string[] = [];
    for (const item of items) {
      const children = kids(item);
      const checked = children.some((c) => typeOf(c) === 'NodeTaskListItemMarker' && c.TaskListItemChecked === true);
      const marker = typ === 1 ? `${num++}. ` : typ === 3 ? `- [${checked ? 'x' : ' '}] ` : '- ';
      let body = '';
      for (const c of children) {
        if (typeOf(c) === 'NodeTaskListItemMarker') continue;
        const isList = typeOf(c) === 'NodeList' || typeOf(c) === 'NodeMindmap';
        let part = block(c, depth + 1);
        if (part === '&nbsp;') part = '';
        if (!part) continue;
        if (isList && typeOf(c) === 'NodeMindmap') flags.mindmaps--; // counted once, at the outer map
        body += body ? (isList ? '\n' : '\n\n') + part : part;
      }
      const pad = ' '.repeat(typ === 1 ? marker.length : 2);
      out.push(body ? marker + indentRest(body, pad) : marker.trimEnd());
    }
    return out.join('\n');
  }

  function table(n: SyNode, depth: number): string {
    const head = kids(n).find((c) => typeOf(c) === 'NodeTableHead');
    const rows = [
      ...(head ? kids(head).filter((c) => typeOf(c) === 'NodeTableRow') : []),
      ...kids(n).filter((c) => typeOf(c) === 'NodeTableRow'),
    ];
    if (rows.length === 0) return '';
    cellDepth++;
    const cells = rows.map((r) =>
      kids(r)
        .filter((c) => typeOf(c) === 'NodeTableCell')
        .map((c) => inline(kids(c), 'cell', depth + 1).replace(/\n/g, '<br>').trim()),
    );
    cellDepth--;
    const width = Math.max(1, ...cells.map((r) => r.length));
    let aligns = Array.isArray(n.TableAligns) ? (n.TableAligns as unknown[]).map(Number) : [];
    if (!aligns.some((a) => a > 0)) {
      const headCells = rows[0] ? kids(rows[0]).filter((c) => typeOf(c) === 'NodeTableCell') : [];
      aligns = headCells.map((c) => Number(c.TableCellAlign) || 0);
    }
    const delim = Array.from({ length: width }, (_, i) =>
      aligns[i] === 1 ? ':---' : aligns[i] === 2 ? ':---:' : aligns[i] === 3 ? '---:' : '---',
    );
    const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`;
    return [line(cells[0]!), `| ${delim.join(' | ')} |`, ...cells.slice(1).map(line)].join('\n');
  }

  function fence(code: string, info: string): string {
    const run = Math.max(2, ...(code.match(/`{3,}/g) ?? []).map((r) => r.length));
    const f = '`'.repeat(run + 1);
    return `${f}${info}\n${code}\n${f}`;
  }

  function codeBlock(n: SyNode): string {
    const children = kids(n);
    const infoNode = children.find((c) => typeOf(c) === 'NodeCodeBlockFenceInfoMarker');
    const info = base64Text(str(infoNode?.CodeBlockInfo)).trim().split(/\s+/)[0] ?? '';
    const lang = /^[\w+#.-]{1,40}$/.test(info) ? info : '';
    const code = str(children.find((c) => typeOf(c) === 'NodeCodeBlockCode')?.Data)
      .replace(/\n$/, '')
      // SiYuan guards a fence line inside code with a zero-width joiner.
      .replace(/^‍(?=`{3,}|~{3,})/gm, '');
    return fence(code, lang);
  }

  /** An HTML-holding block: an asset or a web page becomes a link, anything else code. */
  function embed(n: SyNode): string {
    flags.embeds++;
    const html = str(n.Data).trim();
    if (!html) return '';
    const type = typeOf(n);
    if (type !== 'NodeHTMLBlock') {
      const src = unescapeEntities(/\bsrc\s*=\s*"([^"]*)"/i.exec(html)?.[1] ?? /\bsrc\s*=\s*'([^']*)'/i.exec(html)?.[1] ?? '').trim();
      if (src) {
        const asset = assetLink('', src, false);
        if (asset) return asset;
        if (/^https?:\/\/[^\s<>]+$/i.test(src)) {
          links++;
          return `<${src}>`;
        }
      }
    }
    return fence(html, 'html');
  }

  function avCell(value: Props | undefined): string {
    if (!value) return '';
    const content = (k: string): string => {
      const v = value[k];
      return v && typeof v === 'object' ? String((v as Props)['content'] ?? '') : '';
    };
    const formatted = (k: string): string => {
      const v = value[k];
      if (!v || typeof v !== 'object') return '';
      const o = v as Props;
      if (typeof o['formattedContent'] === 'string' && o['formattedContent']) return o['formattedContent'];
      if (o['isNotEmpty'] === false) return '';
      const c = Number(o['content']);
      return Number.isFinite(c) && c > 0 ? toLocalIso(new Date(c)) : '';
    };
    switch (str(value['type'])) {
      case 'block': return content('block');
      case 'text': return content('text');
      case 'url': return content('url');
      case 'email': return content('email');
      case 'phone': return content('phone');
      case 'number': {
        const v = value['number'];
        if (!v || typeof v !== 'object') return '';
        const o = v as Props;
        if (o['isNotEmpty'] === false) return '';
        return str(o['formattedContent']) || String(o['content'] ?? '');
      }
      case 'select':
      case 'mSelect': {
        const v = value['mSelect'];
        return Array.isArray(v) ? v.map((s) => (s && typeof s === 'object' ? str((s as Props)['content']) : '')).filter(Boolean).join(', ') : '';
      }
      case 'mAsset': {
        const v = value['mAsset'];
        return Array.isArray(v) ? v.map((s) => (s && typeof s === 'object' ? str((s as Props)['name']) || str((s as Props)['content']) : '')).filter(Boolean).join(', ') : '';
      }
      case 'checkbox': {
        const v = value['checkbox'];
        return v && typeof v === 'object' && (v as Props)['checked'] === true ? '✓' : '';
      }
      case 'date': return formatted('date');
      case 'created': return formatted('created');
      case 'updated': return formatted('updated');
      default: return '';
    }
  }

  let tables = new TableBudget();
  // Selected views share their parsed object within this database. Once
  // rejected they cannot fit later in the same document.
  const skippedViews = new WeakSet<Props>();
  function attributeView(n: SyNode): string {
    const id = str(n.AttributeViewID);
    const av = ID_RE.test(id) ? env.avs.get(id) : undefined;
    if (!av || typeof av !== 'object') {
      flags.avFailed++;
      return '';
    }
    const a = av as Props;
    const keyValues = Array.isArray(a['keyValues']) ? (a['keyValues'] as unknown[]).filter((k): k is Props => !!k && typeof k === 'object') : [];
    const keyOf = (kv: Props): Props => (kv['key'] && typeof kv['key'] === 'object' ? (kv['key'] as Props) : {});
    const views = Array.isArray(a['views']) ? (a['views'] as unknown[]).filter((v): v is Props => !!v && typeof v === 'object') : [];
    const wanted = prop(n, 'custom-sy-av-view');
    const view = views.find((v) => v['id'] === wanted) ?? views[0];
    const selection = view ?? a;
    if (skippedViews.has(selection)) {
      flags.avFailed++;
      return '';
    }
    const viewBody = view && view['table'] && typeof view['table'] === 'object' ? (view['table'] as Props) : null;
    const viewCols = viewBody && Array.isArray(viewBody['columns']) ? (viewBody['columns'] as unknown[]).filter((c): c is Props => !!c && typeof c === 'object') : [];
    const byId = new Map<unknown, Props>();
    for (const kv of keyValues) {
      const id = keyOf(kv)['id'] ?? kv;
      if (!byId.has(id)) byId.set(id, kv);
    }
    const columns = viewCols.length
      ? [...new Set(viewCols.filter((c) => c['hidden'] !== true).map((c) => c['id']))]
          .map((id) => byId.get(id)).filter((kv): kv is Props => !!kv)
      : [...byId.values()];
    if (columns.length === 0) {
      flags.avFailed++;
      return '';
    }
    let itemIds = view && Array.isArray(view['itemIds']) ? (view['itemIds'] as unknown[]).map(str).filter(Boolean) : [];
    if (itemIds.length === 0) {
      const primary = keyValues.find((kv) => keyOf(kv)['type'] === 'block');
      const values = primary && Array.isArray(primary['values']) ? (primary['values'] as Props[]) : [];
      itemIds = values.map((v) => str(v?.['blockID'])).filter(Boolean);
    }
    itemIds = [...new Set(itemIds)];
    const failed = () => {
      skippedViews.add(selection);
      flags.avFailed++;
      return '';
    };
    const cost = tables.copy();
    if (!cost.reserve(itemIds.length + 1, columns.length)) return failed();
    const indexed = columns.map((kv) => {
      const values = new Map<unknown, Props>();
      for (const v of Array.isArray(kv['values']) ? kv['values'] as Props[] : []) {
        if (v && !values.has(v['blockID'])) values.set(v['blockID'], v);
      }
      return values;
    });
    const cell = (s: string) => escapeMarkdownText(s.replace(/\s*\n\s*/g, ' ').trim());
    const name = str(a['name']).trim();
    const title = name ? `**${escapeMarkdownText(name)}**\n\n` : '';
    if (!cost.text(title)) return failed();
    const lines: string[] = [];
    for (const item of [null, ...itemIds]) {
      const row: string[] = [];
      for (const [i, kv] of columns.entries()) {
        const value = cell(item === null ? str(keyOf(kv)['name']) : avCell(indexed[i]!.get(item)));
        if (!cost.text(value)) return failed();
        row.push(value);
      }
      lines.push((item === null ? title : '') + '| ' + row.join(' | ') + ' |');
      if (item === null) lines.push('|' + ' --- |'.repeat(columns.length));
    }
    tables = cost;
    flags.databases++;
    return lines.join('\n');
  }

  function block(n: SyNode, depth: number): string {
    if (depth > MAX_DEPTH) {
      flags.tooDeep++;
      return '';
    }
    if (prop(n, 'custom-riff-decks')) flags.flashcards++;
    const type = typeOf(n);
    switch (type) {
      case 'NodeParagraph': {
        const children = kids(n);
        const align = /text-align\s*:\s*(\w+)/i.exec(prop(n, 'style'))?.[1]?.toLowerCase();
        if (align && ALIGNED.has(align)) {
          if (htmlSafe(children)) {
            const html = inline(children, 'html', depth + 1).trim();
            return html ? `<p style="text-align: ${align}">${html}</p>` : '&nbsp;';
          }
          flags.droppedAlign++;
        }
        const md = lines(inline(children, 'md', depth + 1));
        return md || '&nbsp;';
      }
      case 'NodeHeading': {
        const level = Math.min(6, Math.max(1, Number(n.HeadingLevel) || 1));
        const children = kids(n);
        const align = /text-align\s*:\s*(\w+)/i.exec(prop(n, 'style'))?.[1]?.toLowerCase();
        if (align && ALIGNED.has(align) && htmlSafe(children)) {
          return `<h${level} style="text-align: ${align}">${inline(children, 'html', depth + 1).trim()}</h${level}>`;
        }
        return `${'#'.repeat(level)} ${inline(children, 'md', depth + 1).replace(/\s*\n\s*/g, ' ').trim()}`.trimEnd();
      }
      case 'NodeList':
        return list(n, depth);
      case 'NodeMindmap':
        flags.mindmaps++;
        return list(n, depth);
      case 'NodeBlockquote': {
        const body = blocks(kids(n), depth + 1);
        return body ? quote(body) : '';
      }
      case 'NodeSuperBlock':
        return blocks(kids(n), depth + 1);
      case 'NodeCodeBlock':
        return codeBlock(n);
      case 'NodeMathBlock': {
        const latex = str(kids(n).find((c) => typeOf(c) === 'NodeMathBlockContent')?.Data).trim();
        return latex ? `$$${latex}$$` : '';
      }
      case 'NodeTable':
        return table(n, depth);
      case 'NodeThematicBreak':
        return '---';
      case 'NodeCallout': {
        const raw = str(n.CalloutType).trim().toLowerCase();
        const keyword = /^[\w-]{1,30}$/.test(raw) ? raw : 'note';
        const title = str(n.CalloutTitle).replace(/\s+/g, ' ').trim();
        const head = `> [!${keyword}]+${title && title.toLowerCase() !== keyword ? ` ${title}` : ''}`;
        const body = blocks(kids(n), depth + 1);
        return body ? `${head}\n${quote(body)}` : head;
      }
      case 'NodeTabs': {
        flags.tabs++;
        return kids(n)
          .filter((c) => typeOf(c) === 'NodeTabItem')
          .map((tab) => {
            const title = str(tab.TabItemTitle).replace(/\s+/g, ' ').trim();
            const head = `> [!fold]+${title ? ` ${title}` : ''}`;
            const body = blocks(kids(tab), depth + 1);
            return body ? `${head}\n${quote(body)}` : head;
          })
          .join('\n\n');
      }
      case 'NodeHTMLBlock':
      case 'NodeIFrame':
      case 'NodeVideo':
      case 'NodeAudio':
      case 'NodeWidget':
        return embed(n);
      case 'NodeAttributeView':
        return attributeView(n);
      case 'NodeBlockQueryEmbed': {
        flags.queries++;
        const script = str(kids(n).find((c) => typeOf(c) === 'NodeBlockQueryEmbedScript')?.Data).trim();
        return script ? fence(unescapeEntities(script), 'sql') : '';
      }
      case 'NodeKramdownBlockIAL':
      case 'NodeYamlFrontMatter':
      case 'NodeBlockquoteMarker':
      case 'NodeSuperBlockOpenMarker':
      case 'NodeSuperBlockLayoutMarker':
      case 'NodeSuperBlockCloseMarker':
        return '';
      default: {
        const children = kids(n);
        if (children.length === 0) return typeof n.Data === 'string' ? lines(literal(n.Data)) : '';
        const blockish = children.some((c) => /^Node(Paragraph|Heading|List|Blockquote|CodeBlock|Table|SuperBlock|Callout|MathBlock)/.test(typeOf(c)));
        return blockish ? blocks(children, depth + 1) : lines(inline(children, 'md', depth + 1));
      }
    }
  }

  function blocks(nodes: SyNode[], depth: number): string {
    const out = nodes.map((n) => block(n, depth)).filter((b) => b !== '');
    while (out.length > 0 && out[out.length - 1] === '&nbsp;') out.pop();
    while (out.length > 0 && out[0] === '&nbsp;') out.shift();
    return out.join('\n\n');
  }

  return { markdown: blocks(kids(doc.root), 0), tags, links };
}
