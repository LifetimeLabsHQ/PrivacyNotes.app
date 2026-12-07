import { useMemo } from 'react';
import type { FooterStats } from './AppFooter';
import { visibleFileItems } from '../FilesList';
import { formatBytes } from '../formatBytes';
import { footerCounts } from '../stats';
import type { View } from '../views';
import type { TagIndex } from '../markdownFolder/useTagIndex';
import type { OpenedMarkdownDir } from '../markdownFolder/types';
import type { TFunction } from 'i18next';
import type { ListPrefs } from '../listPrefs';
import type { LocalNote } from '../db';
import type { useDisplayNotes } from './useDisplayNotes';

/**
 * The numbers the footer shows for the open list.
 */
export function useFooterStats(args: {
  displayState: ReturnType<typeof useDisplayNotes>;
  view: View;
  markdownTags: TagIndex;
  markdownDir: OpenedMarkdownDir | null;
  t: TFunction<"notes", undefined>;
  gatedNoteIds: () => Set<string>;
  listPrefs: ListPrefs;
  isNoteLocked: (n: LocalNote) => boolean;
  todayCount: number;
  listedNotes: LocalNote[];
  gatedIdsKey: string;
}) {
  const {
    displayState, view, markdownTags, markdownDir, t, gatedNoteIds, listPrefs, isNoteLocked, todayCount, listedNotes,
    gatedIdsKey,
  } = args;
  const { scopedFileItems, taskContainingNotes, scopedAllTasks, displayNotes } = displayState;
  const footerStats = useMemo((): FooterStats => {
    // Each view counts the rows it draws, under the same name its rail row
    // carries. Words are summed only where text is the content.
    //
    // The Markdown pillar counts FILES ON DISK, not notes. Its displayNotes is
    // empty by design (nothing encrypted belongs to it). Its words are a true
    // total, summed from full bodies the tag index already read, and climb as
    // that background pass lands.
    if (view === 'markdown') {
      const words = [...markdownTags.byPath.values()]
        .reduce((sum, m) => sum + m.words, 0);
      const files = markdownDir?.entries.length ?? 0;
      return { count: files, label: t('footerStats.files', { count: files }), words };
    }
    // Files counts its rows before the type filter and search, and sums their
    // real sizes. A row the PIN guards carries no size, so it adds nothing.
    if (view === 'files') {
      const rows = visibleFileItems(scopedFileItems, gatedNoteIds(), listPrefs);
      const bytes = rows.reduce((sum, f) => sum + f.size, 0);
      return {
        count: rows.length,
        label: t('footerStats.files', { count: rows.length }),
        ...(bytes > 0 ? { size: formatBytes(bytes) } : {}),
      };
    }
    // Tasks counts the lists it draws and their open lines, by the rule the
    // rail's Tasks number follows: a line behind the PIN gate is not counted.
    if (view === 'tasks') {
      const byId = new Map(taskContainingNotes.map((n) => [n.id, n]));
      const open = scopedAllTasks.reduce((n, task) => {
        if (task.checked) return n;
        const parent = byId.get(task.noteId);
        return parent && !isNoteLocked(parent) ? n + 1 : n;
      }, 0);
      const lists = taskContainingNotes.length;
      return {
        count: lists,
        label: t('footerStats.lists', { count: lists }),
        second: { count: open, label: t('footerStats.tasks', { count: open }) },
      };
    }
    // Calendar counts what its rail number counts: the items of today.
    if (view === 'calendar') {
      return { count: todayCount, label: t('footerStats.today') };
    }
    // Home lists nothing; it counts the items its widgets read, as All would.
    const s = footerCounts(view === 'dashboard' ? listedNotes : displayNotes, isNoteLocked);
    const n = s.totalNotes;
    if (view === 'vault') return { count: n, label: t('footerStats.items', { count: n }) };
    if (view === 'bookmarks') return { count: n, label: t('footerStats.bookmarks', { count: n }) };
    if (view === 'contacts') return { count: n, label: t('footerStats.contacts', { count: n }) };
    if (view === 'drawings') return { count: n, label: t('footerStats.drawings', { count: n }) };
    const label =
      view === 'journal' ? t('footerStats.journals', { count: n })
      : view === 'trash' ? t('footerStats.trashed', { count: n })
      : view === 'all' ? t('footerStats.notes', { count: n })
      // All ('home'), Pinned and Archive hold every type.
      : t('footerStats.items', { count: n });
    return { count: n, label, words: s.totalWords };
    // t in the deps: its identity changes on language switch and on lazy
    // catalog load, or the label stays cached in the boot language forever.
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, displayNotes, listedNotes, markdownDir, markdownTags, scopedFileItems, listPrefs, taskContainingNotes,
      scopedAllTasks, todayCount, gatedIdsKey, t]);
  return { footerStats };
}
