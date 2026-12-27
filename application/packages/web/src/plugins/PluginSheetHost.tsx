import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import type { FolderDef } from '../folders';
import { Snackbar } from '../ui';
import {
  cacheDuplicateNotePairs,
  type DuplicatePage,
  clearDuplicatesSession,
  showMoreDuplicates,
  startComparingDuplicates,
  useDuplicatesSession,
} from './duplicatesSession';
import { jobSession, onJobGone, onJobReady, type Job } from './jobs';
import { closePluginSheet, usePluginRequest } from './pluginDoors';

const OcrSheet = lazy(() => import('./OcrSheet').then((m) => ({ default: m.OcrSheet })));
const TranslateSheet = lazy(() => import('./TranslateSheet').then((m) => ({ default: m.TranslateSheet })));
const VoiceSheet = lazy(() => import('./VoiceSheet').then((m) => ({ default: m.VoiceSheet })));
const DuplicatesSheet = lazy(() => import('./DuplicatesSheet').then((m) => ({ default: m.DuplicatesSheet })));

/** How long "Text is ready" stays before it goes; the result stays in memory until the note goes or the app locks. */
const READY_MS = 10_000;

/**
 * The host of the plugin sheets, in NotesView: it opens the sheet a note's door
 * asked for (Remove noise has none) and says "Text is ready" with "Show" when a
 * job ends while its sheet is closed. Every sheet loads on first use.
 */
export function PluginSheetHost({ noteId: paneId, canStartCleanup, isPro, onUpgrade, onOpenCard, duplicates }: {
  /** Fallback for a door without an explicit owner. */
  noteId: string | null;
  canStartCleanup: (id: string) => boolean;
  isPro: boolean | undefined;
  /** The upgrade window, opened on the gate of the plugin asked for. */
  onUpgrade: (trigger: 'ocr' | 'translate' | 'cleanup') => void;
  /** Opens Settings > Plugins on a plugin's card. */
  onOpenCard: (setting: string) => void;
  /** Data and callbacks for the Find duplicates sheet. */
  duplicates?: {
    notes: readonly LocalNote[];
    folders: readonly FolderDef[];
    dismissed: readonly string[];
    onNotDuplicates: (a: string, b: string) => void;
    onOpenBoth: (a: string, b: string) => void;
  };
}) {
  const { t } = useTranslation('media');
  const request = usePluginRequest();
  const noteId = request?.noteId || paneId;
  const duplicatesSession = useDuplicatesSession();
  const cachePage = useCallback((page: DuplicatePage) => cacheDuplicateNotePairs(duplicatesSession.scanId, page), [duplicatesSession.scanId]);
  // A finished job shown again: its id, and the plugin whose sheet shows it.
  const [resume, setResume] = useState<{ id: string; plugin: 'ocr' | 'voice' } | null>(null);
  const [ready, setReady] = useState<Job | null>(null);

  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => onJobGone((id) => {
    setReady((job) => job?.id === id ? null : job);
    setResume((current) => current?.id === id ? null : current);
  }), []);

  // Only a text can be shown again: a translation stops when its sheet closes.
  useEffect(() => onJobReady((job) => (job.pluginId === 'ocr' || job.pluginId === 'voice') && setReady(job)), []);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => setReady(null), READY_MS);
    return () => clearTimeout(timer);
  }, [ready]);

  // Remove noise has no sheet: the tap starts the job, or opens the upgrade
  // window or the plugin's card first. The chip shows the job.
  useEffect(() => {
    if (request?.kind !== 'cleanup') return;
    closePluginSheet();
    const session = jobSession();
    const owner = noteId ?? '';
    const allowed = () => mounted.current && session === jobSession() && canStartCleanup(owner);
    void import('./cleanup')
      .then((m) => allowed() ? m.startCleanup({ ...request, noteId: owner, canStartCleanup: allowed }, isPro) : undefined)
      .then((door) => {
        if (!allowed()) return;
        if (door === 'upgrade') onUpgrade('cleanup');
        else if (door === 'card') onOpenCard('plugins.cleanup');
      });
    // One run per request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  const ocrOpen = request?.kind === 'ocr' || resume?.plugin === 'ocr';
  const voiceOpen = request?.kind === 'voice' || resume?.plugin === 'voice';
  return (
    <>
      {ocrOpen && (
        <Suspense fallback={null}>
          <OcrSheet
            key={resume?.id ?? 'new'}
            request={resume || request?.kind !== 'ocr' ? null : request}
            noteId={noteId ?? ''}
            resumeJob={resume?.id ?? null}
            isPro={isPro}
            onUpgrade={() => onUpgrade('ocr')}
            onOpenCard={() => onOpenCard('plugins.ocr')}
            onClose={() => {
              setResume(null);
              closePluginSheet();
            }}
          />
        </Suspense>
      )}
      {request?.kind === 'translate' && (
        <Suspense fallback={null}>
          <TranslateSheet
            key={request.noteId}
            request={request}
            noteId={request.noteId}
            isPro={isPro}
            onUpgrade={() => onUpgrade('translate')}
            onClose={closePluginSheet}
          />
        </Suspense>
      )}
      {voiceOpen && (
        <Suspense fallback={null}>
          <VoiceSheet
            key={resume?.id ?? 'new'}
            request={resume || request?.kind !== 'voice' ? null : request}
            noteId={noteId ?? ''}
            resumeJob={resume?.id ?? null}
            isPro={isPro}
            onOpenCard={() => onOpenCard('plugins.voice')}
            onClose={() => {
              setResume(null);
              closePluginSheet();
            }}
          />
        </Suspense>
      )}
      {duplicatesSession.open && duplicates && (
        <Suspense fallback={null}>
          <DuplicatesSheet
            notes={duplicates.notes}
            folders={duplicates.folders}
            dismissed={duplicates.dismissed}
            initialNotePairs={duplicatesSession.notePairs}
            visibleCount={duplicatesSession.visibleCount}
            scanId={duplicatesSession.scanId}
            onScanned={cachePage}
            onShowMore={showMoreDuplicates}
            onNotDuplicates={duplicates.onNotDuplicates}
            onOpenBoth={(a, b) => {
              startComparingDuplicates(a, b);
              duplicates.onOpenBoth(a, b);
            }}
            onClose={clearDuplicatesSession}
          />
        </Suspense>
      )}
      {ready && !ocrOpen && !voiceOpen && (
        <Snackbar
          actionLabel={t('show')}
          onAction={() => {
            setResume({ id: ready.id, plugin: ready.pluginId === 'voice' ? 'voice' : 'ocr' });
            setReady(null);
          }}
        >
          {t('textReady')}
        </Snackbar>
      )}
    </>
  );
}

