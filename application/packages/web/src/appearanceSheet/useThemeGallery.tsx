import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { type Theme, type ThemeMode, type ColorTheme, type ThemeChoice, type CustomSnapshot, customChoice, isFreeTheme, previewCustomTheme, THEME_DISPLAY_NAME, FREE_THEMES, peekThemeMode, customIdOf, themeSwatch, hasSpaceModeOverride } from '../theme';
import type { UpgradeTrigger } from '../UpgradeModal';
import { PencilSimple, Copy } from '../icons';
import type { BUILTIN_THEME_CODES } from '../builtinThemeCodes';
import type { CustomThemes } from '../customThemes';
import type { CustomIcons } from '../customIcons';
import type { ThemeGalleryCtx } from '../customThemeUI';
import type { ThemeBuilderTarget } from '../notesView/useThemeBuilder';
import { CardMenuButton, QuickStarButton } from '../ThemeCardMenuButton';
import { toggleQuickTheme, useQuickThemeMarks } from '../quickThemes';
import { useContextMenu, type ContextMenuItem } from '../ContextMenu';
import { textMatcher } from '../textMatch';
import { IconUpgrade, ThemeSwatchCard } from '../ui';
import type { SheetT, ThemeApi, SpaceEdit } from './types';
import type { ThemePreviewGuard } from './useThemePreviewGuard';

/**
 * The theme galleries of Settings > Design and of the footer popover: a card
 * click (keep it, or preview it on a free account), the star for the quick
 * menu, the card menus, the search, Show all, and the copy of a built-in
 * theme's share code. Ten hook calls, in the order `AppearanceSheet` made
 * them itself.
 */
