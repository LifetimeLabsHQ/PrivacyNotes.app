import type { ImportedNote, ParsedImport } from './types';
import { stripFrontMatterPadding } from '../noteMarkdown';
import type JSZip from 'jszip';
import { mediaTooLargeWarning, zipEntryText } from './zipEntry';
import { LIST_MARKER, mapOutsideCode } from './codeSegments';
import { normalizeTag } from '../notesRepo';
import { noteLinkTarget } from '../noteLinks';
import { FileKeys, fileResolver, readKeyedFiles } from './fileRefs';
import { detailsToFold } from './detailsFold';
import { parseFrontMatterDate } from './markdown';
import { escapeMarkdownText, guardMarkdownLineStart } from '../markdownEscape';
import i18n from '../i18n';
import { splitFrontMatter } from './importHelpers';
import { msg, normPath, safeUrl, newCounts } from './anytypeText';

/* ------------------------------------------------------------------ */
/* The Markdown export                                                 */
/* ------------------------------------------------------------------ */

/** Front matter keys Anytype writes about the object itself, not its content. */
const MD_SYSTEM_KEYS = new Set(['Object type', 'Backlinks', 'Links', 'Created by', 'Last modified by', 'Last opened date', 'id', 'Creation date', 'Last modified date', 'Tag', 'Done', 'Cover image or color', 'Description', 'Name', 'Emoji', 'Image', 'Source']);

/**
 * Anytype ends every block with three spaces and no blank line, so a run of
 * blocks reads as one paragraph with hard breaks. Each block end becomes a
 * blank line, except inside one list or table. A child it indents by four
 * spaces under a non-list block would read as code, so it is outdented.
 */
