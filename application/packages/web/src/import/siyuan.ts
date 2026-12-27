import type { ImportedNote, ParsedImport } from './types';
import JSZip from 'jszip';
import i18n from '../i18n';
import { budgetZip, mediaTooLargeWarning, zipEntryBytes, zipEntryText } from './zipEntry';
import { openZip } from './zipOpen';
import { normalizeTag } from '../notesRepo';
import { INLINE_TAG_RE } from '../inlineTags';
import { createFolder, type FolderDef } from '../folders';
import { IMPORT_FOLDER_LIMIT, commonRootPrefix } from './folderImport';
import { noteLinkTarget } from '../noteLinks';
import { ATTACHMENT_EXT } from './blobImport';
import { FileKeys, readKeyedFiles } from './fileRefs';
import { escapeMarkdownText } from '../markdownEscape';
import { linkTarget } from './standardNotesSuper';
import { mapOutsideCode } from './codeSegments';
import { parseMarkdown } from './markdown';
import {
  SY_PATH_RE, MAX_DEPTH, type Props, type SyNode, str, typeOf, kids, props, prop,
  startsWithSenc, unescapeEntities, stampDate, colorRun, assetPath, assetDisplayName, type
  SyDoc, type SyBox, type BlockInfo, type Flags, plainText, type RenderEnv, renderDoc,
} from './siyuanDocument';

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:siyuan.${key}`, options);

/**
 * SiYuan importer.
 *
 * Reads the three exports SiYuan 3.x writes:
 *
 *   Data.zip      the workspace `data/` folder under `data-<time>/`:
 *                 `<boxId>/.siyuan/conf.json` per notebook, documents as
 *                 `<boxId>/<id>.sy`, children in `<boxId>/<id>/<child>.sy`,
 *                 and `assets/`, `storage/av/` beside the notebooks
 *   .sy.zip       one notebook (top folder = its name, with `.siyuan/conf.json`)
 *                 or one document (top folder = its title, no conf), plus the
 *                 assets and databases it uses
 *   Markdown zip  one `.md` per document; read by the Markdown importer, then
 *                 SiYuan's own syntax is cleaned up (`#tag#`, `[a](Doc.md#id)`)
 *
 * A `.sy` file is Lute's JSON node tree (`json.Marshal`, so `[]byte` fields such
 * as `CodeBlockInfo` are base64). Mapping:
 *
 *   notebook                   -> a top folder
 *   document with children     -> a folder of its name; its own text, when it
 *                                 has any, is a note inside that folder
 *   Properties.title           -> title (plain; DocumentTitle formatting is dropped)
 *   id (YYYYMMDDHHmmss-xxxxxxx)-> created date, local time; `updated` likewise
 *   block-ref                  -> note-link to the document, `#Heading` when
 *                                 the target is a heading; plain anchor text
 *                                 when the target is not in the export
 *   HTML, iframe, audio, video,
 *   widget, query embed        -> a link or a code block, never live HTML
 *   encrypted notebook         -> skipped with a warning naming it; its key
 *                                 material is never read
 */

/* ------------------------------------------------------------------ */
/* Zip reading                                                         */
/* ------------------------------------------------------------------ */

interface Entry {
  path: string;
  file: JSZip.JSZipObject;
}

function safePath(name: string): string | null {
  const p = name.replace(/\\/g, '/');
  if (p.startsWith('/') || p.startsWith('__MACOSX/')) return null;
  if (p.split('/').some((s) => s === '..')) return null;
  return p;
}

async function readJson(entry: JSZip.JSZipObject): Promise<{ value: unknown; encrypted: boolean } | null> {
  const bytes = await zipEntryBytes(entry);
  if (startsWithSenc(bytes)) return { value: null, encrypted: true };
  try {
    return { value: JSON.parse(new TextDecoder().decode(bytes)) as unknown, encrypted: false };
  } catch {
    return null;
  }
}