export function useThemeGallery({
  t, isPro, embedded, onOpenUpgrade, customThemes, themeIcons, onCustomThemesChange, onThemeIconsChange,
  onOpenThemeBuilder, themeApi, spaceEdit, guard,
}: {
  t: SheetT;
  isPro: boolean;
  embedded: boolean;
  onOpenUpgrade: (trigger?: UpgradeTrigger) => void;
  customThemes: CustomThemes;
  themeIcons?: CustomIcons;
  onCustomThemesChange?: (update: (prev: CustomThemes) => CustomThemes) => void;
  onThemeIconsChange?: (update: (prev: CustomIcons) => CustomIcons) => void;
  onOpenThemeBuilder?: (target: ThemeBuilderTarget) => void;
  themeApi: ThemeApi;
  spaceEdit: SpaceEdit;
  guard: ThemePreviewGuard;
}) {
  const { theme, themeMode, setThemeMode, lightTheme, darkTheme, setColorTheme, pickTheme, previewColor } = themeApi;
  const { spacesOn, editingSpace } = spaceEdit;
  const { themesUnlocked, savedThemesRef, upgradeHandoffRef, previewing } = guard;
  // The card menus and the paste field. The team and custom cards
  // themselves are ExtraThemeCards, a lazy chunk.
  const themeMenu = useContextMenu();
  // The themes marked for the quick menu, and the "..." row that marks one.
  const quickMarks = useQuickThemeMarks();
  // A fourth star pushes the oldest out; the pane says which, with Undo.
  const [droppedFav, setDroppedFav] = useState<{ mode: Theme; name: string; before: ThemeChoice[] } | null>(null);
  const starTheme = (mode: Theme, choice: ThemeChoice) => {
    const { dropped, before } = toggleQuickTheme(mode, choice);
    if (!dropped) {
      setDroppedFav(null);
      return;
    }
    // A custom theme's name is in the card chunk, loaded with the cards.
    const id = customIdOf(dropped);
    if (!id) {
      setDroppedFav({ mode, name: THEME_DISPLAY_NAME[dropped as ColorTheme], before });
      return;
    }
    void import('../customThemeUI').then((m) => setDroppedFav({ mode, name: m.themeNameOf(id, customThemes) ?? '', before }));
  };
  const [pasteOpen, setPasteOpen] = useState(false);
  // The gallery's search by name, and the galleries that show every theme.
  // Per visit.
  const [themeQuery, setThemeQuery] = useState('');
  const themeNeedle = themeQuery.trim();
  const themeMatch = useMemo(() => (themeNeedle ? textMatcher(themeNeedle) : null), [themeNeedle]);
  const [allShown, setAllShown] = useState<Record<Theme, boolean>>({ light: false, dark: false });
  const [copiedName, setCopiedName] = useState<string | null>(null);
  // The built-in palettes' codes, for their card menus: off the boot path like
  // the rest of the theme code, and here long before a menu can open. Loaded
  // ahead, not on the click, because a clipboard write after a wait loses the
  // click that allowed it.
  const [builtinCodes, setBuiltinCodes] = useState<typeof BUILTIN_THEME_CODES | null>(null);
  useEffect(() => {
    void import('../builtinThemeCodes').then((m) => setBuiltinCodes(m.BUILTIN_THEME_CODES));
  }, []);

  // The mode only picks which slot is painted; the pair stays as it is.
  function handleModeClick(target: ThemeMode) {
    if (embedded && spacesOn) {
      if (target === themeMode && (editingSpace === 'all' || hasSpaceModeOverride(editingSpace))) return;
      setThemeMode(target, editingSpace);
      return;
    }
    if (target === themeMode) return;
    setThemeMode(target);
  }

  function handleThemeClick(mode: Theme, t: ThemeChoice, snapshot?: CustomSnapshot) {
    // A click always shows the pick. A kept pick moves the screen to its
    // mode for good, Auto included (pickTheme); a free account's preview of
    // a Pro theme only peeks, so a preview never changes the stored mode.
    const keeps = themesUnlocked || isFreeTheme(t);
    if (keeps) {
      pickTheme(mode, snapshot ?? t, embedded && spacesOn ? editingSpace : undefined);
      savedThemesRef.current = { ...savedThemesRef.current, [mode]: t };
      return;
    }

    // Free user clicked a pro theme: preview visually (no localStorage
    // write) so the user sees it live but it won't survive a reload.
    if (mode !== theme) peekThemeMode(mode);
    if (snapshot) previewCustomTheme(mode, snapshot);
    else previewColor(mode, t);
  }

  function handleSeasonalPick(mode: Theme, id: string) {
    void import('../customThemeUI').then(({ teamThemeSnapshotById }) => {
      const snap = teamThemeSnapshotById(id);
      if (snap) handleThemeClick(mode, customChoice(id), snap);
    });
  }

  /** "<name> copy", shortened so that it still fits a theme name. */
  function copyName(name: string): string {
    let base = [...name];
    for (;;) {
      const out = t('appearance.custom.copyName', { name: base.join('').trimEnd() });
      if ([...out].length <= 32 || base.length <= 1) return out;
      base = base.slice(0, -1);
    }
  }

  function showCopied(name: string) {
    setCopiedName(name);
    window.setTimeout(() => setCopiedName(null), 2500);
  }

  const openBuilderForSpace = onOpenThemeBuilder
    ? (target: ThemeBuilderTarget) => onOpenThemeBuilder(embedded && spacesOn ? { ...target, space: editingSpace } : target)
    : undefined;

  /** A built-in palette's menu, read from its exact code. */
  function openBuiltinMenu(e: MouseEvent<HTMLButtonElement>, mode: Theme, ct: ColorTheme) {
    const code = builtinCodes?.[mode][ct];
    if (!code) return;
    const name = THEME_DISPLAY_NAME[ct];
    openCardMenu(e, [
      {
        label: t('shell:contextMenu.duplicate'),
        icon: <PencilSimple />,
        onSelect: () => openBuilderForSpace?.({ code, name: copyName(name) }),
      },
      {
        label: t('appearance.custom.copyCode'),
        icon: <Copy />,
        onSelect: () => void navigator.clipboard?.writeText(code).then(() => showCopied(name)),
      },
    ]);
  }

  /** A card's "..." menu opens beside its button, toward the card's start,
   *  with its top at the button's top, never under the pointer. */
  function openCardMenu(e: MouseEvent<HTMLButtonElement>, items: ContextMenuItem[]) {
    const r = e.currentTarget.getBoundingClientRect();
    const rtl = document.documentElement.dir === 'rtl';
    const at = { clientX: rtl ? r.right + 4 : r.left - 4, clientY: r.top, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() };
    themeMenu.open(at, items, false, undefined, true);
  }

  const galleryCtx: ThemeGalleryCtx = {
    customThemes,
    themeIcons,
    isPro,
    canSave: themesUnlocked,
    lightTheme,
    darkTheme,
    painted: theme,
    pick: handleThemeClick,
    openMenu: openCardMenu,
    copyName,
    onCopied: showCopied,
    setColorTheme,
    openUpgrade: () => { upgradeHandoffRef.current = true; onOpenUpgrade(); },
    quickMarks,
    star: starTheme,
    onChange: onCustomThemesChange,
    onThemeIconsChange,
    openBuilder: openBuilderForSpace,
  };

  // One theme card: a three-stripe swatch (sidebar, accent, text) over the
  // name, with the Pro mark on a locked palette. The pane and the popover
  // share it; `compact` is the popover's four-in-a-row size.
  function themeCard(mode: Theme, ct: ColorTheme, active: boolean, compact: boolean) {
    // Badge only - keyed off isPro, not themesUnlocked, so the demo still
    // shows which palettes are Pro while using them.
    const locked = !isPro && !FREE_THEMES.has(ct);
    const name = THEME_DISPLAY_NAME[ct];
    const showActions = !compact && !!onOpenThemeBuilder;
    return (
      <ThemeSwatchCard
        key={`${mode}-${ct}`}
        name={name}
        colors={themeSwatch(ct, mode === 'dark')}
        active={active}
        compact={compact}
        pro={locked}
        proLabel={t('appearance.custom.proTheme')}
        quick={!compact && !onOpenThemeBuilder && quickMarks[mode].includes(ct)}
        quickLabel={t('appearance.quickMenuMarked')}
        onClick={() => handleThemeClick(mode, ct)}
        actions={
          showActions ? (
            <>
              <QuickStarButton
                name={name}
                marked={quickMarks[mode].includes(ct)}
                onToggle={() => starTheme(mode, ct)}
              />
              <CardMenuButton name={name} onClick={(e) => openBuiltinMenu(e, mode, ct)} />
            </>
          ) : undefined
        }
      />
    );
  }

  const unlockNudge = previewing && (
    <button
      type="button"
      onClick={() => { upgradeHandoffRef.current = true; onOpenUpgrade(); }}
      className="mt-3 w-full flex items-center justify-center gap-1 text-meta font-medium text-accent hover:underline transition"
    >
      <IconUpgrade size={12} /> {t('appearance.unlockThemes')}
    </button>
  );

  return {
    themeMenu, quickMarks, droppedFav, setDroppedFav, starTheme, pasteOpen, setPasteOpen, themeQuery, setThemeQuery,
    themeNeedle, themeMatch, allShown, setAllShown, copiedName, handleModeClick, handleThemeClick,
    handleSeasonalPick, openBuilderForSpace, galleryCtx, themeCard, unlockNudge,
  };
}

export type ThemeGallery = ReturnType<typeof useThemeGallery>;
