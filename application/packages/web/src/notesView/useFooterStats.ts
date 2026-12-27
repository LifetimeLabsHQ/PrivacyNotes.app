import { useMemo } from 'react';
import type { FooterStats } from './AppFooter';
import { visibleFileItems } from '../filesListModel';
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
  openTaskCount: number;
  visibleTasks?: number;
  listedNotes: LocalNote[];
  gatedIdsKey: string;
}) {
  const {
    displayState, view, markdownTags, markdownDir, t, gatedNoteIds, listPrefs, isNoteLocked, todayCount, listedNotes,
    gatedIdsKey, openTaskCount, visibleTasks,
  } = args;
  const { scopedFileItems, displayNotes } = displayState;
  const footerStats = useMemo((): FooterStats => {
    // Each view counts the rows it draws, under the same name its rail row
    // carries. Words are summed only where text is the content.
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
      const count = visibleTasks ?? openTaskCount;
      return { count, label: t('footerStats.tasks', { count }),
        second: visibleTasks == null ? undefined : { count: openTaskCount, label: t('footerStats.openTotal') } };
    }
    // Calendar counts what its rail number counts: the items of today.
    if (view === 'calendar') {
      return { count: todayCount, label: t('footerStats.today') };
    }
    // Views whose footer shows only an item count never display word counts:
    // skip `footerCounts` so we do not run markdown word counting or populate
    // `wordMemo` across hundreds of thousands of bookmarks/vault/contact rows.
    const countTarget = view === 'dashboard' ? listedNotes : displayNotes;
    if (view === 'vault' || view === 'bookmarks' || view === 'contacts' || view === 'drawings') {
      let n = 0;
      for (const item of countTarget) if (item.deleted === 0) n++;
      if (view === 'vault') return { count: n, label: t('footerStats.items', { count: n }) };
      if (view === 'bookmarks') return { count: n, label: t('footerStats.bookmarks', { count: n }) };
      if (view === 'contacts') return { count: n, label: t('footerStats.contacts', { count: n }) };
      return { count: n, label: t('footerStats.drawings', { count: n }) };
    }
    // Home lists nothing; it counts the items its widgets read, as All would.
    const s = footerCounts(countTarget, isNoteLocked);
    const n = s.totalNotes;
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
  }, [view, displayNotes, listedNotes, markdownDir, markdownTags, scopedFileItems, listPrefs,
      openTaskCount, visibleTasks, todayCount, gatedIdsKey, t]);
  return { footerStats };
}
