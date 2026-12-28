import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CaretDown, CaretUp, MinusCircle, PlusCircle } from './icons';
import { isImeComposing } from './imeComposing';
import { TextField } from './ui/fields';
import { RangeSlider } from './ui/RangeSlider';
import { Switch } from './Switch';
import { ROW_TITLE, SETTINGS_GROUP, SETTINGS_HELP, settingsChipClass } from './settingsUI';
import { AMBIGUOUS_CHARS, CHAR_SETS, CUSTOM_CHARS_MAX, PASSWORD_LENGTH, activeIncludeChars, emptiedGroups, idleIncludeChars, passwordOptions, type CharGroup, type PwGen } from './passwordGen';
import { NO_TEXT_ASSIST } from './formFields';

export const ROW_PAD = 'px-2.5 py-1.5';
const STEPPER_BTN = 'w-6 h-6 inline-flex items-center justify-center rounded text-pn-soft hover:text-accent hover:bg-surface-2 disabled:opacity-30 disabled:pointer-events-none transition';

const LENGTH_PRESETS = [12, 16, 20, 32, 64, 128];
const PIN_LENGTH_PRESETS = [4, 6, 8, 10, 12, 16];

const CHAR_PILL_CLS = 'mx-0.5 inline-block whitespace-nowrap rounded border border-divider/80 bg-track px-1.5 py-px font-mono text-meta text-pn tracking-wider';
const AMBIGUOUS_DISPLAY = Array.from(AMBIGUOUS_CHARS).join(' ');
const SAFE_SYMBOLS_DISPLAY = Array.from(CHAR_SETS.symbols).join(' ');
const SYMBOL_TOKEN = '__PN_SYMBOLS__';
const GROUP_CHIPS: Record<CharGroup, string> = { uppercase: 'A-Z', lowercase: 'a-z', numbers: '0-9', symbols: '' };
const WARN_HELP = 'text-meta text-warning';

function Preset({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`${settingsChipClass(active)} w-full justify-center !h-6 !px-1 !text-meta tabular-nums`}
    >
      {children}
    </button>
  );
}

/**
 * A slider with a typed twin and quick-jump preset chips. The numeric field
 * keeps its own text while edited, so a value that passes through an
 * out-of-range number (typing 12 starts at 1) survives the first keystroke;
 * blur snaps what is left to the nearest bound.
 */
export function CountSlider({ id, label, value, min, max, presets, decreaseLabel, increaseLabel, onChange }: {
  id?: string;
  label: string;
  value: number;
  min: number;
  max: number;
  presets: readonly number[];
  decreaseLabel: string;
  increaseLabel: string;
  onChange: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const parsedDraft = draft !== null ? Number.parseInt(draft, 10) : Number.NaN;
  const effective = Number.isFinite(parsedDraft) ? parsedDraft : value;
  const commitDraft = () => {
    if (draft === null) return;
    onChange(Number.isFinite(parsedDraft) ? clamp(parsedDraft) : value);
    setDraft(null);
  };
  const step = (delta: number) => {
    setDraft(null);
    const next = clamp(effective + delta);
    if (next !== value) onChange(next);
  };
  return (
    <div className={`${ROW_PAD} space-y-1.5`}>
      <div className="flex items-center gap-2.5">
        <label htmlFor={id} className={`${ROW_TITLE} shrink-0`}>{label}</label>
        <RangeSlider
          min={min}
          max={max}
          value={value}
          onChange={(e) => {
            setDraft(null);
            onChange(Number(e.target.value));
          }}
          aria-label={label}
          className="flex-1 min-w-0"
        />
        <div className="flex items-stretch shrink-0 min-h-7 rounded-md bg-track border border-divider focus-within:border-accent overflow-hidden">
          <TextField
            id={id}
            size="sm"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            role="spinbutton"
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={value}
            value={draft ?? value}
            onChange={(e) => {
              setDraft(e.target.value);
              const n = Number.parseInt(e.target.value, 10);
              if (n >= min && n <= max) onChange(n);
            }}
            onBlur={commitDraft}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (e.key === 'Enter') {
                commitDraft();
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                step(1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                step(-1);
              }
            }}
            aria-label={label}
            className="w-10 !border-0 !rounded-none !bg-transparent !text-small text-center tabular-nums !px-1 !py-0"
          />
          <div className="flex flex-col border-s border-divider shrink-0 w-5">
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => step(1)}
              disabled={effective >= max}
              aria-label={increaseLabel}
              className="flex-1 flex items-center justify-center text-pn-soft hover:text-accent hover:bg-surface-2 disabled:opacity-30 disabled:pointer-events-none transition"
            >
              <CaretUp size={9} weight="fill" aria-hidden="true" />
            </button>
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => step(-1)}
              disabled={effective <= min}
              aria-label={decreaseLabel}
              className="flex-1 flex items-center justify-center border-t border-divider/60 text-pn-soft hover:text-accent hover:bg-surface-2 disabled:opacity-30 disabled:pointer-events-none transition"
            >
              <CaretDown size={9} weight="fill" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
      <div className="grid grid-flow-col auto-cols-fr gap-1.5">
        {presets.map((n) => (
          <Preset
            key={n}
            active={value === n}
            onClick={() => {
              setDraft(null);
              onChange(n);
            }}
          >
            {n}
          </Preset>
        ))}
      </div>
    </div>
  );
}

