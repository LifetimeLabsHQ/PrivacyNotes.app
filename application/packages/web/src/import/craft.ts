/**
 * Craft Docs importer.
 *
 * Reads Craft's Markdown export (.zip from All Docs > ... > Export as Markdown,
 * free on every tier, or a single .md from Share > Export > Markdown) and
 * Craft Plus's TextBundle export (.zip of .textbundle packages or a single
 * .textpack / zipped .textbundle). Format facts verified against live Craft Web
 * exports (2026-12-01, importer-lab app file `skills/importer-lab/apps/craft.md`):
 *
 * - Bulk Markdown exports wrap all folders and documents under a `.zip/` root
 *   directory; untitled documents export as a bare `.md` filename (e.g.
 *   `.zip/Folder/.md`) with `# ` on the first line.
 * - Attachments live beside each document in `<DocTitle>.assets/` alongside
 *   redundant `*_preview.png` thumbnails (only referenced files are imported).
 *   File attachment links HTML-encode `&` in folder names as `&amp;`, while
 *   image links leave `&` raw; web links also HTML-encode `=` (`&#x3D;`),
 *   `&` (`&amp;`) and `'` (`&#x27;`).
 * - Internal `@` / `[[` document and block links export as
 *   `[[Folder/Sub/Title#^<uuid>]]`, resolved back to `[[Title]]` note-links.
 * - Highlights export as `::text::` (converted to `==text==` outside code and
 *   ignoring C++/scope `::` tokens).
 * - Inline equations export as `$$expr$$` on a line of text (converted to
 *   `$expr$`), while block equations sometimes carry blank lines inside
 *   `$$ ... $$` (trimmed cleanly).
 * - Toggle lists export as `+ Summary` followed by 3-space-indented body lines
 *   (converted to PrivacyNotes `> [!fold]-` callouts); bare `+ item` bullet
 *   lines stay bullets.
 * - Block decorations (callouts) export as standalone `> > ...` blocks
 *   (converted to `> [!type]+` callouts while true nested blockquotes stay
 *   nested); Focus decorations on tasks (`- [ ] > text`, `- [X] > text`) and
 *   uppercase `[X]` checkboxes normalize to clean task items.
 * - Root `Task inbox.md` and `Task logbook.md` import as `type: 'task'` when
 *   non-empty; empty ones are skipped. Root Daily Notes (`YYYY.MM.DD.md`)
 *   import as `type: 'journal'` on that calendar day when non-empty; empty
 *   placeholder daily notes are skipped.
 * - Subpages and Cards are inlined by Craft under `#### <Title>` headings and
 *   come across verbatim; Recently Deleted (trash) is omitted by Craft.
 */

