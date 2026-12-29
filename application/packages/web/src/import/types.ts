/**
 * Shared types for the pluggable import system. An importer is an adapter
 * that reads a foreign app export and normalizes it into `ImportedNote[]`,
 * which `runImport` and `applyImport` stage and write with `dirty=1` so sync
 * uploads them. To add one, register an `ImporterEntry` in `registry.ts`.
 */

import type { AttachmentMeta } from '../attachmentStore';
import type { RawCarriedSettings } from '../backupRestore';
import type { FolderDef } from '../folders';

/** One note, normalized to the shape PrivacyNotes cares about. */
export interface ImportedNote {
  /**
   * The note's OWN id, set only by PrivacyNotes backup formats so restore
   * repairs in place. Foreign importers leave it unset and rely on `sourceKey`
   * or `dedupe.ts` to skip items already saved.
   */
  id?: string;
  title: string;
  body: string;
  /** Already normalized (lowercase, no #, no weird chars). */
  tags: string[];
  /** ISO 8601 - preserve the original timestamp whenever possible. */
  createdAt: string;
  /** ISO 8601. */
  updatedAt: string;
  /** ISO 8601: the "last edited" date, when the file carries one apart from
   *  `updatedAt`. Our own .pnbackup does; a restore keeps it. */
  editedAt?: string;
  /** Optional - only set if the source format has a trash/archive flag. */
  trashed?: boolean;
  /** Optional - only set if the source format has a star/pin flag. */
  starred?: boolean;
  /** Optional - only set if the source format has an archive flag. */
  archived?: boolean;
  /** Item kind (`NoteType`: `'note'`, `'journal'`, `'task'`, `'event'`, `'link'`, `'contact'`, `'drawing'`, `'file'`, `'login'`, `'card'`, `'identity'`, `'ssh-key'`); defaults to `'note'`. */
  type?: import('@notes/shared').NoteType;
  /** Pro: prevent accidental edits. */
  locked?: boolean;
  /** Pro: gate this note behind the user's PIN. */
  pinProtected?: boolean;
  /** Mood & wellness tracker data for journal entries, or source identity metadata on imported events. */
  trackers?: Record<string, unknown>;
  /** Rebuilt or preserved folder id (`ParsedImport.folders`), set by importers
   *  that reconstruct a folder tree and by PrivacyNotes backup restores. */
  folderId?: string | null;
  /** Transient: the note's full original folder path segments (e.g.
   *  ["Work", "Projects", "2026"]). Used at apply time to derive folder
   *  tags and the deep-nesting overflow fallback. Not persisted. */
  folderPath?: string[];
  /** Transient: labels the source app stored alongside the item but that
   *  are NOT tags here until the user opts in - Firefox bookmark tags and
   *  address-bar keywords. `withBrowserTags` merges them into `tags`.
   *  Not persisted. */
  browserTags?: string[];
  /** Transient: stable source identity within the exporting app (e.g. a
   *  vault-relative path or foreign item UUID). `applyImport` stores it under
   *  `trackers.importKey` (scoped by importer id) so re-importing skips items
   *  already saved even after local edits. Not present on first-run body/tags. */
  sourceKey?: string;
  /** Transient: a folder and tag color key the source gave the note (Google
   *  Keep's note colors). The import turns it into a tag named after the
   *  color, in the reader's language, and gives that tag the color. Not
   *  persisted on the note. */
  colorKey?: string;
}

/**
 * One blob an importer carries across. `processed` marks a picture the
 * importer already ran through the image switches, so the shared blob
 * import does not shrink it a second time.
 */
export type ImportBlob = {
  data: Uint8Array;
  mime: string;
  name: string;
  processed?: boolean;
  /** A contact photo obeys the contact ceiling on top of the image switches. */
  ceiling?: 'contact';
  /** An attached file (a password manager's): stored as a file with its own
   *  bytes and name, a picture too, the way a vault item's Files section
   *  attaches one. */
  file?: boolean;
};

