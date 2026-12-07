import { Suspense } from 'react';
import { AppSizeRow } from '../AppSizeRow';
import { appSizeSupported } from '../appZoom';
import { getSystemTheme, LIGHT_THEMES, DARK_THEMES, THEME_DISPLAY_NAME, hasSpaceThemeOverride, clearSpaceTheme, spaceThemeMode, spaceThemeInfo } from '../theme';
import { Folder, Palette, Star, SquaresFour, Sparkle, CaretDown, Plus, ClipboardText, ArrowSquareOut, CircleHalf, PaintBucket, Sun, Moon } from '../icons';
import { featuredSeasonalThemeIds, setSeasonalEffectEnabled } from '../seasonalThemes';
import { SpaceGlyph } from '../SpaceSwitch';
import type { SpaceView } from '../spaces';
import { restoreQuickThemes } from '../quickThemes';
import { ContextMenu } from '../ContextMenu';
import { siteHref } from '../siteLinks';
import { ListSearchInput } from '../ListSearchInput';
import { exemptOpts } from '../i18nExempt';
import { DeviceOnlyTip, ROW_TITLE, RowTitle, SETTINGS_BTN, SETTINGS_CARD, SETTINGS_CARD_ON, SETTINGS_CARD_REST, SETTINGS_HELP } from '../settingsUI';
import { Switch } from '../Switch';
import type { NoteColorChoice } from '../itemStyles';
import { Badge, Button } from '../ui';
import { NoteColorExample } from '../looks/NoteColorExample';
import type { SheetT, ThemeApi, SpacesApi, RowLayout, ExampleToggles, SpaceEdit, SeasonalState } from './types';
import { ExtraThemeCards, ThemePasteField } from './themeCardsLazy';
import type { ThemeGallery } from './useThemeGallery';
import type { SegmentButtons } from './segmentButtons';
import { SeasonalEffectPill } from './seasonalChips';

/**
 * Settings > Design: the per-space cards, Mode, the light and dark theme
 * galleries, App size, icon weight, theme app icons and note colors.
 * A render function, not a component: `AppearanceSheet` calls it and places
 * what it returns, so React sees these rows as part of the sheet's own tree
 * and keeps them across a tab switch. It must never call a hook; the state
 * it shows lives in the sheet.
 */
