/**
 * One import run, shared by the Import window and Files > "Import as notes".
 * Pictures and files are staged BEFORE the write, or a sync pass can send a
 * placeholder body. A failure before the write takes back the folders this
 * run made, never one the vault had. The run never throws: every way out is a value.
 */
import i18n from '../i18n';
import { normalizeTag } from '../notesRepo';
import { splitForImport } from './importSplit';
import { remapRestoredNotes, savedToFinalIds } from '../backupRestore';
import type { FolderDef } from '../folders';
import type { Space } from '../spaces';
import { importSession } from './importSession';
import { applyImport, newContacts } from './apply';
import { filterKnownCustomDuplicates, filterKnownSourceKeyDuplicates } from './dedupe';
import { withBrowserTags } from './browserBookmarks';
import { fileUnfiled } from './destination';
import { withFolderPathTags } from './folderImport';
import type { ApplyResult, ParsedImport, StagedBlob } from './types';

/** What the person chose for this import. */
export interface ImportChoices {
  /** The "Add to" folder (null: none). */
  target: string | null;
  /** The caller made `target` for this import, so a failure takes it back. */
  targetMade?: boolean;
  /** Also tag each note with its folder names. */
  folderTags: boolean;
  /** Keep a bookmark's browser tags and keywords as tags. */
  browserTags: boolean;
  /** Cut a note too large to sync at its headings. */
  splitOversize: boolean;
  /** Leave the address book's photos out. */
  dropContactPhotos: boolean;
  /** The tag every imported note gets (undefined: none). */
  sourceTag?: string;
  /** Space override for newly created root folders when merging an import's
   *  folder tree. A PrivacyNotes backup restore passes `'personal'` (a no-op
   *  stamp) so the backup's own `itemStyles` registers decide each root's space. */
  space?: Space;
}

/** The writes outside the notes store, each one the caller's. */
export interface ImportHooks {
  /** Merge a rebuilt folder tree into the settings; old id -> kept id, and
   *  the ids of the folders it made. */
  mergeFolders?: (
    folders: FolderDef[],
    originalIds: ReadonlyMap<string, string> | undefined,
    rootParent: string | null,
    space?: Space,
    restoreStyles?: unknown,
  ) => { idMap: Map<string, string>; created: string[] } | void;
  /** Take back folders this run made. */
  undoFolders?: (ids: readonly string[]) => void;
  /** Our own backup: its looks and themes, each folder look moved to the
   *  folder id the merge kept. */
  applySettings?: (
    settings: NonNullable<ParsedImport['settings']>,
    savedToFinal: ReadonlyMap<string, string>,
  ) => void;
  /** Tag -> color key, for the tags made from note colors. */
  applyTagColors?: (colors: Map<string, string>) => void;
  /** Pictures or files landed with the notes: start their uploads. */
  blobsStored?: () => void;
  /** The picture step's own status lines, for a progress screen. */
  media?: { start: () => void; progress: (line: string) => void; end: () => void };
  /** Progress callback during chunked note writes on large imports (>2,000 items). */
  onWriteProgress?: (written: number, total: number) => void;
}

export type ImportRunResult =
  /** The notes are in. `mediaError`: the pictures and files did not come
   *  along, and the notes keep their placeholders. */
  | { kind: 'written'; result: ApplyResult; mediaError: string | null; unprocessedImages?: number }
  /** The write refused the notes; nothing changed. */
  | { kind: 'refused'; errors: string[] }
  /** A step threw. `written`: the notes were in by then. */
  | { kind: 'failed'; error: unknown; written: boolean };

/** The parsed import minus its contact photos: the blobs, and the
 *  `photo` key each card carries, so no body keeps a dangling reference. */
function withoutContactPhotos(parsed: ParsedImport): ParsedImport {
  if (!parsed.blobs) return parsed;
  const blobs = new Map([...parsed.blobs].filter(([, b]) => b.ceiling !== 'contact'));
  const notes = parsed.notes.map((n) => {
    if (n.type !== 'contact') return n;
    try {
      const body = JSON.parse(n.body) as Record<string, unknown>;
      if (!('photo' in body)) return n;
      delete body.photo;
      return { ...n, body: JSON.stringify(body) };
    } catch {
      return n;
    }
  });
  return { ...parsed, blobs, notes };
}

