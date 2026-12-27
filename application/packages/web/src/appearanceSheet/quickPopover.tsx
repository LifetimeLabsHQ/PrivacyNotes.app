import { Suspense, type ReactNode } from 'react';
import { type Theme, type ColorTheme, type ThemeChoice, customChoice, LIGHT_THEMES, DARK_THEMES, themeDisplayName, customIdOf, paintedSlot } from '../theme';
import { ListBullets, Palette, Star, CaretRight, TextT, TextAlignJustify, FrameCorners, PencilLine, CircleHalf, PILLAR_GLYPHS, type Icon } from '../icons';
import { seasonalPromoTarget, setSeasonalEffectEnabled } from '../seasonalThemes';
import { QUICK_THEMES_MAX, quickThemesFor } from '../quickThemes';
import { AccentBar, HeadlineRule, RowTitle, SETTINGS_TRACK } from '../settingsUI';
import { TOUCH_HIT_Y, TOUCH_ROW } from '../touchTarget';
import { CloseButton } from '../ui';
import { PhoneSheet } from '../ui/misc';
import type { AppearancePane, SheetT, ThemeApi, SeasonalState, PopoverAnchor } from './types';
import { ExtraThemeCards } from './themeCardsLazy';
import type { ThemePreviewGuard } from './useThemePreviewGuard';
import type { ThemeGallery } from './useThemeGallery';
import type { SegmentButtons } from './segmentButtons';
import { SeasonalChipIcon, SeasonalEffectPill } from './seasonalChips';

/**
 * The footer's Design popover: text size, line spacing, editor width, the
 * favorite themes of the mode on screen, Mode, and a door to each pane.
 * A render function `AppearanceSheet` calls, not a component, so React keeps
 * the rows across a tab switch. It must never call a hook; state is in the sheet.
 */
