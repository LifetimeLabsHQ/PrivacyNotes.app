import { zipEntryText } from './zipEntry';
import { openZip } from './zipOpen';
import { TAG_MAX_LENGTH } from '../notesRepo';
import { createFolder, type FolderDef } from '../folders';
import { IMPORT_FOLDER_LIMIT } from './folderImport';
import { linkifyLiteralText, linkifyMarkdown } from './linkify';
import type { Importer, ImportBlob, ImportedNote, ParsedImport } from './types';
import { escapeMarkdownText, guardMarkdownLineStart, superToMarkdown, type SnLinkedItem } from './standardNotesSuper';
import { htmlNoteToMarkdown } from './notesnook';
import { serializeLoginBody } from '../LoginForm';
import i18n from '../i18n';
import { isoOrNow, normalizeTagList, str } from './importHelpers';

const msg = (key: string, options: Record<string, unknown> = {}): string =>
  i18n.t(`importLog:standardNotes.${key}`, options);

/**
 * Standard Notes import adapter.
 *
 * Reads Standard Notes' "decrypted data backup" format. Two accepted
 * shapes:
 *   (a) The official .zip export - contains a file named
 *       "Standard Notes Backup and Import File.txt" at the root.
 *   (b) That .txt file on its own - users sometimes unzip manually and
 *       just grab the JSON.
 *
 * Encrypted backups are NOT supported yet. Standard Notes also lets you
 * export "encrypted" which is per-item E2E ciphertext that needs the
 * user's SN password + keyParams to decrypt. We can add that later if
 * anyone asks - for V1, we tell them to re-export as "decrypted".
 * Detecting them is not optional: an encrypted backup is still valid
 * JSON with an items array, so without the isEncryptedBackup() guard it
 * imports as a pile of blank notes rather than failing.
 *
 * Flag mapping → PrivacyNotes:
 *   - pinned, starred → starred
 *   - trashed  → trashed
 *   - archived → archived
 *   - locked   → locked (read-only)
 * Newer SN versions write these flags on `content`, older ones under
 * `content.appData["org.standardnotes.sn"]`; both are read.
 *
 * Note types, by `noteType`, or by `editorIdentifier` on older exports, or
 * on the oldest ones by the editor item (`SN|Component`) that lists the note
 * in `associatedItemIds` or is the default editor:
 *   - super          → markdown (standardNotesSuper.ts)
 *   - task           → our 'task' note type, body rewritten to `- [ ]`
 *   - code           → one fenced block in the language the editor chose
 *   - spreadsheet    → a pipe table per sheet
 *   - authentication → one Vault login per entry, the note itself dropped
 *   - rich-text      → markdown, through the Notesnook HTML converter
 *   - plain-text    → the same characters, every markdown sign escaped
 *   - markdown and any other editor → the text as it is
 *
 * Format reference (version 004):
 *   {
 *     version: "004",
 *     items: [
 *       {
 *         content_type: "Note" | "Tag" | "SN|UserPreferences" | "SN|Component" | ...
 *         content: { title, text, noteType, references, ... },
 *         created_at: "2024-...",
 *         updated_at: "2024-...",
 *         deleted: false,
 *         uuid: "...",
 *       },
 *       ...
 *     ]
 *   }
 *
 * Tags carry their note membership as references:
 *   tag.content.references = [{ uuid: <noteUuid>, content_type: "Note" }, ...]
 * and a nested tag carries its parent the same way, as a Tag reference
 * (`reference_type: "TagToParentTag"` on newer exports).
 *
 * Nested tags become BOTH: a folder tree, and full-path tags ("Work/Projects").
 * A note lands in the folder of its deepest nested tag, and keeps every tag.
 * A tag with no parent and no children stays a tag only, so a flat tag list
 * does not turn into a wall of folders. A path longer than a tag name may
 * be keeps the tag's own name; its folder still holds the full path.
 */