/** Minus, the count, plus. The buttons stop at the bounds. */
export function Stepper({ value, max, onChange, decreaseLabel, increaseLabel }: {
  value: number;
  max: number;
  onChange: (v: number) => void;
  decreaseLabel: string;
  increaseLabel: string;
}) {
  return (
    <div className="flex items-center justify-between rounded-md border border-divider bg-track px-1 py-0.5">
      <button type="button" onClick={() => onChange(value - 1)} disabled={value <= 0} aria-label={decreaseLabel} className={STEPPER_BTN}>
        <MinusCircle />
      </button>
      <span className="text-body font-medium tabular-nums text-pn" aria-live="polite">{value}</span>
      <button type="button" onClick={() => onChange(value + 1)} disabled={value >= max} aria-label={increaseLabel} className={STEPPER_BTN}>
        <PlusCircle />
      </button>
    </div>
  );
}

function CharPill({ children }: { children: string }) {
  return (
    <code
      dir="ltr"
      className={CHAR_PILL_CLS}
      /* rtl-ok: literal ASCII characters */
    >
      {children}
    </code>
  );
}

function BaseSymbolsHint({ text }: { text: string }) {
  const idx = text.indexOf(SYMBOL_TOKEN);
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <CharPill>{SAFE_SYMBOLS_DISPLAY}</CharPill>
      {text.slice(idx + SYMBOL_TOKEN.length)}
    </>
  );
}

