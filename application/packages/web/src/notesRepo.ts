/**
 * Pure Dexie CRUD. No network, and no crypto of its own: wire
 * encryption happens at the sync boundary, and the Dexie middleware in
 * localSeal.ts seals note content at rest underneath these calls.
 * These functions are what the UI calls.
 */

// Implementation lives in notesRepo/: writeCore.ts (monotonic stamps, single-note
// CRUD, flags, PIN copy marking), tags.ts (tag grammar and vault-wide tag edits),
// healthSync.ts (deleted-ID memory and batch journal commits), trashAndBulk.ts
// (trash, tombstones, and multi-select bulk actions), and wipes.ts (sign-out and
// nuclear database wipes). This file is the one public entry point.
export { nextStamp, listNotes, liveNotesOfType, getNote, createdHere, createNote, updateNote, updateNoteFrom, updateTrackersFrom, splitNote, undoNoteSplit, duplicateNote, splitOffCopy, setStarred, setArchived, setLocked, setPinProtected, markCopiesPinProtected } from './notesRepo/writeCore';
export { TAG_MAX_LENGTH, TAG_COMMA, TAG_SEPARATOR_RUN, normalizeTag, parseYamlTags, bulkAddTag, bulkRemoveTag, tagRenameTarget, renameTagEverywhere, trashNotesWithTag, deleteTagEverywhere } from './notesRepo/tags';
export { sortTags } from './tagOrder';
export { extractInlineTags } from './inlineTags';
export { healthDeleteTokensOf, rememberDeletedHealthSyncIds, applyHealthSyncBatch } from './notesRepo/healthSync';
export type { HealthSyncBatchDecision, HealthSyncBatchResult, HealthJournalIndex } from './notesRepo/healthSync';
export { trashNote, trashIfEmpty, restoreNote, permanentlyDelete, trashSelection, emptyTrash, bulkMoveToFolder, bulkTrash, bulkRestore, bulkPermanentlyDelete, bulkSetLocked, bulkSetPinProtected, bulkDuplicate, bulkSetStarred, bulkSetArchived, bulkRewriteBody } from './notesRepo/trashAndBulk';
export { abortOpenUploads, clearLocalDatabase, dropReferencesToBlobsOnlyHere, countUnsyncedNotes, deleteEntireLocalDatabase } from './notesRepo/wipes';