// Standard Notes export schema shapes - intentionally loose, the backup
// format has a few optional/varying fields between SN releases.
interface SnItem {
  content_type: string;
  /** An encrypted export puts a "004:<nonce>:<ciphertext>…" string here
   *  instead of the object. parse() rejects those up front. */
  content?: SnContent | string | null;
  created_at?: string;
  updated_at?: string;
  deleted?: boolean;
  uuid?: string;
}
interface SnContent {
  title?: string;
  text?: string;
  /** "plain-text" | "markdown" | "super" | "task" | "code" | "spreadsheet" | "authentication" | "rich-text" */
  noteType?: string;
  /** e.g. "com.standardnotes.task-editor" - the only signal on older exports. */
  editorIdentifier?: string;
  references?: Array<{ uuid: string; content_type: string }>;
  /**
   * Top-level pinned/trashed flags. Newer SN versions write these
   * directly on content; older versions bury them under appData. We
   * check both (see readPinned/readTrashed below).
   */
  pinned?: boolean;
  trashed?: boolean;
  archived?: boolean;
  starred?: boolean;
  locked?: boolean;
  /** An `SN|File` item's file name. */
  name?: string;
  /** An editor item (`SN|Component`): where it shows, and its identifier. */
  area?: string;
  package_info?: { identifier?: string };
  /** The notes an editor was switched on for, and off for. */
  associatedItemIds?: string[];
  disassociatedItemIds?: string[];
  /**
   * SN's appData bucket. Per-app JSON namespaced by a reverse-DNS key
   * - the first-party note metadata lives under
   * "org.standardnotes.sn" with fields like pinned, trashed, archived,
   * locked, prefersPlainEditor, etc.
   */
  appData?: {
    'org.standardnotes.sn'?: {
      pinned?: boolean;
      trashed?: boolean;
      archived?: boolean;
      locked?: boolean;
      /** When the user last edited the note - see readUpdatedAt below. */
      client_updated_at?: string;
      /** On an editor item: it opens every note no editor was chosen for. */
      defaultEditor?: boolean;
    };
    /** Per-editor data, keyed by the editor; the code editor keeps `mode` here. */
    'org.standardnotes.sn.components'?: Record<string, unknown>;
  };
}
interface SnBackup {
  version?: string;
  items: SnItem[];
  /** Present only on encrypted exports, alongside per-item ciphertext. */
  auth_params?: unknown;
  keyParams?: unknown;
}

const BACKUP_FILENAME = 'Standard Notes Backup and Import File.txt';

