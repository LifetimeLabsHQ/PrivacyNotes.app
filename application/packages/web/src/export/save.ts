import { saveBlob, type SaveSignal } from '../saveFile';
import type { MissingBlob } from './blobs';

/**
 * The one place an export hands a file to the device, and the steps and the
 * result a bulk export reports.
 */

/** Cross-platform save: web anchor-download trick, native Save As dialog.
 *  Throws when the save failed, which saveBlob reports rather than throws:
 *  every export caller shows a thrown error, and a failed save that resolved
 *  would read as a finished export. A dismissed dialog is the
 *  reader's choice, not a failure. Resolves to the path a native save wrote,
 *  which the export window offers to show in the file manager. */
export async function downloadBlob(blob: Blob, filename: string): Promise<string | undefined> {
  const saved = await saveBlob(blob, filename);
  if (!saved.ok && saved.reason === 'failed') throw saved.error;
  return saved.ok ? saved.path : undefined;
}

/** downloadBlob for a bulk export, which also says when the Save As dialog
 *  was dismissed: the export window must not call an unsaved file complete. */
export async function saveBulkBlob(blob: Blob, filename: string, signal?: SaveSignal): Promise<Omit<BulkExportResult, 'missing'>> {
  signal?.throwIfAborted();
  const saved = await saveBlob(blob, filename, signal);
  if (!saved.ok && saved.reason === 'failed') throw saved.error;
  return saved.ok ? { savedPath: saved.path } : { cancelled: true };
}

/** Where a bulk export is: its step, and how far into it for a step that
 *  counts. The export window owns the wording. */
export type ExportStepName = 'pictures' | 'files' | 'notes' | 'zip';
export interface ExportStep {
  step: ExportStepName;
  done?: number;
  total?: number;
}
/** The steps each bulk export goes through, in order. */
export const FULL_BACKUP_STEPS: readonly ExportStepName[] = ['pictures', 'files', 'notes', 'zip'];
export const HTML_ARCHIVE_STEPS: readonly ExportStepName[] = ['notes', 'zip'];
export const DRAWINGS_STEPS: readonly ExportStepName[] = ['pictures', 'zip'];
export const VAULT_ZIP_STEPS: readonly ExportStepName[] = ['files', 'zip'];

/** What a bulk export saved: the blobs it left out, and where a native save
 *  put the file. */
export interface BulkExportResult {
  missing: MissingBlob[];
  savedPath?: string;
  /** The reader dismissed the Save As dialog, so no file was written. */
  cancelled?: true;
}
