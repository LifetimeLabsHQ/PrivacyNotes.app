import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpChip } from './HelpChip';
import { cleanFontName, NOTE_FONTS, noteFontStack, useTheme, type NoteFont } from './theme';
import { BUNDLED_FONT_NAMES, type NoteFontOverride } from './noteFont';
import { allLocalFonts, canListAllFonts, installedCandidates } from './localFonts';
import { ArrowCounterClockwise, Check, ListMagnifyingGlass } from './icons';
import { ListSearchInput } from './ListSearchInput';
import { textMatcher } from './textMatch';
import { SETTINGS_HELP } from './settingsUI';
import { Button, SETTINGS_TRACK, settingsSegClass } from './ui';

/**
 * Searchable listbox of fonts installed on this device for one font family
 * (`sans` | `serif` | `mono`). Shared by Settings > Editor (`CustomFontField`),
 * the editor toolbar Font popover (`FontPanel`), and Note Options (`NoteOptionsMenu`).
 * Spec: theme.ts (custom note fonts), noteFont.ts
 */
export function FontNameList({
  font,
  value,
  onSelect,
  defaultFaceName,
  defaultFamily,
  showHelp = false,
  autoFocus = true,
  maxListClass = 'max-h-48',
  onEscape,
}: {
  font: NoteFont;
  /** Currently picked font name, or '' for the family's default. */
  value: string;
  onSelect: (name: string) => void;
  /** Name of the face used when `value === ''` (defaults to Inter / Literata / JetBrains Mono). */
  defaultFaceName?: string;
  /** CSS font-family preview for the '' option. Defaults to the bundled stack. */
  defaultFamily?: string;
  /** Show the device-font explanation and help link (used in Settings). */
  showHelp?: boolean;
  autoFocus?: boolean;
  maxListClass?: string;
  onEscape?: () => void;
}) {
  const { t } = useTranslation(['settings', 'editor']);
  const [query, setQuery] = useState('');
  const [all, setAll] = useState<string[] | null>(null);
  const [asking, setAsking] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const fontLabel = t(`editor:font.families.${font}`);
  const fonts = useMemo(() => all ?? installedCandidates(font), [all, font]);
  const shown = useMemo(() => {
    const match = textMatcher(query.trim());
    return query.trim() ? fonts.filter((f) => match(f)) : fonts;
  }, [fonts, query]);

  const typed = cleanFontName(query);
  const offerTyped = typed !== '' && !fonts.some((f) => f.toLowerCase() === typed.toLowerCase());
  const resolvedDefaultFace = defaultFaceName ?? BUNDLED_FONT_NAMES[font];
  const resolvedDefaultFamily = defaultFamily ?? `var(--font-${font})`;
  // Avoid listing the default face twice when it is also installed locally
  // (e.g. JetBrains Mono or Inter appearing both as the Default row and below).
  const listed = query.trim()
    ? shown
    : shown.filter((f) => f.toLowerCase() !== resolvedDefaultFace.toLowerCase());

  useEffect(() => {
    if (autoFocus) searchRef.current?.focus();
  }, [autoFocus]);

  const pick = (next: string) => {
    setQuery('');
    onSelect(next);
  };

  const option = (optValue: string, label: ReactNode, family: string) => (
    <button
      key={optValue || 'default'}
      type="button"
      role="option"
      aria-selected={optValue === value}
      onClick={() => pick(optValue)}
      className={`w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-start text-body ${
        optValue === value ? 'bg-accent/10 text-accent-strong' : 'text-pn [@media(hover:hover)]:hover:bg-pn/5 active:bg-pn/5'
      }`}
    >
      <span className="min-w-0 flex-1 truncate" style={{ fontFamily: family }}>{label}</span>
      {optValue === value && <Check className="shrink-0" aria-hidden="true" />}
    </button>
  );

  const showAllBtn = canListAllFonts() && all === null;

  return (
    <div>
      <ListSearchInput
        value={query}
        onChange={setQuery}
        inputRef={searchRef}
        placeholder={t('appearance.noteFontCustomSearch')}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && onEscape) {
            e.preventDefault();
            e.stopPropagation();
            onEscape();
            return;
          }
          // The field reports its text after a short pause, so Enter reads
          // the text itself: a fast Enter must not see an empty search.
          const now = cleanFontName(e.currentTarget.value);
          if (e.key !== 'Enter' || !now) return;
          e.preventDefault();
          const match = textMatcher(now);
          pick(fonts.find((f) => f.toLowerCase() === now.toLowerCase()) ?? fonts.find((f) => match(f)) ?? now);
        }}
      />
      <div role="listbox" aria-label={t('appearance.noteFontCustomLabel', { font: fontLabel })} className={`mt-1 ${maxListClass} overflow-y-auto overscroll-contain`}>
        {!query.trim() && option(
          '',
          <span className="inline-flex items-baseline gap-1.5 min-w-0 max-w-full">
            <span className="truncate">{resolvedDefaultFace}</span>
            <span className="text-small text-pn-muted shrink-0 font-sans">({t('appearance.contentWidthDefault')})</span>
          </span>,
          resolvedDefaultFamily,
        )}
        {listed.map((f) => option(f, f, noteFontStack(font, { [font]: f })))}
        {offerTyped && option(typed, t('appearance.noteFontCustomUse', { font: typed }), noteFontStack(font, { [font]: typed }))}
      </div>
      {(showHelp || showAllBtn) && (
        <div className="mt-2 border-t border-divider px-2 pt-2">
          {showHelp && <p className={SETTINGS_HELP}>{t('appearance.noteFontCustomListHint')}</p>}
          {showAllBtn && (
            <Button
              icon={<ListMagnifyingGlass aria-hidden="true" />}
              disabled={asking}
              onClick={() => {
                setAsking(true);
                void allLocalFonts().then((list) => {
                  setAsking(false);
                  if (list.length) setAll(list);
                });
              }}
              className={`${showHelp ? 'mt-2' : ''} w-full justify-center`}
            >
              {t('appearance.noteFontCustomShowAll')}
            </Button>
          )}
          {showHelp && <HelpChip surface="noteFont" className="mt-2 mb-1" />}
        </div>
      )}
    </div>
  );
}

