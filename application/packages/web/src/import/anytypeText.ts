import { stripUrlControls } from '../markdownRender/safeValues';
import { utf8ByteLength } from '../vaultStorage';
import { ImportBudget } from './zipEntry';
import { escapeMarkdownText } from '../markdownEscape';
import { HIGHLIGHT_COLORS, TEXT_COLORS } from '../editorColors';
import i18n from '../i18n';
import { isUnsafeUrl, num, str } from './importHelpers';

export const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:anytype.${key}`, options);
/* ------------------------------------------------------------------ */
/* Loose readers for a stranger's JSON                                 */
/* ------------------------------------------------------------------ */

export type Json = Record<string, unknown>;

export const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
export const own = (o: unknown, k: string): unknown => (isObj(o) && Object.hasOwn(o, k) ? o[k] : undefined);
export const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' && v ? [v] : []);

/** An enum that arrives as its name, or, from an older writer, as its number. */
export function enumName(v: unknown, names: readonly string[], fallback: string): string {
  if (typeof v === 'string' && v) return v;
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < names.length) return names[v] ?? fallback;
  return fallback;
}

const MARK_TYPES = ['Strikethrough', 'Keyboard', 'Italic', 'Bold', 'Underscored', 'Link', 'TextColor', 'BackgroundColor', 'Mention', 'Emoji', 'Object'] as const;
/** A path out of a zip or a file field: forward slashes, no `.` or `..`, no leading slash. */
export function normPath(p: string): string {
  const segs: string[] = [];
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') segs.pop();
    else segs.push(seg);
  }
  return segs.join('/');
}

/* ------------------------------------------------------------------ */
/* Colors                                                              */
/* ------------------------------------------------------------------ */

/** Anytype's color names (`constant.ts` textColor in anytype-ts) on our palette names. */
const ANYTYPE_COLOR: Record<string, string> = {
  grey: 'Gray', gray: 'Gray', yellow: 'Yellow', orange: 'Orange', red: 'Red', pink: 'Pink',
  purple: 'Purple', blue: 'Blue', ice: 'Blue', teal: 'Teal', lime: 'Green',
};

export function paletteName(color: string): string | null {
  const key = color.trim().toLowerCase();
  return Object.hasOwn(ANYTYPE_COLOR, key) ? ANYTYPE_COLOR[key]! : null;
}

/** The callout type a colored Anytype callout lands on. */
export const CALLOUT_BY_COLOR = new Map([
  ['Gray', 'note'], ['Yellow', 'idea'], ['Orange', 'warning'], ['Red', 'danger'], ['Pink', 'caution'],
  ['Purple', 'important'], ['Blue', 'info'], ['Teal', 'tip'], ['Green', 'success'],
]);

/* ------------------------------------------------------------------ */
/* Inline text with marks                                              */
/* ------------------------------------------------------------------ */

export interface Mark {
  from: number;
  to: number;
  type: string;
  param: string;
}

export type Mode = 'md' | 'html' | 'cell';

/** What the inline renderer asks the importer about the objects a mark names. */
export interface InlineCtx {
  output: ImportBudget;
  /** A note-link, a file link, or null when the target cannot be linked. */
  objectLink(id: string, label: string, mode: Mode): string | null;
  counts: Counts;
}

/** The HTML form of a delimiter mark, which the editor reads the same (Markdown with html on). */
const HTML_EQUIV = new Map<string, [string, string]>([
  ['Bold', ['<strong>', '</strong>']],
  ['Italic', ['<em>', '</em>']],
  ['Strikethrough', ['<s>', '</s>']],
  ['BackgroundColor', ['<mark>', '</mark>']],
]);

const ATOMIC = new Set(['Keyboard', 'Mention', 'Object', 'Emoji']);
const TRIMMED = new Set(['Bold', 'Italic', 'Strikethrough']);
const TYPE_ORDER = ['Link', 'BackgroundColor', 'TextColor', 'Underscored', 'Strikethrough', 'Bold', 'Italic'];

export function safeUrl(raw: string, mode: Mode): string | null {
  const trimmed = raw.trim();
  const url = stripUrlControls(trimmed).trim();
  if (!url || /[^\S ]|[<>"]/.test(trimmed) || isUnsafeUrl(url)) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
  if (scheme && !['http', 'https', 'mailto', 'tel'].includes(scheme)) return null;
  let out = url.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
  if (mode === 'cell') out = out.replace(/\|/g, '%7C');
  return out;
}

const escHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function codeSpan(text: string, mode: Mode): string {
  if (mode === 'html') return `<code>${escHtml(text)}</code>`;
  const t = mode === 'cell' ? text.replace(/\|/g, '\\|') : text;
  const longest = Math.max(0, ...(t.match(/`+/g) ?? []).map((r) => r.length));
  const fence = '`'.repeat(longest + 1);
  const pad = t.startsWith('`') || t.endsWith('`') || (t.startsWith(' ') && t.endsWith(' ') && t.trim()) ? ' ' : '';
  return `${fence}${pad}${t}${pad}${fence}`;
}

