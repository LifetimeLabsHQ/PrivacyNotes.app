import { escapeMarkdownText } from '../markdownEscape';
import { stripUrlControls } from '../markdownRender/safeValues';
import { markdownCodeSpan } from './standardNotesSuper';
import { ImportBudget, mediaTooLargeWarning } from './zipEntry';
import { formatBytes } from '../formatBytes';
import { openZip } from './zipOpen';
import { normalizeTag } from '../notesRepo';
import { buildFolderTree } from './folderImport';
import { withBareLinks } from './bareLinks';
import { readEnex, type EnexPayload, type EnexRecord } from './evernoteStream';
import {
  childOf,
  childrenOf,
  childText,
  groupIdFromStyle,
  parseEnexTasks,
  prepareTaskGroups,
  renderEnexTask,
  sortEnexTasks,
  type EnexTask,
} from './evernoteTasks';
import { isBlobReferenced } from './blobImport';
import type { ImportBlob, ImportedNote, ParsedImport } from './types';
import { codeTicks, escapeTypedTags, formatMarkdownLinkTarget, isJunkEntry, isUnsafeUrl, noteLink } from './importHelpers';
import { toLocalIso } from '../notesViewUtils';
import i18n from '../i18n';
import { LOCATION_KEY, importedLocation, type NoteLocation } from '../noteLocation';

const msg = (key: string, options: Record<string, unknown> = {}): string =>
  i18n.t(`importLog:evernote.${key}`, options);

/**
 * Evernote importer (.enex): one XML file per notebook, ENML bodies inline, attachments as base64.
 * Structured ENEX v4 `<task>` records import via `evernoteTasks.ts`; placeholder-only task blocks
 * warn, and `<en-crypt>` stays encrypted. HTML/PDF exports are rejected because they drop structure.
 */

/* ------------------------------------------------------------------ */
/* Shared helpers                                                     */
/* ------------------------------------------------------------------ */

const ENEX_EXT = /\.enex$/i;

/** Notebook name from an .enex filename: "Work/Recipes.enex" -> "Recipes". */
function notebookName(path: string): string {
  const base = path.split('/').pop() ?? path;
  return base.replace(ENEX_EXT, '').trim();
}

/**
 * Evernote timestamps are basic-format ISO 8601 in UTC:
 * `20260731T125725Z`. Date.parse does not accept the basic form in every
 * engine, so we expand it to the extended form first. Returns null when
 * the shape does not match, so the caller can fall back.
 */
function parseEnexDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const m = trimmed.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
  if (!m) {
    // Bare integers such as reminder-done-time=0 parse as a valid date in V8.
    if (/^-?\d+$/.test(trimmed)) return null;
    const loose = Date.parse(trimmed);
    return Number.isNaN(loose) ? null : new Date(loose).toISOString();
  }
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** Blob placeholder token. Fixed width so no key is a prefix of another. */
function blobToken(index: number): string {
  return `evatt:${String(index).padStart(6, '0')}`;
}

/* ------------------------------------------------------------------ */
/* Text color                                                         */
/* ------------------------------------------------------------------ */

/**
 * The color forms the app's own sanitizer accepts (`sanitizeColor` in markdownRender.ts): hex and
 * rgb/hsl. Anything else is dropped, or it would render in the editor and then flatten to plain
 * text in the HTML export and the burn-after-reading viewer.
 */
// Spec: packages/web/src/markdownRender.ts (sanitizeColor)
const COLOR_OK =
  /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\))$/i;

/** The 16 CSS level-1 names, which is what Evernote's older `<font color>`
 *  markup emits. Anything the current editor writes is already rgb(). */
const NAMED_COLORS: Record<string, string> = {
  black: '#000000', silver: '#c0c0c0', gray: '#808080', white: '#ffffff',
  maroon: '#800000', red: '#ff0000', purple: '#800080', fuchsia: '#ff00ff',
  green: '#008000', lime: '#00ff00', olive: '#808000', yellow: '#ffff00',
  navy: '#000080', blue: '#0000ff', teal: '#008080', aqua: '#00ffff',
};

/**
 * Text color off a `<span style="color:…">` (current Evernote) or a `<font color="…">` (older
 * notes). The leading `(?:^|[;\s])` keeps `background-color` and `--inversion-type-color` out of
 * the match (both have a `-` before `color`); without it every highlighted run would be painted in
 * its highlight color.
 */
function colorOf(el: Element, style: string): string | null {
  const raw =
    style.match(/(?:^|[;\s])color\s*:\s*([^;]+)/i)?.[1] ??
    el.getAttribute('color') ??
    '';
  const c = raw.trim().toLowerCase();
  if (!c) return null;
  if (COLOR_OK.test(c)) return c;
  // Own property only: the name comes out of the export, and an inherited one
  // answers with a function that `?? null` cannot see.
  return Object.hasOwn(NAMED_COLORS, c) ? NAMED_COLORS[c]! : null;
}