export const standardNotesImporter: Importer = {
  id: 'standard-notes',
  label: 'Standard Notes',
  description:
    'Decrypted .zip or .txt backup from Standard Notes (Account settings > Backups > Data backups > Decrypted).',
  accept: '.zip,.txt,application/zip,text/plain',
  enabled: true,
  sourceTag: 'standardnotes',

  async parse(file, onProgress) {
    onProgress?.(i18n.t('importExport:status.readingFile'));
    const jsonText = await extractBackupJson(file, onProgress);

    onProgress?.(i18n.t('importLog:shared.parsingJson'));
    let backup: SnBackup;
    try {
      backup = JSON.parse(jsonText) as SnBackup;
    } catch (err) {
      throw new Error(msg('invalidJson'));
    }

    if (!backup || !Array.isArray(backup.items)) {
      throw new Error(msg('missingItems'));
    }

    // An encrypted export is still valid JSON with a version and an
    // items array, so it sails past both checks above. The difference is
    // that every item's `content` is a ciphertext string rather than an
    // object, and reading .title/.text off a string yields undefined for
    // both, so an encrypted export imports as a pile of blank untitled
    // notes with no error at all. Reject it and say what to do instead.
    if (isEncryptedBackup(backup)) {
      throw new Error(msg('encryptedBackup'));
    }

    const warnings: string[] = [];
    if (backup.version && backup.version !== '004') {
      warnings.push(msg('unexpectedVersion', { version: backup.version }));
    }

    onProgress?.(msg('mappingTags'));
    const tagIndex = buildTagIndex(backup.items);
    const noteIdToTags = tagIndex.noteTags;
    const linkedItems = buildItemIndex(backup.items);
    const legacyEditor = buildLegacyEditors(backup.items);
    const blobs = new Map<string, ImportBlob>();

    onProgress?.(i18n.t('importLog:shared.buildingNotes'));
    const notes: ImportedNote[] = [];
    const usedTagIds = new Set<string>();
    let missingTitleCount = 0;
    let linkifiedCount = 0;
    let starredCount = 0;
    let trashedImportCount = 0;
    let archivedCount = 0;
    let lockedCount = 0;
    let checklistCount = 0;
    let checklistFailedCount = 0;
    let superCount = 0;
    let superFailedCount = 0;
    let missingFileCount = 0;
    let codeCount = 0;
    let sheetCount = 0;
    let sheetFailedCount = 0;
    let richTextCount = 0;
    let authEntryCount = 0;
    let authFailedCount = 0;

    for (const item of backup.items) {
      if (item.content_type !== 'Note') continue;
      // `item.deleted === true` in the SN backup means "permanently
      // deleted, kept as a tombstone for sync" - we skip those, they
      // are not recoverable notes. Soft-deleted notes ("moved to
      // trash") show up as normal notes with content.trashed = true.
      if (item.deleted) continue;

      const c = contentOf(item);
      // Loose JSON: a title or text that is not text is none, not a throw
      // that ends the whole import.
      const rawTitle = str(c.title).trim();
      const rawBody = str(c.text);
      const noteTagIds = item.uuid ? (noteIdToTags.get(item.uuid) ?? []) : [];
      const rawTags = noteTagIds.map((id) => tagIndex.tagName.get(id)!);
      const folder = pickFolder(noteTagIds, tagIndex);

      // Pinned in Standard Notes = starred in PrivacyNotes, and so is SN's
      // own starred flag: both are the "this note matters" bit. Every flag
      // is read off content first and off the appData bucket second, where
      // older exports keep it.
      const snMeta = c.appData?.['org.standardnotes.sn'] ?? {};
      const pinned = c.pinned === true || snMeta.pinned === true || c.starred === true;
      const trashed = c.trashed === true || snMeta.trashed === true;
      const archived = c.archived === true || snMeta.archived === true;
      const locked = c.locked === true || snMeta.locked === true;
      const tagsFor = (extra: string[] = []) =>
        normalizeTagList([...rawTags, ...extra]);
      const createdAt = isoOrNow(item.created_at);
      // SN's item-level `updated_at` is the SERVER's sync timestamp -
      // it moves whenever the item is re-synced, including for
      // metadata-only changes like being added to a tag. The date SN's
      // own UI shows as "modified" is appData's client_updated_at, i.e.
      // when the user actually last edited the note. Prefer that and
      // fall back to the server value for pre-2019 exports that predate
      // the field.
      const updatedAt = isoOrNow(snMeta.client_updated_at ?? item.updated_at ?? item.created_at);
      const kind = noteKind(c, item.uuid ? legacyEditor(item.uuid) : undefined);

      // The authenticator editor keeps a list of 2FA and password entries.
      // Each becomes a Vault login, which is what they are; the note that
      // held them has no text of its own worth keeping.
      if (kind === 'authentication') {
        const entries = parseAuthEntries(rawBody);
        if (entries) {
          for (const e of entries) {
            notes.push({
              title: e.service,
              body: serializeLoginBody({
                url: '',
                username: e.account,
                password: e.password,
                totp: e.secret,
                notes: e.notes,
              }),
              tags: tagsFor(),
              createdAt,
              updatedAt,
              trashed,
              ...(archived ? { archived: true } : {}),
              type: 'login',
              ...folder,
            });
          }
          authEntryCount += entries.length;
          if (entries.length > 0) for (const id of noteTagIds) usedTagIds.add(id);
          if (trashed) trashedImportCount += entries.length;
          continue;
        }
        if (rawBody.trim()) authFailedCount++;
      }

      let source = rawBody;
      // Autolinks the conversion itself made from bare URLs in typed text.
      let madeLinks = 0;
      let extraTags: string[] = [];
      let type: 'task' | undefined;
      switch (kind) {
        case 'super': {
          const res = superToMarkdown(rawBody, { items: linkedItems, blobs });
          if (res) {
            source = res.markdown;
            madeLinks = res.links;
            extraTags = res.hashtags;
            missingFileCount += res.missingFiles;
            superCount++;
          } else if (rawBody.trim()) {
            // A note switched to Super keeps its old text until the editor
            // rewrites it, so this is plain text the user still reads as such.
            ({ markdown: source, links: madeLinks } = plainTextToMarkdown(rawBody));
            superFailedCount++;
          }
          break;
        }
        case 'plain':
          ({ markdown: source, links: madeLinks } = plainTextToMarkdown(rawBody));
          break;
        case 'task': {
          // SN checklists store their items as a JSON blob in the note text,
          // which would otherwise import as an unreadable wall of JSON.
          // Convert it to the `- [ ]` / `- [x]` markdown our Tasks pillar
          // parses, and type the note 'task' so it lands there.
          const checklist = snChecklistToMarkdown(rawBody) ?? simpleTasksToMarkdown(rawBody);
          if (checklist) {
            source = checklist;
            type = 'task';
            checklistCount++;
          } else {
            checklistFailedCount++;
          }
          break;
        }
        case 'code':
          if (rawBody.trim()) {
            source = fence(rawBody, codeLanguage(c));
            codeCount++;
          }
          break;
        case 'spreadsheet': {
          const table = sheetsToMarkdown(rawBody);
          if (table !== null) {
            source = table;
            sheetCount++;
          } else if (rawBody.trim()) {
            sheetFailedCount++;
          }
          break;
        }
        case 'rich-text':
          if (rawBody.trim()) {
            source = htmlNoteToMarkdown(rawBody).trim();
            richTextCount++;
          }
          break;
      }

      const tags = tagsFor(extraTags);
      if (!rawTitle) missingTitleCount++;
      if (pinned) starredCount++;
      if (trashed) trashedImportCount++;
      if (archived) archivedCount++;
      if (locked) lockedCount++;

      // Pre-wrap bare URLs in <...> autolink syntax so they load as
      // clickable links on first render, not after the user presses
      // Enter next to each one.
      //
      // Checklists go through it too. They used to be skipped on the
      // grounds that "converted checklists are ours, not user prose",
      // which is only half true: the `- [ ]` scaffolding is ours, but
      // every task description inside it was typed by the user and is
      // exactly as likely to hold a URL as any other note. Linkifying
      // the converted markdown is safe - the scaffolding carries no URLs
      // of its own, and the pass already skips code spans and existing
      // links. Caught in the v0.300.0 importer audit.
      const body = linkifyMarkdown(source);
      if (body !== source || madeLinks > 0) linkifiedCount++;

      for (const id of noteTagIds) usedTagIds.add(id);

      notes.push({
        // Pass title through verbatim - including empty. Standard Notes
        // leaves the title field empty when the user never set one, and
        // fabricating "Untitled" here would look like a real user-set
        // title and mask the live first-line derivation that handles
        // titleless notes everywhere else. An empty source title stays
        // empty and the derivation in NotesView does its job.
        title: rawTitle,
        body,
        tags,
        createdAt,
        updatedAt,
        starred: pinned,
        trashed,
        ...(archived ? { archived: true } : {}),
        ...(locked ? { locked: true } : {}),
        ...(type ? { type } : {}),
        ...folder,
      });
    }

    const transforms: string[] = [];
    if (linkifiedCount > 0) {
      transforms.push(
        i18n.t('importLog:shared.linkifiedNotes', { count: linkifiedCount })
      );
    }
    if (starredCount > 0) {
      transforms.push(
        i18n.t('importLog:shared.keptStarred', { count: starredCount })
      );
    }
    if (trashedImportCount > 0) {
      transforms.push(
        i18n.t('importLog:shared.restoredTrashed', { count: trashedImportCount })
      );
    }
    if (archivedCount > 0) {
      transforms.push(
        i18n.t('importLog:shared.keptArchived', { count: archivedCount })
      );
    }
    if (checklistCount > 0) {
      transforms.push(
        msg('checklists', { count: checklistCount })
      );
    }
    if (superCount > 0) {
      transforms.push(
        msg('superNotes', { count: superCount })
      );
    }
    if (codeCount > 0) {
      transforms.push(msg('codeNotes', { count: codeCount }));
    }
    if (sheetCount > 0) {
      transforms.push(msg('sheets', { count: sheetCount }));
    }
    if (richTextCount > 0) {
      transforms.push(
        msg('richText', { count: richTextCount })
      );
    }
    if (authEntryCount > 0) {
      transforms.push(
        msg('authEntries', { count: authEntryCount })
      );
    }
    if (lockedCount > 0) {
      transforms.push(
        msg('locked', { count: lockedCount })
      );
    }
    if (tagIndex.folders.length > 0) {
      transforms.push(
        i18n.t('importLog:shared.foldersFromNestedTags', { count: tagIndex.folders.length })
      );
    }
    if (tagIndex.shortened > 0) {
      transforms.push(
        i18n.t('importLog:shared.shortened', { count: tagIndex.shortened })
      );
    }
    if (blobs.size > 0) {
      transforms.push(msg('embeddedFiles', { count: blobs.size }));
    }

    if (checklistFailedCount > 0) {
      warnings.push(
        msg('checklistFailed', { count: checklistFailedCount })
      );
    }

    if (superFailedCount > 0) {
      warnings.push(
        msg('superFailed', { count: superFailedCount })
      );
    }
    if (sheetFailedCount > 0) {
      warnings.push(
        msg('sheetFailed', { count: sheetFailedCount })
      );
    }
    if (authFailedCount > 0) {
      warnings.push(
        msg('authFailed', { count: authFailedCount })
      );
    }
    if (missingFileCount > 0) {
      warnings.push(
        msg('missingFiles', { count: missingFileCount })
      );
    }

    if (missingTitleCount > 0) {
      warnings.push(
        i18n.t('importLog:shared.missingTitle', { count: missingTitleCount })
      );
    }

    let emptyTagCount = 0;
    for (const id of tagIndex.tagName.keys()) {
      if (!usedTagIds.has(id) && !tagIndex.tagFolder.has(id)) emptyTagCount++;
    }
    if (emptyTagCount > 0) {
      warnings.push(msg('emptyTags', { count: emptyTagCount }));
    }

    const uniqueTags = new Set<string>();
    for (const n of notes) for (const t of n.tags) uniqueTags.add(t);

    const parsed: ParsedImport = {
      notes,
      warnings,
      transforms,
      source: 'standard-notes',
    };
    if (tagIndex.folders.length > 0) parsed.folders = tagIndex.folders;
    if (blobs.size > 0) {
      parsed.blobs = blobs;
      parsed.blobBytes = [...blobs.values()].reduce((sum, b) => sum + b.data.length, 0);
    }
    return parsed;
  },
};