/** Normalized output returned by an importer's `parse` step. */
export interface ParsedImport {
  notes: ImportedNote[];
  /** Non-fatal issues worth surfacing in the UI ("3 notes had no title", etc.). */
  warnings: string[];
  /**
   * Positive transforms we applied during import - things like
   * "made URLs clickable in 87 notes". Rendered in accent color, not
   * amber, so the user reads them as upgrades rather than warnings.
   */
  transforms: string[];
  /** Machine id of the importer that produced this. */
  source: ImporterId;
  /** Detected source file format label shown in preview (e.g. "ZIP", "CSV"). */
  formatLabel?: string;
  /** A bookmark-shaped entry without a recognized bookmarks filename. */
  confirmBookmarkArchive?: true;
  /** Total uncompressed size of image/attachment blobs in the backup.
   *  Only set for importers that restore blobs (privacynotes). Used by
   *  the quota preflight to avoid under-counting. */
  blobBytes?: number;
  /** The Files tile counts references when several share one staged resource. */
  previewFileCount?: number;
  /** The same sizes per blob id (privacynotes), so a restore counts only
   *  the blobs this device lacks (`restoreAdds`). */
  blobSizes?: Record<string, number>;
  /** A file past the entry limit can only come from this device's cache. */
  cachedMedia?: { id: string; image: boolean; error: string }[];
  /** Only the backup media needed by an explicit recovery copy, keyed by original URI. */
  recovery?: Map<string, string>;
  /**
   * Image and attachment blobs keyed by fixed-width scheme tokens (`FileKeys`
   * in `fileRefs.ts`, or importer-minted such as `keepimg:...`) so no key is a
   * prefix of another and prose naming a file is untouched. `importBlobs`
   * stages them BEFORE `applyImport` and rewrites `pn:img/` and `pn:file/` refs.
   */
  blobs?: Map<string, ImportBlob>;
  /**
   * Folder definitions rebuilt from the source's hierarchy (Markdown, Obsidian,
   * Notion, Capacities, bookmarks, calendars, PrivacyNotes backups, and others).
   * Merged into the settings folder tree before `applyImport` writes notes, and
   * rolled back if the note write fails.
   */
  folders?: FolderDef[];
  /**
   * Our own full backup only: rebuilt folder id -> the id that folder had in
   * the account that wrote the backup. The merge reuses a folder still live
   * under that id before it matches any name (`reconcileImportedFolders`).
   */
  originalFolderIds?: Map<string, string>;
  /**
   * Our own full backup only: the looks of folders, tags and notes and the
   * custom themes, as the manifest holds them. Validated at apply time.
   */
  settings?: RawCarriedSettings;
}

/** Importer identifiers - add new ones here as adapters land. */
export type ImporterId =
  | 'standard-notes'
  | 'google-keep'
  | 'obsidian'
  | 'notion'
  | 'lunatask'
  | 'notesnook'
  | 'onenote'
  | 'joplin'
  | 'anytype'
  | 'capacities'
  | 'craft'
  | 'siyuan'
  | 'bear'
  | 'upnote'
  | 'apple-notes'
  | 'apple-journal'
  | 'day-one'
  | 'daylio'
  | 'diaro'
  | 'diarium'
  | 'google-journal'
  | 'evernote'
  | 'samsung-notes'
  | 'simplenote'
  | 'microsoft-to-do'
  | 'todoist'
  | 'markdown-folder'
  // The four on-disk markdown apps. Each is an ALIAS of markdown-folder: same
  // parser, own row in the picker, own source tag, own guide. They exist
  // because a Typora user scans the list for "Typora", finds nothing, and
  // concludes we cannot read their notes - the one row named after a file
  // format answers a question nobody asks.
  | 'typora'
  | 'ia-writer'
  | 'zettlr'
  | 'nextcloud-notes'
  | 'privacynotes'
  | 'bitwarden'
  // A FIDO Credential Exchange (CXF) file, whichever app wrote it.
  | 'cxf'
  | 'browser-bookmarks'
  | 'browser-passwords'
  | 'keepassxc'
  | 'keepass'
  | 'lastpass'
  | 'aliasvault'
  | '1password'
  | '2fas'
  | 'aegis'
  | 'bitwarden-authenticator'
  | 'ente-auth'
  | 'google-authenticator'
  | 'proton-authenticator'
  | 'otpauth'
  | 'enpass'
  | 'msecure'
  | 'raindrop'
  | 'dashlane'
  | 'nordpass'
  | 'proton-pass'
  | 'vcard'
  | 'google-calendar'
  | 'excalidraw'
  // Obsidian's canvases alone, from the Drawings group: same parser as
  // obsidian, which skips the vault's notes for it.
  | 'obsidian-canvas'
  // Places & tracks importers (GPX, Strava, Google Maps, Organic Maps, KML & GeoJSON).
  | 'gpx'
  | 'strava'
  | 'google-maps'
  | 'organic-maps'
  | 'kml-geojson'
  // Office / OpenDocument spreadsheets and documents (Excel, Word, Google Docs/Sheets, LibreOffice, OpenOffice).
  | 'spreadsheets'
  | 'documents';

export interface Importer {
  id: ImporterId;
  label: string;
  /** One-line description shown under the importer button. */
  description: string;
  /** HTML file input `accept` attribute (e.g. ".zip,.txt"). */
  accept: string;
  /** Flag for the registry: grey out and disable the row if false. */
  enabled: boolean;
  /** Tag automatically added to every imported note when auto-tagging is on. */
  sourceTag: string;
  /**
   * Read a file and return the normalized notes. Must throw on fatal
   * errors (corrupt file, wrong format); the UI shows the message.
   * `onProgress` receives human-readable status during long operations.
   */
  parse(file: File, onProgress?: (msg: string) => void): Promise<ParsedImport>;
}