/** Extension for a resource that has no filename, derived from its MIME. */
function extFromMime(mime: string): string {
  const map: Record<string, string> = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif',
    'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp',
    'image/heic': 'heic', 'image/tiff': 'tiff',
    'application/pdf': 'pdf', 'application/zip': 'zip',
    'audio/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a',
    'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
    'text/plain': 'txt', 'text/csv': 'csv', 'text/html': 'html',
  };
  const key = mime.toLowerCase();
  return Object.hasOwn(map, key) ? map[key]! : 'bin';
}

/* ------------------------------------------------------------------ */
/* ENML pre-processing                                                */
/* ------------------------------------------------------------------ */

/**
 * ENML claims to be XHTML, so its void elements are self-closed (`<en-media … />`). An HTML parser nests
 * every following sibling inside them; an XML parser rejects ENML's named entities (`&nbsp;`) and fails the
 * note. So the void tags become `<img>` and `<input>`, which are void and keep data attributes. The
 * attribute run is matched quote-aware, not `[^>]*`: a voice note's transcript can contain `>`.
 */
const ATTR_RUN = `(?:"[^"]*"|'[^']*'|[^>"'])*?`;

function normalizeEnml(enml: string): string {
  return enml
    .replace(
      new RegExp(`<en-media\\b(${ATTR_RUN})/?>`, 'gi'),
      '<img data-en-media="1"$1>'
    )
    .replace(/<\/en-media\s*>/gi, '')
    .replace(
      new RegExp(`<en-todo\\b(${ATTR_RUN})/?>`, 'gi'),
      '<input data-en-todo="1"$1>'
    )
    .replace(/<\/en-todo\s*>/gi, '');
}

/**
 * Pull the transcript out of a voice note's `--en-transcription` blob. The attribute holds a JSON
 * document that was string-escaped and then HTML-escaped, so the inner run goes through JSON.parse
 * twice to unwrap both layers.
 */
function transcriptOf(style: string): string {
  const m = style.match(/--en-transcription:\s*"((?:[^"\\]|\\.)*)"/);
  if (!m?.[1]) return '';
  try {
    const json = JSON.parse(`"${m[1]}"`) as string;
    const data = JSON.parse(json) as {
      segments?: { text?: string }[];
    };
    return (data.segments ?? [])
      .map((s) => (s.text ?? '').trim())
      .filter(Boolean)
      .join(' ')
      .trim();
  } catch {
    return '';
  }
}

/* ------------------------------------------------------------------ */
/* Conversion context                                                 */
/* ------------------------------------------------------------------ */

/** Formatting we noticed while converting, surfaced as transforms. */
interface ConvFlags {
  underline: number;
  checklists: number;
  tables: number;
  codeBlocks: number;
  formulas: number;
  highlights: number;
  colors: number;
  droppedStyling: number;
  noteLinks: number;
  tasks: number;
  taskReminders: number;
  taskUnsupportedRepeats: number;
  taskUnsupportedReminders: number;
  taskBlocks: number;
  encrypted: number;
  missingMedia: number;
  transcripts: number;
  reminders: number;
  sourceUrls: number;
  places: number;
}

function emptyFlags(): ConvFlags {
  return {
    underline: 0, checklists: 0, tables: 0, codeBlocks: 0, formulas: 0,
    highlights: 0, colors: 0, droppedStyling: 0, noteLinks: 0,
    tasks: 0, taskReminders: 0, taskUnsupportedRepeats: 0, taskUnsupportedReminders: 0,
    taskBlocks: 0, encrypted: 0, missingMedia: 0, transcripts: 0, reminders: 0, sourceUrls: 0, places: 0,
  };
}

interface ConvCtx {
  media: Map<string, EnexResource & { token: string }>;
  flags: ConvFlags;
  taskGroupsById: Map<string, EnexTask[]>;
  fallbackTaskGroups: EnexTask[][];
  placedTaskIds: Set<number>;
}

/* ------------------------------------------------------------------ */
/* ENML -> markdown                                                   */
/* ------------------------------------------------------------------ */

/**
 * Convert ENML to Markdown. Style checks run before element names because Evernote encodes
 * code blocks, checklists, and task groups with `--en-*` custom properties.
 */

/** Past this element depth a block keeps its text and loses its structure,
 *  the same trade as the `<details>` caps in detailsFold.ts. The walk
 *  recurses once per level and each quote level prefixes the lines below it
 *  again, so 3000 nested blocks overflowed the stack (bug report 32). It
 *  counts every element, inline marks included, so it sits above the
 *  deepest list a real note nests. */
const MAX_ENML_DEPTH = 64;

/** The text runs of a subtree too deep to walk, in order, without recursion. */
function flatText(el: Element): string {
  const runs: string[] = [];
  const it = el.ownerDocument.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
  for (let n = it.nextNode(); n; n = it.nextNode()) {
    const t = (n.textContent ?? '').trim();
    if (t) runs.push(t);
  }
  return runs.join(' ');
}

