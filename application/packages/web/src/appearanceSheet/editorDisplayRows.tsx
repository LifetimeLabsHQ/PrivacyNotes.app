import { NOTE_FONTS, NESTED_NUMBERS, noteFontStack } from '../theme';
import { BookOpen, CaretDown, TextT, TextAlignJustify, FrameCorners, PencilLine, Paragraph, Hash, TextAa, ListNumbers, Check } from '../icons';
import { setLineNumbersPref } from '../editorPrefs';
import { DeviceOnlyTip, ROW_TITLE, RowTitle, SETTINGS_EYEBROW, SETTINGS_HELP, settingsChipClass, settingsSegClass } from '../settingsUI';
import { TOUCH_HIT_Y } from '../touchTarget';
import { PAGE_NUMBERS_FORMATS, PAGE_NUMBERS_PLACEMENTS, formatPageNumber } from '../pageNumbers';
import { Switch } from '../Switch';
import type { SheetT, ThemeApi, SheetSettings, RowLayout, ExampleToggles } from './types';
import type { SegmentButtons } from './segmentButtons';
import { CustomFontField } from './CustomFontField';

/**
 * Settings > Editor > Display: text size and line spacing, the note font,
 * nested numbers, editor width, the editor mode, invisible characters, line
 * numbers and page numbers.
 * A render function, not a component: `AppearanceSheet` calls it and places
 * what it returns, so React sees these rows as part of the sheet's own tree
 * and keeps them across a tab switch. It must never call a hook; the state
 * it shows lives in the sheet.
 */