export async function runImport(
  parsed: ParsedImport,
  choices: ImportChoices,
  hooks: ImportHooks = {},
  session = importSession(),
): Promise<ImportRunResult> {
  const made: string[] = choices.targetMade && choices.target ? [choices.target] : [];
  let written = false;
  try {
    session.check();
    const target = choices.target;
    let notes = parsed.notes;
    // The settings wait for the notes (below); a folder look follows its
    // folder there.
    let savedToFinal: ReadonlyMap<string, string> = new Map();
    if (parsed.folders && parsed.folders.length > 0) {
      const mergeSpace = choices.space ?? (parsed.source === 'privacynotes' ? 'personal' : undefined);
      const restoreStyles = parsed.source === 'privacynotes' ? parsed.settings?.itemStyles ?? {} : undefined;
      const merged = hooks.mergeFolders?.(parsed.folders, parsed.originalFolderIds, target, mergeSpace, restoreStyles);
      if (merged) made.push(...merged.created);
      const idMap = merged?.idMap;
      if (idMap && idMap.size > 0) {
        notes = notes.map((n) =>
          n.folderId && idMap.has(n.folderId) ? { ...n, folderId: idMap.get(n.folderId)! } : n,
        );
      }
      notes = withFolderPathTags(notes, choices.folderTags);
      // A folder look moves with its folder: saved id, to rebuilt id, to the
      // id the merge kept.
      savedToFinal = savedToFinalIds(parsed.originalFolderIds, idMap);
    }
    notes = fileUnfiled(notes, target);
    // Standalone tasks select their space from the body, independently of folders.
    if (parsed.source === 'lunatask' && choices.space && choices.space !== 'personal') {
      notes = notes.map(n => n.type === 'taskItem'
        ? { ...n, body: JSON.stringify({ ...JSON.parse(n.body), spaceId: choices.space }) }
        : n);
    }
    notes = withBrowserTags(notes, choices.browserTags);
    // A note color from the source (Google Keep) becomes a tag named after
    // the color, in the reader's language, and that tag takes the color:
    // colors live on tags here, never on a note.
    const colorTags = new Map<string, string>();
    if (notes.some((n) => n.colorKey)) {
      notes = notes.map((n) => {
        if (!n.colorKey) return n;
        const tag = normalizeTag(i18n.t(`editor:color.names.${n.colorKey}`));
        if (!tag) return n;
        colorTags.set(tag, n.colorKey);
        return n.tags.includes(tag) ? n : { ...n, tags: [...n.tags, tag] };
      });
    }
    if (choices.splitOversize) notes = splitForImport(notes);
    let toApply: ParsedImport = notes === parsed.notes ? parsed : { ...parsed, notes };
    // Declined photos leave with their references: a body that still names
    // a blob nobody stored would carry a dead photo key forever.
    if (choices.dropContactPhotos) toApply = withoutContactPhotos(toApply);

    // A media failure is reported, never swallowed: the notes land either
    // way, and the caller says the pictures did not come along.
    let mediaError: string | null = null;
    let unprocessedImages = 0;
    let staged: StagedBlob[] = [];
    let skippedPrior = 0;
    if (toApply.blobs?.size && toApply.notes.some((n) => n.type === 'contact')) {
      const contacts = await newContacts(toApply.notes);
      session.check();
      skippedPrior += contacts.skippedDuplicates;
      toApply = { ...toApply, notes: contacts.notes };
    }
    if (toApply.blobs?.size && toApply.notes.some((n) => n.sourceKey)) {
      const known = await filterKnownSourceKeyDuplicates(toApply.notes, toApply.source);
      session.check();
      skippedPrior += known.skippedDuplicates;
      toApply = { ...toApply, notes: known.notes };
    }
    if (toApply.blobs?.size && toApply.notes.some((n) => n.type === 'custom')) {
      const knownCustom = await filterKnownCustomDuplicates(toApply.notes, toApply.blobs);
      session.check();
      skippedPrior += knownCustom.skippedDuplicates;
      toApply = { ...toApply, notes: knownCustom.notes };
    }
    if (toApply.blobs?.size && toApply.notes.length > 0) {
      hooks.media?.start();
      try {
        const { importBlobs } = await import('./blobImport');
        session.check();
        const media = await importBlobs(toApply.blobs, toApply.notes, hooks.media?.progress, session.check);
        toApply = { ...toApply, notes: media.notes };
        staged = media.staged;
        unprocessedImages = media.unprocessedImages ?? 0;
      } catch (err) {
        session.check();
        console.warn('Blob import failed:', err);
        mediaError = err instanceof Error ? err.message : String(err);
      }
      session.check();
      hooks.media?.end();
    }

    // The staged files land in the notes' own write, so a failed write
    // keeps neither.
    session.check();
    const result = await applyImport(
      toApply,
      choices.sourceTag,
      staged,
      hooks.onWriteProgress,
      session,
      skippedPrior > 0 ? skippedPrior : undefined,
    );
    written = result.errors.length === 0;
    session.check();
    if (!written) {
      hooks.undoFolders?.(made);
      return { kind: 'refused', errors: result.errors };
    }
    // Settings and tag colors have no undo, so they wait for the notes.
    if (parsed.settings) hooks.applySettings?.(remapRestoredNotes(parsed.settings, result.restoredIds), savedToFinal);
    session.check();
    if (colorTags.size > 0) hooks.applyTagColors?.(colorTags);
    session.check();
    if (result.storedBlobs) hooks.blobsStored?.();
    return { kind: 'written', result, mediaError, ...(unprocessedImages ? { unprocessedImages } : {}) };
  } catch (error) {
    if (!written && session.mayUndo()) hooks.undoFolders?.(made);
    return { kind: 'failed', error, written };
  }
}
