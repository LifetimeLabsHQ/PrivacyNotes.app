/**
 * Pure utility functions for the notes list - display titles, excerpts,
 * date formatting. Extracted from NotesView.tsx for maintainability.
 */

// Implementation lives in notesViewUtils/ (storage size, preview text, titles
// and excerpts, lock gate, list search and sort, journal dates, calendar index,
// note drafts). This file is the one public entry point.
export { MARKDOWN_NOTE_TYPES, isKnownNoteType } from './noteTypes';
// The one local-day helper lives with the date formatter; every caller that
// names a day imports it from here.
export { toLocalIso } from './intlFormat';
export { estimateBlobBytes, estimateNoteStoredBytes, computeNoteTotalSize, computeSnapshotTotalSize, rowSizeLabel } from './notesViewUtils/storageSize';
export { fileCount, pictureCount, stripToPlainText, firstBodyLine } from './notesViewUtils/previewText';
export { noteSaysPhrase, noteMatchesStrictTerms, filterNotesByListSearch, editedAtOf, compareNotes } from './notesViewUtils/listSearchAndSort';
export { deriveTitleFromContent, deriveDisplayTitle, emptyExcerptLabel, hasStructuredBody, isPlaceholderTitle, noteLinkName, mimeToLabel, deriveExcerpt } from './notesViewUtils/titlesAndExcerpts';
export { runBehindGate, gateExportAll, opensBookmarkOnClick, weekReflectionFor, shareSurface, conflictShownWhileGated } from './notesViewUtils/lockGate';
export type { GateExport } from './notesViewUtils/lockGate';
export { getMondayIso, isLocalIsoDay, journalDateOf, isCheckIn, isHealthOnlyJournal, journalOn, entryDayOf, journalEntriesByDay, journalDaysIndex, isWeekJournal, JOURNAL_SUFFIX_MAX, isJournalTitleFormat, journalTitle, DATE_TITLE_TYPES, dateTimeTitle, distinctJournalFormats, isGeneratedJournalTitle, journalDatePatch } from './notesViewUtils/journalDates';
export type { DayKind, DayEntry, DayIndex, JournalDays, JournalTitleFormat, DateTitleType } from './notesViewUtils/journalDates';
export { isOnCalendar, calendarIndex, itemsDatedAs, schedulePatch } from './notesViewUtils/calendarIndex';
export { TASK_LIST_EMPTY_BODY, VAULT_EMPTY_BODIES, isNoteEmpty, NO_NOTES, canSplitNote } from './notesViewUtils/noteDrafts';