/**
 * Get the JSON payload out of a file the user gave us. Supports:
 *   - .zip containing "Standard Notes Backup and Import File.txt"
 *   - that .txt file on its own
 *   - any .json file whose content smells like an SN backup
 */
async function extractBackupJson(
  file: File,
  onProgress?: (m: string) => void
): Promise<string> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.zip')) {
    onProgress?.(i18n.t('importLog:shared.unzipping'));
    const zip = await openZip(file);
    // Prefer the exact filename, but fall back to any .txt at the root
    // in case SN renames it in a future version.
    let entry = zip.file(BACKUP_FILENAME);
    if (!entry) {
      const candidates = Object.values(zip.files).filter(
        (f) =>
          !f.dir &&
          !f.name.includes('/') &&
          f.name.toLowerCase().endsWith('.txt')
      );
      if (candidates.length === 1) entry = candidates[0]!;
    }
    if (!entry) {
      throw new Error(msg('zipMissingFile', { name: BACKUP_FILENAME }));
    }
    return zipEntryText(entry);
  }

  // .txt or .json or anything else - read as text and hope for the best.
  return file.text();
}

type SnNoteKind = 'super' | 'task' | 'code' | 'spreadsheet' | 'authentication' | 'rich-text' | 'plain' | 'text';

/**
 * Which editor wrote this note. Newer exports set `noteType`; older ones
 * only carry the editor id. The ids are Standard Notes' feature
 * identifiers (`NativeFeatureIdentifier.ts` in their app repository).
 */