export function designRows({ t, isPro, noteColors, layout, themeApi, spacesApi, examples, spaceEdit, gallery, segments, seasonal }: {
  t: SheetT;
  isPro: boolean;
  noteColors: NoteColorChoice;
  layout: RowLayout;
  themeApi: ThemeApi;
  spacesApi: SpacesApi;
  examples: ExampleToggles;
  spaceEdit: SpaceEdit;
  gallery: ThemeGallery;
  segments: SegmentButtons;
  seasonal: SeasonalState;
}) {
  const { row, track, helpExplain } = layout;
  const { theme, themeMode, lightTheme, darkTheme, revision, themeIconsEnabled, setThemeIconsEnabled } = themeApi;
  const { liveSpaces, spaceName } = spacesApi;
  const { noteExampleOpen, setNoteExampleOpen } = examples;
  const { spacesOn, editingSpace, setEditingSpace } = spaceEdit;
  const {
    themeMenu, droppedFav, setDroppedFav, pasteOpen, setPasteOpen, themeQuery, setThemeQuery, themeNeedle,
    themeMatch, allShown, setAllShown, copiedName, openBuilderForSpace, galleryCtx, themeCard, unlockNudge,
  } = gallery;
  const { modeButtons, iconWeightButtons, noteColorButtons } = segments;
  const { seasonalEffectEnabled, activeSeasonalEffect } = seasonal;
  const themeRows = (
    <>
      {/* Per-space look cards (#948): All is the shared default; any live
          space can hold its own device-local mode and light/dark pair.
          Placed above Mode and Themes so one selection scopes both. */}
      {spacesOn && (
        <div className="py-3 space-y-1.5" data-theme-rev={revision}>
          <div role="group" aria-label={t('appearance.spaceThemeGroup')} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {(['all', ...liveSpaces.map((s) => s.id)] as SpaceView[]).map((spaceKey) => {
              const spaceLabel = spaceName(spaceKey);
              const cardMode = spaceThemeMode(spaceKey);
              const lightInfo = spaceThemeInfo(spaceKey, 'light');
              const darkInfo = spaceThemeInfo(spaceKey, 'dark');
              const on = editingSpace === spaceKey;
              const sub = lightInfo.inherited
                ? t('appearance.spaceThemeFollowsAll')
                : cardMode === 'auto'
                  ? `${t('appearance.modeAuto', exemptOpts('settings:appearance.modeAuto'))}: ${lightInfo.name} / ${darkInfo.name}`
                  : cardMode === 'light'
                    ? `${t('appearance.light')}: ${lightInfo.name}`
                    : `${t('appearance.dark')}: ${darkInfo.name}`;
              const singleSwatch = cardMode === 'dark' ? darkInfo.swatch : lightInfo.swatch;
              return (
                <button
                  key={spaceKey}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setEditingSpace(spaceKey)}
                  className={`${SETTINGS_CARD} ${on ? SETTINGS_CARD_ON : SETTINGS_CARD_REST}`}
                >
                  {cardMode === 'auto' ? (
                    <span className="shrink-0 w-8 h-8 rounded-md border border-divider overflow-hidden grid grid-cols-2" aria-hidden="true">
                      <span className="relative" style={{ backgroundColor: lightInfo.swatch[0] }}>
                        <span className="absolute bottom-0.5 start-0.5 w-1.5 h-1.5 rounded-[2px]" style={{ backgroundColor: lightInfo.swatch[1] }} />
                      </span>
                      <span className="relative border-s border-divider" style={{ backgroundColor: darkInfo.swatch[0] }}>
                        <span className="absolute bottom-0.5 end-0.5 w-1.5 h-1.5 rounded-[2px]" style={{ backgroundColor: darkInfo.swatch[1] }} />
                      </span>
                    </span>
                  ) : (
                    <span
                      className="relative shrink-0 w-8 h-8 rounded-md border border-divider overflow-hidden"
                      style={{ backgroundColor: singleSwatch[0] }}
                      aria-hidden="true"
                    >
                      <span
                        className="absolute bottom-1 start-1 w-2 h-2 rounded-[2px]"
                        style={{ backgroundColor: singleSwatch[1] }}
                      />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-small font-semibold text-pn truncate">
                      <SpaceGlyph space={spaceKey} className="shrink-0 text-accent" />
                      <span dir="auto" className="truncate">{spaceLabel}</span>
                    </span>
                    <span className="block text-meta text-pn-muted truncate" dir="auto">{sub}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <p className={`${SETTINGS_HELP} flex flex-wrap items-center gap-x-2`}>
            {editingSpace === 'all' ? (
              t('appearance.spaceThemeAllHint')
            ) : hasSpaceThemeOverride(editingSpace) ? (
              <>
                <span>{t('appearance.spaceThemeCustomHint', { space: spaceName(editingSpace) })}</span>
                <button
                  type="button"
                  onClick={() => clearSpaceTheme(editingSpace)}
                  className="font-medium text-accent hover:underline"
                >
                  {t('appearance.spaceThemeFollowAll')}
                </button>
              </>
            ) : (
              t('appearance.spaceThemeFollowsHint', { space: spaceName(editingSpace) })
            )}
          </p>
        </div>
      )}

      {/* Mode - Auto / Light / Dark. Auto follows the OS and re-resolves
          live when it flips (see watchSystemTheme in theme.ts), and it
          switches between the two slots below. */}
      <div data-setting="appearance.mode" className={row}>
        <div className="min-w-0">
          <RowTitle icon={CircleHalf} hint={<DeviceOnlyTip />}>
            {t('appearance.modeTitle')}
            {spacesOn && <Badge tone="info">{spaceName(editingSpace)}</Badge>}
          </RowTitle>
          <p className={helpExplain}>{t('appearance.modeDesc')}</p>
          {themeMode === 'auto' && theme !== getSystemTheme() && (
            <p className={`${SETTINGS_HELP} mt-1 text-accent-strong`}>
              {theme === 'dark' ? t('appearance.peekDark') : t('appearance.peekLight')}
            </p>
          )}
        </div>
        <div className={track}>{modeButtons}</div>
      </div>

      {/* The pair: one palette per mode, both always shown, so a choice for
          the other mode is made without switching to it. */}
      <div data-setting="appearance.theme" className="py-3 space-y-4">
        {/* The heading carries make and paste: above both sections, because a
            theme made or pasted here can land in either mode. */}
        <div data-setting="appearance.customThemes">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <RowTitle icon={Palette} hint={<DeviceOnlyTip />}>
              {t('common:palette.groups.themes')}
              {spacesOn && <Badge tone="info">{spaceName(editingSpace)}</Badge>}
            </RowTitle>
            {openBuilderForSpace && (
              <div className="flex flex-wrap items-center gap-2 text-body">
                <Button
                  icon={<Plus aria-hidden="true" />}
                  pro={!isPro}
                  onClick={() => openBuilderForSpace({})}
                >
                  {t('settings:appearance.custom.builderNew')}
                </Button>
                <Button
                  icon={<ClipboardText aria-hidden="true" />}
                  pro={!isPro}
                  aria-expanded={pasteOpen}
                  onClick={() => setPasteOpen((open) => !open)}
                  className={pasteOpen ? '!border-accent !text-pn' : undefined}
                >
                  {t('appearance.custom.pasteCode')}
                </Button>
              </div>
            )}
          </div>
          {openBuilderForSpace && (
            <>
              {copiedName && (
                <p className={`${SETTINGS_HELP} mt-2`} role="status">
                  {t('appearance.custom.copied', { name: copiedName })}
                </p>
              )}
              {pasteOpen && (
                <Suspense fallback={null}>
                  <ThemePasteField ctx={galleryCtx} onClose={() => setPasteOpen(false)} />
                </Suspense>
              )}
              <ContextMenu state={themeMenu.state} onClose={themeMenu.close} />
            </>
          )}
        </div>
        {/* One row: find a theme by name, or go to the website for more. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex min-w-0 grow basis-48 sm:max-w-xs">
            <ListSearchInput
              value={themeQuery}
              onChange={setThemeQuery}
              placeholder={t('appearance.themeSearch')}
              ariaLabel={t('appearance.themeSearch')}
            />
          </div>
          {activeSeasonalEffect && (
            <SeasonalEffectPill
              effect={activeSeasonalEffect}
              on={seasonalEffectEnabled}
              onToggle={() => setSeasonalEffectEnabled(!seasonalEffectEnabled)}
            />
          )}
          <a
            href={siteHref('/themes')}
            target="_blank"
            rel="noopener noreferrer"
            className={`${activeSeasonalEffect ? '' : 'ms-auto '}${SETTINGS_BTN}`}
          >
            {t('appearance.madeBy.more')}
            <ArrowSquareOut aria-hidden="true" />
          </a>
        </div>
        {(['light', 'dark'] as const).map((mode) => {
          const builtins = mode === 'dark' ? DARK_THEMES : LIGHT_THEMES;
          const featuredIds = featuredSeasonalThemeIds(mode);
          const activeSlot = mode === 'dark' ? darkTheme : lightTheme;
          const restBuiltins = builtins.filter((ct) => ct !== 'default');
          return (
            <div key={mode}>
              <RowTitle icon={mode === 'dark' ? Moon : Sun}>
                {mode === 'dark' ? t('appearance.darkThemes') : t('appearance.lightThemes')}
              </RowTitle>
              <p className={`${SETTINGS_HELP} mt-0.5 mb-2`}>
                {mode === 'dark' ? t('appearance.darkThemesDesc') : t('appearance.lightThemesDesc')}
              </p>
              <div className="pn-theme-gallery grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(!themeMatch || themeMatch(THEME_DISPLAY_NAME.default)) &&
                  themeCard(mode, 'default', activeSlot === 'default', false)}
                {featuredIds.map((id) => (
                  <Suspense key={id} fallback={null}>
                    <ExtraThemeCards mode={mode} compact={false} ctx={galleryCtx} only={id} query={themeNeedle} />
                  </Suspense>
                ))}
                {restBuiltins
                  .filter((ct) => !themeMatch || themeMatch(THEME_DISPLAY_NAME[ct]))
                  .map((ct) => themeCard(mode, ct, activeSlot === ct, false))}
                <Suspense fallback={null}>
                  <ExtraThemeCards
                    mode={mode}
                    compact={false}
                    ctx={galleryCtx}
                    query={themeNeedle}
                    builtinCount={builtins.length + featuredIds.length}
                    expanded={allShown[mode]}
                    onExpand={(open) => setAllShown((prev) => ({ ...prev, [mode]: open }))}
                    skipIds={featuredIds}
                  />
                </Suspense>
              </div>
              {/* Shown by CSS while the grid above has no card (index.css). */}
              <p className={`pn-theme-gallery-empty ${SETTINGS_HELP} rounded-lg border border-dashed border-divider px-3 py-4 text-center`}>
                {t('common:state.noResults')}
              </p>
            </div>
          );
        })}
        {/* Reference text after the galleries, so the search leads straight
            to the themes. */}
        <div className="border-t border-divider pt-3">
          {/* What a star does, and the star a fourth one pushed out. */}
          <div>
            <p className={`${SETTINGS_HELP} flex items-start gap-1.5`}>
              <Star weight="fill" className="mt-0.5 shrink-0 text-pro" aria-hidden="true" />
              <span>
                {t('appearance.favoritesHint')}
                {!isPro && <> {t('appearance.proPreviewHint')}</>}
              </span>
            </p>
            {droppedFav && (
              <p className={`${SETTINGS_HELP} mt-1 flex flex-wrap items-center gap-x-2`} role="status">
                {t('appearance.favoriteDropped', { name: droppedFav.name })}
                <button
                  type="button"
                  onClick={() => { restoreQuickThemes(droppedFav.mode, droppedFav.before); setDroppedFav(null); }}
                  className="font-medium text-accent hover:underline"
                >
                  {t('notes:editor.undo')}
                </button>
              </p>
            )}
          </div>
        </div>
        {unlockNudge}
      </div>

      {/* App size in the desktop and phone apps (#834): device-wide, so it
          sits below the space-scoped Mode and Themes block.
          Spec: docs/internal/design-decisions.md (app zoom) */}
      {appSizeSupported() && <AppSizeRow />}

      {/* Icon weight - Phosphor stroke thickness across the app on this device. */}
      <div data-setting="appearance.iconWeight" className={row}>
        <div className="min-w-0">
          <RowTitle icon={SquaresFour} hint={<DeviceOnlyTip />}>{t('appearance.iconWeightTitle')}</RowTitle>
          <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.iconWeightDesc')}</p>
        </div>
        <div className={track}>{iconWeightButtons}</div>
      </div>

      {/* Theme app icons - whether built-in bespoke theme icons and user-
          uploaded theme icons replace the sidebar PrivacyNotes logo. On by
          default, device-local like Mode and Themes. */}
      <Switch
        setting="appearance.themeIcons"
        icon={<Sparkle className="text-accent" />}
        hint={<DeviceOnlyTip />}
        labelClassName={ROW_TITLE}
        label={t('appearance.themeIconsTitle')}
        description={t('appearance.themeIconsDesc')}
        checked={themeIconsEnabled}
        onChange={setThemeIconsEnabled}
        className="gap-x-5 py-3"
      />

      {/* Note colors - how strongly notes and sidebar rows show their
          color. Last in the pane, just above Reset to defaults; the look
          picker shows the same control. */}
      <div data-setting="appearance.tintNotes" className={row}>
        <div className="min-w-0">
          <RowTitle icon={PaintBucket}>{t('appearance.noteColorsTitle')}</RowTitle>
          <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.noteColorsDesc')}</p>
        </div>
        <div className={track}>{noteColorButtons}</div>
      </div>
      {/* A note in a green folder, as each option shows it: the whole row
          tinted, only its icon, or neither. */}
      <div className="pb-3">
        <button
          type="button"
          onClick={() => setNoteExampleOpen((v) => !v)}
          aria-expanded={noteExampleOpen}
          className="inline-flex items-center gap-1 text-small text-accent"
        >
          <CaretDown className={`shrink-0 transition-transform ${noteExampleOpen ? '' : '-rotate-90'}`} aria-hidden="true" />
          {t('appearance.lineSpacingExample')}
        </button>
        {noteExampleOpen && (
          <div className="mt-2 rounded-md bg-track p-2">
            <NoteColorExample
              choice={noteColors}
              color="green"
              title={t('appearance.noteColorsExampleTitle')}
              source={
                <>
                  <Folder weight="fill" style={{ color: 'var(--pn-label-green-ink)' }} aria-hidden="true" />
                  {t('appearance.noteColorsExampleFolder')}
                </>
              }
            />
          </div>
        )}
      </div>
    </>
  );
  return themeRows;
}