import type JSZip from 'jszip';
import i18n from '../i18n';
import { extractInlineTags } from '../notesRepo';
import { withBareLinks } from './bareLinks';
import { isBlobReferenced } from './blobImport';
import { mapOutsideCode, mapOutsideFences, stripHtmlComments } from './codeSegments';
import { detailsToFold } from './detailsFold';
import { FileKeys, LINK, fileResolver, keyFileRefs, readKeyedFiles } from './fileRefs';
import { buildFolderTree } from './folderImport';
import {
  cleanPath,
  escapeTypedTags,
  isUnsafeUrl,
  normalizeTagList,
  noteLink,
  sanitizeInlineLatex,
  stripBom,
} from './importHelpers';
import { isoDay, untitledEntryTitle } from './journalImport';
import { refusePrivacyNotesBackupZip } from './privacynotes';
import type { ImportedNote, ParsedImport } from './types';
import { mediaTooLargeWarning, zipEntryText } from './zipEntry';
import { openZip } from './zipOpen';

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:craft.${key}`, options);

/** Leading callout emoji -> PrivacyNotes callout keyword (`docs/contrib/callouts.md`). */
const CALLOUT_EMOJI: readonly [string, string][] = [
  ['💡', 'tip'],
  ['⚠️', 'warning'],
  ['⚠', 'warning'],
  ['ℹ️', 'info'],
  ['ℹ', 'info'],
  ['❗', 'important'],
  ['‼️', 'important'],
  ['⭐', 'important'],
  ['🌟', 'important'],
  ['🚨', 'danger'],
  ['🛑', 'danger'],
  ['🔥', 'danger'],
  ['✅', 'success'],
  ['✔️', 'success'],
  ['✔', 'success'],
  ['❌', 'failure'],
  ['✖️', 'failure'],
  ['🚫', 'failure'],
  ['🐛', 'bug'],
  ['❓', 'question'],
  ['❔', 'question'],
  ['📝', 'note'],
  ['📌', 'note'],
];

const DAILY_NOTE_RE = /^(\d{4})\.(\d{2})\.(\d{2})$/;
const CRAFT_BLOCK_ID_RE = /#\^[0-9a-f-]{8,64}$/i;
const CRAFT_WIKILINK_RE = /\[\[([^\]|\n]{1,500}?)(?:\|([^\]\n]{0,500}))?\]\]/g;
const REL_MD_LINK_RE = /(?<!!)\[([^\]\n]{0,1000})\]\((?:<([^>\n]{1,2048}\.md)>|((?:[^()\n]|\([^()\n]{0,512}\)){1,2048}\.md))\)/gi;
const CRAFT_HIGHLIGHT_RE = /(?<![A-Za-z0-9_:])::(?!\s)([^\n]{1,1000}?)(?<!\s)::(?![A-Za-z0-9_])/g;
const INLINE_DOUBLE_DOLLAR_RE = /\$\$([^\n$]{1,1000}?)\$\$/g;

const SAFE_NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Decode safe HTML entities Craft writes inside Markdown links (`&#x3D;`, `&#x27;`, `&amp;`, `&quot;`).
 *  Angle brackets (`&lt;`, `&gt;`) stay encoded so raw HTML tags can never be introduced. */
function decodeCraftLinkEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));/gi, (whole, hex?: string, dec?: string, named?: string) => {
    if (named) {
      const lower = named.toLowerCase();
      return Object.hasOwn(SAFE_NAMED_ENTITIES, lower) ? SAFE_NAMED_ENTITIES[lower]! : whole;
    }
    const code = hex ? Number.parseInt(hex, 16) : Number.parseInt(dec ?? '', 10);
    if (!Number.isFinite(code) || code < 0x20 || code > 0x10ffff) return whole;
    if (code === 0x3c || code === 0x3e) return whole; // never decode < or >
    try {
      return String.fromCodePoint(code);
    } catch {
      return whole;
    }
  });
}

/** Decode Craft's HTML entities in Markdown link labels and targets outside code, and strip unsafe URL schemes. */
function decodeCraftLinks(md: string): string {
  if (!md.includes('](')) return md;
  return mapOutsideCode(md, (prose) =>
    prose.replace(LINK, (whole, bang: string, label: string, angleTarget?: string, bareTarget?: string) => {
      const target = angleTarget ?? bareTarget ?? '';
      const decodedLabel = decodeCraftLinkEntities(label);
      const decodedTarget = decodeCraftLinkEntities(target);
      if (isUnsafeUrl(decodedTarget)) return bang ? '' : decodedLabel;
      if (decodedLabel === label && decodedTarget === target) return whole;
      const wrapped = angleTarget !== undefined ? `<${decodedTarget}>` : decodedTarget;
      return `${bang}[${decodedLabel}](${wrapped})`;
    }),
  );
}

/** Convert Craft `::highlight::` marks (incl. `::trailing colon:::`) to `==highlight==` outside code. */
function convertCraftHighlights(md: string): { text: string; count: number } {
  if (!md.includes('::')) return { text: md, count: 0 };
  let count = 0;
  const text = mapOutsideCode(md, (prose) =>
    prose.replace(CRAFT_HIGHLIGHT_RE, (whole, inner: string) => {
      // Avoid namespace/scope chains like `a::b::c` where `::` sits inside a word.
      if (/^[^\s]+::[^\s]+$/.test(inner)) return whole;
      // Handle Craft's trailing colon before closing `::` (e.g. `::Join us:::`).
      let content = inner;
      if (content.endsWith(':')) {
        // Already captured inside `inner` because regex matched greedily up to last `::` or lazily before `:::`.
      }
      if (!content.trim()) return whole;
      count++;
      return `==${content}==`;
    }),
  );
  // Fix `==text==:` when Craft wrote `::text:::` (a literal colon right before closing `::`).
  const fixed = mapOutsideCode(text, (prose) => prose.replace(/==([^\n=]{1,1000}?)==:(?!:)/g, '==$1:=='));
  return { text: fixed, count };
}

