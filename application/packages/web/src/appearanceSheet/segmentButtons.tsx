import { type ContentWidth, THEME_MODES, ICON_WEIGHTS, CONTENT_WIDTHS, LINE_SPACINGS, type IconWeight, type LineSpacing } from '../theme';
import { TextSizeControl } from '../TextSizeControl';
import { TEXT_SIZE_MIN, TEXT_SIZE_MAX, textSizePixels } from '../theme/deviceAxes';
import { Sparkle } from '../icons';
import { exemptOpts } from '../i18nExempt';
import { settingsSegClass } from '../settingsUI';
import { NOTE_COLOR_CHOICES, NOTE_COLOR_LABEL, type NoteColorChoice } from '../itemStyles';
import type { SheetT, ThemeApi, SheetSettings, ExampleToggles } from './types';
import type { ThemeGallery } from './useThemeGallery';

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

export function readingButtons(t: SheetT, themeApi: ThemeApi,
  { lineSpacing, onLineSpacingChange }: Pick<SheetSettings, 'lineSpacing' | 'onLineSpacingChange'>,
  embedded = true, revealExample?: () => void,
) {
  const { textSize, setTextSize, contentWidth, setContentWidth } = themeApi;
  const applySize = (next: number | 'md') => {
    setTextSize(next);
    revealExample?.();
  };
  const textSizeButtons = (
    <TextSizeControl label={t('appearance.textSizeTitle')} px={textSizePixels(textSize)}
      min={TEXT_SIZE_MIN} max={TEXT_SIZE_MAX} apply={applySize} reset={() => applySize('md')} />
  );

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
        revealExample?.();
      }}
      aria-pressed={lineSpacing === sp}
      className={`${settingsSegClass(lineSpacing === sp, !embedded)} inline-flex items-center justify-center`}
    >
      {t(LINE_SPACING_LABEL[sp])}
    </button>
  ));

  return { textSizeButtons, contentWidthButtons, lineSpacingButtons };
}

/**
 * The segmented button rows both the embedded panes and the footer popover
 * show: mode, text size, icon weight, width, line spacing and note colors.
 * A render function `AppearanceSheet` calls, not a component, so React keeps
 * the rows across a tab switch. It must never call a hook; state is in the sheet.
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
  const { themeMode, iconWeight, setIconWeight } = themeApi;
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

  const reading = readingButtons(t, themeApi, settings, embedded, revealExample);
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

  return { modeButtons, ...reading, iconWeightButtons, noteColorButtons };
}

export type SegmentButtons = ReturnType<typeof segmentButtons>;
