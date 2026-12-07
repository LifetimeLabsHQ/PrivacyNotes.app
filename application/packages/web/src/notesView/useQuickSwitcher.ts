import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import { lazyModal, prefetchChunk } from '../chunkLoad';
import type { LocalNote } from '../db';
import { hasLiveSignIn } from '../liveSignIn';
import { registerNinjaHelpOpener } from '../ninjaHelpOpener';
import { registerNinjaHost } from '../ninjaHost';
import { NINJA_TOGGLE_EVENT, QUICK_NOTES_ADDED_EVENT } from '../ninjaShortcut';
import { HELP_PREFIX } from '../switcherQuery';
import type { useShellState } from './useShellState';

// A sibling of the editor that mounts only while open, never above it, so its
// Suspense boundary cannot disconnect the editor (see the Markdown imports).
// The chunk loads a moment after sign-in and is then rendered directly: a lazy
// component suspends on its first render even with its chunk in, and React
// holds the reveal that follows for its 300 ms throttle.
// A chunk that cannot load (offline, before it was ever fetched) closes the
// switcher and loads again on the next open, never the crash screen.
const loadQuickSwitcher = () => import('../QuickSwitcher');
const QuickSwitcherLazy = lazyModal(() => loadQuickSwitcher().then((m) => m.default));
// The Calendar pillar's two panes load on first open, so the boot chunk
// carries neither, and are fetched a moment after sign-in, so a Calendar
// first opened offline (or from Ninja) still opens. A pane that cannot load
// leaves its place empty until the next open.
// Spec: docs/internal/specs/calendar-pillar-spec.md (step 1)
const loadCalendarPane = () => import('../CalendarPane');
const loadCalendarAgenda = () => import('../CalendarAgenda');
let QuickSwitcherLoaded: typeof import('../QuickSwitcher').default | null = null;

/**
 * Quick switcher state, Ninja help/host registration, window toggle listeners,
 * and post-sign-in chunk prefetching.
 */
export function useQuickSwitcher(args: {
  shell: ReturnType<typeof useShellState>;
  refresh: () => Promise<LocalNote[]>;
  t: TFunction<'notes', undefined>;
}) {
  const { shell, refresh, t } = args;
  const { quickSwitcherInTab, setQuickSwitcherInTab, flashToast } = shell;
  // The quick switcher (Mod+K, and the Jump to buttons): every item by title,
  // the opened ones first, then the commands and the settings.
  // The query it opens with: '' for a jump, ">" for command mode; null while closed.
  const [quickSwitcherQuery, setQuickSwitcherQuery] = useState<string | null>(null);
  const [quickSwitcherHelpId, setQuickSwitcherHelpId] = useState<string | null>(null);
  /** Set while the switcher is open as the quick add (create mode). */
  const [quickAddAt, setQuickAddAt] = useState<{ defaultDay?: string; time?: string; timeEnd?: string } | null>(null);
  // The switcher's key, changed on every close: a row that opens the switcher
  // again (Quick add, command mode) runs in the same batch as the close, so
  // without a new key the old switcher stays mounted with the old query.
  const [quickSwitcherMount, setQuickSwitcherMount] = useState(0);
  // Set while the switcher runs for the Ninja box above another app: it is
  // invisible here, and the box draws it (ninjaHost.ts).
  // Spec: docs/internal/plans/ninja-anywhere-694.md (section 3)
  const [quickSwitcherRemote, setQuickSwitcherRemote] = useState(false);
  useEffect(() => {
    registerNinjaHelpOpener((articleId) => {
      setQuickAddAt(null);
      setQuickSwitcherRemote(false);
      setQuickSwitcherInTab(false);
      setQuickSwitcherHelpId(articleId);
      setQuickSwitcherQuery(HELP_PREFIX);
      setQuickSwitcherMount((n) => n + 1);
    });
    return () => registerNinjaHelpOpener(null);
  }, []);
  useEffect(() => registerNinjaHost({
    open: () => {
      setQuickAddAt(null);
      setQuickSwitcherHelpId(null);
      setQuickSwitcherInTab(false);
      setQuickSwitcherRemote(true);
      setQuickSwitcherQuery('');
      setQuickSwitcherMount((n) => n + 1);
    },
    close: () => {
      setQuickSwitcherRemote(false);
      setQuickSwitcherHelpId(null);
      setQuickSwitcherInTab(false);
      setQuickSwitcherQuery(null);
      setQuickSwitcherMount((n) => n + 1);
    },
    // A note from the box's note mode, while this window is unlocked.
    // Spec: docs/internal/specs/quick-note-694.md (section 5.2 step 4)
    saveNote: async (input) => {
      const answer = await import('../quickNoteQueue').then((q) => q.saveQuickNote(input, hasLiveSignIn));
      if (answer === 'saved') await refresh();
      return answer;
    },
  }), [refresh]);
  // The notes the box kept while the app was locked are in: say so once.
  useEffect(() => {
    const added = (e: Event) => {
      const ids = (e as CustomEvent<string[]>).detail ?? [];
      if (ids.length) flashToast(t('common:quickNote.added', { count: ids.length }));
    };
    window.addEventListener(QUICK_NOTES_ADDED_EVENT, added);
    return () => window.removeEventListener(QUICK_NOTES_ADDED_EVENT, added);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- flashToast only sets state
  }, [t]);
  // The Ninja key, pressed while this window has the focus: Ninja opens or closes here, as Mod+K does.
  useEffect(() => {
    const toggle = () => {
      setQuickSwitcherRemote(false);
      setQuickSwitcherHelpId(null);
      setQuickSwitcherInTab(false);
      setQuickSwitcherQuery((q) => (q === null ? '' : null));
      setQuickSwitcherMount((n) => n + 1);
    };
    window.addEventListener(NINJA_TOGGLE_EVENT, toggle);
    return () => window.removeEventListener(NINJA_TOGGLE_EVENT, toggle);
  }, []);
  // Ensure "open in new tab" and direct help-entry mode never persist once QuickSwitcher closes.
  useEffect(() => {
    if (quickSwitcherQuery === null) {
      if (quickSwitcherInTab) setQuickSwitcherInTab(false);
      if (quickSwitcherHelpId) setQuickSwitcherHelpId(null);
    }
  }, [quickSwitcherQuery, quickSwitcherInTab, quickSwitcherHelpId]);
  useEffect(() => {
    // A failed load leaves the lazy path, which retries on the first open.
    const id = setTimeout(() => {
      loadQuickSwitcher().then((m) => (QuickSwitcherLoaded = m.default), () => {});
      prefetchChunk(loadCalendarPane);
      prefetchChunk(loadCalendarAgenda);
    }, 2000);
    return () => clearTimeout(id);
  }, []);
  const QuickSwitcher = QuickSwitcherLoaded ?? QuickSwitcherLazy;
  return {
    quickSwitcherQuery, setQuickSwitcherQuery, quickSwitcherHelpId, setQuickSwitcherHelpId, quickAddAt, setQuickAddAt,
    quickSwitcherMount, setQuickSwitcherMount, quickSwitcherRemote, setQuickSwitcherRemote, QuickSwitcher,
  };
}