export function quickPopover({ t, isPro, isPhone = false, sharedSpaceOnly = false, onOpenAll, themeApi, guard, gallery, segments, seasonal, anchor }: {
  t: SheetT;
  isPro: boolean;
  isPhone?: boolean;
  sharedSpaceOnly?: boolean;
  onOpenAll?: (pane: AppearancePane, row?: string) => void;
  themeApi: ThemeApi;
  guard: ThemePreviewGuard;
  gallery: ThemeGallery;
  segments: SegmentButtons;
  seasonal: SeasonalState;
  anchor: PopoverAnchor;
}) {
  const { theme, lightTheme, darkTheme } = themeApi;
  const { handleClose } = guard;
  const { quickMarks, starTheme, handleSeasonalPick, galleryCtx, themeCard, unlockNudge } = gallery;
  const { modeButtons, textSizeButtons, contentWidthButtons, lineSpacingButtons } = segments;
  const { seasonalEffectEnabled, seasonalPromo, activeSeasonalEffect } = seasonal;
  const { panelRef, trigger, centred, popPos } = anchor;
  // ---- Popover: the footer quick menu -------------------------------------
  // The four settings reached for mid-session, one compact row each, and a
  // door to each of the three panes the rest live on. No help lines: the
  // note behind the popover shows every change as it is made.
  const quickRow = (glyph: Icon, title: string, buttons: ReactNode) => (
    <div className="px-4 py-2">
      <RowTitle icon={glyph}>{title}</RowTitle>
      <div className={`mt-1.5 ${SETTINGS_TRACK}`}>{buttons}</div>
    </div>
  );
  const painted: Theme = theme;
  const paintedChoice = painted === 'dark' ? darkTheme : lightTheme;
  // A custom theme's name is the second field of its code.
  const activeName = customIdOf(paintedChoice)
    ? (paintedSlot(painted).snapshot?.code.split(':')[1] ?? '')
    : themeDisplayName(paintedChoice as ColorTheme, painted);
  const builtins: readonly ThemeChoice[] = painted === 'dark' ? DARK_THEMES : LIGHT_THEMES;
  const quickThemes = quickThemesFor(painted, quickMarks, (c) => customIdOf(c) !== null || builtins.includes(c));
  const doors: { pane: AppearancePane; label: string; glyph: Icon }[] = sharedSpaceOnly
    ? [
        { pane: 'design', label: t('notes:settings.appearanceLabel'), glyph: Palette },
        { pane: 'editor', label: t('notes:settings.editorLabel'), glyph: PencilLine },
      ]
    : [
        { pane: 'design', label: t('notes:settings.appearanceLabel'), glyph: Palette },
        { pane: 'editor', label: t('notes:settings.editorLabel'), glyph: PencilLine },
        { pane: 'lists', label: t('notes:settings.listsLabel'), glyph: ListBullets },
        { pane: 'tasks', label: t('shell:tagsRail.tasks'), glyph: PILLAR_GLYPHS.tasks },
      ];
  const emptySlot = (key: string) => (
    <button
      key={key}
      type="button"
      onClick={() => onOpenAll?.('design', 'appearance.theme')}
      disabled={!onOpenAll}
      className="flex min-h-[3.25rem] flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-divider text-meta font-medium text-pn-muted hover:border-pn-muted hover:text-pn-soft transition"
    >
      <Star aria-hidden="true" />
      {t('appearance.favoriteEmpty')}
    </button>
  );
  const bodyRows = (
    <>
        {quickRow(TextT, t('appearance.textSizeTitle'), textSizeButtons)}
        {quickRow(TextAlignJustify, t('appearance.lineSpacingTitle'), lineSpacingButtons)}
        {quickRow(FrameCorners, t('appearance.contentWidthTitle'), contentWidthButtons)}
        {/* The favorites of the mode on screen: up to three starred themes,
            an empty slot for each one missing, and the active theme on a row
            of its own when it is not one of them. */}
        <div className="px-4 py-2">
          <div className="flex items-center gap-2">
            <RowTitle icon={Star}>{t('appearance.favoriteThemes')}</RowTitle>
            {onOpenAll && (
              <button
                type="button"
                onClick={() => onOpenAll('design', 'appearance.theme')}
                className={`ms-auto inline-flex items-center gap-0.5 ${TOUCH_HIT_Y} text-small font-medium text-accent hover:underline`}
              >
                {t('common:ninja.allThemes')}
                <CaretRight className="rtl:-scale-x-100" aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="pn-theme-grid mt-1.5 grid grid-cols-3 gap-1.5">
            {quickThemes.map((choice) => {
              const id = customIdOf(choice);
              return id ? (
                <Suspense key={choice} fallback={null}>
                  <ExtraThemeCards mode={painted} compact ctx={galleryCtx} only={id} emptySlot={emptySlot(choice)} />
                </Suspense>
              ) : (
                themeCard(painted, choice as ColorTheme, paintedChoice === choice, true)
              );
            })}
            {Array.from({ length: QUICK_THEMES_MAX - quickThemes.length }, (_, i) => emptySlot(`empty-${i}`))}
          </div>
          {(() => {
            const promoTarget = seasonalPromo ? seasonalPromoTarget(seasonalPromo, painted) : null;
            const promoChoice = promoTarget ? customChoice(promoTarget.id) : null;
            const promoActive = !!promoTarget && painted === promoTarget.mode && paintedChoice === promoChoice;
            const activeNotInQuick = !quickThemes.includes(paintedChoice);
            const showExtraActiveChip = activeNotInQuick && !promoActive;
            const showStarredEffectChip = !activeNotInQuick && !promoActive && activeSeasonalEffect !== null;
            return (
              <>
                {promoTarget && (
                  <div
                    className={`mt-1.5 flex items-center gap-2 rounded-lg border px-2 py-1.5 [@media(hover:none)]:py-0 text-meta font-medium transition ${
                      promoActive
                        ? 'border-accent bg-accent/10 text-pn'
                        : 'border-divider bg-surface-1 text-pn hover:border-pn-muted'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSeasonalPick(promoTarget.mode, promoTarget.id)}
                      className={`min-w-0 flex-1 flex items-center gap-2 ${TOUCH_ROW} text-start`}
                    >
                      <SeasonalChipIcon effect={promoTarget.effect} />
                      <span className="min-w-0 flex-1 truncate flex items-center gap-1.5" dir="auto">
                        <span className="truncate font-semibold">{promoTarget.label}</span>
                        {!promoActive && !isPro && (
                          <span className="shrink-0 rounded-full bg-track px-1.5 py-0.5 text-meta font-medium text-pn-muted">
                            {t('shell:free')}
                          </span>
                        )}
                      </span>
                      {!promoActive && (
                        <span className="shrink-0 text-accent font-medium">{t('appearance.seasonalTry')}</span>
                      )}
                    </button>
                    {promoActive && (
                      <SeasonalEffectPill
                        effect={promoTarget.effect}
                        on={seasonalEffectEnabled}
                        onToggle={() => setSeasonalEffectEnabled(!seasonalEffectEnabled)}
                      />
                    )}
                  </div>
                )}
                {showExtraActiveChip && (
                  <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-accent px-2 py-1.5 [@media(hover:none)]:py-0 text-meta font-medium">
                    {activeSeasonalEffect ? (
                      <SeasonalChipIcon effect={activeSeasonalEffect} />
                    ) : (
                      <span className="h-3.5 w-3.5 shrink-0 rounded" style={{ backgroundColor: 'rgb(var(--pn-accent))' }} aria-hidden="true" />
                    )}
                    <span className="min-w-0 flex-1 truncate" dir="auto">{activeName}</span>
                    {activeSeasonalEffect && (
                      <SeasonalEffectPill
                        effect={activeSeasonalEffect}
                        on={seasonalEffectEnabled}
                        onToggle={() => setSeasonalEffectEnabled(!seasonalEffectEnabled)}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => starTheme(painted, paintedChoice)}
                      aria-label={t('appearance.favoriteAdd', { name: activeName })}
                      className={`inline-flex shrink-0 items-center gap-1 ${TOUCH_ROW} text-accent hover:underline`}
                    >
                      <Star aria-hidden="true" />
                      {t('appearance.favoriteAddShort')}
                    </button>
                  </div>
                )}
                {showStarredEffectChip && activeSeasonalEffect && (
                  <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-accent bg-accent/10 px-2 py-1.5 text-meta font-medium">
                    <SeasonalChipIcon effect={activeSeasonalEffect} />
                    <span className="min-w-0 flex-1 truncate font-semibold" dir="auto">{activeName}</span>
                    <SeasonalEffectPill
                      effect={activeSeasonalEffect}
                      on={seasonalEffectEnabled}
                      onToggle={() => setSeasonalEffectEnabled(!seasonalEffectEnabled)}
                    />
                  </div>
                )}
              </>
            );
          })()}
          {unlockNudge}
        </div>
        {/* Mode last: the popover opens upward, so the last row sits nearest
            the button, and Mode is the one reached for most. */}
        {quickRow(CircleHalf, t('appearance.modeTitle'), modeButtons)}
    </>
  );

  const doorsFooter = onOpenAll && (
    <div className="shrink-0 grid grid-cols-2 gap-1.5 p-2 border-t border-divider">
      {doors.map(({ pane: target, label, glyph: Glyph }) => (
        <button
          key={target}
          type="button"
          onClick={() => onOpenAll(target)}
          className={`group flex items-center gap-2 min-w-0 rounded-md bg-track/55 px-2.5 py-2 ${TOUCH_ROW} text-small font-medium text-pn-soft hover:bg-track hover:text-pn transition text-start`}
        >
          <Glyph className="text-accent shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <CaretRight className="text-pn-muted group-hover:text-accent shrink-0 transition" aria-hidden="true" />
        </button>
      ))}
    </div>
  );

  if (isPhone) {
    return (
      <PhoneSheet
        onClose={handleClose}
        title={t('notes:settings.appearanceLabel')}
        panelRef={panelRef}
        bodyClassName="pb-2"
        footer={doorsFooter}
      >
        {bodyRows}
      </PhoneSheet>
    );
  }

  return (
    <div
      ref={panelRef}
      className={`fixed z-50 w-80 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-4rem)] flex flex-col bg-surface-2 border border-divider rounded-lg shadow-xl text-pn ${!trigger ? 'bottom-12 end-4' : centred ? 'left-1/2 -translate-x-1/2' : ''}`}
      style={trigger ? { top: popPos?.top ?? 0, left: centred ? undefined : popPos?.left ?? 0, maxHeight: popPos?.maxHeight, visibility: popPos ? 'visible' : 'hidden' } : undefined}
    >
      <div className="shrink-0 flex items-center gap-2.5 px-4 pt-3 pb-1">
        <AccentBar />
        <h2 className="text-body font-semibold">{t('notes:settings.appearanceLabel')}</h2>
        <HeadlineRule />
        <CloseButton onClick={handleClose} />
      </div>

      {/* The rows scroll between the pinned header and the pinned doors: the
          panel grows upward from the footer, so a short window would push its
          top off screen. */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-2">
        {bodyRows}
      </div>

      {/* Everything else lives on one of four panes since the split, so the
          popover opens each of them in a 2x2 grid that leaves room for long
          translated labels. */}
      {doorsFooter}
    </div>
  );
}