function noteKind(c: SnContent, legacyEditorId: string | undefined): SnNoteKind {
  switch (c.noteType) {
    case 'super':
    case 'task':
    case 'code':
    case 'spreadsheet':
    case 'authentication':
    case 'rich-text':
      return c.noteType;
    case 'plain-text':
      return 'plain';
    case 'markdown':
      return 'text';
  }
  const id = c.editorIdentifier ?? legacyEditorId ?? '';
  // The default editor writes no editor id on older exports.
  if (!id || id.includes('plain-text')) return 'plain';
  if (id.includes('super-editor')) return 'super';
  if (id.includes('task-editor') || id.includes('advanced-checklist')) return 'task';
  if (id.includes('code-editor')) return 'code';
  if (id.includes('standard-sheets')) return 'spreadsheet';
  if (id.includes('token-vault')) return 'authentication';
  if (id.includes('plus-editor') || id.includes('bold-editor')) return 'rich-text';
  return 'text';
}

/**
 * A plain-text note as markdown that shows the same characters. The plain
 * editor shows everything literally, so every sign markdown would act on is
 * escaped, a line that looks like a heading, list or quote stays text, every
 * blank line becomes an empty paragraph, and leading spaces stay as
 * non-breaking ones. A paragraph carries no gap on the default line spacing,
 * so this draws the note line for line as Standard Notes did.
 * Spec: docs/internal/design-decisions.md (editor paragraph rhythm)
 */
function plainTextToMarkdown(text: string): { markdown: string; links: number } {
  const out: string[] = [];
  let links = 0;
  let blanks = 0;
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line) {
      blanks++;
      continue;
    }
    if (out.length > 0) out.push(blanks === 0 ? '\n' : `\n\n${'&nbsp;\n\n'.repeat(blanks)}`);
    blanks = 0;
    const lead = /^[ \t]*/.exec(line)![0];
    const typed = linkifyLiteralText(line.slice(lead.length), escapeMarkdownText);
    links += typed.links;
    const body = typed.markdown;
    out.push(lead ? '&nbsp;'.repeat(lead.replace(/\t/g, '    ').length) + body : guardMarkdownLineStart(body));
  }
  return { markdown: out.join(''), links };
}

/**
 * The older Simple Task Editor stores one task per line, each already in
 * markdown's `- [ ]` / `- [x]` form (it also accepts `[X]`). Returns null
 * when any non-empty line is not a task, so a body we do not recognise is
 * never half-rewritten.
 */
function simpleTasksToMarkdown(rawBody: string): string | null {
  const lines = rawBody.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length === 0) return null;
  const out: string[] = [];
  for (const line of lines) {
    const m = /^- \[([ xX])\] (.*)$/.exec(line);
    if (!m) return null;
    out.push(`- [${m[1] === ' ' ? ' ' : 'x'}] ${m[2]!.trim()}`);
  }
  return out.join('\n');
}