function enmlToMarkdown(bodyEl: Element, ctx: ConvCtx): string {
  let depth = 0;
  let tableDepth = 0;
  const consumedTodos = new Set<Element>();
  function inlineOnly(text: string): string {
    return text.replace(/\s*\n+\s*/g, ' ').trim();
  }

  /**
   * Evernote writes one `<div>` per visual line inside a code block, so the container's text
   * content would run every line together; the child divs are read individually, and a block with
   * none falls back to textContent.
   */
  function blockText(el: Element): string {
    const lines = Array.from(el.children)
      .filter((c) => /^(div|p)$/i.test(c.tagName))
      .map((c) => c.textContent ?? '');
    if (lines.length === 0) return (el.textContent ?? '').replace(/\n+$/, '');
    return lines.join('\n').replace(/\n+$/, '');
  }

  /** Explicit checked state on a list item, or null when it declares none. */
  function explicitChecked(li: Element): boolean | null {
    const style = li.getAttribute('style') ?? '';
    const m = style.match(/--en-checked:\s*(true|false)/i);
    if (m) return m[1]!.toLowerCase() === 'true';
    const dataChecked = li.getAttribute('data-checked')?.trim().toLowerCase();
    if (dataChecked === 'true') return true;
    if (dataChecked === 'false') return false;
    return null;
  }

  function findLeadingTodo(container: Element): Element | null {
    for (const child of Array.from(container.childNodes)) {
      if (child.nodeType === 3) {
        if ((child.textContent ?? '').trim()) return null;
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const tag = el.tagName.toLowerCase();
      if (tag === 'input' && el.hasAttribute('data-en-todo')) return el;
      if (tag === 'ul' || tag === 'ol') return null;
      if (tag === 'div' || tag === 'p' || tag === 'span' || tag === 'font') {
        const inner = findLeadingTodo(el);
        if (inner) return inner;
      }
      return null;
    }
    return null;
  }

  function renderList(el: Element, indent: string): string {
    const style = el.getAttribute('style') ?? '';
    const isChecklist = /--en-todo:\s*true/i.test(style);
    const ordered = el.tagName.toLowerCase() === 'ol';

    const items = Array.from(el.children).filter(
      (c) => c.tagName.toLowerCase() === 'li'
    );
    const lines: string[] = [];
    let n = Number(el.getAttribute('start') ?? '1');
    if (!Number.isFinite(n) || n < 1) n = 1;
    let listHasChecklist = isChecklist;

    for (const li of items) {
      const leadingTodo = findLeadingTodo(li);
      if (leadingTodo) consumedTodos.add(leadingTodo);
      const itemChecklist = isChecklist || Boolean(leadingTodo);
      if (itemChecklist) listHasChecklist = true;
      const liChecked = isChecklist ? explicitChecked(li) : null;
      const todoChecked = leadingTodo
        ? /^(true|checked)$/i.test(leadingTodo.getAttribute('checked') ?? '')
        : false;
      const itemChecked = liChecked ?? todoChecked;

      const marker = itemChecklist
        ? itemChecked
          ? '- [x] '
          : '- [ ] '
        : ordered
          ? `${n++}. `
          : '- ';

      // Nested lists render underneath the item, everything else inline.
      const nested: string[] = [];
      let inline = '';
      for (const child of Array.from(li.childNodes)) {
        const tag =
          child.nodeType === 1
            ? (child as Element).tagName.toLowerCase()
            : '';
        if (tag === 'ul' || tag === 'ol') {
          nested.push(walk(child, `${indent}  `));
        } else {
          inline += walk(child, indent);
        }
      }

      lines.push(indent + marker + inlineOnly(inline));
      for (const block of nested) {
        const trimmed = block.replace(/\n+$/, '');
        if (trimmed) lines.push(trimmed);
      }
    }
    if (listHasChecklist) ctx.flags.checklists++;
    return lines.length > 0 ? `${lines.join('\n')}\n\n` : '';
  }

  /**
   * ENML tables have no header semantics (every cell is a `<td>`), and GFM cannot express a
   * headerless table, so one row must become the header. The first row is promoted, not a
   * synthesized blank one: it is nearly always the header, and an empty header bar on every table
   * is a worse default than occasionally promoting a data row.
   */
  function renderTable(el: Element): string {
    const rows = Array.from(el.children).flatMap((part) =>
      /^tr$/i.test(part.tagName) ? [part] : /^(thead|tbody|tfoot)$/i.test(part.tagName)
        ? Array.from(part.children).filter((row) => /^tr$/i.test(row.tagName)) : []);
    if (rows.length === 0) return '';
    ctx.flags.tables++;

    const cellsOf = (tr: Element) =>
      Array.from(tr.children)
        .filter((c) => /^(td|th)$/i.test(c.tagName))
        .map((c) =>
          inlineOnly(walk(c, '')).replace(/\|/g, '\\|').replace(/^$/, ' ')
        );

    tableDepth++;
    const grid = rows.map(cellsOf).filter((r) => r.length > 0);
    tableDepth--;
    if (tableDepth) return grid.map((row) => row.join(' ')).join(' ');
    if (grid.length === 0) return '';
    const width = grid.reduce((max, row) => Math.max(max, row.length), 0);
    const pad = (r: string[]) => {
      const copy = [...r];
      while (copy.length < width) copy.push(' ');
      return copy;
    };

    const header = pad(grid[0]!);
    const bodyRows = grid.slice(1).map(pad);

    const lines = [
      `| ${header.join(' | ')} |`,
      `| ${Array.from({ length: width }, () => '---').join(' | ')} |`,
      ...bodyRows.map((r) => `| ${r.join(' | ')} |`),
    ];
    return `\n${lines.join('\n')}\n\n`;
  }

  function renderAnchor(el: Element, indent: string): string {
    const href = el.getAttribute('href') ?? '';
    const inner = inlineOnly(
      Array.from(el.childNodes).map((c) => walk(c, indent)).join('')
    );

    // Internal note link. The GUID in the href is meaningless outside
    // Evernote - it is not exported on the target note - but Evernote
    // writes the target's title as the link text, so that is the handle
    // we resolve against.
    if (/^evernote:/i.test(href)) {
      // The title as typed, with no escape, so the link finds the note.
      const label = inlineOnly(el.textContent ?? '') || 'Untitled';
      ctx.flags.noteLinks++;
      return noteLink(label, label);
    }

    const label = inner || escapeMarkdownText(href);
    if (!href || isUnsafeUrl(href) || /^pn:/i.test(stripUrlControls(href).trim())) return label;
    const target = formatMarkdownLinkTarget(href);
    return target ? `[${label}](${target})` : label;
  }

  /** An `<en-media>` reference, resolved through the MD5 -> token map. */
  function renderMedia(el: Element, style: string): string {
    const hash = (el.getAttribute('hash') ?? '').toLowerCase();
    const mime = (el.getAttribute('type') ?? '').toLowerCase();
    const resource = ctx.media.get(hash);

    // A reference with no matching <resource> is a note Evernote exported
    // while the attachment was still only in the cloud (or an oversized
    // resource dropped while streaming). Count it so it is never lost silently.
    if (!resource) {
      ctx.flags.missingMedia++;
      return '';
    }
    const { token } = resource;

    if (mime.startsWith('image/')) return `\n\n![](${token})\n\n`;

    // The label must not carry brackets: a "]" ends the link early and
    // blobImport's rewrite would never find the file. The stored file keeps
    // its real name from the blob.
    const name = resource.name.replace(/[[\]]/g, '');
    let out = `\n\n[${name}](${token})\n\n`;

    // Voice notes carry Evernote's auto-transcription. It is real content
    // the user can search, so it comes across as a quote under the audio.
    const transcript = transcriptOf(style);
    if (transcript) {
      ctx.flags.transcripts++;
      out += transcript.split(/\r\n?|\n/).map((line) => `> ${escapeMarkdownText(line)}`).join('\n') + '\n\n';
    }
    return out;
  }

  function walk(node: Node, indent: string): string {
    if (node.nodeType === 1 && depth >= MAX_ENML_DEPTH) {
      const text = escapeTypedTags(flatText(node as Element));
      return text ? `\n${text}\n\n` : '';
    }
    depth++;
    try {
      return walkNode(node, indent);
    } finally {
      depth--;
    }
  }

  function walkNode(node: Node, indent: string): string {
    // Typed text: a `<word>` in it is text, not a tag.
    if (node.nodeType === 3) return escapeTypedTags(node.textContent ?? '');
    if (node.nodeType !== 1) return '';

    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    const style = el.getAttribute('style') ?? '';

    // The note's theme blob and any other hidden scaffolding. Evernote
    // parks a base64 `--en-chs` payload in a display:none div at the top
    // of every note written by the current editor.
    if (/display:\s*none/i.test(style)) return '';

    // Task blocks: replace with matching structured `<task>` records when the
    // export carries them; warn only when the block is a placeholder with no
    // task payload to recover.
    if (/--en-task-group:\s*true/i.test(style)) {
      const id = groupIdFromStyle(style);
      let group: EnexTask[] | undefined;
      if (id) {
        group = ctx.taskGroupsById.get(id);
        ctx.taskGroupsById.delete(id);
      } else {
        group = ctx.fallbackTaskGroups.shift();
      }
      if (group && group.length > 0) {
        const lines: string[] = [];
        for (const task of group) {
          if (ctx.placedTaskIds.has(task.idx)) continue;
          ctx.placedTaskIds.add(task.idx);
          ctx.flags.tasks++;
          lines.push(renderEnexTask(task, ctx.flags, msg));
        }
        return lines.length > 0 ? `\n${lines.join('\n')}\n\n` : '';
      }
      ctx.flags.taskBlocks++;
      return '';
    }

    if (/--en-codeblock:\s*true/i.test(style)) {
      const code = blockText(el);
      if (!code.trim()) return '';
      ctx.flags.codeBlocks++;
      const fence = codeTicks(code);
      return `\n${fence}\n${code}\n${fence}\n\n`;
    }

    if (/--en-formulablock:\s*true/i.test(style)) {
      const src = blockText(el).trim();
      if (!src) return '';
      ctx.flags.formulas++;
      return `\n$$${src}$$\n\n`;
    }

    if (/--en-highlight/i.test(style)) {
      const inner = Array.from(el.childNodes)
        .map((c) => walk(c, indent))
        .join('');
      if (!inner.trim()) return inner;
      ctx.flags.highlights++;
      return `==${inner.trim()}==`;
    }

    const children = () =>
      Array.from(el.childNodes).map((c) => walk(c, indent)).join('');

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

      case 'en-note':
        return children();

      case 'en-crypt':
        // Encrypted with a passphrase Evernote does not export. Leaving a
        // marker beats silently dropping a paragraph the user wrote.
        ctx.flags.encrypted++;
        return '\n`[encrypted text - decrypt it in Evernote and re-export]`\n\n';

      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        const text = inlineOnly(children());
        if (!text) return '';
        return `\n${'#'.repeat(Number(tag[1]))} ${text}\n\n`;
      }

      case 'strong':
      case 'b': {
        const inner = children();
        return inner.trim() ? `**${inner.trim()}**` : inner;
      }
      case 'em':
      case 'i': {
        const inner = children();
        return inner.trim() ? `*${inner.trim()}*` : inner;
      }
      case 'u': {
        const inner = children();
        if (!inner.trim()) return inner;
        ctx.flags.underline++;
        return `<u>${inner.trim()}</u>`;
      }
      case 's':
      case 'del':
      case 'strike': {
        const inner = children();
        return inner.trim() ? `~~${inner.trim()}~~` : inner;
      }
      case 'mark': {
        const inner = children();
        if (!inner.trim()) return inner;
        ctx.flags.highlights++;
        return `==${inner.trim()}==`;
      }
      case 'sup': {
        const inner = inlineOnly(children());
        return inner ? `<sup>${inner}</sup>` : '';
      }
      case 'sub': {
        const inner = inlineOnly(children());
        return inner ? `<sub>${inner}</sub>` : '';
      }
      case 'code': {
        // The raw text: a code span shows an escape as a backslash.
        const inner = inlineOnly(el.textContent ?? '');
        return inner ? markdownCodeSpan(inner) : '';
      }

      case 'pre': {
        const code = (el.textContent ?? '').replace(/\n+$/, '');
        if (!code.trim()) return '';
        ctx.flags.codeBlocks++;
        const fence = codeTicks(code);
        return `\n${fence}\n${code}\n${fence}\n\n`;
      }

      case 'br':
        return '\n';

      case 'hr':
        return '\n---\n\n';

      case 'img': {
        if (el.hasAttribute('data-en-media')) return renderMedia(el, style);
        const src = el.getAttribute('src') ?? '';
        const alt = escapeMarkdownText(inlineOnly(el.getAttribute('alt') ?? '').replace(/[[\]]/g, ''));
        const target = isUnsafeUrl(src) || /^pn:/i.test(stripUrlControls(src).trim()) ? '' : formatMarkdownLinkTarget(src);
        return target ? `\n\n![${alt}](${target})\n\n` : '';
      }

      case 'input': {
        // Legacy inline checkbox; skip items already lifted onto their parent list marker.
        if (!el.hasAttribute('data-en-todo') || consumedTodos.has(el)) return '';
        ctx.flags.checklists++;
        const checked = /^(true|checked)$/i.test(
          el.getAttribute('checked') ?? ''
        );
        return checked ? '- [x] ' : '- [ ] ';
      }

      case 'div':
      case 'p': {
        const inner = children();
        if (!inner.trim()) return '\n';
        if (/text-align|padding-left|margin-left/i.test(style)) {
          ctx.flags.droppedStyling++;
        }
        return `${inner.trim()}\n\n`;
      }

      case 'ul':
      case 'ol':
        return renderList(el, indent);

      case 'li':
        // Only reached for a stray <li> outside a list.
        return `- ${inlineOnly(children())}\n`;

      case 'blockquote': {
        const inner = children().trim();
        if (!inner) return '';
        const quoted = inner
          .split('\n')
          .map((l) => (l.trim() ? `> ${l}` : '>'))
          .join('\n');
        return `\n${quoted}\n\n`;
      }

      case 'table':
        return renderTable(el);

      case 'a':
        return renderAnchor(el, indent);

      case 'font':
      case 'span':
      default: {
        const inner = children();
        if (!inner.trim()) return inner;

        // Text color survives. The editor stores it as exactly this inline
        // span (TextStyleMarkdown in Editor.tsx), and Markdown({html:true})
        // hands the raw tag back to ProseMirror's DOMParser on load, which
        // rebuilds the TextStyle mark. Only span and font are checked: a
        // color on a block element would need the span to wrap that block's
        // whole markdown, and Evernote does not put it there anyway.
        if (tag === 'span' || tag === 'font') {
          const color = colorOf(el, style);
          if (color) {
            ctx.flags.colors++;
            // Push the surrounding whitespace outside the span, the way the
            // editor's own serializer does (expelEnclosingWhitespace), so a
            // trailing space inside the tag cannot weld two words together.
            const [, lead = '', body = '', trail = ''] =
              inner.match(/^(\s*)([\s\S]*?)(\s*)$/) ?? [];
            return `${lead}<span style="color: ${color}">${body}</span>${trail}`;
          }
        }

        if (/font-size|font-family|(?<!-)color\s*:|background-color/i.test(style)) {
          ctx.flags.droppedStyling++;
        }
        return inner;
      }
    }
  }

  const md = Array.from(bodyEl.childNodes)
    .map((c) => walk(c, ''))
    .join('');

  return (
    md
      // Evernote pads with non-breaking spaces where it wants visual
      // spacing. They are invisible in the editor but would survive into
      // the stored markdown as U+00A0, where they break word wrapping and
      // any later search on the text.
      .replace(/ /g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      // The legacy inline checkbox is one `<div>` per item, and every
      // `<div>` becomes its own paragraph, so a run of them would come out
      // as N single-item task lists instead of one list of N. Pulling the
      // adjacent lines together is enough for tiptap-markdown to parse them
      // as one. The lookahead leaves the blank line before whatever follows
      // the run, so the paragraph after a checklist is not swallowed into it.
      .replace(/^([-*+] \[[ xX]\][^\n]*)\n\n(?=[-*+] \[[ xX]\])/gm, '$1\n')
      .trim()
  );
}