/** The tags one mark opens and closes, or null for a mark that writes nothing here. */
function markTags(m: Mark, mode: Mode, ctx: InlineCtx): [string, string] | null {
  const html = mode === 'html';
  switch (m.type) {
    case 'Bold':
      return html ? ['<strong>', '</strong>'] : ['**', '**'];
    case 'Italic':
      return html ? ['<em>', '</em>'] : ['*', '*'];
    case 'Strikethrough':
      return html ? ['<s>', '</s>'] : ['~~', '~~'];
    case 'Underscored':
      return ['<u>', '</u>'];
    case 'Link': {
      const url = safeUrl(m.param, mode);
      if (!url) return null;
      return html ? [`<a href="${escHtml(url)}">`, '</a>'] : ['[', `](${url})`];
    }
    case 'TextColor': {
      const name = paletteName(m.param);
      const value = name ? TEXT_COLORS.find((c) => c.name === name)?.value : undefined;
      if (!value) return null;
      ctx.counts.colors++;
      return [`<span style="color: ${value}">`, '</span>'];
    }
    case 'BackgroundColor': {
      const name = paletteName(m.param);
      const hl = name ? HIGHLIGHT_COLORS.find((c) => c.name === name) : undefined;
      if (!hl) return null;
      ctx.counts.colors++;
      if (hl.value === null) return html ? ['<mark>', '</mark>'] : ['==', '=='];
      return [`<mark style="background-color: ${hl.value}">`, '</mark>'];
    }
    default:
      return null;
  }
}

export function readMarks(raw: unknown, length: number): Mark[] {
  const list = own(raw, 'marks');
  if (!Array.isArray(list)) return [];
  const out: Mark[] = [];
  for (const m of list) {
    const range = own(m, 'range');
    const from = Math.max(0, Math.min(length, num(own(range, 'from')) ?? 0));
    const to = Math.max(0, Math.min(length, num(own(range, 'to')) ?? 0));
    const type = enumName(own(m, 'type'), MARK_TYPES, '');
    if (!type || to <= from) continue;
    out.push({ from, to, type, param: str(own(m, 'param')) });
  }
  return out;
}