/** A fenced block long enough that no backtick run inside it can close it. */
function fence(code: string, language: string): string {
  const run = Math.max(2, ...(code.match(/`{3,}/g) ?? []).map((r) => r.length));
  const marks = '`'.repeat(run + 1);
  return `${marks}${language}\n${code.replace(/\n+$/, '')}\n${marks}`;
}

/**
 * The language the code editor showed the note in. The editor keeps it as
 * `mode`, a CodeMirror language name ("JavaScript", "C++"), in its own slot
 * of the note's appData. Returned as a fence info string.
 */
function codeLanguage(c: SnContent): string {
  const slots = c.appData?.['org.standardnotes.sn.components'] ?? {};
  for (const slot of Object.values(slots)) {
    const mode = (slot as { mode?: unknown } | null)?.mode;
    if (typeof mode !== 'string' || !mode.trim()) continue;
    const name = mode.trim().toLowerCase();
    const known: Record<string, string> = {
      'c++': 'cpp',
      'c#': 'csharp',
      'objective-c': 'objectivec',
      'plain text': '',
      shell: 'bash',
    };
    return Object.hasOwn(known, name) ? known[name]! : name.replace(/[^a-z0-9+#-]/g, '');
  }
  return '';
}

/**
 * The spreadsheet editor stores its workbook as Kendo UI's JSON:
 * `{ sheets: [{ name, rows: [{ index, cells: [{ index, value, formula }] }] }] }`,
 * where rows and cells carry their own index and empty ones are left out.
 * Each sheet with any content becomes a pipe table, its first row the
 * header; a workbook of more than one sheet gets a heading per sheet.
 * Returns null when the text is not that shape.
 */
function sheetsToMarkdown(rawBody: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const sheets = (parsed as { sheets?: unknown })?.sheets;
  if (!Array.isArray(sheets)) return null;

  const cellText = (cell: { value?: unknown; formula?: unknown }): string => {
    const v = cell.value ?? (typeof cell.formula === 'string' ? `=${cell.formula}` : '');
    return String(v).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>').trim();
  };

  const blocks: string[] = [];
  for (const sheet of sheets as Array<{ name?: unknown; rows?: unknown }>) {
    // Row -> column -> text. Maps, not arrays: the file sets the indexes,
    // and an index of a billion must not make a billion-long array.
    const grid = new Map<number, Map<number, string>>();
    const at = (v: unknown, fallback: number) => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : fallback);
    const rows = Array.isArray(sheet?.rows) ? sheet.rows : [];
    rows.forEach((row: { index?: unknown; cells?: unknown }, ri: number) => {
      const r = at(row?.index, ri);
      const cells = Array.isArray(row?.cells) ? row.cells : [];
      cells.forEach((cell: { index?: unknown; value?: unknown; formula?: unknown }, ci: number) => {
        const text = cellText(cell ?? {});
        if (!text) return;
        let line = grid.get(r);
        if (!line) grid.set(r, (line = new Map()));
        line.set(at(cell?.index, ci), text);
      });
    });
    if (grid.size === 0) continue;
    // The rows and columns the cells name, in order, with one empty one for
    // any run of empty ones between (and before the first column), so a run
    // of a billion empty rows does not become a billion lines.
    const withGaps = (indexes: number[], from: number): (number | null)[] => {
      const out: (number | null)[] = [];
      let prev = from;
      for (const i of indexes) {
        if (i > prev + 1) out.push(null);
        out.push(i);
        prev = i;
      }
      return out;
    };
    const used = [...grid.keys()].sort((a, b) => a - b);
    const cols = withGaps([...new Set([...grid.values()].flatMap((line) => [...line.keys()]))].sort((a, b) => a - b), -1);
    const lines: string[] = [];
    for (const r of withGaps(used, used[0]! - 1)) {
      const row = r === null ? undefined : grid.get(r);
      lines.push(`| ${cols.map((c) => (c === null ? '' : row?.get(c) ?? '')).join(' | ')} |`);
      if (lines.length === 1) lines.push(`|${' --- |'.repeat(cols.length)}`);
    }
    const name = typeof sheet.name === 'string' ? sheet.name.trim() : '';
    blocks.push(sheets.length > 1 && name ? `## ${name}\n\n${lines.join('\n')}` : lines.join('\n'));
  }
  return blocks.join('\n\n');
}

interface AuthEntry {
  service: string;
  account: string;
  secret: string;
  password: string;
  notes: string;
}

/**
 * The authenticator editor stores a JSON array of entries, each
 * `{ service, account, secret, password, notes, color }`: a 2FA entry
 * carries the base32 `secret`, a password entry carries `password`.
 * Returns null when the text is not that shape.
 */
function parseAuthEntries(rawBody: string): AuthEntry[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const out: AuthEntry[] = [];
  for (const raw of parsed) {
    const e = raw as Record<string, unknown> | null;
    if (!e || typeof e !== 'object' || !('service' in e)) return null;
    out.push({
      service: str(e.service).trim(),
      account: str(e.account).trim(),
      secret: str(e.secret).replace(/\s/g, '').toUpperCase(),
      password: str(e.password),
      notes: str(e.notes),
    });
  }
  return out;
}

/**
 * Convert an SN checklist body into `- [ ]` / `- [x]` markdown, which is
 * what our Tasks pillar parses out of a note body (see tasks.ts).
 *
 * The checklist editor stores its items as JSON in the note text:
 *   { schemaVersion, groups: [{ name, tasks: [{ description, completed }] }] }
 *
 * Returns null when the body is not that shape - the legacy "Simple Task
 * Editor" used a different encoding, and a checklist we cannot read is
 * far better left verbatim than rewritten into something wrong. Callers
 * fall back to the raw text and warn.
 */
function snChecklistToMarkdown(rawBody: string): string | null {
  const text = rawBody.trim();
  if (!text.startsWith('{')) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  const groups = (parsed as { groups?: unknown })?.groups;
  if (!Array.isArray(groups) || groups.length === 0) return null;

  const blocks: string[] = [];
  for (const group of groups) {
    const tasks = (group as { tasks?: unknown })?.tasks;
    if (!Array.isArray(tasks)) return null;

    const lines: string[] = [];
    for (const task of tasks) {
      const t = task as { description?: unknown; completed?: unknown };
      if (typeof t?.description !== 'string') return null;
      // Keep each item on one line - a description with newlines would
      // otherwise break out of its checkbox and become loose paragraphs.
      const desc = t.description.replace(/\s*\r?\n\s*/g, ' ').trim();
      lines.push(`- [${t.completed === true ? 'x' : ' '}] ${desc}`);
    }
    if (lines.length === 0) continue;

    // Only label groups when there is more than one - a single group is
    // the ordinary "flat checklist" case and the note title already
    // names it.
    const name =
      typeof (group as { name?: unknown }).name === 'string'
        ? (group as { name: string }).name.trim()
        : '';
    blocks.push(groups.length > 1 && name ? `## ${name}\n${lines.join('\n')}` : lines.join('\n'));
  }

  return blocks.length > 0 ? blocks.join('\n\n') : null;
}

/**
 * True if this is an encrypted export rather than a decrypted one.
 * Encrypted backups carry the key derivation params at the top level and
 * a ciphertext string in place of every item's content object.
 */
function isEncryptedBackup(backup: SnBackup): boolean {
  if (backup.auth_params || backup.keyParams) return true;
  return backup.items.some((i) => typeof i.content === 'string');
}

/**
 * The editor the oldest backups name for a note, before notes carried their
 * own: an editor item that lists the note, else the default editor unless it
 * lists the note as switched off. Standard Notes resolves it the same way
 * (`EditorForNote.ts`, `legacyGetEditorForNote`).
 */
function buildLegacyEditors(items: SnItem[]): (noteUuid: string) => string | undefined {
  const chosen = new Map<string, string>();
  let fallback: { id: string; off: Set<string> } | null = null;
  for (const item of items) {
    if (item.content_type !== 'SN|Component' || item.deleted) continue;
    const c = contentOf(item);
    const id = c.package_info?.identifier;
    // Field types are checked: a malformed editor item is skipped, never fatal.
    if (c.area !== 'editor-editor' || typeof id !== 'string' || !id) continue;
    const uuids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((u): u is string => typeof u === 'string') : []);
    for (const uuid of uuids(c.associatedItemIds)) if (!chosen.has(uuid)) chosen.set(uuid, id);
    if (!fallback && c.appData?.['org.standardnotes.sn']?.defaultEditor === true) {
      fallback = { id, off: new Set(uuids(c.disassociatedItemIds)) };
    }
  }
  return (uuid) => chosen.get(uuid) ?? (fallback && !fallback.off.has(uuid) ? fallback.id : undefined);
}

/**
 * Read an item's content object. parse() rejects encrypted backups up
 * front, so the string case here only exists to satisfy the type checker
 * and to keep a malformed item from taking the whole import down.
 */
function contentOf(item: SnItem): SnContent {
  return typeof item.content === 'object' && item.content !== null
    ? item.content
    : {};
}

/**
 * Every note, tag and uploaded file by uuid, so a Super note's link to
 * another item can name it.
 */
function buildItemIndex(items: SnItem[]): Map<string, SnLinkedItem> {
  const map = new Map<string, SnLinkedItem>();
  for (const item of items) {
    if (item.deleted || !item.uuid) continue;
    const c = contentOf(item);
    if (item.content_type === 'Note') map.set(item.uuid, { kind: 'note', title: str(c.title).trim() });
    else if (item.content_type === 'Tag') map.set(item.uuid, { kind: 'tag', title: str(c.title).trim() });
    else if (item.content_type === 'SN|File') map.set(item.uuid, { kind: 'file', name: str(c.name).trim() || 'file' });
  }
  return map;
}

interface TagIndex {
  /** Note uuid -> the uuids of the tags it belongs to. */
  noteTags: Map<string, string[]>;
  /** Tag uuid -> the tag name the note carries: its full path when it fits. */
  tagName: Map<string, string>;
  /** Tag uuid -> its path from the root, one segment per tag. */
  tagPath: Map<string, string[]>;
  /** Tag uuid -> the folder built for it, for tags that sit in a hierarchy. */
  tagFolder: Map<string, string>;
  folders: FolderDef[];
  /** Tags whose full path was too long to be a tag name. */
  shortened: number;
}

/**
 * Walk all Tag items once. Membership is each tag's Note references; a
 * Tag reference on a tag is its parent. Tags in a hierarchy also become a
 * folder tree, capped in depth and count like every import: a folder that
 * cannot be created hands its notes to the nearest ancestor that was.
 */
function buildTagIndex(items: SnItem[]): TagIndex {
  const titles = new Map<string, string>();
  const parentOf = new Map<string, string>();
  const noteTags = new Map<string, string[]>();
  for (const item of items) {
    if (item.content_type !== 'Tag' || item.deleted || !item.uuid) continue;
    const title = str(contentOf(item).title).trim();
    if (!title) continue;
    titles.set(item.uuid, title);
  }
  for (const item of items) {
    if (item.content_type !== 'Tag' || !item.uuid || !titles.has(item.uuid)) continue;
    const refs = contentOf(item).references;
    for (const ref of Array.isArray(refs) ? refs : []) {
      if (!ref || typeof ref.uuid !== 'string') continue;
      if (ref.content_type === 'Note') {
        const list = noteTags.get(ref.uuid) ?? [];
        list.push(item.uuid);
        noteTags.set(ref.uuid, list);
      } else if (ref.content_type === 'Tag' && titles.has(ref.uuid) && !parentOf.has(item.uuid)) {
        parentOf.set(item.uuid, ref.uuid);
      }
    }
  }

  const tagPath = new Map<string, string[]>();
  const pathOf = (id: string): string[] => {
    const cached = tagPath.get(id);
    if (cached) return cached;
    const chain: string[] = [];
    const seen = new Set<string>();
    for (let cur: string | undefined = id; cur && !seen.has(cur); cur = parentOf.get(cur)) {
      seen.add(cur);
      chain.unshift(titles.get(cur)!);
    }
    tagPath.set(id, chain);
    return chain;
  };

  const tagName = new Map<string, string>();
  let shortened = 0;
  for (const id of titles.keys()) {
    const full = pathOf(id).join('/');
    if (full.length > TAG_MAX_LENGTH) {
      tagName.set(id, titles.get(id)!);
      shortened++;
    } else {
      tagName.set(id, full);
    }
  }

  // Only tags that are part of a hierarchy get a folder.
  const hasChildren = new Set(parentOf.values());
  const nested = [...titles.keys()].filter((id) => parentOf.has(id) || hasChildren.has(id));
  const byPath = (a: string, b: string) => pathOf(a).join('/').localeCompare(pathOf(b).join('/'));
  let folders: FolderDef[] = [];
  const tagFolder = new Map<string, string>();
  for (const id of nested.sort((a, b) => pathOf(a).length - pathOf(b).length || byPath(a, b))) {
    const parent = parentOf.get(id);
    const parentFolder = parent ? (tagFolder.get(parent) ?? null) : null;
    const res = folders.length < IMPORT_FOLDER_LIMIT ? createFolder(folders, titles.get(id)!, parentFolder) : null;
    if (res) {
      folders = res.folders;
      tagFolder.set(id, res.created.id);
    } else if (parentFolder) {
      tagFolder.set(id, parentFolder);
    }
  }

  return { noteTags, tagName, tagPath, tagFolder, folders, shortened };
}

/**
 * The folder a note lands in: the one of its deepest nested tag, the first
 * by path on a tie. A note with no nested tag stays out of the tree.
 */
function pickFolder(tagIds: string[], index: TagIndex): { folderId?: string; folderPath?: string[] } {
  const candidates = tagIds
    .filter((id) => index.tagFolder.has(id))
    .sort(
      (a, b) =>
        index.tagPath.get(b)!.length - index.tagPath.get(a)!.length ||
        index.tagPath.get(a)!.join('/').localeCompare(index.tagPath.get(b)!.join('/')),
    );
  const best = candidates[0];
  return best ? { folderId: index.tagFolder.get(best)!, folderPath: index.tagPath.get(best)! } : {};
}