export function PasswordTabControls({
  active,
  gen,
  isPin,
  advOpen,
  onToggleAdv,
  onLengthChange,
  onToggleGroup,
  onTogglePinMode,
  onUpdate,
}: {
  active: boolean;
  gen: PwGen;
  isPin: boolean;
  advOpen: boolean;
  onToggleAdv: () => void;
  onLengthChange: (length: number) => void;
  onToggleGroup: (key: 'lowercase' | 'uppercase' | 'numbers' | 'symbols') => void;
  onTogglePinMode: () => void;
  onUpdate: (patch: Partial<PwGen>) => void;
}) {
  const { t } = useTranslation('auth');
  const cleanExclude = gen.excludeChars.replace(/\s+/g, '');
  const activeInclude = isPin ? '' : activeIncludeChars(passwordOptions(gen));
  const hasCustomAdvanced = !isPin && (!gen.avoidAmbiguous || cleanExclude.length > 0 || activeInclude.length > 0);
  const advSummaryParts: string[] = [];
  if (isPin) {
    advSummaryParts.push(t('loginForm.pinFullSetSummary'));
  } else {
    if (gen.avoidAmbiguous) advSummaryParts.push(t('loginForm.noAmbiguousSummary'));
    if (cleanExclude) advSummaryParts.push(`-${cleanExclude}`);
    if (activeInclude) advSummaryParts.push(`+${activeInclude}`);
  }
  const advSummary = advSummaryParts.join(' · ') || t('loginForm.noFiltersSummary');
  const groupName = (g: CharGroup) => (g === 'symbols' ? t('loginForm.symbolsLabel') : GROUP_CHIPS[g]);
  const emptied = emptiedGroups(passwordOptions(gen));
  const idle = idleIncludeChars(passwordOptions(gen));

  return (
    <div className={`${SETTINGS_GROUP} bg-surface-2`}>
      <CountSlider
        id={active ? 'pn-pw-len' : undefined}
        label={t('loginForm.lengthLabel')}
        value={gen.length}
        min={PASSWORD_LENGTH.min}
        max={PASSWORD_LENGTH.max}
        presets={isPin ? PIN_LENGTH_PRESETS : LENGTH_PRESETS}
        decreaseLabel={t('loginForm.decrease')}
        increaseLabel={t('loginForm.increase')}
        onChange={onLengthChange}
      />

      <div className={`${ROW_PAD} space-y-1.5`}>
        <div className="flex items-center justify-between gap-2">
          <p className={ROW_TITLE}>{t('loginForm.charactersLabel')}</p>
          <button
            type="button"
            aria-pressed={isPin}
            onClick={onTogglePinMode}
            className={`${settingsChipClass(isPin)} !h-5 !px-2 !text-meta`}
          >
            {isPin ? t('loginForm.pinModeBack') : t('loginForm.pinPreset')}
          </button>
        </div>
        <div role="group" aria-label={t('loginForm.charactersLabel')} className="grid grid-cols-[1fr_1fr_1fr_minmax(max-content,1fr)] gap-1.5">
          <button
            type="button"
            aria-pressed={gen.uppercase}
            onClick={() => onToggleGroup('uppercase')}
            className={`${settingsChipClass(gen.uppercase)} w-full justify-center font-mono !px-1`}
          >
            A-Z
          </button>
          <button
            type="button"
            aria-pressed={gen.lowercase}
            onClick={() => onToggleGroup('lowercase')}
            className={`${settingsChipClass(gen.lowercase)} w-full justify-center font-mono !px-1`}
          >
            a-z
          </button>
          <button
            type="button"
            aria-pressed={gen.numbers}
            onClick={() => onToggleGroup('numbers')}
            className={`${settingsChipClass(gen.numbers)} w-full justify-center font-mono !px-1`}
          >
            0-9
          </button>
          <button
            type="button"
            aria-pressed={gen.symbols}
            onClick={() => onToggleGroup('symbols')}
            className={`${settingsChipClass(gen.symbols)} w-full justify-center !px-2 whitespace-nowrap`}
          >
            {t('loginForm.symbolsLabel')}
          </button>
        </div>
        {emptied.length > 0 && (
          <p role="status" className={WARN_HELP}>{t('loginForm.groupEmptied', { groups: emptied.map(groupName).join(', ') })}</p>
        )}
      </div>

      <div>
        <button
          type="button"
          aria-expanded={advOpen}
          onClick={onToggleAdv}
          className={`${ROW_PAD} w-full flex items-center justify-between gap-2 text-start hover:bg-track/60 transition`}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <CaretDown
              size={12}
              aria-hidden="true"
              className={`shrink-0 text-pn-soft transition-transform${advOpen ? ' rotate-180' : ''}`}
            />
            <span className={ROW_TITLE}>{t('loginForm.advancedLabel')}</span>
            {hasCustomAdvanced && (
              <span className="shrink-0 rounded bg-accent/15 px-1.5 py-px text-meta font-medium text-accent">
                {t('shell:repeat.custom')}
              </span>
            )}
          </span>
          <span className={`${SETTINGS_HELP} truncate max-w-[52%] text-end`}>
            <span dir="ltr">{advSummary}</span>
          </span>
        </button>

        {advOpen && (
          <div className={`${ROW_PAD} border-t border-divider bg-track/40 space-y-2`}>
            {isPin && (
              <p className={SETTINGS_HELP}>{t('loginForm.advancedPausedPin')}</p>
            )}
            <div className={isPin ? 'space-y-2 opacity-50' : 'space-y-2'}>
              <TextField
                id={active ? 'pn-pw-include' : undefined}
                size="sm"
                type="text"
                dir="ltr"
                disabled={isPin}
                autoComplete="off"
                {...NO_TEXT_ASSIST}
                maxLength={CUSTOM_CHARS_MAX}
                label={t('loginForm.includeCharsLabel')}
                hint={(
                  <>
                    <BaseSymbolsHint text={t('loginForm.baseSymbolsHint', { symbols: SYMBOL_TOKEN })} />
                    {idle.chars && (
                      <span role="status" className="block mt-0.5 text-warning">
                        {t('loginForm.includeIdle', { groups: idle.groups.map(groupName).join(', '), chars: idle.chars })}
                      </span>
                    )}
                  </>
                )}
                value={gen.includeChars}
                onChange={(e) => onUpdate({ includeChars: e.target.value.slice(0, CUSTOM_CHARS_MAX) })}
                placeholder={t('loginForm.includeCharsPlaceholder')}
                className="font-mono tracking-wider"
              />

              <TextField
                id={active ? 'pn-pw-exclude' : undefined}
                size="sm"
                type="text"
                dir="ltr"
                disabled={isPin}
                autoComplete="off"
                {...NO_TEXT_ASSIST}
                maxLength={CUSTOM_CHARS_MAX}
                label={t('loginForm.excludeCharsLabel')}
                value={gen.excludeChars}
                onChange={(e) => onUpdate({ excludeChars: e.target.value.slice(0, CUSTOM_CHARS_MAX) })}
                placeholder={t('loginForm.excludeCharsPlaceholder')}
                className="font-mono tracking-wider"
              />

              <Switch
                className="py-0.5"
                labelClassName="text-small font-medium text-pn"
                disabled={isPin}
                label={(
                  <span className="inline-flex flex-wrap items-center gap-1">
                    <span>{t('loginForm.avoidAmbiguousLabel')}</span>
                    <CharPill>{AMBIGUOUS_DISPLAY}</CharPill>
                  </span>
                )}
                checked={gen.avoidAmbiguous}
                onChange={(avoidAmbiguous) => onUpdate({ avoidAmbiguous })}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
