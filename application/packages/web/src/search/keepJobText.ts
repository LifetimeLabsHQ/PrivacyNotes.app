import type { AttachmentTextRow } from '../db';
import { isDemoMode } from '../demo';
import { db } from '../db';
import { INDEX_KEY, attachmentChanges, attachmentIndexOn, attachmentSearch, loadAttachmentSearch } from './attachmentSearch';

/** Settings writes the switch here, off the boot path. Off empties the index and its sealed cache first. */
export async function setAttachmentIndexOn(on: boolean): Promise<void> {
  if (isDemoMode()) return;
  if (on) localStorage.setItem(INDEX_KEY, '1');
  else localStorage.removeItem(INDEX_KEY);
  attachmentChanges.notify();
  if (on) return;
  const index = attachmentSearch() ?? await loadAttachmentSearch().catch(() => null);
  index?.clearAttachmentTextMemory();
  await db.attachmentTextCache.clear();
}

/**
 * A finished OCR or transcription job's text, kept sealed for search inside
 * files when the switch is on. Keyed off the request's own note and blob (a
 * door inside a note), never the note open in the pane; a stopped job keeps
 * nothing, and the index checks the live note again before it writes.
 */
export async function keepJobText(
  request: { noteId?: string; blobId?: string; filename?: string },
  signal: AbortSignal,
  entry: { source: AttachmentTextRow['source']; text: string; pages?: { page: number; text: string }[] },
): Promise<void> {
  if (!request.noteId || !request.blobId || signal.aborted || !attachmentIndexOn()) return;
  try {
    const { persistAttachmentText } = await loadAttachmentSearch();
    if (!signal.aborted) await persistAttachmentText({ noteId: request.noteId, blobId: request.blobId, filename: request.filename, ...entry }, signal);
  } catch {
    // Search inside files misses this one; the job's own result stands.
  }
}