export async function parseSiyuan(file: File, onProgress?: (msg: string) => void): Promise<ParsedImport> {
  onProgress?.(i18n.t('importLog:shared.readingZip'));
  let zip: JSZip;
  try {
    zip = await openZip(file);
  } catch {
    throw new Error(msg('notSiyuan'));
  }
  const entries: Entry[] = [];
  for (const f of Object.values(zip.files)) {
    if (f.dir) continue;
    const path = safePath(f.name);
    if (path) entries.push({ path, file: f });
  }
  if (entries.length === 0) throw new Error(i18n.t('importLog:shared.zipEmpty'));

  const confs = entries.filter((e) => /(?:^|\/)\.siyuan\/conf\.json$/.test(e.path));
  const syFiles = entries.filter((e) => e.path.endsWith('.sy'));
  if (confs.length === 0 && syFiles.length === 0) {
    if (entries.some((e) => /\.md$/i.test(e.path))) return parseSiyuanMarkdown(zip, file, onProgress);
    throw new Error(msg('notSiyuan'));
  }

  onProgress?.(msg('readingDocs'));
  const warnings: string[] = [];
  const boxes: SyBox[] = [];
  let encryptedDocs = 0;
  let damagedDocs = 0;
  let encryptedBoxes = 0;

  // Each notebook root, longest first so a .sy belongs to its nearest notebook.
  const roots: Array<{ root: string; box: SyBox | null }> = [];
  for (const conf of confs) {
    const root = conf.path.slice(0, conf.path.length - '.siyuan/conf.json'.length);
    const boxId = root.replace(/\/$/, '').split('/').pop() ?? '';
    const parsed = await readJson(conf.file);
    const c = parsed?.value && typeof parsed.value === 'object' ? (parsed.value as Props) : {};
    // Only these fields are read: an encrypted notebook's key material stays untouched.
    const name = typeof c['name'] === 'string' && c['name'].trim() ? c['name'].trim() : null;
    if (parsed?.encrypted || c['encrypted'] === true) {
      encryptedBoxes++;
      warnings.push(msg('encryptedNotebook', { name: name ?? boxId }));
      roots.push({ root, box: null });
      continue;
    }
    const box: SyBox = { name: name ?? (boxId || null), sortMode: Number(c['sortMode']) || 0, sort: new Map(), docs: [] };
    if (box.sortMode === 6) {
      const sortEntry = entries.find((e) => e.path === `${root}.siyuan/sort.json`);
      const sort = sortEntry ? await readJson(sortEntry.file) : null;
      if (sort?.value && typeof sort.value === 'object') {
        for (const [k, v] of Object.entries(sort.value as Props)) if (typeof v === 'number') box.sort.set(k, v);
      }
    }
    boxes.push(box);
    roots.push({ root, box });
  }
  if (confs.length === 0) {
    // A document .sy.zip: no notebook conf, the top folder is the document's title.
    const box: SyBox = { name: null, sortMode: 0, sort: new Map(), docs: [] };
    boxes.push(box);
    roots.push({ root: commonRootPrefix(syFiles.map((e) => e.path)), box });
  }
  roots.sort((a, b) => b.root.length - a.root.length);

  const docs = new Map<string, SyDoc>();
  const avIds = new Set<string>();
  for (const e of syFiles) {
    const owner = roots.find((r) => e.path.startsWith(r.root));
    if (!owner?.box) continue;
    const rel = e.path.slice(owner.root.length);
    if (!SY_PATH_RE.test(rel)) continue;
    const parsed = await readJson(e.file);
    if (parsed?.encrypted) {
      encryptedDocs++;
      continue;
    }
    const root = parsed?.value as SyNode | undefined;
    if (!root || typeof root !== 'object' || typeOf(root) !== 'NodeDocument') {
      damagedDocs++;
      continue;
    }
    const segs = rel.slice(0, -3).split('/');
    const id = segs[segs.length - 1]!;
    if (docs.has(id)) continue;
    const titleEmpty = prop(root, 'custom-sy-title-empty') === 'true';
    const doc: SyDoc = {
      id,
      parentId: segs.length > 1 ? segs[segs.length - 2]! : null,
      root,
      title: titleEmpty ? '' : prop(root, 'title').replace(/\s+/g, ' ').trim(),
      box: owner.box,
    };
    docs.set(id, doc);
    owner.box.docs.push(doc);
  }

  // Every block id to its document, and a heading's text, for block refs.
  const blockIndex = new Map<string, BlockInfo>();
  for (const doc of docs.values()) {
    blockIndex.set(doc.id, { docId: doc.id });
    const walk = (n: SyNode, depth: number) => {
      if (depth > MAX_DEPTH) return;
      const id = str(n.ID);
      const type = typeOf(n);
      if (id && !blockIndex.has(id)) {
        blockIndex.set(id, type === 'NodeHeading' ? { docId: doc.id, heading: plainText(kids(n), depth + 1) } : { docId: doc.id });
      }
      if (type === 'NodeAttributeView') avIds.add(str(n.AttributeViewID));
      for (const c of kids(n)) walk(c, depth + 1);
    };
    walk(doc.root, 0);
  }

  // Workspace assets by their `assets/...` path, wherever the export put them.
  const assets = new Map<string, JSZip.JSZipObject>();
  const avs = new Map<string, unknown>();
  for (const e of entries) {
    if (e.path.includes('/.siyuan/') || e.path.startsWith('.siyuan/')) continue;
    const at = e.path.startsWith('assets/') ? 0 : e.path.indexOf('/assets/') + 1;
    if (at > 0 || e.path.startsWith('assets/')) {
      const key = assetPath(e.path.slice(at));
      if (key && !assets.has(key)) assets.set(key, e.file);
      continue;
    }
    const av = /(?:^|\/)storage\/av\/(\d{14}-[0-9a-z]{7})\.json$/.exec(e.path);
    if (av && avIds.has(av[1]!) && !avs.has(av[1]!)) {
      const parsed = await readJson(e.file);
      if (parsed && !parsed.encrypted) avs.set(av[1]!, parsed.value);
    }
  }

  onProgress?.(i18n.t('importLog:shared.buildingNotes'));
  const flags: Flags = {
    embeds: 0, queries: 0, tabs: 0, mindmaps: 0, databases: 0, avFailed: 0, flashcards: 0, memos: 0,
    droppedColors: 0, droppedAlign: 0, missingAssets: 0, unknownRefs: 0, noteLinks: 0, tooDeep: 0,
  };
  const env: RenderEnv = { docs, blocks: blockIndex, assets, avs, assetKeys: new FileKeys('syfile'), flags };
  const now = new Date().toISOString();
  const notes: ImportedNote[] = [];
  let folderDefs: FolderDef[] = [];
  let droppedFolders = 0;
  let droppedAttrs = 0;
  let starredCount = 0;
  let linkifiedCount = 0;

  const addFolder = (name: string, parent: string | null): string | null => {
    if (folderDefs.length >= IMPORT_FOLDER_LIMIT) return null;
    const res = createFolder(folderDefs, name, parent);
    if (!res) return null;
    folderDefs = res.folders;
    return res.created.id;
  };

  const pushNote = (doc: SyDoc, folderId: string | null, folderPath: string[], hasChildren: boolean) => {
    const result = renderDoc(doc, env);
    const p = props(doc.root);
    const seen = new Set<string>();
    const tags = [...str(p['tags']).split(','), ...result.tags]
      .map((t) => normalizeTag(t))
      .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
    if (hasChildren && !result.markdown.trim() && tags.length === 0) return;
    if (Object.keys(p).some((k) => k === 'icon' || k === 'alias' || k === 'memo' || k === 'title-img' || (k.startsWith('custom-') && !k.startsWith('custom-sy-') && k !== 'custom-riff-decks'))) {
      droppedAttrs++;
    }
    const starred = str(p['bookmark']).trim() !== '';
    if (starred) starredCount++;
    if (result.links > 0) linkifiedCount++;
    const createdAt = stampDate(doc.id) ?? now;
    notes.push({
      title: doc.title,
      body: result.markdown,
      tags,
      createdAt,
      updatedAt: stampDate(str(p['updated'])) ?? createdAt,
      ...(starred ? { starred: true } : {}),
      folderId,
      ...(folderPath.length > 0 ? { folderPath } : {}),
    });
  };

  for (const box of boxes) {
    const byParent = new Map<string | null, SyDoc[]>();
    for (const doc of box.docs) {
      // A child whose parent document is missing sits at the notebook's top.
      const parent = doc.parentId && docs.get(doc.parentId)?.box === box ? doc.parentId : null;
      const list = byParent.get(parent) ?? [];
      list.push(doc);
      byParent.set(parent, list);
    }
    const ordered = (parent: string | null): SyDoc[] =>
      (byParent.get(parent) ?? []).sort((a, b) =>
        box.sortMode === 6
          ? (box.sort.get(a.id) ?? Infinity) - (box.sort.get(b.id) ?? Infinity) || a.title.localeCompare(b.title)
          : a.title.localeCompare(b.title),
      );
    let boxFolder: string | null = null;
    const boxPath = box.name ? [box.name] : [];
    if (box.name) {
      boxFolder = addFolder(box.name, null);
      if (!boxFolder) droppedFolders++;
    }
    const walk = (parent: string | null, folderId: string | null, path: string[], depth: number) => {
      for (const doc of ordered(parent)) {
        const hasChildren = (byParent.get(doc.id)?.length ?? 0) > 0 && depth < MAX_DEPTH;
        if (!hasChildren) {
          pushNote(doc, folderId, path, false);
          continue;
        }
        const name = doc.title || 'Untitled';
        const own = addFolder(name, folderId);
        if (!own) droppedFolders++;
        const ownPath = [...path, name];
        pushNote(doc, own ?? folderId, ownPath, true);
        walk(doc.id, own ?? folderId, ownPath, depth + 1);
      }
    };
    walk(null, boxFolder, boxPath, 0);
  }

  if (notes.length === 0 && folderDefs.length === 0) {
    throw new Error(encryptedBoxes > 0 || encryptedDocs > 0 ? msg('allEncrypted') : msg('noNotes'));
  }

  const { blobs, tooLarge } = await readKeyedFiles(env.assetKeys, assets, notes, undefined, assetDisplayName);

  const transforms: string[] = [];
  if (folderDefs.length > 0) transforms.push(msg('rebuiltNotebooks', { count: folderDefs.length }));
  if (blobs.size > 0) transforms.push(i18n.t('importLog:shared.attachments', { count: blobs.size }));
  if (flags.noteLinks > 0) transforms.push(i18n.t('importLog:shared.noteLinks', { count: flags.noteLinks }));
  if (flags.databases > 0) transforms.push(msg('databases', { count: flags.databases }));
  if (starredCount > 0) transforms.push(msg('bookmarks', { count: starredCount }));
  if (linkifiedCount > 0) transforms.push(i18n.t('importLog:shared.linkifiedNotes', { count: linkifiedCount }));

  if (encryptedDocs > 0) warnings.push(msg('encryptedDocs', { count: encryptedDocs }));
  if (damagedDocs > 0) warnings.push(msg('damagedDocs', { count: damagedDocs }));
  if (tooLarge > 0) warnings.push(mediaTooLargeWarning(tooLarge));
  if (flags.missingAssets > 0) warnings.push(msg('missingAssets', { count: flags.missingAssets }));
  if (flags.unknownRefs > 0) warnings.push(msg('unknownRefs', { count: flags.unknownRefs }));
  if (flags.embeds > 0) warnings.push(msg('embeds', { count: flags.embeds }));
  if (flags.queries > 0) warnings.push(msg('queries', { count: flags.queries }));
  if (flags.tabs > 0) warnings.push(msg('tabs', { count: flags.tabs }));
  if (flags.mindmaps > 0) warnings.push(msg('mindmaps', { count: flags.mindmaps }));
  if (flags.avFailed > 0) warnings.push(msg('databasesFailed', { count: flags.avFailed }));
  if (flags.flashcards > 0) warnings.push(msg('flashcards', { count: flags.flashcards }));
  if (flags.memos > 0) warnings.push(msg('memos', { count: flags.memos }));
  if (droppedAttrs > 0) warnings.push(msg('droppedAttributes', { count: droppedAttrs }));
  if (flags.droppedColors > 0) warnings.push(msg('droppedColors', { count: flags.droppedColors }));
  if (flags.droppedAlign > 0) warnings.push(i18n.t('importLog:shared.droppedAlign'));
  if (droppedFolders > 0) warnings.push(msg('droppedFolders', { count: droppedFolders }));
  if (flags.tooDeep > 0) warnings.push(msg('tooDeep'));

  const parsed: ParsedImport = {
    notes,
    warnings,
    transforms,
    source: 'siyuan',
  };
  if (folderDefs.length > 0) parsed.folders = folderDefs;
  if (blobs.size > 0) {
    parsed.blobs = blobs;
    parsed.blobBytes = [...blobs.values()].reduce((sum, b) => sum + b.data.length, 0);
  }
  return parsed;
}

