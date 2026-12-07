import { useEffect, useRef, type RefObject } from 'react';
import { useEscapeToClose } from '../useEscapeToClose';
import { type Theme, type ThemeChoice, isFreeTheme, peekThemeMode } from '../theme';
import { proUnlocked } from '../demo';
import type { ThemeApi } from './types';

/**
 * A free account may try a Pro theme, and the sheet puts the old pair back
 * when it closes: on Escape, on a click outside the popover, and on unmount
 * (the embedded pane never reaches `handleClose`). Six hook calls, in the
 * order `AppearanceSheet` made them itself.
 */
export function useThemePreviewGuard({ isPro, embedded, onClose, themeApi, panelRef }: {
  isPro: boolean;
  embedded: boolean;
  onClose: () => void;
  themeApi: ThemeApi;
  panelRef: RefObject<HTMLDivElement | null>;
}) {
  const { lightTheme, darkTheme, setColorTheme } = themeApi;
  // The public demo unlocks every palette so visitors can try them for
  // real (they persist, no revert). The rocket badge on each card still
  // keys off isPro, so the themes stay labelled as Pro.
  const themesUnlocked = proUnlocked(isPro);

  // Remember the pair when the sheet opened so we can revert previews.
  const savedThemesRef = useRef<Record<Theme, ThemeChoice>>({ light: lightTheme, dark: darkTheme });

  // The live pair for the unmount cleanup below (avoids a stale closure).
  const liveThemesRef = useRef<Record<Theme, ThemeChoice>>({ light: lightTheme, dark: darkTheme });
  liveThemesRef.current = { light: lightTheme, dark: darkTheme };

  // Put back any slot that shows a Pro palette a free user only previewed.
  function revertPreviews(live: Record<Theme, ThemeChoice>) {
    if (themesUnlocked) return;
    for (const mode of ['light', 'dark'] as const) {
      if (!isFreeTheme(live[mode])) setColorTheme(mode, savedThemesRef.current[mode]);
    }
  }

  // True while handing off to the upgrade modal - the modal owns the
  // revert then (NotesView reverts on upgrade-modal close).
  const upgradeHandoffRef = useRef(false);

  // Revert un-persisted pro previews on unmount. The embedded settings
  // pane never reaches handleClose (no escape/outside-click/X), so
  // closing Settings or switching panes would otherwise leave a free
  // user on a pro theme for the rest of the session.
  useEffect(() => {
    return () => {
      peekThemeMode(null);
      if (upgradeHandoffRef.current) return;
      revertPreviews(liveThemesRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEscapeToClose(() => handleClose(), !embedded);

  // Close on click outside. A press on the footer button that opened the
  // popover is left to that button, which toggles it: closing here as well
  // would let the same click open it again.
  useEffect(() => {
    if (embedded) return;
    function onClick(e: PointerEvent) {
      const target = e.target as Element;
      if (target.closest?.('[data-appearance-trigger], [data-pn-sheet-backdrop]')) return;
      if (panelRef.current && !panelRef.current.contains(target)) {
        handleClose();
      }
    }
    const id = setTimeout(() => document.addEventListener('pointerdown', onClick), 50);
    return () => { clearTimeout(id); document.removeEventListener('pointerdown', onClick); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleClose() {
    // If the user isn't pro and previewed a pro theme, revert to what
    // they had when the sheet opened (which must be a free theme).
    peekThemeMode(null);
    revertPreviews({ light: lightTheme, dark: darkTheme });
    onClose();
  }

  // A free user previewing a Pro palette in either slot.
  const previewing = !themesUnlocked && (!isFreeTheme(lightTheme) || !isFreeTheme(darkTheme));

  return { themesUnlocked, savedThemesRef, upgradeHandoffRef, handleClose, previewing };
}

export type ThemePreviewGuard = ReturnType<typeof useThemePreviewGuard>;