/**
 * Shared per-note font picker (`Sans | Serif | Mono` + searchable device-font
 * list + "Use default" reset) used by both the editor toolbar's `Note font`
 * sub-view (`FontPanel`) and the note "..." menu (`NoteOptionsMenu`).
 */
export function NoteFontPicker({
  noteFont,
  onSetNoteFont,
  autoFocus = false,
  onEscape,
}: {
  noteFont?: NoteFontOverride;
  onSetNoteFont: (font: NoteFontOverride | null) => void;
  autoFocus?: boolean;
  onEscape?: () => void;
}) {
  const { t } = useTranslation(['shell', 'editor', 'settings']);
  const { noteFont: globalNoteFont, customFonts } = useTheme();
  const effectiveFamily: NoteFont = noteFont?.family ?? globalNoteFont;
  const familyDefaultFace = customFonts[effectiveFamily] || BUNDLED_FONT_NAMES[effectiveFamily];
  const familyDefaultStack = customFonts[effectiveFamily]
    ? noteFontStack(effectiveFamily, customFonts)
    : `var(--font-${effectiveFamily})`;

  return (
    <div className="space-y-2">
      <div role="group" aria-label={t('editor:toolbar.font')} className={`${SETTINGS_TRACK} w-full ring-1 ring-divider/60`}>
        {NOTE_FONTS.map((font) => {
          const selected = effectiveFamily === font;
          const custom = customFonts[font];
          return (
            <button
              key={font}
              type="button"
              aria-pressed={selected}
              onClick={() => onSetNoteFont({ family: font })}
              className={`${settingsSegClass(selected, true)} !px-2 truncate`}
              style={{ fontFamily: custom ? noteFontStack(font, customFonts) : `var(--font-${font})` }}
            >
              {t(`editor:font.families.${font}`)}
            </button>
          );
        })}
      </div>
      <FontNameList
        font={effectiveFamily}
        value={noteFont?.name ?? ''}
        defaultFaceName={familyDefaultFace}
        defaultFamily={familyDefaultStack}
        autoFocus={autoFocus}
        maxListClass="max-h-44"
        onEscape={onEscape}
        onSelect={(name) => onSetNoteFont(name ? { family: effectiveFamily, name } : { family: effectiveFamily })}
      />
      {noteFont && (
        <div className="pt-1 border-t border-divider">
          <button
            type="button"
            onClick={() => onSetNoteFont(null)}
            className="flex w-full items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-compact font-medium text-pn-soft [@media(hover:hover)]:hover:bg-pn/5 [@media(hover:hover)]:hover:text-pn active:bg-pn/5 transition"
          >
            <ArrowCounterClockwise aria-hidden="true" />
            <span>{t('noteOptionsMenu.colorUseDefault')}</span>
          </button>
        </div>
      )}
    </div>
  );
}