/* ------------------------------------------------------------------ */
/* ENEX parsing                                                       */
/* ------------------------------------------------------------------ */

/** One `<resource>` from an ENEX note. */
interface EnexResource {
  payload: EnexPayload;
  mime: string;
  name: string;
}

interface EnexNote {
  guid: string;
  title: string;
  enml: string;
  tags: string[];
  createdAt: string | null;
  updatedAt: string | null;
  sourceUrl: string;
  place: NoteLocation | undefined;
  reminderTime: string | null;
  reminderDone: string | null;
  reminderOrder: string | null;
  tasks: EnexTask[];
  resources: EnexResource[];
}

/**
 * Parse one `<note>` chunk in XML mode, not HTML mode: the ENML body arrives inside a CDATA
 * section, which the HTML parser turns into a bogus comment, discarding the note's content. A parse
 * failure costs one note, not the file.
 */
function parseNoteChunk(chunk: EnexRecord): EnexNote | null {
  const doc = new DOMParser().parseFromString(chunk.xml, 'application/xml');
  if (doc.querySelector('parsererror')) return null;
  const note = doc.documentElement;
  if (!note) return null;

  const attrs = childOf(note, 'note-attributes');
  const attr = (name: string): string => childText(attrs, name);

  const resources: EnexResource[] = [];
  for (const res of childrenOf(note, 'resource')) {
    const payload = chunk.payloads[Number(childText(res, 'data')) - 1];
    if (!payload) continue;
    const mime = childText(res, 'mime') || 'application/octet-stream';
    const fileName = childText(childOf(res, 'resource-attributes'), 'file-name');
    resources.push({
      payload,
      mime,
      name: fileName || `attachment.${extFromMime(mime)}`,
    });
  }

  const tasks = parseEnexTasks(note, parseEnexDate);

  return {
    guid: childText(note, 'guid'),
    title: childText(note, 'title'),
    enml: childText(note, 'content'),
    tags: childrenOf(note, 'tag')
      .map((t) => normalizeTag(t.textContent ?? ''))
      .filter(Boolean),
    createdAt: parseEnexDate(childText(note, 'created')),
    updatedAt: parseEnexDate(childText(note, 'updated')),
    sourceUrl: attr('source-url'),
    // The place Evernote recorded when the note was made, with its name when
    // it has one.
    place: importedLocation(attr('latitude'), attr('longitude'), attr('place-name')),
    reminderTime: parseEnexDate(attr('reminder-time')),
    reminderDone: parseEnexDate(attr('reminder-done-time')),
    reminderOrder: attr('reminder-order') || null,
    tasks,
    resources,
  };
}

