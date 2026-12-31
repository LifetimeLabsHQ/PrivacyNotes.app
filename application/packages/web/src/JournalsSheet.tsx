import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { activeLocale } from './languages';
import {
  DATE_TITLE_TYPES,
  dateTimeTitle,
  distinctJournalFormats,
  JOURNAL_SUFFIX_MAX,
  journalTitle,
  type DateTitleType,
  type JournalTitleFormat,
} from './notesViewUtils';
import { formatPattern, PATTERN_TOKENS, useDateFormatKey, type PatternResult } from './intlFormat';
import { NO_TEXT_ASSIST } from './formFields';
import { RowTitle, SETTINGS_HELP, SETTINGS_ROW, settingsChipClass, ToggleChip } from './settingsUI';
import { NEW_GLYPHS, Notebook } from './icons';
import { Select, TextField } from './ui';

export type JournalTitlesProps = {
  /** Date shape new entries are titled with, and its setter. */
  format: JournalTitleFormat;
  onFormatChange: (format: JournalTitleFormat) => void;
  /** Optional text appended after the date, and its setter. */
  suffix: string;
  onSuffixChange: (suffix: string) => void;
  /** A custom title pattern; a non-empty one is the active choice. */
  pattern: string;
  onPatternChange: (pattern: string) => void;
  /** The item types a new one of takes the date title (#1262), and its setter. */
  types: DateTitleType[];
  onTypesChange: (types: DateTitleType[]) => void;
};

/** Each "Use for" chip: its type's word and its New menu glyph. */
const TYPE_CHIPS: Record<DateTitleType, { label: string; Glyph: (typeof NEW_GLYPHS)[keyof typeof NEW_GLYPHS] }> = {
  journal: { label: 'notes:newMenu.journal', Glyph: NEW_GLYPHS.journal },
  note: { label: 'notes:newMenu.note', Glyph: NEW_GLYPHS.note },
  task: { label: 'editor:toolbar.taskList', Glyph: NEW_GLYPHS.task },
  drawing: { label: 'notes:newMenu.drawing', Glyph: NEW_GLYPHS.drawing },
  doodle: { label: 'editor:doodle.title', Glyph: NEW_GLYPHS.doodle },
  canvas: { label: 'notes:newMenu.canvas', Glyph: NEW_GLYPHS.mindmap },
};

/**
 * The digits and order follow the Date format, so this only picks a shape.
 * Only new entries are affected: existing titles may be edited by hand, and
 * the calendar date lives in `trackers.journalDate`, never in the title.
 * GitHub #200.
 */
/** The select's value for the custom pattern, which no preset uses. */
const CUSTOM = 'custom';