export function editorDisplayRows({ t, embedded, editorMode, onEditorModeChange, lineNumbers, layout, themeApi, settings, examples, segments }: {
  t: SheetT;
  embedded: boolean;
  editorMode: 'formatted' | 'markdown';
  onEditorModeChange: (mode: 'formatted' | 'markdown') => void;
  lineNumbers: boolean;
  layout: RowLayout;
  themeApi: ThemeApi;
  settings: SheetSettings;
  examples: ExampleToggles;
  segments: SegmentButtons;
}) {
  const { row, track, helpExplain } = layout;
  const { invisibles, setInvisibles, noteFont, setNoteFont, customFonts, setCustomFont } = themeApi;
  const { nestedNumbers, onNestedNumbersChange, pageNumbers, onPageNumbersChange } = settings;
  const { spacingExampleOpen, setSpacingExampleOpen, numbersExampleOpen, setNumbersExampleOpen } = examples;
  const { textSizeButtons, contentWidthButtons, lineSpacingButtons } = segments;
  const displayRows = (
    <>
      {/* Text size and Line spacing, one group under one example. They are
          the two knobs that change how a paragraph READS, and the sample
          below shows both at once: it is set in the editor's own body size
          and reads --pn-para-gap straight off <html>, so it reflows on the
          click that sets either one and no second copy of a value exists to
          drift. They are grouped rather than merely adjacent, which is why
          no hairline runs between them.

          Text size is device-local and line spacing syncs, which is the one
          disagreement inside the group: a size is a property of the screen
          in front of you, a paragraph gap is a property of how somebody
          writes. Each helper says so in its own words.

          The example starts closed. The pane already runs a long column of
          rows, and a sample that is always open makes this group twice the
          height of anything else for a reader who never asked to see it.
          Spec: docs/internal/design-decisions.md (editor paragraph rhythm) */}
      <div>
        <div data-setting="appearance.textSize" className={row}>
          <div className="min-w-0">
            <RowTitle icon={TextT} hint={<DeviceOnlyTip />}>{t('appearance.textSizeTitle')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.textSizeDesc')}</p>
          </div>
          <div className={track}>{textSizeButtons}</div>
        </div>
        <div data-setting="appearance.lineSpacing" className={`${row} pt-0`}>
          <div className="min-w-0">
            <RowTitle icon={TextAlignJustify}>{t('appearance.lineSpacingTitle')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.lineSpacingDesc')}</p>
          </div>
          <div className={track}>{lineSpacingButtons}</div>
        </div>
        <div className="pb-3">
          <button
            type="button"
            onClick={() => setSpacingExampleOpen((v) => !v)}
            aria-expanded={spacingExampleOpen}
            className={`inline-flex items-center gap-1 ${TOUCH_HIT_Y} text-small text-accent`}
          >
            <CaretDown className={`shrink-0 transition-transform ${spacingExampleOpen ? '' : '-rotate-90'}`} aria-hidden="true" />
            {t('appearance.lineSpacingExample')}
          </button>
          {spacingExampleOpen && (
            <div className="mt-2 rounded-md bg-track px-3 py-2 text-[length:var(--pn-editor-body)] leading-[var(--pn-line-height)]">
              {(['lineSpacingExample1', 'lineSpacingExample2', 'lineSpacingExample3'] as const).map((key) => (
                <p key={key} style={{ marginBlock: 'var(--pn-para-gap)' }}>{t(`appearance.${key}`)}</p>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Note font and the font for it (#716), one group like Text size
          and Line spacing, so no hairline cuts the font line off from the
          choice it belongs to. */}
      <div>
      {/* Note font - the typeface every note renders in (#615). Each
          button is set in its own font, so the row is its own example.
          Device-local, like the text size. Nothing is written into a note,
          and a font picked in the toolbar still wins. */}
      <div data-setting="appearance.noteFont" className={row}>
        <div className="min-w-0">
          <RowTitle icon={TextAa} hint={<DeviceOnlyTip />}>{t('appearance.noteFontTitle')}</RowTitle>
          <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.noteFontDesc')}</p>
        </div>
        <div role="group" aria-label={t('appearance.noteFontTitle')} className={track}>
          {NOTE_FONTS.map((font) => (
            <button
              key={font}
              type="button"
              onClick={() => setNoteFont(font)}
              aria-pressed={noteFont === font}
              style={{ fontFamily: noteFontStack(font, customFonts) }}
              className={settingsSegClass(noteFont === font)}
            >
              {t(`editor:font.families.${font}`)}
            </button>
          ))}
        </div>
      </div>

      <CustomFontField activeFont={noteFont} customFonts={customFonts} onChange={setCustomFont} />
      </div>

      {/* Nested numbers (#689) - how a numbered list inside a numbered
          list counts. Each button shows its own result, so the labels are
          the numbers themselves, and the example under the row renders a
          real nested list in the editor's own .prose, so it counts with the
          CSS the notes use. Synced: a note counts the same everywhere.
          The row and its example are one group, as above. */}
      <div>
      <div data-setting="appearance.nestedNumbers" className={row}>
        <div className="min-w-0">
          <RowTitle icon={ListNumbers}>{t('appearance.nestedNumbersTitle')}</RowTitle>
          <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.nestedNumbersDesc')}</p>
        </div>
        <div role="group" aria-label={t('appearance.nestedNumbersTitle')} className={track}>
          {NESTED_NUMBERS.map((style) => (
            <button
              key={style}
              type="button"
              onClick={() => {
                onNestedNumbersChange(style);
                if (embedded) setNumbersExampleOpen(true);
              }}
              aria-pressed={nestedNumbers === style}
              className={settingsSegClass(nestedNumbers === style)}
            >
              {t(style === 'flat' ? 'appearance.nestedNumbersFlat' : 'appearance.nestedNumbersOutline')}
            </button>
          ))}
        </div>
      </div>
      <div className="pb-3">
        <button
          type="button"
          onClick={() => setNumbersExampleOpen((v) => !v)}
          aria-expanded={numbersExampleOpen}
          className={`inline-flex items-center gap-1 ${TOUCH_HIT_Y} text-small text-accent`}
        >
          <CaretDown className={`shrink-0 transition-transform ${numbersExampleOpen ? '' : '-rotate-90'}`} aria-hidden="true" />
          {t('appearance.lineSpacingExample')}
        </button>
        {numbersExampleOpen && (
          <div className="prose prose-pn max-w-none mt-2 rounded-md bg-track px-3 py-2 text-[length:var(--pn-editor-body)] [&_ol]:my-0 [&_li]:my-0 [&_p]:my-0">
            <ol>
              <li>
                <p>{t('appearance.nestedNumbersExample1')}</p>
                <ol>
                  <li>
                    <p>{t('appearance.nestedNumbersExample2')}</p>
                    <ol>
                      <li><p>{t('appearance.nestedNumbersExample3')}</p></li>
                      <li><p>{t('appearance.nestedNumbersExample4')}</p></li>
                    </ol>
                  </li>
                  <li><p>{t('appearance.nestedNumbersExample5')}</p></li>
                </ol>
              </li>
              <li><p>{t('appearance.nestedNumbersExample6')}</p></li>
            </ol>
          </div>
        )}
      </div>
      </div>

      {/* Editor width - the cap on the note's reading column. Device-local
          for the text-size reason: a phone never reaches the cap at all.
          The editor's own toggle only shows on a pane wider than the
          default cap, so this row is the way in at every other width. */}
      <div data-setting="appearance.contentWidth" className={`${row} max-sm:hidden`}>
        <div className="min-w-0">
          <RowTitle icon={FrameCorners} hint={<DeviceOnlyTip />}>{t('appearance.contentWidthTitle')}</RowTitle>
          <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.contentWidthDesc')}</p>
        </div>
        <div className={track}>{contentWidthButtons}</div>
      </div>

      {/* Editor - formatted / markdown. This is the default every note
          opens in; the per-note "Show markdown" link in the editor footer
          overrides it for one note only.
          Spec: docs/internal/specs/editor-mode-toggle.md */}
      <div data-setting="appearance.editor" className={row}>
        <div className="min-w-0">
          <RowTitle icon={PencilLine}>{t('notes:settings.editorLabel')}</RowTitle>
          <p className={helpExplain}>{t('appearance.editorDesc')}</p>
        </div>
        <div role="group" aria-label={t('notes:settings.editorLabel')} className={track}>
          {(['formatted', 'markdown'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => onEditorModeChange(mode)}
              aria-pressed={editorMode === mode}
              className={settingsSegClass(editorMode === mode)}
            >
              {mode === 'formatted' ? t('appearance.editorFormatted') : t('appearance.editorMarkdown')}
            </button>
          ))}
        </div>
      </div>

      {/* Invisible characters - the pilcrow, the space dots and the line
          breaks the editor can draw. This is a taste somebody sets once
          and leaves, which is what makes a settings row the right home for
          it and a permanent button over the note text the wrong one. The
          editor keeps the quick toggle beside the word count for the
          person who wants it on for one note.
          Spec: docs/internal/design-decisions.md (the editor corner holds only controls that can hide themselves) */}
      <Switch
        setting="appearance.invisibles"
        icon={<Paragraph className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.invisiblesTitle')}
        description={t('appearance.invisiblesDesc')}
        checked={invisibles}
        onChange={setInvisibles}
        className="gap-x-5 py-3"
      />

      {/* Line numbers, the same switch as the # beside "Show markdown" in
          the note footer (lineNumbers.ts). Device-local. */}
      <Switch
        setting="appearance.lineNumbers"
        icon={<Hash className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.lineNumbersTitle')}
        description={t('appearance.lineNumbersDesc')}
        checked={lineNumbers}
        onChange={setLineNumbersPref}
        className="gap-x-5 py-3"
      />

      {/* Page numbers (#944) - placement, style, and surfaces for Full
          screen, the editor footer, and print/HTML export. Synced like
          lineSpacing and nestedNumbers. */}
      <div>
        <div data-setting="appearance.pageNumbers" className={row}>
          <div className="min-w-0">
            <RowTitle icon={BookOpen}>{t('appearance.pageNumbersTitle')}</RowTitle>
            <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.pageNumbersDesc')}</p>
          </div>
          <div role="group" aria-label={t('appearance.pageNumbersTitle')} className={`${track} max-sm:grid max-sm:grid-cols-2`}>
            {PAGE_NUMBERS_PLACEMENTS.map((pos) => (
              <button
                key={pos}
                type="button"
                onClick={() => onPageNumbersChange({ ...pageNumbers, placement: pos })}
                aria-pressed={pageNumbers.placement === pos}
                className={settingsSegClass(pageNumbers.placement === pos)}
              >
                {t(
                  pos === 'off'
                    ? 'appearance.noteColorsOff'
                    : pos === 'left'
                      ? 'appearance.pageNumbersLeft'
                      : pos === 'center'
                        ? 'appearance.pageNumbersCenter'
                        : 'appearance.pageNumbersRight',
                )}
              </button>
            ))}
          </div>
        </div>

        {pageNumbers.placement !== 'off' && (
          <div className="pb-3 space-y-3">
            <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
              <div className="flex flex-col items-start gap-1.5">
                <span className={SETTINGS_EYEBROW}>{t('appearance.pageNumbersStyle')}</span>
                <div role="group" aria-label={t('appearance.pageNumbersStyle')} className={track}>
                  {PAGE_NUMBERS_FORMATS.map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => onPageNumbersChange({ ...pageNumbers, format: fmt })}
                      aria-pressed={pageNumbers.format === fmt}
                      className={`${settingsSegClass(pageNumbers.format === fmt)} tabular-nums whitespace-nowrap`}
                    >
                      {t(fmt === 'of' ? 'appearance.pageNumbersStyleOf' : 'appearance.pageNumbersStyleNumber')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col items-start gap-1.5">
                <span className={SETTINGS_EYEBROW}>{t('appearance.pageNumbersShowIn')}</span>
                <div className="flex flex-wrap items-center gap-1.5 min-h-9" role="group" aria-label={t('appearance.pageNumbersShowIn')}>
                  {([
                    { key: 'print', label: t('appearance.pageNumbersPrint') },
                    { key: 'fullScreen', label: t('notes:drawing.fullScreen') },
                    { key: 'editor', label: t('appearance.pageNumbersEditor') },
                  ] as const).map(({ key, label }) => {
                    const on = pageNumbers[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={on}
                        onClick={() => onPageNumbersChange({ ...pageNumbers, [key]: !on })}
                        className={`${settingsChipClass(on)} gap-1.5`}
                      >
                        {on && <Check aria-hidden="true" />}
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="rounded-md bg-track px-3 py-2.5" aria-hidden="true">
              <div className="space-y-1.5 mb-2.5">
                <div className="h-1.5 w-2/5 rounded-full bg-divider" />
                <div className="h-1.5 w-full rounded-full bg-divider" />
                <div className="h-1.5 w-4/5 rounded-full bg-divider" />
              </div>
              <div
                className={`flex border-t border-divider pt-1.5 text-small text-pn-muted tabular-nums ${
                  pageNumbers.placement === 'left'
                    ? 'justify-start'
                    : pageNumbers.placement === 'right'
                      ? 'justify-end'
                      : 'justify-center'
                }`}
              >
                {formatPageNumber(1, 4, pageNumbers.format)}
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
  return displayRows;
}