/* ------------------------------------------------------------------ */
/* File reading                                                       */
/* ------------------------------------------------------------------ */

async function readInput(
  file: File,
  budget: ImportBudget,
  progress: (msg: string) => void,
  signal?: AbortSignal,
) {
  const name = file.name.toLowerCase();

  if (ENEX_EXT.test(name)) {
    progress(msg('readingExport'));
    return [{ notebook: notebookName(file.name), source: file }];
  }

  if (!name.endsWith('.zip')) {
    throw new Error(msg('unrecognizedFile'));
  }

  progress(i18n.t('importLog:shared.readingZip'));
  const zip = await openZip(file, budget, undefined, signal);
  const entries = Object.entries(zip.files).filter(
    ([path, entry]) => !entry.dir && !isJunkEntry(path) && ENEX_EXT.test(path)
  );

  if (entries.length === 0) {
    const hasHtml = Object.keys(zip.files).some((p) => /\.html?$/i.test(p));
    throw new Error(
      hasHtml ? msg('zipHoldsHtml') : msg('zipNoEnex')
    );
  }

  return entries.map(([path, source]) => ({ notebook: notebookName(path), source }));
}

/* ------------------------------------------------------------------ */
/* Public importer                                                    */
/* ------------------------------------------------------------------ */

export const parseEvernote = withBareLinks(readEvernote);