function anytypeBlocks(body: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  let underList = false;
  let indented = false;
  const lines = body.split('\n');
  const isList = (l: string) => /^\s*(?:[-*+]|\d+[.)])(?:\s|$)/.test(l);
  const isTable = (l: string) => /^\s*\|/.test(l);
  for (const [i, rawLine] of lines.entries()) {
    let line = rawLine;
    // Code and a $$ block are copied as they stand; Anytype writes a Mermaid diagram as $$ too.
    const f = /^\s*(`{3,}|~{3,}|\$\$)\s*$/.exec(line)?.[1] ?? /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      out.push(line);
      if (f && f[0] === fence[0] && f.length >= fence.length) {
        fence = null;
        out.push('');
      }
      continue;
    }
    if (f) {
      fence = f;
      if (out.length && out[out.length - 1] !== '') out.push('');
      // A nested fence needs its original column on both delimiters.
      out.push(underList ? line.trimEnd() : line.trim());
      continue;
    }
    // Anytype's child blocks directly follow the parent. A blank line
    // before four spaces starts a Markdown code example instead.
    if (line.trim()) {
      indented = !underList && /^(?: {4}| {0,3}\t)/.test(line) && (indented || !lines[i - 1]?.trim());
      if (indented) { out.push(line); continue; }
    }
    if (/^\S/.test(line)) underList = isList(line);
    else if (line.trim() && !underList && !isList(line)) line = line.trimStart();
    const blockEnd = / {3}$/.test(line) || /^\s*---\s*$/.test(line) || /^\s*<\/details>\s*$/.test(line);
    line = line.replace(/\s+$/, '');
    if (/^\s*---$/.test(line)) {
      line = '---';
      if (out.length && out[out.length - 1] !== '') out.push('');
    }
    if (isTable(line)) line = line.replace(/\s*<br>\s*\|/g, ' |');
    out.push(line);
    if (blockEnd) out.push('');
  }
  // Keep list items and table rows together: drop a blank line between two of them.
  const joined: string[] = [];
  for (let i = 0; i < out.length; i++) {
    const l = out[i]!;
    if (l === '' && i > 0 && i < out.length - 1) {
      const prev = out[i - 1]!;
      const next = out[i + 1]!;
      // A blank line before list-relative code keeps it out of the preceding paragraph.
      const marker = LIST_MARKER.exec(prev);
      if (marker && next.startsWith(' '.repeat(marker[0].length + 4))) {
        joined.push(l);
        continue;
      }
      if ((isList(prev) || /^\s+\S/.test(prev)) && (isList(next) || (/^\s+\S/.test(next) && !isTable(next)))) continue;
      if (isTable(prev) && isTable(next)) continue;
    }
    if (l === '' && joined[joined.length - 1] === '') continue;
    joined.push(l);
  }
  return stripFrontMatterPadding(joined.join('\n')).trimEnd();
}

export async function parseAnytypeMarkdown(entries: Map<string, JSZip.JSZipObject>, file: File, onProgress?: (msg: string) => void): Promise<ParsedImport> {
  const nowMs = Date.now();
  const fileTime = file.lastModified && file.lastModified <= nowMs ? new Date(file.lastModified).toISOString() : new Date(nowMs).toISOString();
  const mdPaths = [...entries.keys()].filter((p) => /\.md$/i.test(p) && !p.startsWith('schemas/')).sort();
  if (mdPaths.length === 0) throw new Error(msg('noPages'));

  onProgress?.(msg('readingObjects'));
  const parsedFiles: { path: string; fm: ReturnType<typeof splitFrontMatter>; title: string; body: string }[] = [];
  for (const path of mdPaths) {
    const fm = splitFrontMatter(await zipEntryText(entries.get(path)!));
    let body = fm.body;
    let title = '';
    const head = /^#[ \t]*([^\n]*)\n?/.exec(body);
    if (head) {
      title = head[1]!.trim();
      body = body.slice(head[0].length);
    }
    if (!title) title = body.split('\n').map((l) => l.trim()).find(Boolean)?.replace(/^#+\s*/, '').slice(0, 200) ?? '';
    parsedFiles.push({ path, fm, title, body });
  }
  const titleOf = new Map(parsedFiles.map((p) => [p.path, p.title]));

  onProgress?.(i18n.t('importLog:shared.buildingNotes'));
  const counts = newCounts();
  const notes: ImportedNote[] = [];
  // A file a page links to gets a fixed-width key (fileRefs.ts).
  const files = new Map([...entries].filter(([path]) => !/\.md$/i.test(path) && !path.startsWith('schemas/')));
  const resolve = fileResolver(files.keys());
  const keys = new FileKeys('atfile');
  let tagged = 0;

  for (const p of parsedFiles) {
    const dir = p.path.includes('/') ? p.path.slice(0, p.path.lastIndexOf('/') + 1) : '';
    let body = anytypeBlocks(p.body);
    // Link targets: backslashes from a Windows export, then .md links to note-links.
    body = mapOutsideCode(body, (prose) => prose.replace(/(!?)\[([^\]\n]{0,500})\]\(([^)\s]{1,1000})\)/g, (whole, bang: string, label: string, rawTarget: string) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(rawTarget)) return !bang && !label.trim() ? `[${rawTarget}](${rawTarget})` : whole;
      let target = rawTarget;
      try {
        target = decodeURI(rawTarget);
      } catch {
        /* a literal % in a name */
      }
      const path = normPath(`${dir}${target}`);
      if (/\.md$/i.test(path) && !bang) {
        const title = titleOf.get(path);
        if (title === undefined) {
          counts.missingLinks++;
          return label;
        }
        const t = noteLinkTarget(title);
        const clean = label.replace(/[[\]|]/g, ' ').replace(/\s+/g, ' ').trim();
        counts.noteLinks++;
        return !clean || clean === t ? `[[${t}]]` : `[[${t}|${clean}]]`;
      }
      const found = /\.md$/i.test(path) ? null : resolve(target.replace(/\\/g, '/'), dir.replace(/\/$/, ''));
      if (found) return `${bang}[${label}](${keys.keyOf(found)})`;
      if (path.startsWith('files/') || /\\/.test(rawTarget)) {
        counts.missingFiles++;
        return `\`[file: ${(path.split('/').pop() ?? path).replace(/`/g, "'")} - not in the Anytype export]\``;
      }
      return whole;
    }), 'links');
    body = detailsToFold(body);

    const v = p.fm.values;
    const first = (k: string) => v.get(k)?.[0] ?? '';
    const top: string[] = [];
    const types = v.get('Object type') ?? [];
    const done = first('Done');
    const isTask = types.includes('Task') || done !== '';
    if (isTask) {
      counts.tasks++;
      top.push(`- [${done === 'true' ? 'x' : ' '}] ${escapeMarkdownText(p.title)}`.trimEnd());
    }
    const props: string[] = [];
    for (const [k, vals] of v) {
      if (MD_SYSTEM_KEYS.has(k)) continue;
      const value = vals.map((x) => escapeMarkdownText(x.replace(/\s+/g, ' ').trim())).filter(Boolean).join(', ');
      if (value) props.push(`- ${escapeMarkdownText(k)}: ${value}`);
    }
    if (props.length) {
      counts.properties++;
      top.push(props.join('\n'));
    }
    const description = first('Description').trim();
    if (description) top.push(guardMarkdownLineStart(escapeMarkdownText(description)));
    if (first('Cover image or color')) counts.covers++;
    if (first('Emoji') || first('Image')) counts.icons++;
    const source = safeUrl(first('Source').replace(/^<(.*)>$/, '$1'), 'md');
    if (source) top.unshift(`[${escapeMarkdownText(p.title || first('Source'))}](${source})`);
    body = [...top, body].filter(Boolean).join('\n\n');

    const seen = new Set<string>();
    const tags = (v.get('Tag') ?? []).map((x) => normalizeTag(x)).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()));
    if (tags.length) tagged++;
    const createdAt = parseFrontMatterDate(first('Creation date')) ?? fileTime;
    notes.push({
      title: p.title,
      body,
      tags,
      createdAt,
      updatedAt: parseFrontMatterDate(first('Last modified date')) ?? createdAt,
      ...(isTask ? { type: 'task' as const } : {}),
    });
  }

  // Only the files a note links to.
  const { blobs, tooLarge } = await readKeyedFiles(keys, files, notes);
  counts.tooLarge += tooLarge;

  const transforms: string[] = [];
  const warnings: string[] = [msg('markdownExport')];
  if (counts.noteLinks) transforms.push(i18n.t('importLog:shared.noteLinks', { count: counts.noteLinks }));
  if (blobs.size) transforms.push(i18n.t('importLog:shared.attachments', { count: blobs.size }));
  if (counts.tasks) transforms.push(msg('tasks', { count: counts.tasks }));
  if (counts.properties) transforms.push(msg('properties', { count: counts.properties }));
  if (tagged) transforms.push(i18n.t('importLog:shared.tags', { count: tagged }));
  if (counts.tooLarge) warnings.push(mediaTooLargeWarning(counts.tooLarge));
  if (counts.missingFiles) warnings.push(msg('missingFiles', { count: counts.missingFiles }));
  if (counts.missingLinks) warnings.push(msg('missingLinks', { count: counts.missingLinks }));
  if (counts.covers) warnings.push(msg('covers', { count: counts.covers }));
  if (counts.icons) warnings.push(msg('icons', { count: counts.icons }));

  const parsed: ParsedImport = {
    notes,
    warnings,
    transforms,
    source: 'anytype',
  };
  if (blobs.size) {
    parsed.blobs = blobs;
    parsed.blobBytes = [...blobs.values()].reduce((sum, b) => sum + b.data.length, 0);
  }
  return parsed;
}