export function JournalTitles({ format, onFormatChange, suffix, onSuffixChange, pattern, onPatternChange, types, onTypesChange }: JournalTitlesProps) {
  const { t } = useTranslation('settings');
  // The time in the second preview follows a Clock change at once.
  useDateFormatKey();
  const locale = activeLocale();
  const today = new Date();
  const patternActive = pattern.trim() !== '';
  const [customOpen, setCustomOpen] = useState(patternActive);
  const fieldRef = useRef<HTMLInputElement>(null);
  const result: PatternResult | null = pattern.trim() ? formatPattern(today, pattern, locale) : null;


  function pickPreset(f: JournalTitleFormat) {
    onFormatChange(f);
    if (pattern) onPatternChange('');
    setCustomOpen(false);
  }

  /** Put a token at the caret, keeping the pattern inside its cap. */
  function insertToken(token: string) {
    const field = fieldRef.current;
    const start = field?.selectionStart ?? pattern.length;
    const end = field?.selectionEnd ?? pattern.length;
    const next = pattern.slice(0, start) + token + pattern.slice(end);
    if (next.length > JOURNAL_SUFFIX_MAX) return;
    onPatternChange(next);
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  function errorText(r: PatternResult): string {
    if ('text' in r) return '';
    if (r.error === 'letter') return t('journals.customPatternErrorLetter', { letter: r.letter });
    if (r.error === 'bracket') return t('journals.customPatternErrorBracket');
    return t('journals.customPatternErrorEmpty');
  }

  return (
    <>
      <div data-setting="journals.titles" className={SETTINGS_ROW}>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <RowTitle icon={Notebook}>{t('journals.titlesTitle')}</RowTitle>
          <p className={`${SETTINGS_HELP} mt-0.5`}>{t('journals.titlesPreview', { title: journalTitle(today, format, suffix, locale, pattern) })}</p>
          <p className={SETTINGS_HELP}>{t('journals.titlesPreviewTimed', { title: dateTimeTitle(today, format, suffix, locale, pattern) })}</p>
          <p className={SETTINGS_HELP}>{t('journals.titlesDesc')}</p>
        </div>
        {/* Each option is today's date in that shape, so the shapes need no
            names; the line under the title adds the words after it. */}
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        <Select
          size="sm"
          className="min-w-0 max-w-full truncate"
          value={customOpen ? CUSTOM : format}
          onChange={(e) => (e.target.value === CUSTOM ? setCustomOpen(true) : pickPreset(e.target.value as JournalTitleFormat))}
          aria-label={t('journals.titlesTitle')}
        >
          {distinctJournalFormats(today, format, locale).map((f) => (
            <option key={f} value={f}>{journalTitle(today, f, '', locale)}</option>
          ))}
          <option value={CUSTOM}>{t('journals.customPattern')}</option>
        </Select>
        {!patternActive && (
          <TextField
            size="sm"
            data-setting="journals.suffix"
            type="text"
            value={suffix}
            maxLength={JOURNAL_SUFFIX_MAX}
            onChange={(e) => onSuffixChange(e.target.value)}
            placeholder={t('journals.suffixPlaceholder')}
            aria-label={t('journals.suffixTitle')}
            className="w-44"
          />
        )}
        </div>
        {/* Full width, so the row wraps it under the title and the select. */}
        <div role="group" aria-label={t('journals.useFor')} className="w-full">
          <p className={`${SETTINGS_HELP} mb-1.5`}>{t('journals.useFor')}</p>
          <div className="flex flex-wrap gap-1.5">
            {DATE_TITLE_TYPES.map((type) => {
              const { label, Glyph } = TYPE_CHIPS[type];
              const on = types.includes(type);
              return (
                <ToggleChip
                  key={type}
                  check={false}
                  on={on}
                  label={t(label)}
                  icon={<Glyph />}
                  onToggle={() => onTypesChange(on ? types.filter((x) => x !== type) : [...types, type])}
                />
              );
            })}
          </div>
        </div>
      </div>
      {customOpen && (
          <div className="pb-3">
            <p className={`${SETTINGS_HELP} mb-2`}>{t('journals.customPatternHelp')}</p>
            <TextField
              ref={fieldRef}
              size="sm"
              type="text"
              dir="ltr"
              autoComplete="off"
              {...NO_TEXT_ASSIST}
              value={pattern}
              maxLength={JOURNAL_SUFFIX_MAX}
              onChange={(e) => onPatternChange(e.target.value)}
              placeholder={t('journals.customPatternPlaceholder')}
              aria-label={t('journals.customPattern')}
              className="w-full font-mono"
            />
            {result &&
              ('text' in result ? (
                <p className="mt-1.5 text-compact text-pn-soft [overflow-wrap:anywhere]">{t('journals.customPatternPreview', { title: result.text })}</p>
              ) : (
                <p role="alert" className="mt-1.5 text-compact text-danger">{errorText(result)}</p>
              ))}
            <p className={`${SETTINGS_HELP} mt-3 mb-1.5`}>{t('journals.customPatternTokens')}</p>
            <div className="flex flex-wrap gap-1.5">
              {PATTERN_TOKENS.map((token) => {
                const value = formatPattern(today, token, locale);
                return (
                  <button
                    key={token}
                    type="button"
                    onClick={() => insertToken(token)}
                    className={`${settingsChipClass(false)} inline-flex items-baseline gap-1.5 !px-2 !py-1 !text-small`}
                  >
                    <code dir="ltr" className="font-mono text-pn">{token}</code>
                    <span className="text-pn-muted">{'text' in value ? value.text : ''}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

    </>
  );
}