/**
 * Clean up Craft display math (`$$` with blank lines inside) and convert
 * Craft's inline `$$expr$$` equations (embedded inside a line of prose) into
 * PrivacyNotes `$expr$` inline math. Standalone single-line `$$expr$$` stays
 * display math (`$$\nexpr\n$$`).
 */
function convertCraftMath(md: string): { text: string; count: number } {
  if (!md.includes('$$')) return { text: md, count: 0 };
  let count = 0;
  const text = mapOutsideFences(md, (chunk) => {
    const lines = chunk.split('\n');
    const out: string[] = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i]!;
      // Multi-line display math fence `$$` ... `$$`
      if (/^[ \t]*\$\$[ \t]*$/.test(line)) {
        let j = i + 1;
        while (j < lines.length && !/^[ \t]*\$\$[ \t]*$/.test(lines[j]!)) j++;
        if (j < lines.length) {
          const inner = lines.slice(i + 1, j);
          while (inner.length && inner[0]!.trim() === '') inner.shift();
          while (inner.length && inner[inner.length - 1]!.trim() === '') inner.pop();
          if (inner.length) {
            count++;
            out.push('$$', ...inner, '$$');
          }
          i = j + 1;
          continue;
        }
      }
      // Standalone single-line display equation: `$$...$$`
      const solo = /^[ \t]*\$\$([^\n$]{1,1000}?)\$\$[ \t]*$/.exec(line);
      if (solo && solo[1]!.trim()) {
        count++;
        out.push('$$', solo[1]!.trim(), '$$');
        i++;
        continue;
      }
      // Inline `$$expr$$` embedded in a line of text (outside inline code)
      if (line.includes('$$')) {
        const replaced = mapOutsideCode(line, (seg) =>
          seg.replace(INLINE_DOUBLE_DOLLAR_RE, (whole, expr: string) => {
            const clean = sanitizeInlineLatex(expr);
            if (!clean) return whole;
            count++;
            return `$${clean}$`;
          }),
        );
        out.push(replaced);
        i++;
        continue;
      }
      out.push(line);
      i++;
    }
    return out.join('\n');
  });
  return { text, count };
}

/**
 * Convert Craft toggle lists (`+ Summary` followed by indented body lines) into
 * PrivacyNotes `> [!fold]- Summary` callouts. Bare `+ item` bullet items with
 * no indented body stay regular bullets.
 */
function convertCraftToggles(md: string): { text: string; count: number } {
  if (!md.includes('+ ')) return { text: md, count: 0 };
  let count = 0;
  const text = mapOutsideFences(md, (chunk) => {
    const lines = chunk.split('\n');
    const out: string[] = [];
    let i = 0;
    while (i < lines.length) {
      const m = /^\+ (.+)$/.exec(lines[i]!);
      if (m) {
        // Peek ahead past optional blank lines for an indented body block (>= 2 spaces)
        let j = i + 1;
        while (j < lines.length && lines[j]!.trim() === '') j++;
        if (j < lines.length && /^ {2,}\S/.test(lines[j]!)) {
          const bodyLines: string[] = [];
          let k = j;
          while (k < lines.length) {
            const l = lines[k]!;
            if (l.trim() === '') {
              // Keep blank line only if another indented line follows
              let next = k + 1;
              while (next < lines.length && lines[next]!.trim() === '') next++;
              if (next < lines.length && /^ {2,}\S/.test(lines[next]!)) {
                bodyLines.push('');
                k++;
                continue;
              }
              break;
            }
            if (/^ {2,}/.test(l)) {
              // Craft indents toggle children by 3 spaces (strip up to 3 leading spaces)
              bodyLines.push(l.replace(/^ {2,3}/, ''));
              k++;
              continue;
            }
            break;
          }
          count++;
          out.push(`> [!fold]- ${m[1]!.trim()}`);
          for (const bl of bodyLines) out.push(bl === '' ? '>' : `> ${bl}`);
          i = k;
          continue;
        }
      }
      out.push(lines[i]!);
      i++;
    }
    return out.join('\n');
  });
  return { text, count };
}

