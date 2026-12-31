/**
 * Isolated per-item and bulk export helpers for Shared Spaces (null private stores).
 */

import { useCallback } from 'react';
import type { LocalNote } from '../db';
import type { FolderDef } from '../folders';
import i18n from '../i18n';
import '../drawing/assetPath';
import { parseScene, toExcalidrawFile } from '../drawing/scene';
import type { DrawingExportFormat, DrawingExportOptions } from '../drawing/exportDrawing';
import type { CanvasExportFormat, CanvasExportOptions } from '../canvas/exportCanvas';
import type { DoodleExportFormat, DoodleExportOptions } from '../doodle/exportDoodle';
import type { NoteImageExportFormat } from '../exportImage';
import { sanitizeSharedTrackers } from './sharedBoundary';

const loadExport = () => import('../export');

/** Strip any non-allowlisted tracker keys before handing a note to an exporter. */
function cleanNoteForExport(note: LocalNote): LocalNote {
  const cleanTrackers = sanitizeSharedTrackers(note.trackers as Record<string, unknown> | undefined);
  return {
    ...note,
    pinProtected: 0,
    ...(cleanTrackers ? { trackers: cleanTrackers } : { trackers: undefined }),
  };
}

export function useSharedExports(folders: readonly FolderDef[], onError?: (msg: string) => void) {
  const run = useCallback(async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      if ((err as Error | null)?.name === 'AbortError') return;
      onError?.(err instanceof Error && err.message ? err.message : i18n.t('importExport:exportErrors.generic'));
    }
  }, [onError]);

  const exportSingleMarkdown = useCallback((note: LocalNote) =>
    run(async () => {
      const ex = await loadExport();
      await ex.exportSingleMarkdown(cleanNoteForExport(note), null, [...folders], null, false);
    }), [folders, run]);

  const exportSingleHtml = useCallback((note: LocalNote, titleOnly = false) =>
    run(async () => {
      const ex = await loadExport();
      await ex.exportSingleHtml(cleanNoteForExport(note), null, [...folders], null, undefined, titleOnly, false);
    }), [folders, run]);

  const exportSingleImage = useCallback((note: LocalNote, format: NoteImageExportFormat, titleOnly = false) =>
    run(async () => {
      const ex = await loadExport();
      await ex.exportSingleImage(cleanNoteForExport(note), format, null, [...folders], null, titleOnly, undefined, false);
    }), [folders, run]);

  const exportSingleDocx = useCallback((note: LocalNote, titleOnly = false) =>
    run(async () => {
      const ex = await loadExport();
      await ex.exportSingleDocx(cleanNoteForExport(note), null, [...folders], null, titleOnly, undefined, false);
    }), [folders, run]);

  const exportSingleXlsx = useCallback((note: LocalNote) =>
    run(async () => {
      const ex = await loadExport();
      await ex.exportSingleXlsx(cleanNoteForExport(note));
    }), [run]);

  const exportSingleCsv = useCallback((note: LocalNote) =>
    run(async () => {
      const ex = await loadExport();
      await ex.exportSingleCsv(cleanNoteForExport(note));
    }), [run]);

  const printNote = useCallback((note: LocalNote, titleOnly = false) =>
    run(async () => {
      const ex = await loadExport();
      await ex.printNote(cleanNoteForExport(note), null, [...folders], null, titleOnly, undefined, undefined, false);
    }), [folders, run]);

  const exportDrawing = useCallback((note: LocalNote, format: DrawingExportFormat, options?: DrawingExportOptions) =>
    run(async () => {
      const scene = parseScene(note.body);
      if (!scene) throw new Error(i18n.t('importExport:exportErrors.generic'));
      const { saveDrawing } = await import('../drawing/exportDrawing');
      await saveDrawing(note.title, toExcalidrawFile(scene, new Map()), format, options);
    }), [run]);

  const exportCanvas = useCallback((note: LocalNote, format: CanvasExportFormat, options?: CanvasExportOptions) =>
    run(async () => {
      const { saveCanvas } = await import('../canvas/exportCanvas');
      await saveCanvas(note.title, note.body, format, options, new Map(), (key) => i18n.t(key));
    }), [run]);

  const exportDoodle = useCallback((note: LocalNote, format: DoodleExportFormat, options?: DoodleExportOptions) =>
    run(async () => {
      const { saveDoodle } = await import('../doodle/exportDoodle');
      await saveDoodle(note.title, note.body, format, options);
    }), [run]);

  const exportBulkMarkdown = useCallback((notes: readonly LocalNote[]) =>
    run(async () => {
      if (notes.length === 0) return;
      const ex = await loadExport();
      await ex.exportAllMarkdownZip(notes.map(cleanNoteForExport), null, null, undefined, [...folders], undefined, undefined, 'shared-space-selection');
    }), [folders, run]);

  const exportBulkHtml = useCallback((notes: readonly LocalNote[]) =>
    run(async () => {
      if (notes.length === 0) return;
      const ex = await loadExport();
      await ex.exportAllHtmlZip(notes.map(cleanNoteForExport), null, [...folders], undefined, null, undefined, 'shared-space-selection', undefined, undefined);
    }), [folders, run]);

  const exportBulkDocx = useCallback((notes: readonly LocalNote[]) =>
    run(async () => {
      if (notes.length === 0) return;
      const ex = await loadExport();
      await ex.exportAllDocxZip(notes.map(cleanNoteForExport), null, [...folders], undefined, null, undefined, 'shared-space-selection', undefined, undefined);
    }), [folders, run]);

  return {
    exportSingleMarkdown,
    exportSingleHtml,
    exportSingleImage,
    exportSingleDocx,
    exportSingleXlsx,
    exportSingleCsv,
    printNote,
    exportDrawing,
    exportCanvas,
    exportDoodle,
    exportBulkMarkdown,
    exportBulkHtml,
    exportBulkDocx,
  };
}
