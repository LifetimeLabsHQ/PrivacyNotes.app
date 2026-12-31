/** Export helpers. All exports are generated client-side as Blob downloads. */

/**
 * The one module every importer of the exports names. It only re-exports: the
 * code is in ./export/, one module per job. Keep it that way, so the whole
 * export stays one lazy chunk that notesView/useExports.ts prefetches.
 */

export { missingItemsLabel, describeMissing } from './export/blobs';
export type { MissingBlob } from './export/blobs';
export { FULL_BACKUP_STEPS, HTML_ARCHIVE_STEPS, DRAWINGS_STEPS, VAULT_ZIP_STEPS } from './export/save';
export type { ExportStepName, ExportStep, BulkExportResult } from './export/save';
export {
  exportTrackGpxFile,
  exportPlacesGeoJsonFile,
  exportSingleMarkdown,
  exportAllJson,
  exportBookmarksHtml,
  exportContactsVcf,
  exportCalendarIcs,
  exportDrawingsZip,
} from './export/formats';
export { exportAllMarkdownZip, exportNotesMarkdownZip } from './export/backupZip';
export type { BackupManifest } from './export/backupZip';
export {
  exportEncryptedFullBackup,
  buildEncryptedFullBackup,
  exportEncryptedBackup,
  buildEncryptedTextBackup,
  BackupWrongKeyError,
  decryptBackup,
  decryptBackupWithForeignPhrase,
  decryptFullBackupZip,
  decryptFullBackupZipWithForeignPhrase,
} from './export/encryptedBackup';
export type { DecryptedBackup } from './export/encryptedBackup';
export { BW_OWN_FIELDS, BW_PERSONA_FIELDS, BW_EXPORTED_BY, bitwardenFido2Credentials, bwAttachmentFolderName, exportVaultBitwarden, exportVaultBitwardenZip } from './export/bitwarden';
export type { BwExportFido2 } from './export/bitwarden';
export { CXF_OWN_FIELDS, CXF_OWN_GROUP, buildCxfPayload, exportVaultCxf } from './export/cxf';
export { buildNoteHtmlDocument } from './export/noteHtml';
export { exportSingleHtml, exportSingleImage, exportSingleDocx, exportAllHtmlZip, exportAllDocxZip } from './export/noteHtmlExport';
export { exportTableCsv, exportTableXlsx, exportSingleCsv, exportSingleXlsx, buildCsvFromGrid, buildXlsxBytes } from './export/spreadsheet';
export type { SpreadsheetExportSheet } from './export/spreadsheet';
export type { NoteExportColorSettings } from './export/noteHtmlExport';
export { printNote } from './export/print';