async function readEvernote(
  file: File,
  onProgress?: (msg: string) => void,
  signal?: AbortSignal,
): Promise<ParsedImport> {
  signal?.throwIfAborted();
  const budget = new ImportBudget();
  function report(line: string) {
    onProgress?.(line);
    signal?.throwIfAborted();
  }
  const files = await readInput(file, budget, report, signal);

  const flags = emptyFlags();
  const blobs = new Map<string, ImportBlob>();
  const notes: ImportedNote[] = [];
  const warnings: string[] = [];

  // Several .enex files means several notebooks, and Evernote names each
  // export after its notebook. One file is one notebook too, so it gets a
  // folder either way - the name is information the user chose to keep.
  const { folders, dirToFolderId } = buildFolderTree(
    files.map((f) => f.notebook).filter(Boolean)
  );

  let blobBytes = 0;
  let imageCount = 0;
  let attachmentCount = 0;
  let malformed = 0;
  let incomplete = false;
  let blobIndex = 0;
  let oversizedMedia = 0;
  let bytesRead = 0;
  const total = ENEX_EXT.test(file.name) ? ` / ${formatBytes(file.size)}` : '';
  function progress(bytes: number) {
    bytesRead += bytes;
    if (onProgress) report(`${msg('readingExport')} ${formatBytes(bytesRead)}${total}`);
  }

  for (const enex of files) {
    signal?.throwIfAborted();
    const result = await readEnex(enex.source, budget, chunk => {
      const parsed = parseNoteChunk(chunk);
      if (!parsed) {
        malformed++;
        return;
      }

      const media: ConvCtx['media'] = new Map();
      for (const res of parsed.resources) {
        media.set(res.payload.hash, { ...res, token: blobToken(blobIndex++) });
      }
      const doc = new DOMParser().parseFromString(
        normalizeEnml(parsed.enml),
        'text/html'
      );
      const { taskGroupsById, fallbackTaskGroups } = prepareTaskGroups(doc.body, parsed.tasks);
      const placedTaskIds = new Set<number>();
      let body = enmlToMarkdown(doc.body, {
        media,
        flags,
        taskGroupsById,
        fallbackTaskGroups,
        placedTaskIds,
      });

      // Keep any `<task>` records whose group was absent from `<content>` (e.g.
      // exports without a `--en-task-group` placeholder or standalone note tasks).
      const unplacedTasks = sortEnexTasks(parsed.tasks.filter((t) => !placedTaskIds.has(t.idx)));
      if (unplacedTasks.length > 0) {
        const taskLines = unplacedTasks.map((t) => {
          flags.tasks++;
          return renderEnexTask(t, flags, msg);
        });
        body = body ? `${body}\n\n${taskLines.join('\n')}` : taskLines.join('\n');
      }

      for (const { token, payload, mime, name } of media.values()) {
        if (!isBlobReferenced(token, body)) continue;
        const data = payload.bytes();
        blobs.set(token, { data, mime, name });
        blobBytes += data.length;
        if (mime.startsWith('image/')) imageCount++;
        else attachmentCount++;
      }

      // A note-level reminder becomes a task at the top of the note.
      if (parsed.reminderTime || parsed.reminderOrder) {
        const done = Boolean(parsed.reminderDone);
        const due = parsed.reminderTime
          ? ` (due ${toLocalIso(new Date(parsed.reminderTime))})`
          : '';
        const label = escapeTypedTags(parsed.title.trim()) || 'Reminder';
        flags.reminders++;
        body = `- [${done ? 'x' : ' '}] ${label}${due}\n\n${body}`;
      }

      if (parsed.sourceUrl) {
        flags.sourceUrls++;
        const source = parsed.sourceUrl;
        const safeUrl = /^https?:\/\/[^\s<>]+$/i.test(source) && stripUrlControls(source) === source;
        const reference = safeUrl ? `<${source}>` : escapeMarkdownText(source.replace(/[\r\n]+/g, ' '));
        body = `${body}\n\nSource: ${reference}`;
      }

      // Bare URLs become links after the parse (withBareLinks).
      body = body.trim();

      const fallback = new Date().toISOString();
      const createdAt = parsed.createdAt ?? parsed.updatedAt ?? fallback;
      const note: ImportedNote = {
        title: parsed.title,
        body,
        tags: parsed.tags,
        createdAt,
        updatedAt: parsed.updatedAt ?? createdAt,
        ...(parsed.guid ? { sourceKey: parsed.guid } : {}),
        ...(parsed.place ? { trackers: { [LOCATION_KEY]: parsed.place } } : {}),
      };
      if (parsed.place) flags.places++;

      if (enex.notebook) {
        note.folderId = dirToFolderId.get(enex.notebook) ?? null;
        note.folderPath = [enex.notebook];
      }
      notes.push(note);
      if (onProgress && notes.length % 25 === 0) report(msg('parsed', { count: notes.length }));
    }, progress, signal);
    incomplete ||= result.incomplete;
    malformed += result.malformed;
    oversizedMedia += result.oversizedMedia;
    if (result.oversizedNote) warnings.push(i18n.t('importLog:shared.partLeftOut', { file: enex.source.name }));
  }

  if (notes.length === 0) {
    throw new Error(incomplete ? msg('malformed', { count: malformed }) : warnings[0] ?? msg('noNotes'));
  }

  /* ---------------- warnings & transforms ---------------- */

  if (oversizedMedia) warnings.push(mediaTooLargeWarning(oversizedMedia));
  const missingUnaccountedMedia = Math.max(0, flags.missingMedia - oversizedMedia);
  if (missingUnaccountedMedia > 0) {
    warnings.push(msg('missingMedia', { count: missingUnaccountedMedia }));
  }
  if (flags.taskBlocks > 0) {
    warnings.push(
      msg('taskBlocks', { count: flags.taskBlocks })
    );
  }
  if (flags.taskUnsupportedRepeats > 0) {
    warnings.push(
      msg('taskUnsupportedRepeats', { count: flags.taskUnsupportedRepeats })
    );
  }
  if (flags.taskUnsupportedReminders > 0) {
    warnings.push(
      msg('taskUnsupportedReminders', { count: flags.taskUnsupportedReminders })
    );
  }
  if (flags.encrypted > 0) {
    warnings.push(
      msg('encrypted', { count: flags.encrypted })
    );
  }
  if (malformed > 0) {
    warnings.push(
      msg('malformed', { count: malformed })
    );
  }
  const transforms: string[] = [];
  if (folders.length > 0) {
    const filed = notes.filter((n) => n.folderId).length;
    transforms.push(
      i18n.t('importLog:shared.foldersFromNotebooks', { count: folders.length, filed: i18n.t('importLog:shared.filedNotes', { count: filed }) })
    );
  }
  const tagged = notes.filter((n) => n.tags.length > 0).length;
  if (tagged > 0) {
    transforms.push(i18n.t('importLog:shared.tags', { count: tagged }));
  }
  if (flags.noteLinks > 0) {
    transforms.push(
      i18n.t('importLog:shared.noteLinks', { count: flags.noteLinks })
    );
  }
  if (flags.checklists > 0) {
    transforms.push(
      i18n.t('importLog:shared.checklists', { count: flags.checklists })
    );
  }
  if (flags.tasks > 0) {
    transforms.push(msg('tasks', { count: flags.tasks }));
  }
  if (flags.taskReminders > 0) {
    transforms.push(msg('taskReminders', { count: flags.taskReminders }));
  }
  if (flags.reminders > 0) {
    transforms.push(
      msg('reminders', { count: flags.reminders })
    );
  }
  if (flags.places > 0) {
    transforms.push(i18n.t('importLog:shared.places', { count: flags.places }));
  }
  if (flags.tables > 0) {
    transforms.push(
      msg('tables', { count: flags.tables })
    );
  }
  if (flags.codeBlocks > 0) {
    transforms.push(i18n.t('importLog:shared.codeBlocks', { count: flags.codeBlocks }));
  }
  if (flags.formulas > 0) {
    transforms.push(
      msg('formulas', { count: flags.formulas })
    );
  }
  if (flags.highlights > 0) {
    transforms.push(msg('highlight'));
  }
  if (flags.colors > 0) {
    transforms.push(
      msg('colors', { count: flags.colors })
    );
  }
  if (flags.underline > 0) {
    transforms.push(i18n.t('importLog:shared.underline'));
  }
  if (flags.transcripts > 0) {
    transforms.push(
      msg('transcripts', { count: flags.transcripts })
    );
  }
  if (flags.sourceUrls > 0) {
    transforms.push(
      msg('sourceUrls', { count: flags.sourceUrls })
    );
  }
  if (imageCount > 0) {
    transforms.push(i18n.t('importLog:shared.foundImages', { count: imageCount }));
  }
  if (attachmentCount > 0) {
    transforms.push(
      i18n.t('importLog:shared.foundAttachments', { count: attachmentCount })
    );
  }
  if (flags.droppedStyling > 0) {
    transforms.push(
      msg('droppedStyling')
    );
  }

  return {
    notes,
    warnings,
    transforms,
    source: 'evernote',
    blobBytes,
    blobs: blobs.size > 0 ? blobs : undefined,
    folders,
  };
}