/** Mark ranges use UTF-16 offsets, the same units as JavaScript string indexes. */
export function renderInline(text: string, rawMarks: Mark[], mode: Mode, ctx: InlineCtx): string {
  let marks = rawMarks.map((m) => ({ ...m }));
  // Emphasis cannot start or end on whitespace. Visit boundaries in order
  // so overlapping marks share the scan of each run of whitespace.
  const emphasis = marks.filter((m) => TRIMMED.has(m.type));
  let left = 0;
  for (const m of emphasis.sort((a, b) => a.from - b.from)) {
    left = Math.max(left, m.from);
    while (left < m.to && /\s/.test(text[left]!)) left++;
    m.from = left;
  }
  let right = text.length;
  for (const m of emphasis.sort((a, b) => b.to - a.to)) {
    right = Math.min(right, m.to);
    while (right > m.from && /\s/.test(text[right - 1]!)) right--;
    m.to = right;
  }
  marks = marks.filter((m) => m.to > m.from);
  // Touching or overlapping marks of one kind are one mark, or `**a****b**` follows.
  marks.sort((a, b) => a.type.localeCompare(b.type) || a.param.localeCompare(b.param) || a.from - b.from);
  const merged: Mark[] = [];
  for (const m of marks) {
    const last = merged[merged.length - 1];
    if (last && !ATOMIC.has(m.type) && last.type === m.type && last.param === m.param && m.from <= last.to) last.to = Math.max(last.to, m.to);
    else merged.push(m);
  }
  // An atomic run (code, a mention, an emoji) is written whole; a later one overlapping it is dropped.
  const atoms = merged.filter((m) => ATOMIC.has(m.type)).sort((a, b) => a.from - b.from || b.to - a.to);
  const keptAtoms: Mark[] = [];
  for (const a of atoms) if (a.from >= (keptAtoms.at(-1)?.to ?? 0)) keptAtoms.push(a);
  const canonical = (a: Mark, b: Mark) => a.from - b.from || b.to - a.to || TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type);
  const spans = merged.filter((m) => !ATOMIC.has(m.type)).sort(canonical);
  const tags = new Map<Mark, [string, string] | null>();
  const tagsOf = (m: Mark) => {
    if (!tags.has(m)) tags.set(m, markTags(m, mode, ctx));
    return tags.get(m)!;
  };
  const cuts = new Set<number>([0, text.length]);
  // A linked picture has an outer link over "!label" and an inner target over "label".
  // Other overlaps keep the first target and the uncovered part of the next link.
  let linkEnd = 0;
  let imageStart = -1;
  for (const m of [...spans, ...keptAtoms]) {
    if (m.type === 'Link' && tagsOf(m)) {
      if (m.from === imageStart && m.to === linkEnd) imageStart = -1;
      else {
        m.from = Math.max(m.from, linkEnd);
        if (m.to > linkEnd) imageStart = mode !== 'html' && text[m.from] === '!' ? m.from + 1 : -1;
        linkEnd = Math.max(linkEnd, m.to);
      }
    }
    cuts.add(m.from);
    cuts.add(m.to);
  }
  let nextAtom = 0;
  const points = [...cuts].sort((a, b) => a - b).filter((p) => {
    while (nextAtom < keptAtoms.length && keptAtoms[nextAtom]!.to <= p) nextAtom++;
    return nextAtom === keptAtoms.length || keptAtoms[nextAtom]!.from >= p;
  });
  spans.sort(canonical);
  const plain = (s: string) => {
    if (mode === 'html') return escHtml(s).replace(/\n/g, '<br>');
    const e = escapeMarkdownText(s);
    return mode === 'cell' ? e.replace(/\n/g, '<br>') : e;
  };

  let out = '';
  const append = (value: string) => {
    ctx.output.spend(utf8ByteLength(value));
    out += value;
  };
  const stack: Mark[] = [];
  let active: Mark[] = [];
  let nextSpan = 0;
  nextAtom = 0;
  /** The delimiter character the output just closed with, while nothing else followed it. */
  let closedWith = '';
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    active = active.filter((m) => m.to >= b);
    while (nextSpan < spans.length && spans[nextSpan]!.from <= a) {
      const m = spans[nextSpan++]!;
      if (m.to >= b && active.length < 64 && tagsOf(m)) active.push(m);
    }
    // Close down to the deepest mark that is still open in this run, then open the rest.
    let keep = 0;
    while (keep < stack.length && active.includes(stack[keep]!)) keep++;
    closedWith = '';
    while (stack.length > keep) {
      const close = tagsOf(stack.pop()!)![1];
      append(close);
      closedWith = close[close.length - 1]!;
    }
    for (const m of active) {
      if (stack.includes(m)) continue;
      // `**a *b***` then `*c*` would glue into one delimiter run and parse as
      // neither: an overlap reopens its mark as the HTML tag instead.
      const open = tagsOf(m)![0];
      const html = HTML_EQUIV.get(m.type);
      if (closedWith && open[0] === closedWith && html) tags.set(m, html);
      append(tagsOf(m)![0]);
      closedWith = '';
      stack.push(m);
    }
    const atom = keptAtoms[nextAtom]?.from === a ? keptAtoms[nextAtom++] : undefined;
    const segment = text.slice(a, b);
    if (!atom) append(plain(segment));
    else if (atom.type === 'Keyboard') append(codeSpan(segment, mode));
    else if (atom.type === 'Emoji') append(plain(atom.param || segment));
    else append(ctx.objectLink(atom.param, segment, mode) ?? plain(segment));
  }
  while (stack.length) append(tagsOf(stack.pop()!)![1]);
  return out;
}

/* ------------------------------------------------------------------ */
/* Counters                                                            */
/* ------------------------------------------------------------------ */

interface Counts {
  noteLinks: number;
  missingLinks: number;
  missingFiles: number;
  tooLarge: number;
  tables: number;
  codeBlocks: number;
  math: number;
  mermaid: number;
  embeds: number;
  callouts: number;
  folds: number;
  checklists: number;
  colors: number;
  aligned: number;
  droppedAlign: number;
  droppedColors: number;
  droppedBlocks: number;
  icons: number;
  covers: number;
  properties: number;
  tasks: number;
}

export const newCounts = (): Counts => ({
  noteLinks: 0, missingLinks: 0, missingFiles: 0, tooLarge: 0, tables: 0, codeBlocks: 0, math: 0,
  mermaid: 0, embeds: 0, callouts: 0, folds: 0, checklists: 0, colors: 0, aligned: 0, droppedAlign: 0,
  droppedColors: 0, droppedBlocks: 0, icons: 0, covers: 0, properties: 0, tasks: 0,
});
