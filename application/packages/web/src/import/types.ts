/**
 * Shared types for the pluggable import system.
 *
 * Each importer is an adapter that reads a foreign app export
 * (Standard Notes, Obsidian, Apple Notes, plain markdown folder, ...) and
 * normalizes it into `ImportedNote[]`. `runImport` and `applyImport` stage
 * media, merge folders, and write rows atomically into Dexie with `dirty=1`
 * so sync encrypts and uploads them.
 *
 * Adding an importer:
 *   1. Create an adapter in this folder with a `parse` function.
 *   2. Register an `ImporterEntry` in `registry.ts` with its `ImporterCard`
 *      metadata (`group`, `icon`, `labelKey`, `descKey`, `fileTypes`, `guide`,
 *      optional `aliases`, and optional `counted`).
 */

import type { AttachmentMeta } from '../attachmentStore';
import type { FolderDef } from '../folders';

/** One note, normalized to the shape PrivacyNotes cares about. */
export interface ImportedNote {
  /**
   * The note's OWN id, set only by the PrivacyNotes backup formats, which
   * are the only sources whose ids belong to this app.
   *
   * It is what makes restoring a backup a repair rather than a second copy
   * of everything: `applyImport` matches on it and keeps the newer of the
   * two versions. An importer for another app must leave this unset, so its
   * ids stay in their own namespace and a re-import still adds everything
   * again, which is what a person expects from an import.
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
  /** Item kind (`NoteType`: `'note'`, `'journal'`, `'task'`, `'event'`, `'link'`, `'contact'`, `'drawing'`, `'file'`, `'login'`, `'card'`, `'ssh-key'`); defaults to `'note'`. */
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
  /** Transient: a folder and tag color key the source gave the note (Google
   *  Keep's note colors). The import turns it into a tag named after the
   *  color, in the reader's language, and gives that tag the color. Not
   *  persisted on the note. Spec: docs/internal/specs/folder-tag-icons.md (section 4.7) */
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
  /** Total uncompressed size of image/attachment blobs in the backup.
   *  Only set for importers that restore blobs (privacynotes). Used by
   *  the quota preflight to avoid under-counting. */
  blobBytes?: number;
  /** The same sizes per blob id (privacynotes), so a restore counts only
   *  the blobs this device lacks (`restoreAdds`). */
  blobSizes?: Record<string, number>;
  /**
   * Extracted image and attachment blobs, keyed by fixed-width scheme tokens
   * (`FileKeys` in `fileRefs.ts`, such as `mdfile:000001` or `capfile:000001`,
   * or importer-minted scheme tokens such as `keepimg:...`) so no key is a
   * prefix of another key and prose mentioning a file name is untouched.
   * `importBlobs` (`blobImport.ts`) stages them BEFORE `applyImport` and
   * rewrites references to `pn:img/<uuid>` / `pn:file/<uuid>`, then
   * `applyImport` commits `StagedBlob[]` in the same Dexie transaction as the notes.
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
  settings?: { itemStyles?: unknown; customThemes?: unknown; customIcons?: unknown; themeIcons?: unknown; factors?: unknown; customHabits?: unknown; medications?: unknown; customTrackers?: unknown; favoriteTags?: unknown; calendarFeeds?: unknown; dashboard?: unknown; agentFolder?: unknown; trackerSetup?: unknown };
}

/** Importer identifiers - add new ones here as adapters land. */
export type ImporterId =
  | 'standard-notes'
  | 'google-keep'
  | 'obsidian'
  | 'notion'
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
  | 'browser-bookmarks'
  | 'browser-passwords'
  | 'keepassxc'
  | 'keepass'
  | 'lastpass'
  | '1password'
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
   * errors (corrupt file, wrong format) - the UI will catch and display.
   *
   * `onProgress` is optional and called with human-readable status
   * messages during long operations ("Reading zip...", "Parsing JSON...").
   */
  parse(file: File, onProgress?: (msg: string) => void): Promise<ParsedImport>;
}

/** Destination group an importer belongs to in the picker catalog. */
export type ImporterGroup =
  | 'notes'
  | 'tasks'
  | 'passwords'
  | 'bookmarks'
  | 'journal'
  | 'calendar'
  | 'contacts'
  | 'drawings'
  | 'places'
  | 'files';

/** The mark on an importer's card: a picture from the /help/import guides
 *  (`public/help/icons`), or a glyph for a source no single vendor owns. */
export type ImporterIcon = { src: string } | { glyph: 'address-book' | 'drawing' };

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
  /** Items skipped because a matching live item already exists: `'link'` rows
   *  by exact URL, `'contact'` rows by `contactMatches`, and `'event'` rows by
   *  iCalendar `UID` or `<id>@privacynotes.app`. */
  skippedDuplicates?: number;
  /** Restoring our own backup: notes the vault already had, where the
   *  backup's copy was newer and replaced it. */
  updated?: number;
  /** Restoring our own backup: notes the vault already had and kept,
   *  because the copy it holds is the same or newer. */
  unchanged?: number;
}