/* ------------------------------------------------------------------ */
/* Markdown export                                                     */
/* ------------------------------------------------------------------ */

/** A heading's text without its inline markers, as a title. */
function plainTitle(md: string): string {
  return md
    .replace(/\\([\\`*_[\]{}()#+\-.!|~=<>$])/g, '$1')
    .replace(/(\*\*|__|\*|_|~~|==|`)/g, '')
    .replace(/<[^>]{0,200}>/g, '')
    .replace(/[​‍]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Rewrite only the notes. The Markdown reader opens linked assets in the original archive.
async function parseSiyuanMarkdown(zip: JSZip, file: File, onProgress?: (msg: string) => void): Promise<ParsedImport> {
  let noteLinks = 0;
  let embeds = 0;
  let missing = 0;
  const flags = { droppedColors: 0 };
  let unsupported = 0;

  const files: Array<[string, JSZip.JSZipObject]> = [];
  zip.forEach((name, entry) => {
    const path = safePath(name);
    if (!entry.dir && path) files.push([path, entry]);
  });
  const assetSet = new Set<string>();
  for (const [path] of files) {
    const at = path.startsWith('assets/') ? 0 : path.indexOf('/assets/') + 1;
    const key = at > 0 || path.startsWith('assets/') ? assetPath(path.slice(at)) : null;
    if (key) assetSet.add(key);
  }

  const fileLink = (path: string, image: boolean, alt = ''): string => {
    const name = assetDisplayName(path);
    if (!assetSet.has(path)) {
      missing++;
      return `\`[${image ? 'image' : 'file'}: ${name.replace(/`/g, "'")} - not in the SiYuan export]\``;
    }
    if (!ATTACHMENT_EXT.test(path)) {
      // The Markdown importer carries only the file types it knows; the name stays.
      unsupported++;
      return escapeMarkdownText(name);
    }
    return `${image ? '!' : ''}[${escapeMarkdownText((image ? alt : '') || name)}](${linkTarget(path)})`;
  };

  const fix = (prose: string, tags: string[]): string =>
    prose
      // SiYuan pads marks and tags with zero-width spaces; a code span ends a segment here.
      .replace(/^\u200b|\u200b$/g, '')
      .replace(/\u200b(?=[`<#!*~=[]|$)/gm, '')
      .replace(/([`>#*~=\])])\u200b/g, '$1')
      .replace(/^\u200d$/gm, '')
      // The hidden anchor SiYuan writes before a referenced block.
      .replace(/<span id="\d{14}-[0-9a-z]{7}" style="display: none;"><\/span>/g, '')
      // `#tag#` is a SiYuan tag; a bare `#word` is text in SiYuan and stays text.
      .replace(/(^|[\s(])#(?:([^\s#](?:[^#\n]{0,200}?[^\s#])?)#(?=$|[\s.,;:!?)])|(?=[\p{L}_]))/gmu, (_w, pre: string, tag: string | undefined) => {
        if (tag === undefined) return `${pre}\\#`;
        tags.push(tag);
        return INLINE_TAG_RE.test(tag) ? `${pre}#${tag}` : `${pre}${escapeMarkdownText(tag)}`;
      })
      .replace(/(?<!!)\[([^\]\n]{0,500})\]\((?:\.\.\/|\.\/)*([^()\s]{1,500}?)\.md(?:#[^)\s]*)?\)/g, (whole, label: string, target: string) => {
        if (/^[a-z][\w+.-]*:/i.test(target)) return whole;
        let name: string;
        try {
          name = decodeURIComponent(target);
        } catch {
          name = target;
        }
        // SiYuan names a file after its title, with `-<id>` when two titles collide.
        const title = noteLinkTarget((name.split('/').pop() ?? name).replace(/-\d{14}-[0-9a-z]{7}$/, ''));
        if (!title) return whole;
        noteLinks++;
        const clean = label.replace(/[[\]|]/g, '').trim();
        return !clean || clean === title ? `[[${title}]]` : `[[${title}|${clean}]]`;
      })
      .replace(/<span data-type="text" style="([^"\n]{0,300})">([^<\n]{0,2000})<\/span>/g, (_w, style: string, text: string) =>
        colorRun(text, style, false, flags))
      .replace(/^[ \t]*<(audio|video|iframe)\b[^>\n]{0,2000}?\bsrc="([^"\n]{1,2000})"[^>\n]{0,2000}>(?:[ \t]*<\/\1>)?[ \t]*$/gim, (_w, _tag: string, src: string) => {
        embeds++;
        const url = unescapeEntities(src).trim();
        const path = assetPath(url);
        if (path) return fileLink(path, false);
        return /^https?:\/\/[^\s<>]+$/i.test(url) ? `<${url}>` : `\`\`\`html\n${url}\n\`\`\``;
      })
      .replace(/^[ \t]*(<(div|section|table|details|script|style|object|embed|iframe|audio|video)\b[^\n]{0,5000})$/gim, (_w, html: string) => {
        embeds++;
        return `\`\`\`html\n${html}\n\`\`\``;
      })
      .replace(/(!?)\[([^\]\n]{0,500})\]\((assets\/[^)\s]{1,500})(?:\s+"[^"\n]*")?\)/g, (whole, bang: string, label: string, dest: string) => {
        const path = assetPath(dest);
        if (!path) return whole;
        if (bang) return fileLink(path, true, label);
        const link = fileLink(path, false);
        return link.startsWith('[') ? `[${label}](${linkTarget(path)})` : link;
      });

  onProgress?.(msg('readingDocs'));
  const meta: Array<{ title: string; tags: string[] }> = [];
  const copy = new JSZip();
  for (const [path, entry] of files) {
    if (!/\.md$/i.test(path)) {
      if (ATTACHMENT_EXT.test(path)) copy.files[path] = entry;
      continue;
    }
    let body = (await zipEntryText(entry)).replace(/\r\n?/g, '\n');
    let title: string | null = null;
    const head = /^#[ \t]+([^\n]*)(?:\n|$)|^#[ \t]*(?:\n|$)/.exec(body);
    if (head) {
      title = plainTitle(head[1] ?? '');
      body = body.slice(head[0].length).replace(/^\n+/, '');
    }
    const tags: string[] = [];
    body = mapOutsideCode(body, (prose) => fix(prose, tags)).replace(/\n{3,}/g, '\n\n').trim();
    const index = meta.push({ title: title ?? '', tags }) - 1;
    // The copy's note carries its index, so its title and tags find it again.
    copy.file(path, `<!-- pnsy:${index}${title === null ? ':file' : ''} -->\n${body}\n`);
  }
  const md = await parseMarkdown(file, onProgress, 'resolved', budgetZip(copy));
  const folders = md.folders ?? [];

  const notes = md.notes.map((note) => {
    const m = /^<!-- pnsy:(\d+)(:file)? -->\n?/.exec(note.body);
    if (!m) return note;
    const info = meta[Number(m[1])];
    const seen = new Set<string>();
    const tags = [...note.tags, ...(info?.tags ?? [])]
      .map((t) => normalizeTag(t))
      .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
    return { ...note, title: m[2] || !info ? note.title : info.title, body: note.body.slice(m[0].length), tags };
  });

  // A document with children is a file beside a folder of the same name; it goes inside.
  const folderAt = (path: string[]): FolderDef | undefined => {
    let parent: string | null = null;
    let found: FolderDef | undefined;
    for (const seg of path) {
      found = folders.find((f) => f.parentId === parent && f.name === seg);
      if (!found) return undefined;
      parent = found.id;
    }
    return found;
  };
  for (const note of notes) {
    if (!note.title) continue;
    const own = folderAt([...(note.folderPath ?? []), note.title]);
    if (own) {
      note.folderPath = [...(note.folderPath ?? []), note.title];
      note.folderId = own.id;
    }
  }

  const warnings = [...md.warnings];
  const transforms = [...md.transforms];
  if (noteLinks > 0) transforms.push(i18n.t('importLog:shared.noteLinks', { count: noteLinks }));
  if (missing > 0) warnings.push(msg('missingAssets', { count: missing }));
  if (unsupported > 0) warnings.push(msg('unsupportedFiles', { count: unsupported }));
  if (embeds > 0) warnings.push(msg('embeds', { count: embeds }));
  if (flags.droppedColors > 0) warnings.push(msg('droppedColors', { count: flags.droppedColors }));

  return {
    ...md,
    notes,
    warnings,
    transforms,
    source: 'siyuan',
  };
}
