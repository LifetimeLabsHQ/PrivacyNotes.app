/**
 * The contract of the Import, Export and Backup window (`../ImportModal.tsx`):
 * its tabs, the phases an import or a restore goes through, and its props.
 */
import type { importSession } from '../importSession';
import type { SignInStamp } from '../../liveSignIn';
import type { ComponentProps } from 'react';
import type { ImporterEntry, ImporterId, ImportedNote, ParsedImport, RestoreCounts } from '../types';
import type { MergeRestoredSettings } from '../../notesView/useExports';
import type { RestoreEffects } from './restoreEffects';
import type { LocalNote } from '../../db';
import type { FolderDef } from '../../folders';
import type { SpaceId } from '../../spaces';
import type { ImportTarget } from '../destination';
import type { ParsedSettingsBackup, SettingsResetScope } from '../../settingsBackup';
import type { GateExport } from '../../notesViewUtils';
import type { FeedsControl } from '../../calendarFeedUI';
import type { WellnessExportTab } from '../../stats/WellnessExport';

/** Every tab of the window; each Settings page shows its own subset. */
export type ImportTab = 'import' | 'export' | 'wellness' | 'manual' | 'automatic' | 'restore';

/** Post-import navigation target offered after a completed Proton Pass Custom import. */
export type ImportResultTarget =
  | { kind: 'item'; id: string }
  | { kind: 'custom-category' };

/** Where the window is: picking, reading a file, asking for the phrase of a
 *  backup from another vault, the check step, writing, completion, or an error.
 *  A recovery preview carries the selected copies and their media map
 *  together so confirmation uses the same set as the quota check. */
export type Phase =
  | { kind: 'pick' }
  | { kind: 'parsing'; importer: ImporterEntry; status: string }
  | { kind: 'foreignPhrase'; importer: ImporterEntry; file: File; format: 'pnbackupz' | 'pnbackup' }
  | { kind: 'preview'; importer: ImporterEntry; parsed: ParsedImport; file: { name: string; size: number }; alreadyImported?: number; newNotes?: ImportedNote[] }
  | { kind: 'reviewSettings'; revision: number; effects: RestoreEffects; decide: (apply: boolean) => void }
  | { kind: 'settingsPreview'; parsed: ParsedSettingsBackup; file: { name: string; size: number } }
  | { kind: 'applying'; importer: ImporterEntry; status?: string }
  | { kind: 'done'; importer: ImporterEntry; imported: number; skippedDuplicates: number; customIds: string[]; pubkey: string | null; notice?: string; warningOnly?: boolean }
  | { kind: 'error'; importer: ImporterEntry; message: string; detail?: string; warning?: boolean };

