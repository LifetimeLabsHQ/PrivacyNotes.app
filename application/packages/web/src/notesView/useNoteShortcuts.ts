import type { LocalNote } from '../db';
import { noteLinkTarget } from '../noteLinks';
import { noteLinkName } from '../notesViewUtils';
import { shortcutNoun, shortcutUrl, type ShortcutTarget, peekPendingShortcut, setShortcutOpener, takePendingShortcut, offersDesktopApp } from '../noteShortcut';
import { useState, useEffect } from 'react';
import { useShortcutDeepLinks } from '../useShortcutDeepLinks';
import type { TFunction } from 'i18next';
import type { useEditorJumps } from './useEditorJumps';
import type { useShellState } from './useShellState';

/**
 * Copy a note's link or its shortcut, and open the item a shortcut names.
 */
export function useNoteShortcuts(args: {
  shell: ReturnType<typeof useShellState>;
  isNoteLocked: (n: LocalNote) => boolean;
  t: TFunction<"notes", undefined>;
  localReadDone: boolean;
  notes: LocalNote[];
  firstSyncDone: boolean;
  revealNote: (match: LocalNote, opts?: { openBookmark?: boolean; }) => void;
  setPendingHeading: ReturnType<typeof useEditorJumps>['setPendingHeading'];
}) {
  const { shell, isNoteLocked, t, localReadDone, notes, firstSyncDone, revealNote, setPendingHeading } = args;
  const { flashToast, setShowSettings } = shell;
  // ── Shortcuts ─────────────────────────────────────────────────────
  /** Copy the note-link to an item, the `[[Title]]` a note links it by. */
  function copyNoteLink(n: LocalNote) {
    const link = `[[${noteLinkTarget(noteLinkName(n, isNoteLocked(n)))}]]`;
    void navigator.clipboard.writeText(link).then(() => flashToast(t('shell:shortcut.copiedNoteLink')))
      .catch(() => { /* denied write: no toast is the honest signal */ });
  }

  /** Copy the shortcut to an item and say so. */
  function copyShortcut(n: LocalNote) {
    const toast = shortcutNoun(n.type) === 'item' ? 'shell:shortcut.copiedItem' : 'shell:shortcut.copiedNote';
    void navigator.clipboard.writeText(shortcutUrl(n.id)).then(() => flashToast(t(toast)))
      .catch(() => { /* denied write: no toast is the honest signal */ });
  }

  // A shortcut (`/note#<id>`) only selects an item of this vault and
  // scrolls to a heading. It waits for the first read of the vault, and
  // for the first sync before it calls the item missing, so an item made
  // on another device a moment ago still opens. `fromBoot` marks the one
  // the page loaded with, the only one that offers the desktop app.
  // Spec: docs/internal/specs/note-shortcuts.md (5)
  const [pendingShortcut, setPendingShortcut] = useState<{ target: ShortcutTarget; fromBoot: boolean } | null>(() => {
    const target = peekPendingShortcut();
    return target ? { target, fromBoot: true } : null;
  });
  const [desktopOffer, setDesktopOffer] = useState<ShortcutTarget | null>(null);
  useEffect(() => {
    setShortcutOpener((target) => setPendingShortcut({ target, fromBoot: false }));
    return () => setShortcutOpener(null);
  }, []);
  useShortcutDeepLinks((target) => setPendingShortcut({ target, fromBoot: false }));
  useEffect(() => {
    if (!pendingShortcut || !localReadDone) return;
    const { target, fromBoot } = pendingShortcut;
    // The stored copy goes at the first read, so a reload while the first
    // sync is still out cannot bring the target back; the wait for that
    // sync is held in memory only.
    if (fromBoot) takePendingShortcut();
    const match = notes.find((n) => n.id === target.id && n.trashed !== 1);
    if (!match && !firstSyncDone) return;
    setPendingShortcut(null);
    if (!match) {
      flashToast(t('shell:shortcut.notFound'));
      return;
    }
    setShowSettings(false);
    revealNote(match, { openBookmark: false });
    if (target.heading) setPendingHeading({ noteId: match.id, code: target.heading });
    if (fromBoot && offersDesktopApp()) setDesktopOffer(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingShortcut, localReadDone, firstSyncDone, notes]);
  return { copyNoteLink, copyShortcut, desktopOffer, setDesktopOffer };
}