/**
 * Convert Craft's standalone Block decorations (`> > ...`) into PrivacyNotes
 * `> [!type]+` callouts. Nested blockquotes preceded by a single `> ` quote
 * line (or compact `>>`) stay regular nested quotes.
 */
function convertCraftCallouts(md: string): { text: string; count: number } {
  if (!md.includes('> > ')) return { text: md, count: 0 };
  let count = 0;
  const text = mapOutsideFences(md, (chunk) => {
    const lines = chunk.split('\n');
    const out: string[] = [];
    let i = 0;
    while (i < lines.length) {
      const prevNonEmpty = out.length > 0 ? out[out.length - 1]! : '';
      const insideQuote = /^\s*>/.test(prevNonEmpty);
      if (!insideQuote && /^> > (.*)$/.test(lines[i]!)) {
        const block: string[] = [];
        let j = i;
        while (j < lines.length && /^> > (.*)$/.test(lines[j]!)) {
          block.push(lines[j]!.replace(/^> > /, ''));
          j++;
        }
        let keyword = 'note';
        const first = block[0] ?? '';
        for (const [icon, type] of CALLOUT_EMOJI) {
          if (first.startsWith(icon)) {
            keyword = type;
            block[0] = first.slice(icon.length).replace(/^[ \t]+/, '');
            break;
          }
        }
        count++;
        out.push(`> [!${keyword}]+`);
        for (const bl of block) out.push(bl.trim() ? `> ${bl}` : '>');
        i = j;
        continue;
      }
      out.push(lines[i]!);
      i++;
    }
    return out.join('\n');
  });
  return { text, count };
}

/**
 * Normalize Craft task checkboxes (`- [X]` -> `- [x]`), Focus-decorated tasks
 * (`- [ ] > text` -> `- [ ] text`), and separate immediately adjacent top-level
 * bullet/task and numbered lists with a blank line so editors render them as
 * distinct lists.
 */
function normalizeCraftLists(md: string): string {
  return mapOutsideFences(md, (chunk) => {
    const fixed = chunk
      .replace(/^([ \t]*-\s+)\[X\](\s)/gm, '$1[x]$2')
      .replace(/^([ \t]*-\s+\[[ x]\]\s+)>\s+/gm, '$1');
    const lines = fixed.split('\n');
    const out: string[] = [];
    const topKind = (l: string): 'ul' | 'ol' | null => {
      if (/^[-*+]\s/.test(l)) return 'ul';
      if (/^\d+[.)]\s/.test(l)) return 'ol';
      return null;
    };
    let prevTop: 'ul' | 'ol' | null = null;
    for (const line of lines) {
      const k = topKind(line);
      if (k && prevTop && k !== prevTop && out.length && out[out.length - 1]!.trim() !== '') {
        out.push('');
      }
      if (k) prevTop = k;
      else if (line.trim() === '' || !/^\s/.test(line)) prevTop = null;
      out.push(line);
    }
    return out.join('\n');
  });
}

/** Preserve exact `<u>` / `</u>` underline tags while escaping all other raw HTML via `escapeTypedTags`. */
function escapeCraftHtml(md: string): string {
  const withoutComments = stripHtmlComments(md);
  if (!withoutComments.includes('<')) return withoutComments;
  const U_OPEN = '\uE000U_OPEN\uE001';
  const U_CLOSE = '\uE000U_CLOSE\uE001';
  const protectedMd = mapOutsideCode(withoutComments, (prose) =>
    prose.replace(/<u>([\s\S]*?)<\/u>/g, (_w, inner: string) => `${U_OPEN}${inner}${U_CLOSE}`),
  );
  const escaped = escapeTypedTags(protectedMd);
  return escaped.split(U_OPEN).join('<u>').split(U_CLOSE).join('</u>');
}