/** The props of `ImportModal`. */
export type ImportModalProps = {
  onClose: () => void;
  onImported: (count: number, skippedDuplicates?: number, repaired?: RestoreCounts) => void;
  /** Optional post-import navigation after a Proton Pass run creates Custom items. */
  onOpenImportResult?: (target: ImportResultTarget) => void;
  /** Render inline as a settings pane (no overlay, no own header/escape). */
  embedded?: boolean;
  /** The tracker data for the Wellness tab; without it the tab is not shown. */
  wellness?: Omit<ComponentProps<typeof WellnessExportTab>, 'notes' | 'Row' | 'gateExport'>;
  /** Door 2 for Phone Health Sync: opens Settings > Trackers scrolled to Health sync. */
  onOpenHealthSync?: () => void;
  /** Which Settings page this is: Transfer (Import, Export, Trackers) or
   *  Backup (Manual, Automatic, Restore). */
  section?: 'transfer' | 'backup';
  initialTab?: ImportTab;
  /** A full backup .zip handed in from another surface (e.g. Files upload):
   *  runs directly through the normal Backup > Restore parse and preview flow. */
  initialRestoreFile?: File;
  /** A file handed in from another surface for the importer it names, such
   *  as the document a transfer from another app delivers. */
  initialImport?: { importerId: ImporterId; file: File };
  notes: LocalNote[];
  /** True for an item the app hides right now (a shut section): the Places
   *  file leaves it out, as the Places map does. */
  isNoteLocked: (n: LocalNote) => boolean;
  /** The fresh-PIN gate the other exports pass, for the Places and Trackers
   *  files this window builds itself. */
  gateExport: GateExport;
  onExportAllMdZip: (ns: LocalNote[]) => void;
  onExportAllHtmlZip: (ns: LocalNote[]) => void;
  onExportAllDocxZip?: (ns: LocalNote[]) => void;
  onExportAllJson: (ns: LocalNote[]) => void;
  onExportEncrypted: (ns: LocalNote[]) => void;
  onExportVault: (ns: LocalNote[]) => void;
  /** The Vault as a Bitwarden ZIP archive with attached files; its button
   *  shows only when this is wired (behind the export-all PIN gate). */
  onExportVaultZip?: (ns: LocalNote[]) => void;
  /** The Vault as a Credential Exchange file; its button shows only when
   *  this is wired (behind the export-all PIN gate). */
  onExportVaultCxf?: (ns: LocalNote[]) => void;
  /** iOS 26: hands the Vault to another app through the system sheet; its
   *  button shows only where the device can (behind the export-all PIN gate). */
  onCxpExport?: (ns: LocalNote[]) => void;
  onExportBookmarks: (ns: LocalNote[]) => void;
  onExportContacts: (ns: LocalNote[]) => void;
  onExportCalendar: (ns: LocalNote[]) => void;
  /** Every drawing as a .excalidraw file in one .zip; the card shows only
   *  when this is wired (behind the export-all PIN gate). */
  onExportDrawings?: (ns: LocalNote[]) => void;
  /** Only the notes, as Markdown files in one .zip. */
  onExportNotesMdZip: (ns: LocalNote[]) => void;
  onImportEncrypted: (file: File, foreignPhrase?: string, session?: ReturnType<typeof importSession>) => Promise<RestoreCounts & { imported: number }>;
  onExportEncryptedZip: (ns: LocalNote[]) => void;
  onExportSettingsBackup?: () => Promise<boolean | void> | void;
  onRestoreSettingsBackup?: (parsed: ParsedSettingsBackup) => Promise<void> | void;
  onResetSettings?: (scope: SettingsResetScope) => Promise<void> | void;
  /** Decrypts a .pnbackupz into the plain full-backup zip; the modal
   *  then runs the normal zip restore flow on the result. */
  decryptFullBackup: (file: File, foreignPhrase?: string) => Promise<File>;
  /** Called after restoreBlobs writes images/attachments to IndexedDB.
   *  Parent should re-trigger processPendingUploads so blobs reach Supabase. */
  onBlobsRestored?: () => void;
  /** Merge folders rebuilt by an importer (Obsidian) into the settings
   *  folder tree, reusing any existing folder whose path already matches,
   *  or, for our own backup, the one still live under its saved id
   *  (`ParsedImport.originalFolderIds`). Returns imported-id -> final-id so
   *  we can remap each note's folderId before writing. */
  onImportFolders?: (
    folders: FolderDef[],
    originalIds?: ReadonlyMap<string, string>,
    rootParent?: string | null,
    space?: SpaceId,
  ) => { idMap: Map<string, string>; created: string[] } | void;
  /** Take back the folders a failed import made (the ids `onImportFolders`
   *  and `onCreateImportFolder` reported as created). */
  onUndoImportFolders?: (ids: readonly string[]) => void;
  /** The folders the "Add to" row offers. Absent while folders are locked,
   *  and then the row does not show. */
  importTarget?: ImportTarget;
  /** Makes (or finds) the "Add to" row's new folder; returns its id, and
   *  whether it was made just now. */
  onCreateImportFolder?: (name: string) => { id: string; created: boolean } | null;
  /** Give imported tags their colors (Google Keep's note colors): tag ->
   *  color key. The parent colors only a tag that has no color yet. */
  onImportTagColors?: (colors: Map<string, string>, since?: SignInStamp) => void;
  /** Our own full backup: merge the settings it carries, with each folder look
   *  and folder reference remapped from its saved folder id to the final one. */
  onImportSettings?: MergeRestoredSettings;
  /** The subscribed calendars and their one writer, for the Webcal panel. */
  calendarFeeds?: FeedsControl;
};
