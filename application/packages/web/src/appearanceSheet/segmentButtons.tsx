import { type TextSize, type ContentWidth, THEME_MODES, TEXT_SIZES, ICON_WEIGHTS, CONTENT_WIDTHS, LINE_SPACINGS, type IconWeight, type LineSpacing } from '../theme';
import { Sparkle } from '../icons';
import { exemptOpts } from '../i18nExempt';
import { settingsSegClass } from '../settingsUI';
import { NOTE_COLOR_CHOICES, NOTE_COLOR_LABEL, type NoteColorChoice } from '../itemStyles';
import type { SheetT, ThemeApi, SheetSettings, ExampleToggles } from './types';
import type { ThemeGallery } from './useThemeGallery';

/** Translation key per text size. Keeps the order in TEXT_SIZES. */
const TEXT_SIZE_LABEL: Record<TextSize, string> = {
  xs: 'appearance.textSizeSmallest',
  sm: 'appearance.textSizeSmall',
  md: 'appearance.textSizeDefault',
  lg: 'appearance.textSizeLarge',
  xl: 'appearance.textSizeLargest',
};

/** Translation key per line spacing. Keeps the order in LINE_SPACINGS. */
const LINE_SPACING_LABEL: Record<LineSpacing, string> = {
  tight: 'appearance.lineSpacingTight',
  compact: 'appearance.lineSpacingCompact',
  normal: 'appearance.lineSpacingNormal',
};

/** Translation key per icon weight. Keeps the order in ICON_WEIGHTS. */
const ICON_WEIGHT_LABEL: Record<IconWeight, string> = {
  thin: 'appearance.iconWeightThin',
  light: 'appearance.iconWeightLight',
  regular: 'appearance.iconWeightRegular',
  bold: 'appearance.iconWeightBold',
};

/** Translation key per content width. Keeps the order in CONTENT_WIDTHS. */
const CONTENT_WIDTH_LABEL: Record<ContentWidth, string> = {
  default: 'appearance.contentWidthDefault',
  wide: 'appearance.contentWidthWide',
  full: 'appearance.contentWidthFull',
};

/** Glyph size per text size. The control shows a scaled "A" per option -
    the "A" is a size preview, not copy; the translated size word stays as
    the option's aria-label and title. */
const TEXT_SIZE_GLYPH: Record<TextSize, string> = {
  xs: 'text-[9px]', // type-scale: exempt (a size sample)
  sm: 'text-[11px]', // type-scale: exempt (a size sample)
  md: 'text-[13px]', // type-scale: exempt (a size sample)
  lg: 'text-[15px]', // type-scale: exempt (a size sample)
  xl: 'text-[17px]', // type-scale: exempt (a size sample)
};

/**
 * The segmented button rows that both the embedded panes and the footer
 * popover show: mode, text size, icon weight, editor width, line spacing and
 * note colors.
 * A render function, not a component: `AppearanceSheet` calls it and places
 * what it returns, so React sees these rows as part of the sheet's own tree
 * and keeps them across a tab switch. It must never call a hook; the state
 * it shows lives in the sheet.
 */
export function segmentButtons({ t, embedded, noteColors, onNoteColorsChange, revealExample, themeApi, settings, examples, gallery }: {
  t: SheetT;
  embedded: boolean;
  noteColors: NoteColorChoice;
  onNoteColorsChange: (next: NoteColorChoice) => void;
  revealExample: () => void;
  themeApi: ThemeApi;
  settings: SheetSettings;
  examples: ExampleToggles;
  gallery: ThemeGallery;
}) {
  const { themeMode, textSize, setTextSize, contentWidth, setContentWidth, iconWeight, setIconWeight } = themeApi;
  const { lineSpacing, onLineSpacingChange } = settings;
  const { setNoteExampleOpen } = examples;
  const { handleModeClick } = gallery;
  const modeButtons = THEME_MODES.map((mode) => (
    <button
      key={mode}
      type="button"
      onClick={() => handleModeClick(mode)}
      aria-pressed={themeMode === mode}
      className={`${settingsSegClass(themeMode === mode, !embedded)} inline-flex items-center justify-center gap-1.5`}
    >
      {mode === 'auto' && <Sparkle />}
      {mode === 'auto'
        ? t('appearance.modeAuto', exemptOpts('settings:appearance.modeAuto'))
        : mode === 'light'
          ? t('appearance.light')
          : t('appearance.dark')}
    </button>
  ));

  // The "A" glyph row. Words live in aria-label/title so the size
  // names stay translated without spending the row's width on them.
  const textSizeButtons = TEXT_SIZES.map((size) => (
    <button
      key={size}
      type="button"
      onClick={() => {
        setTextSize(size);
        revealExample();
      }}
      aria-pressed={textSize === size}
      aria-label={t(TEXT_SIZE_LABEL[size])}
      title={t(TEXT_SIZE_LABEL[size])}
      // A sample of the size, not text: outside the type roles.
      data-type-exempt=""
      className={`${settingsSegClass(textSize === size, !embedded)} ${embedded ? '!px-0 lg:w-9' : '!px-2'} inline-flex items-center justify-center ${TEXT_SIZE_GLYPH[size]}`}
    >
      A
    </button>
  ));

  const iconWeightButtons = ICON_WEIGHTS.map((w) => (
    <button
      key={w}
      type="button"
      onClick={() => setIconWeight(w)}
      aria-pressed={iconWeight === w}
      className={`${settingsSegClass(iconWeight === w, !embedded)} inline-flex items-center justify-center`}
    >
      {t(ICON_WEIGHT_LABEL[w])}
    </button>
  ));

  // Words, not glyphs: unlike the "A" preview above, a width has nothing
  // it can show at button size, so the option carries its own name.
  const contentWidthButtons = CONTENT_WIDTHS.map((w) => (
    <button
      key={w}
      type="button"
      onClick={() => setContentWidth(w)}
      aria-pressed={contentWidth === w}
      className={`${settingsSegClass(contentWidth === w, !embedded)} inline-flex items-center justify-center`}
    >
      {t(CONTENT_WIDTH_LABEL[w])}
    </button>
  ));


  // Two words rather than a preview glyph, for the content-width reason: a
  // gap has nothing it can show at button size. The example block under the
  // row is where the difference is actually visible.
  const lineSpacingButtons = LINE_SPACINGS.map((sp) => (
    <button
      key={sp}
      type="button"
      onClick={() => {
        onLineSpacingChange(sp);
        revealExample();
      }}
      aria-pressed={lineSpacing === sp}
      className={`${settingsSegClass(lineSpacing === sp, !embedded)} inline-flex items-center justify-center`}
    >
      {t(LINE_SPACING_LABEL[sp])}
    </button>
  ));

  const noteColorButtons = NOTE_COLOR_CHOICES.map((c) => (
    <button
      key={c}
      type="button"
      onClick={() => {
        onNoteColorsChange(c);
        if (embedded) setNoteExampleOpen(true);
      }}
      aria-pressed={noteColors === c}
      className={`${settingsSegClass(noteColors === c, !embedded)} inline-flex items-center justify-center`}
    >
      {t(NOTE_COLOR_LABEL[c])}
    </button>
  ));

  return { modeButtons, textSizeButtons, iconWeightButtons, contentWidthButtons, lineSpacingButtons, noteColorButtons };
}

export type SegmentButtons = ReturnType<typeof segmentButtons>;