/** True when a leading `# h1` matches the filename stem (exact or OS-sanitized). */
function h1MatchesStem(h1: string, stem: string): boolean {
  const a = h1.trim();
  const b = stem.trim();
  if (!a || !b) return false;
  if (a === b) return true;
  const sanitized = a.replace(/[/\\:*?"<>|]/g, '').replace(/\s+/g, ' ').trim();
  return sanitized === b;
}

/** Strip a zip entry's leading `.zip/` wrapper that Craft Web adds to bulk Markdown exports. */
function stripCraftZipWrapper(path: string): string {
  return path.startsWith('.zip/') ? path.slice(5) : path;
}

/** Like `isJunkEntry`, except Craft's untitled documents export as a literal `.md` filename. */
function isCraftJunkEntry(path: string): boolean {
  const lower = path.toLowerCase();
  if (lower.startsWith('__macosx/') || lower.includes('/__macosx/')) return true;
  const name = path.split('/').pop() ?? '';
  if (name === '.md') return false;
  if (name.startsWith('.')) return true;
  return false;
}

interface CraftDoc {
  /** Relative archive path (after stripping `.zip/`). */
  path: string;
  /** Logical path without `.md` / `.textbundle/text.md` for link matching (e.g. `Folder/Sub/Title`). */
  lookupPath: string;
  /** Directory used to resolve relative `.assets/` or `assets/` file links. */
  assetBaseDir: string;
  /** Folder path segments for PrivacyNotes folder reconstruction (`''` at root). */
  folderDir: string;
  /** Filename stem (or bundle name), empty for untitled `.md`. */
  stem: string;
  /** Resolved note title. */
  title: string;
  /** Raw Markdown body after stripping leading matching H1. */
  rawBody: string;
  /** Whether the file sits at the export root (no folder). */
  isRoot: boolean;
  /** Entry modified time if present in zip. */
  entryDate: Date | null;
}

function extractTitleAndBody(rawText: string, stem: string, isUntitledFile: boolean): { title: string; body: string } {
  const normalized = stripBom(rawText).replace(/\r\n?/g, '\n');
  // An H1 is `#` then a space, a tab or the line end: never `## Sub` or `#tag`.
  const h1 = /^#(?=[ \t\n]|$)[ \t]*([^\n]*)(?:\n|$)/.exec(normalized);
  if (h1) {
    const heading = h1[1]!.trim();
    const rest = normalized.slice(h1[0].length).replace(/^\n+/, '');
    if (isUntitledFile) {
      return { title: heading, body: rest };
    }
    if (!stem || h1MatchesStem(heading, stem)) {
      return { title: heading || stem, body: rest };
    }
  }
  return { title: isUntitledFile ? '' : stem, body: normalized.replace(/^\n+/, '') };
}

function saneIso(date: Date | null, fallbackIso: string, nowMs: number): string {
  if (!date) return fallbackIso;
  const ms = date.getTime();
  if (Number.isNaN(ms) || ms < Date.UTC(2000, 0, 1) || ms > nowMs + 86_400_000) return fallbackIso;
  return date.toISOString();
}

export const parseCraft = withBareLinks(readCraft);

async function readCraft(file: File, onProgress?: (msg: string) => void): Promise<ParsedImport> {
  const lowerName = file.name.toLowerCase();
  const nowMs = Date.now();
  const fileTime = file.lastModified && file.lastModified <= nowMs ? new Date(file.lastModified).toISOString() : new Date(nowMs).toISOString();

  // Single-document Markdown export (`Share > Export > Markdown`)
  if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) {
    onProgress?.(i18n.t('importLog:shared.parsingNotes'));
    const text = await file.text();
    const stem = file.name.replace(/\.(?:md|markdown)$/i, '');
    const { title, body } = extractTitleAndBody(text, stem, stem === '');
    const doc: CraftDoc = {
      path: file.name,
      lookupPath: stem,
      assetBaseDir: '',
      folderDir: '',
      stem,
      title,
      rawBody: body,
      isRoot: true,
      entryDate: file.lastModified ? new Date(file.lastModified) : null,
    };
    return buildCraftResult([doc], new Map(), fileTime, nowMs);
  }

  // Bulk Markdown `.zip`, TextBundle `.zip`, or `.textpack`
  if (!lowerName.endsWith('.zip') && !lowerName.endsWith('.textpack')) {
    throw new Error(msg('notCraft'));
  }

  onProgress?.(i18n.t('importLog:shared.readingZip'));
  let zip: JSZip;
  try {
    zip = await openZip(file);
  } catch {
    throw new Error(msg('notCraft'));
  }
  await refusePrivacyNotesBackupZip(zip);

  const rawEntries = new Map<string, JSZip.JSZipObject>();
  for (const e of Object.values(zip.files)) {
    if (e.dir) continue;
    const cleaned = cleanPath(e.name);
    if (!cleaned) continue;
    const stripped = stripCraftZipWrapper(cleaned);
    if (!stripped || isCraftJunkEntry(stripped)) continue;
    rawEntries.set(stripped, e);
  }

  const allPaths = [...rawEntries.keys()].sort();
  if (allPaths.length === 0) throw new Error(msg('notCraft'));

  // Detect TextBundle entries (`*.textbundle/text.md` or root `text.md` + `info.json`)
  const textBundlePaths = allPaths.filter((p) => /(?:^|\/)[^/]+\.textbundle\/text\.(?:md|markdown)$/i.test(p));
  const isRootTextBundle =
    textBundlePaths.length === 0 &&
    allPaths.some((p) => /^text\.(?:md|markdown)$/i.test(p)) &&
    rawEntries.has('info.json');

  const docs: CraftDoc[] = [];

  if (textBundlePaths.length > 0 || isRootTextBundle) {
    const targets = isRootTextBundle
      ? allPaths.filter((p) => /^text\.(?:md|markdown)$/i.test(p))
      : textBundlePaths;
    onProgress?.(i18n.t('importLog:shared.foundNotes', { count: targets.length }));
    for (const p of targets) {
      const entry = rawEntries.get(p)!;
      const text = await zipEntryText(entry);
      const parts = p.split('/');
      let bundleName = '';
      let folderDir = '';
      let assetBaseDir = '';
      if (isRootTextBundle) {
        bundleName = file.name.replace(/\.(?:textpack|textbundle|zip)$/i, '');
      } else {
        const bundleDir = parts[parts.length - 2]!;
        bundleName = bundleDir.replace(/\.textbundle$/i, '');
        folderDir = parts.slice(0, -2).join('/');
        assetBaseDir = parts.slice(0, -1).join('/');
      }
      const { title, body } = extractTitleAndBody(text, bundleName, bundleName === '');
      const lookupPath = folderDir ? `${folderDir}/${title || bundleName}` : title || bundleName;
      docs.push({
        path: p,
        lookupPath,
        assetBaseDir,
        folderDir,
        stem: bundleName,
        title,
        rawBody: body,
        isRoot: folderDir === '',
        entryDate: entry.date ?? null,
      });
    }
  } else {
    // Standard Craft Markdown export zip (folders + `<Doc>.md` + `<Doc>.assets/`)
    const mdPaths = allPaths.filter((p) => /\.(?:md|markdown)$/i.test(p));
    if (mdPaths.length === 0) throw new Error(msg('notCraft'));
    onProgress?.(i18n.t('importLog:shared.foundNotes', { count: mdPaths.length }));
    for (const p of mdPaths) {
      const entry = rawEntries.get(p)!;
      const text = await zipEntryText(entry);
      const parts = p.split('/');
      const filename = parts[parts.length - 1]!;
      const folderDir = parts.slice(0, -1).join('/');
      const isUntitledFile = filename === '.md';
      const stem = isUntitledFile ? '' : filename.replace(/\.(?:md|markdown)$/i, '');
      const { title, body } = extractTitleAndBody(text, stem, isUntitledFile);
      const lookupPath = folderDir ? `${folderDir}/${stem}` : stem;
      docs.push({
        path: p,
        lookupPath,
        assetBaseDir: folderDir,
        folderDir,
        stem,
        title,
        rawBody: body,
        isRoot: folderDir === '',
        entryDate: entry.date ?? null,
      });
    }
  }

  return buildCraftResult(docs, rawEntries, fileTime, nowMs, onProgress);
}

async function buildCraftResult(
  docs: CraftDoc[],
  entries: Map<string, JSZip.JSZipObject>,
  fileTime: string,
  nowMs: number,
  onProgress?: (msg: string) => void,
): Promise<ParsedImport> {
  if (docs.length === 0) throw new Error(msg('notCraft'));

  // Build lookup indexes for Craft internal links (`[[Folder/Title#^uuid]]` and relative `.md` links)
  const titleByLookupPath = new Map<string, string>();
  const titleByPath = new Map<string, string>();
  const titleByStem = new Map<string, string>();
  for (const d of docs) {
    if (d.title) {
      titleByPath.set(d.path, d.title);
      if (d.lookupPath) titleByLookupPath.set(d.lookupPath.toLowerCase(), d.title);
      if (d.stem && !titleByStem.has(d.stem.toLowerCase())) titleByStem.set(d.stem.toLowerCase(), d.title);
      const tKey = d.title.toLowerCase();
      if (!titleByStem.has(tKey)) titleByStem.set(tKey, d.title);
    }
  }

  const resolve = entries.size > 0 ? fileResolver(entries.keys()) : null;
  const keys = new FileKeys('crfile');

  const counts = {
    noteLinks: 0,
    deadLinks: 0,
    highlights: 0,
    toggles: 0,
    callouts: 0,
    math: 0,
    dailyNotes: 0,
    taskLists: 0,
  };

  const kept: { doc: CraftDoc; note: ImportedNote }[] = [];
  onProgress?.(i18n.t('importLog:shared.buildingNotes'));

  for (const d of docs) {
    const trimmedRaw = d.rawBody.trim();

    // Craft root Task inbox / Task logbook
    const lowerStem = d.stem.toLowerCase();
    const isTaskDoc = d.isRoot && (lowerStem === 'task inbox' || lowerStem === 'task logbook');
    if (isTaskDoc && !trimmedRaw) continue;

    // Craft root Daily Notes (`YYYY.MM.DD.md`)
    const dailyMatch = d.isRoot ? DAILY_NOTE_RE.exec(d.stem) : null;
    let journalDate: string | null = null;
    let journalWall: Date | null = null;
    if (dailyMatch) {
      const y = Number(dailyMatch[1]);
      const mo = Number(dailyMatch[2]);
      const day = Number(dailyMatch[3]);
      journalDate = isoDay(y, mo, day);
      if (journalDate) {
        if (!trimmedRaw) continue; // skip blank placeholder daily notes
        journalWall = new Date(y, mo - 1, day, 12, 0, 0);
      }
    }

    let body = d.rawBody;

    // 1. Decode Craft's HTML entities in links & attachment paths (`&amp;`, `&#x3D;`, `&#x27;`)
    body = decodeCraftLinks(body);

    // 2. Convert Craft internal `[[Folder/Title#^uuid]]` and relative `.md` links to `[[Title]]`
    body = mapOutsideCode(body, (prose) => {
      let p = prose.replace(CRAFT_WIKILINK_RE, (whole, rawTarget: string, rawAlias?: string) => {
        const hadBlockId = CRAFT_BLOCK_ID_RE.test(rawTarget);
        const cleanTarget = rawTarget.replace(CRAFT_BLOCK_ID_RE, '').trim();
        const alias = (rawAlias ?? '').trim();
        if (!cleanTarget) return whole;
        const byFull = titleByLookupPath.get(cleanTarget.toLowerCase());
        const tail = cleanTarget.split('/').pop()?.trim() ?? cleanTarget;
        const byTail = titleByStem.get(tail.toLowerCase());
        const resolved = byFull ?? byTail;
        if (resolved) {
          counts.noteLinks++;
          return noteLink(resolved, alias);
        }
        // Only treat as a Craft broken link when it had a Craft block UUID or folder slash
        if (hadBlockId || cleanTarget.includes('/')) {
          counts.deadLinks++;
          return noteLink(tail, alias);
        }
        return whole;
      });

      if (resolve) {
        p = p.replace(REL_MD_LINK_RE, (whole, label: string, angleTarget?: string, bareTarget?: string) => {
          const target = angleTarget ?? bareTarget ?? '';
          if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) return whole;
          const hit = resolve(target, d.assetBaseDir);
          if (hit && titleByPath.has(hit)) {
            const nl = noteLink(titleByPath.get(hit)!, label);
            if (!nl.startsWith('[[')) return label;
            counts.noteLinks++;
            return nl;
          }
          return whole;
        });
      }
      return p;
    });

    // 3. Key local attachments/images (`.assets/` or TextBundle `assets/`) via shared `fileRefs.ts`
    if (resolve) {
      body = keyFileRefs(body, d.assetBaseDir, resolve, keys);
    }

    // 4. Convert Craft-specific syntax (outside code blocks & inline code)
    const hl = convertCraftHighlights(body);
    body = hl.text;
    counts.highlights += hl.count;

    const math = convertCraftMath(body);
    body = math.text;
    counts.math += math.count;

    const tog = convertCraftToggles(body);
    body = tog.text;
    counts.toggles += tog.count;

    const call = convertCraftCallouts(body);
    body = call.text;
    counts.callouts += call.count;

    body = detailsToFold(body);
    body = normalizeCraftLists(body);
    body = escapeCraftHtml(body);
    body = body.replace(/\n{3,}/g, '\n\n').trim();

    // 5. Extract inline `#tags` (Craft tags & nested `#a/b` tags)
    const tags = normalizeTagList(extractInlineTags(body));

    const stamp = saneIso(d.entryDate, fileTime, nowMs);
    const note: ImportedNote = {
      title: journalWall ? untitledEntryTitle(journalWall) : d.title,
      body,
      tags,
      createdAt: journalWall ? journalWall.toISOString() : stamp,
      updatedAt: stamp,
    };

    if (journalDate) {
      note.type = 'journal';
      note.trackers = { journalDate };
      counts.dailyNotes++;
    } else if (isTaskDoc) {
      note.type = 'task';
      counts.taskLists++;
    }

    kept.push({ doc: d, note });
  }

  if (kept.length === 0) throw new Error(msg('notCraft'));

  // Rebuild Craft's folder hierarchy (only for documents inside folders)
  const folderDirs = kept.map((k) => k.doc.folderDir).filter(Boolean);
  const { folders, dirToFolderId } = buildFolderTree(folderDirs);
  for (const { doc, note } of kept) {
    if (!doc.folderDir) continue;
    const folderId = dirToFolderId.get(doc.folderDir);
    if (folderId) {
      note.folderId = folderId;
      note.folderPath = doc.folderDir.split('/');
    }
  }

  const notes = kept.map((k) => k.note);
  const { blobs, tooLarge } = entries.size > 0
    ? await readKeyedFiles(keys, entries, notes)
    : { blobs: new Map(), tooLarge: 0 };
  for (const key of [...blobs.keys()]) {
    if (!notes.some((n) => isBlobReferenced(key, n.body))) blobs.delete(key);
  }

  const transforms: string[] = [];
  const warnings: string[] = [];
  if (folders.length) transforms.push(msg('folders', { count: folders.length }));
  if (counts.noteLinks) transforms.push(i18n.t('importLog:shared.noteLinks', { count: counts.noteLinks }));
  if (blobs.size) transforms.push(i18n.t('importLog:shared.attachments', { count: blobs.size }));
  if (counts.highlights) transforms.push(i18n.t('importLog:shared.highlights'));
  if (counts.callouts) transforms.push(msg('callouts', { count: counts.callouts }));
  if (counts.toggles) transforms.push(msg('toggles', { count: counts.toggles }));
  if (counts.math) transforms.push(i18n.t('importLog:shared.math', { count: counts.math }));
  if (counts.dailyNotes) transforms.push(i18n.t('importLog:shared.importedJournalEntries', { count: counts.dailyNotes }));
  if (counts.taskLists) transforms.push(msg('taskLists', { count: counts.taskLists }));
  const tagged = notes.filter((n) => n.tags.length).length;
  if (tagged) transforms.push(i18n.t('importLog:shared.tags', { count: tagged }));
  if (counts.deadLinks) warnings.push(msg('deadLinks', { count: counts.deadLinks }));
  if (tooLarge) warnings.push(mediaTooLargeWarning(tooLarge));

  const parsed: ParsedImport = {
    notes,
    warnings,
    transforms,
    source: 'craft',
  };
  if (folders.length) parsed.folders = folders;
  if (blobs.size) {
    parsed.blobs = blobs;
    parsed.blobBytes = [...blobs.values()].reduce((sum, b) => sum + b.data.length, 0);
  }
  return parsed;
}