/** Destination group an importer belongs to in the picker catalog. */
export type ImporterGroup =
  | 'notes'
  | 'tasks'
  | 'passwords'
  | 'authenticators'
  | 'bookmarks'
  | 'journal'
  | 'calendar'
  | 'contacts'
  | 'drawings'
  | 'places'
  | 'files';

/** The mark on an importer's card: a picture from the /help/import guides
 *  (`public/help/icons`), or a glyph for a source no single vendor owns.
 *  Set `invertDark` on a monochrome black SVG so it flips to white on dark tiles. */
export type ImporterIcon = { src: string; invertDark?: boolean } | { glyph: 'address-book' | 'drawing' | 'passkey' | 'authenticator' };

/** An app card that opens a shared family importer under its own brand name
 *  (e.g. Chrome under Browser bookmarks, or Apple Calendar under Google Calendar). */
export interface ImporterAlias {
  key: string;
  /** Brand display name, rendered verbatim across locales. */
  label: string;
  icon: ImporterIcon;
  fileTypes: string;
  /** Optional `importExport` description key when the family description names another app. */
  descKey?: string;
  /** Optional `/help/import/<slug>` guide override (`null` suppresses the family guide). */
  guide?: string | null;
  /** Optional sort key override within its picker section. */
  sortKey?: string;
}

/** What an importer's card in Settings > Transfer > Import shows, and what
 *  the window says about it (`ImportModal.tsx`). Required card fields enforce
 *  complete metadata on every registered importer at compile time. */
interface ImporterCard {
  /** Destination group in the Import picker, or `null` for Restore-only entries (`privacynotes`). */
  group: ImporterGroup | null;
  /** The card's mark. Null for an importer with no standalone card of its own:
   *  our backup (the Restore tab) and the two browser families, which open
   *  through their `aliases` cards. */
  icon: ImporterIcon | null;
  /** The `importExport` key of a name that is our wording, not a brand.
   *  Null: the brand `label`, which renders as written in every language. */
  labelKey: string | null;
  /** The `importExport` key of the card panel's description. Null: the
   *  English `description`. */
  descKey: string | null;
  /** The file types under the card's name: the extensions the source's
   *  export writes, so the card says which file to make before the click.
   *  Extensions only, so the line needs no translation. An importer that
   *  also takes another type only to refuse it with a message (Notesnook's
   *  .nnbackupz) leaves that one out, so this is not `accept`. */
  fileTypes: string;
  /** The slug of its guide, `/help/import/<slug>`; null: none. */
  guide: string | null;
  /** Additional brand/browser cards that route to this importer. */
  aliases?: readonly ImporterAlias[];
  /** Optional sort key override within its picker section. */
  sortKey?: string;
  /** Optional extra search terms matched by the Import picker's search field (e.g. brand names for generic formats). */
  searchKeywords?: string;
  /** Sends an anonymous import count in `admin_events` under its own id. */
  counted?: true;
  /** Our own backup: it waits for the restore gate, keeps the backup's own
   *  folders, and restores its pictures from the backup's list. */
  restore?: true;
}

/** One row of `IMPORTERS`: the importer and its card. */
export type ImporterEntry = Importer & ImporterCard;

/** What a restore of our own backup did, so the message can say it. */
export interface RestoreCounts {
  updated: number;
  unchanged: number;
}

/** A picture or file `importBlobs` prepared and did not store: `applyImport`
 *  writes it in the notes' own transaction, so a failed write keeps neither. */
export interface StagedBlob {
  uuid: string;
  hash: string;
  data: Uint8Array;
  image: boolean;
  meta: AttachmentMeta;
}

/** Outcome of writing a `ParsedImport` into the local Dexie database (`applyImport`). */
export interface ApplyResult {
  /** Number of newly created items (`rows.length - updated`), excluding restored updates and skipped/unchanged items. */
  imported: number;
  /** Transaction-level write errors; non-empty means the transaction rolled back and nothing was stored. */
  errors: string[];
  /** IDs of all rows written in the transaction (newly created and updated restored rows). */
  noteIds: string[];
  storedBlobs?: boolean;
  /** Only changed IDs, including matches that required no write. */
  restoredIds?: ReadonlyMap<string, string>;
  /** Items skipped because a matching active item already exists: `'link'` rows
   *  by exact URL, `'contact'` rows by `contactMatches`, `'event'` rows by
   *  iCalendar `UID` or `<id>@privacynotes.app`, `'login'` rows by normalized
   *  URL + username (or already-held passkeys), and every other type by stable
   *  source identity (`sourceKey`) or same-type title + content hash. */
  skippedDuplicates?: number;
  /** Restoring our own backup: notes the vault already had, where the
   *  backup's copy was newer and replaced it. */
  updated?: number;
  /** Restoring our own backup: notes the vault already had and kept,
   *  because the copy it holds is the same or newer. */
  unchanged?: number;
}
