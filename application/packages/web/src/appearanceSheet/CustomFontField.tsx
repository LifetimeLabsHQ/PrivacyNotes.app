import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NOTE_FONTS, noteFontStack, type CustomFonts, type NoteFont } from '../theme';
import { BUNDLED_FONT_NAMES } from '../noteFont';
import { fontInstalled } from '../localFonts';
import { FontNameList } from '../FontNamePicker';
import { CaretDown } from '../icons';
import { SETTINGS_HELP, SETTINGS_SELECT } from '../settingsUI';
import { Popover } from '../ui';

/**
 * One device-font slot (`Sans`, `Serif`, or `Mono`) under Note font.
 * Shows the active face name (or bundled default: Inter / Literata / JetBrains Mono)
 * set in its own typeface and opens the shared searchable `FontNameList` popover.
 */
function FontSlotPicker({
  font,
  active,
  name,
  onChange,
}: {
  font: NoteFont;
  active: boolean;
  name: string;
  onChange: (name: string) => void;
}) {
  const { t } = useTranslation(['settings', 'editor']);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const fontLabel = t(`editor:font.families.${font}`);
  const displayName = name || BUNDLED_FONT_NAMES[font];
  const stack = name ? noteFontStack(font, { [font]: name }) : `var(--font-${font})`;

  function close() {
    setOpen(false);
    anchor.current?.focus({ preventScroll: true });
  }

  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 mb-1">
        <span className="text-small text-pn-muted">{fontLabel}</span>
        {active && <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" aria-hidden="true" />}
      </div>
      <button
        ref={anchor}
        type="button"
        aria-label={t('appearance.noteFontCustomLabel', { font: fontLabel })}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={open ? close : () => setOpen(true)}
        className={`${SETTINGS_SELECT} inline-flex w-full items-center justify-between gap-1.5 text-start`}
      >
        <span className="min-w-0 truncate" style={{ fontFamily: stack }}>
          {displayName}
        </span>
        <CaretDown className="shrink-0 text-pn-muted" aria-hidden="true" />
      </button>
      <Popover open={open} anchorRef={anchor} onClose={close} align="start" className="w-72">
        <FontNameList
          font={font}
          value={name}
          onSelect={(next) => {
            onChange(next);
            close();
          }}
          showHelp
        />
      </Popover>
    </div>
  );
}

/**
 * All three font-family slots (`Sans`, `Serif`, `Mono`) editable in place under
 * `Note font` so a user can customize Serif or Mono without changing their
 * global default.
 */
export function CustomFontField({
  activeFont,
  customFonts,
  onChange,
}: {
  activeFont: NoteFont;
  customFonts: CustomFonts;
  onChange: (font: NoteFont, name: string) => void;
}) {
  const { t } = useTranslation(['settings', 'editor']);
  const missingFont = NOTE_FONTS.find((f) => {
    const n = customFonts[f];
    return !!n && !fontInstalled(n);
  });

  return (
    <div className="pb-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {NOTE_FONTS.map((font) => (
          <FontSlotPicker
            key={font}
            font={font}
            active={font === activeFont}
            name={customFonts[font] ?? ''}
            onChange={(name) => onChange(font, name)}
          />
        ))}
      </div>
      <p className={`${SETTINGS_HELP} mt-2`} aria-live="polite">
        {missingFont
          ? t('appearance.noteFontCustomMissing', { font: t(`editor:font.families.${missingFont}`) })
          : t('appearance.noteFontCustomHint')}
      </p>
    </div>
  );
}
