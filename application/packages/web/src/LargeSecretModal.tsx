import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useCopyToClipboard } from './clipboard';
import { ArrowCounterClockwise, ArrowLeft, ArrowRight, TextAa } from './icons';
import { intlLocale } from './languages';
import { PasswordText, passwordCharClass, passwordCharColor } from './PasswordText';
import { useSecretOnScreen } from './privacyScreen';
import { Button, ButtonRow, Callout, IconButton, Modal, ProgressBar, Select, SettingsSegmented } from './ui';
import { useIsSmallScreen, useIsTouchDevice } from './useIsMobile';

const PHRASE_SEPARATORS = [' ', '\u3000', '-', '_', '.'] as const;
type PhraseSeparator = (typeof PHRASE_SEPARATORS)[number];

export interface ParsedSecretPhrase {
  words: string[];
  separator: PhraseSeparator;
}

export type LargeSecretCharView = 'groups' | 'rows' | 'step' | 'grid';
type LargeSecretMode = 'words' | LargeSecretCharView;

export const LARGE_SECRET_VIEW_KEY = 'privacynotes.largeSecretView';
const CHAR_VIEWS: readonly LargeSecretCharView[] = ['groups', 'rows', 'step', 'grid'];
const GROUP_SIZE = 4;
const ROW_GROUPS = 4;
const TAPE_ROW_SIZE = 10;
const TAPE_HALF = 5;

export function readLargeSecretView(): LargeSecretCharView {
  try {
    const raw = window.localStorage.getItem(LARGE_SECRET_VIEW_KEY);
    if (raw && (CHAR_VIEWS as readonly string[]).includes(raw)) return raw as LargeSecretCharView;
  } catch {
    /* ignore storage errors */
  }
  return 'groups';
}

export function writeLargeSecretView(view: LargeSecretCharView): void {
  try {
    window.localStorage.setItem(LARGE_SECRET_VIEW_KEY, view);
  } catch {
    /* ignore storage errors */
  }
}

const LETTER_RE = /\p{L}/u;
const CJK_OR_THAI_RE = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|\p{Script=Thai}/u;
const WORD_SHAPE_PLAIN = /^[^\p{L}]*[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*[^\p{L}]*$/u;
const WORD_SHAPE_HYPHEN = /^[^\p{L}]*[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*[^\p{L}]*$/u;
const SIMPLE_FILLER = /^(?:\p{Nd}+|\p{L})$/u;
const MAX_WORD_CHARS = 28;

function isPhraseWord(part: string, allowHyphen: boolean): boolean {
  const chars = Array.from(part);
  if (chars.length === 0 || chars.length > MAX_WORD_CHARS) return false;
  const shape = allowHyphen ? WORD_SHAPE_HYPHEN : WORD_SHAPE_PLAIN;
  if (!shape.test(part)) return false;
  let letters = 0;
  for (const ch of chars) {
    if (LETTER_RE.test(ch)) letters++;
  }
  const minLetters = CJK_OR_THAI_RE.test(part) ? 1 : 2;
  return letters >= minLetters && letters * 2 >= chars.length;
}

/**
 * Detect a recovery phrase or multi-word passphrase so Large Type can show
 * numbered words instead of character boxes. Invariant: whenever non-null,
 * `words.join(separator) === value`, so no leading/trailing space, double
 * separator or newline is ever hidden.
 */
export function parseSecretPhrase(value: string): ParsedSecretPhrase | null {
  if (!value || value !== value.trim() || /[\r\n\t]/.test(value)) return null;
  for (const separator of PHRASE_SEPARATORS) {
    if (!value.includes(separator)) continue;
    const parts = value.split(separator);
    const isSpace = separator === ' ' || separator === '\u3000';
    const minWords = isSpace ? 2 : 3;
    if (parts.length < minWords) continue;
    if (parts.some((p) => p.length === 0 || /\s/.test(p) || Array.from(p).length > MAX_WORD_CHARS)) continue;

    let wordCount = 0;
    let validExtras = true;
    for (const part of parts) {
      if (isPhraseWord(part, isSpace)) {
        wordCount++;
      } else if (!isSpace && !SIMPLE_FILLER.test(part)) {
        validExtras = false;
        break;
      }
    }
    if (!validExtras) continue;
    const needed = parts.length === 2 ? 2 : Math.ceil(parts.length * 0.6);
    if (wordCount >= needed) return { words: parts, separator };
  }
  return null;
}

interface CharChunk {
  start: number;
  end: number;
  chars: string[];
}

function buildChunks(chars: string[], size: number): CharChunk[] {
  const out: CharChunk[] = [];
  for (let i = 0; i < chars.length; i += size) {
    const slice = chars.slice(i, i + size);
    out.push({ start: i + 1, end: i + slice.length, chars: slice });
  }
  return out;
}

function paintChar(ch: string) {
  const isSpace = ch === ' ';
  const cls = passwordCharClass(ch);
  return (
    <span className={isSpace ? '' : passwordCharColor(cls)}>
      {isSpace ? '\u00A0' : ch}
    </span>
  );
}

/** Interactive secret-display tile/row: keeps secret text selectable while
 *  supporting click and Enter/Space to track typing progress. */
function SecretStepTile({
  state,
  onActivate,
  className,
  colAlt,
  rowBand,
  children,
}: {
  state: 'done' | 'active' | 'upcoming';
  onActivate: () => void;
  className: string;
  colAlt?: '0' | '1';
  rowBand?: '0' | '1';
  children: ReactNode;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={state === 'done'}
      aria-current={state === 'active' ? 'step' : undefined}
      data-col-alt={colAlt}
      data-row-band={rowBand}
      data-step-state={state}
      onClick={onActivate}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onActivate();
        }
      }}
      className={`select-none ${className}`}
    >
      {children}
    </div>
  );
}

/**
 * Full-size interactive view of a secret: phrases default to a numbered word
 * grid; character secrets open in the last-chosen layout on this device (4-char
 * groups by default, 5+5 row tape, step focus reader, 1-by-1 grid) with
 * click/arrow progress tracking. A card number opens in Step (`view`).
 */
export function LargeSecretModal({ title, value, view, onClose }: {
  title: string;
  value: string;
  /** A view of this secret's own (a card number opens in Step): it opens
   *  there, and a pick made here is not remembered for other secrets. */
  view?: LargeSecretCharView;
  onClose: () => void;
}) {
  useSecretOnScreen(true);
  const { t } = useTranslation('shell');
  const isPhone = useIsSmallScreen();
  const isTouch = useIsTouchDevice();
  const [copyFailed, setCopyFailed] = useState(false);
  const { copy, copied } = useCopyToClipboard(setCopyFailed);
  const chars = useMemo(() => Array.from(value), [value]);
  const phrase = useMemo(() => parseSecretPhrase(value), [value]);
  const [mode, setMode] = useState<LargeSecretMode>(() => (phrase ? 'words' : view ?? readLargeSecretView()));
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    setMode(phrase ? 'words' : view ?? readLargeSecretView());
    setActiveIdx(0);
  }, [value, phrase, view]);

  const effectiveMode: LargeSecretMode = mode === 'words' && !phrase ? view ?? readLargeSecretView() : mode;

  const chunks4 = useMemo(() => buildChunks(chars, GROUP_SIZE), [chars]);
  const groupRows = useMemo(() => {
    const out: CharChunk[][] = [];
    for (let i = 0; i < chunks4.length; i += ROW_GROUPS) {
      out.push(chunks4.slice(i, i + ROW_GROUPS));
    }
    return out;
  }, [chunks4]);
  const tapeRows = useMemo(() => buildChunks(chars, TAPE_ROW_SIZE), [chars]);

  const totalSteps = effectiveMode === 'words'
    ? (phrase?.words.length ?? 0)
    : effectiveMode === 'groups' || effectiveMode === 'step'
      ? chunks4.length
      : effectiveMode === 'rows'
        ? tapeRows.length
        : 0;

  // In Step mode, clamp activeIdx inside [0, totalSteps - 1] so the hero always shows a chunk.
  // In Words / Groups / Rows, allow activeIdx === totalSteps for the "all typed" state.
  const maxIdx = effectiveMode === 'step' ? Math.max(0, totalSteps - 1) : totalSteps;
  const clampedIdx = Math.min(activeIdx, maxIdx);
  const allTyped = effectiveMode !== 'step' && totalSteps > 0 && clampedIdx >= totalSteps;

  const handleModeChange = useCallback((next: LargeSecretMode) => {
    setMode(next);
    setActiveIdx(0);
    if (next !== 'words' && !view) {
      writeLargeSecretView(next);
    }
  }, [view]);

  const stepPrev = useCallback(() => {
    setActiveIdx((i) => Math.max(0, Math.min(i, maxIdx) - 1));
  }, [maxIdx]);

  const stepNext = useCallback(() => {
    setActiveIdx((i) => Math.min(maxIdx, i + 1));
  }, [maxIdx]);

  const clickStep = useCallback((idx: number) => {
    setActiveIdx((cur) => (idx === cur ? Math.min(maxIdx, idx + 1) : idx));
  }, [maxIdx]);

  useEffect(() => {
    if (effectiveMode === 'grid' || totalSteps <= 1) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepPrev();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [effectiveMode, totalSteps, stepNext, stepPrev]);

  const isSpaceSep = phrase ? phrase.separator === ' ' || phrase.separator === '\u3000' : false;
  const hasStyledClasses = useMemo(() => {
    if (effectiveMode !== 'words' || !phrase) return true;
    return phrase.words.some((w) => Array.from(w).some((ch) => passwordCharClass(ch) !== 'plain'));
  }, [effectiveMode, phrase]);

  const viewOptions = useMemo(() => {
    const base: { value: LargeSecretMode; label: string }[] = [
      { value: 'groups', label: t('vaultItem.largeTypeGroups') },
      { value: 'rows', label: t('vaultItem.largeTypeRows') },
      { value: 'step', label: t('vaultItem.largeTypeStep') },
      { value: 'grid', label: t('settings:appearance.viewGrid') },
    ];
    return phrase
      ? [{ value: 'words' as const, label: t('auth:loginForm.wordsLabel') }, ...base]
      : base;
  }, [phrase, t]);

  const showStepperBar = (effectiveMode === 'groups' || effectiveMode === 'rows' || effectiveMode === 'words') && totalSteps > 1;
  const progress = totalSteps > 0 ? clampedIdx / totalSteps : 0;

  const progressText = (() => {
    if (allTyped) {
      return t('vaultItem.largeTypeAllTyped', {
        total: effectiveMode === 'words' && phrase ? phrase.words.length : chars.length,
      });
    }
    if (effectiveMode === 'words' && phrase) {
      return t('security:phraseChange.step', { step: clampedIdx + 1, total: phrase.words.length });
    }
    if (effectiveMode === 'groups') {
      const cur = chunks4[clampedIdx];
      return cur ? t('vaultItem.largeTypeNextRange', { start: cur.start, end: cur.end, total: chars.length }) : '';
    }
    if (effectiveMode === 'rows') {
      const cur = tapeRows[clampedIdx];
      return cur ? t('vaultItem.largeTypeNextRange', { start: cur.start, end: cur.end, total: chars.length }) : '';
    }
    return '';
  })();

  const footerHint = effectiveMode === 'words' && totalSteps > 1
    ? t(isTouch ? 'vaultItem.largeTypeTapWordHint' : 'vaultItem.largeTypeClickWordHint')
    : effectiveMode === 'groups' && totalSteps > 1
      ? t(isTouch ? 'vaultItem.largeTypeTapGroupHint' : 'vaultItem.largeTypeClickGroupHint')
      : effectiveMode === 'rows' && totalSteps > 1
        ? t(isTouch ? 'vaultItem.largeTypeTapRowHint' : 'vaultItem.largeTypeClickRowHint')
        : effectiveMode === 'step' && totalSteps > 1
          ? t(isTouch ? 'vaultItem.largeTypeStepTapHint' : 'vaultItem.largeTypeStepHint')
          : '';

  const activeStepChunk = chunks4[Math.min(clampedIdx, Math.max(0, chunks4.length - 1))];

  return createPortal(
    <Modal
      onClose={onClose}
      icon={<TextAa />}
      title={title}
      header="bar"
      className="max-w-[38rem] max-h-full flex flex-col overflow-hidden"
    >
      <div className="shrink-0 border-b border-divider px-4 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {isPhone ? (
            <Select
              aria-label={t('vaultItem.largeType')}
              value={effectiveMode}
              onChange={(e) => handleModeChange(e.target.value as LargeSecretMode)}
              className="w-full"
            >
              {viewOptions.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
          ) : (
            <SettingsSegmented
              label={t('vaultItem.largeType')}
              value={effectiveMode}
              onChange={handleModeChange}
              options={viewOptions}
              fill
              className={effectiveMode === 'words' && phrase ? 'flex-1 min-w-0' : 'w-full'}
            />
          )}
          {effectiveMode === 'words' && phrase && (
            <span className="inline-flex items-center gap-1.5 text-small text-pn-muted" data-large-secret-separator="">
              <span>{t('auth:loginForm.separatorLabel')}:</span>
              <span
                dir="ltr"
                /* rtl-ok: literal separator character */
                className={`inline-flex items-center rounded border border-divider bg-track px-1.5 py-0.5 font-mono text-small font-semibold ${isSpaceSep ? 'text-pn' : passwordCharColor('symbol')}`}
              >
                {isSpaceSep ? t('auth:loginForm.separatorSpace') : phrase.separator}
              </span>
            </span>
          )}
        </div>

        {showStepperBar && (
          <div className="flex items-center gap-2" data-large-secret-progress="">
            <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-2.5">
              <span className="font-mono text-small text-pn-muted tabular-nums">
                {progressText}
              </span>
              <div className="sm:w-24 sm:shrink-0">
                <ProgressBar
                  value={progress}
                  tone={allTyped ? 'success' : 'info'}
                  label={progressText}
                />
              </div>
            </div>
            <div dir="ltr" className="flex shrink-0 items-center gap-0.5">
              <IconButton
                label={t('editor:find.previousTitle')}
                keys="←"
                disabled={clampedIdx <= 0}
                onClick={stepPrev}
              >
                <ArrowLeft />
              </IconButton>
              <IconButton
                label={t('common:actions.next')}
                keys="→"
                disabled={clampedIdx >= maxIdx}
                onClick={stepNext}
              >
                <ArrowRight />
              </IconButton>
              <IconButton
                label={t('settings:appearance.custom.reset')}
                disabled={clampedIdx <= 0}
                onClick={() => setActiveIdx(0)}
              >
                <ArrowCounterClockwise />
              </IconButton>
            </div>
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">

        {effectiveMode === 'words' && phrase && (
          <div
            dir="ltr"
            className="grid grid-cols-2 sm:grid-cols-3 gap-2"
            /* rtl-ok: a secret phrase is order-critical, never reordered */
            data-large-secret-words=""
          >
            {phrase.words.map((word, i) => {
              const alt = i % 2 === 1;
              const isDone = i < clampedIdx;
              const isActive = totalSteps > 1 && i === clampedIdx;
              const state = isDone ? 'done' : isActive ? 'active' : 'upcoming';
              return (
                <SecretStepTile
                  key={i}
                  state={state}
                  colAlt={alt ? '1' : '0'}
                  onActivate={() => clickStep(i)}
                  className={`flex items-baseline gap-2 rounded-md border px-3 py-2.5 text-start transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    isActive
                      ? 'border-accent bg-accent/8 ring-2 ring-accent/20'
                      : isDone
                        ? 'border-divider bg-track opacity-40'
                        : `border-divider hover:border-accent/50 ${alt ? 'bg-pn/[0.06]' : 'bg-surface-2'}`
                  }`}
                >
                  <span className={`shrink-0 font-mono text-meta tabular-nums select-none ${phrase.words.length >= 10 ? 'w-[2ch] text-end' : ''} ${isActive ? 'text-accent font-semibold' : 'text-pn-muted'}`}>
                    {i + 1}
                  </span>
                  <span className="min-w-0 font-mono text-heading sm:text-display font-semibold leading-tight break-all">
                    <PasswordText value={word} />
                  </span>
                </SecretStepTile>
              );
            })}
          </div>
        )}

        {effectiveMode === 'groups' && (
          <div
            dir="ltr"
            className="space-y-1.5"
            /* rtl-ok: a secret is a code, never reordered */
            data-large-secret-groups=""
          >
            {groupRows.map((row, ri) => {
              const rowStart = row[0]!.start;
              const rowEnd = row[row.length - 1]!.end;
              const band = ri % 2 === 1;
              return (
                <div
                  key={ri}
                  data-row-band={band ? '1' : '0'}
                  className={`grid grid-cols-2 sm:grid-cols-[3.5rem_repeat(4,minmax(0,1fr))] items-stretch gap-2 rounded-lg p-1.5 ${band ? 'bg-pn/[0.045]' : ''}`}
                >
                  <div className="hidden sm:flex items-center justify-end pe-1 font-mono text-meta text-pn-muted tabular-nums whitespace-nowrap select-none">
                    {rowStart}-{rowEnd}
                  </div>
                  {row.map((chunk, ci) => {
                    const idx = ri * ROW_GROUPS + ci;
                    const isDone = idx < clampedIdx;
                    const isActive = totalSteps > 1 && idx === clampedIdx;
                    const state = isDone ? 'done' : isActive ? 'active' : 'upcoming';
                    return (
                      <SecretStepTile
                        key={chunk.start}
                        state={state}
                        onActivate={() => clickStep(idx)}
                        className={`flex flex-col items-center justify-center rounded-md border px-2 py-2 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          isActive
                            ? 'border-accent bg-accent/8 ring-2 ring-accent/20'
                            : isDone
                              ? 'border-divider bg-track opacity-40'
                              : 'border-divider bg-surface-2 hover:border-accent/50'
                        }`}
                      >
                        <div className="flex items-center justify-center gap-1 font-mono text-heading sm:text-display font-semibold leading-tight">
                          {chunk.chars.map((ch, k) => (
                            <span key={k} className="inline-block w-[1.1ch] text-center">
                              {paintChar(ch)}
                            </span>
                          ))}
                        </div>
                        <div className={`mt-1 font-mono text-meta tabular-nums leading-none select-none ${isActive ? 'text-accent font-semibold' : 'text-pn-muted'}`}>
                          {chunk.start === chunk.end ? chunk.start : `${chunk.start}-${chunk.end}`}
                        </div>
                      </SecretStepTile>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}

        {effectiveMode === 'rows' && (
          <div
            dir="ltr"
            className="space-y-1.5"
            /* rtl-ok: a secret is a code, never reordered */
            data-large-secret-rows=""
          >
            {tapeRows.map((row, ri) => {
              const left = row.chars.slice(0, TAPE_HALF);
              const right = row.chars.slice(TAPE_HALF, TAPE_ROW_SIZE);
              const band = ri % 2 === 1;
              const isDone = ri < clampedIdx;
              const isActive = totalSteps > 1 && ri === clampedIdx;
              const state = isDone ? 'done' : isActive ? 'active' : 'upcoming';
              const renderCell = (ch: string, pos: number) => (
                <span key={pos} className="flex flex-col items-center border-e border-dashed border-divider/70 last:border-e-0 py-0.5">
                  <span className="font-mono text-heading sm:text-display-2 font-semibold leading-tight">
                    {paintChar(ch)}
                  </span>
                  <span className="font-mono text-meta text-pn-muted/80 tabular-nums leading-none select-none">
                    {pos}
                  </span>
                </span>
              );
              return (
                <SecretStepTile
                  key={row.start}
                  state={state}
                  rowBand={band ? '1' : '0'}
                  onActivate={() => clickStep(ri)}
                  className={`w-full grid grid-cols-[3.5rem_1fr] items-center gap-2 rounded-lg border px-2.5 py-1.5 text-start transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    isActive
                      ? 'border-accent bg-accent/8 ring-2 ring-accent/20'
                      : isDone
                        ? 'border-divider bg-track opacity-40'
                        : `border-divider hover:border-accent/50 ${band ? 'bg-pn/[0.045]' : 'bg-surface-2'}`
                  }`}
                >
                  <span className={`font-mono text-meta tabular-nums text-end whitespace-nowrap select-none ${isActive ? 'text-accent font-semibold' : 'text-pn-muted'}`}>
                    {row.start === row.end ? row.start : `${row.start}-${row.end}`}
                  </span>
                  <span className="grid grid-cols-[1fr_0.75rem_1fr] items-center min-w-0">
                    <span className="grid grid-cols-5 text-center">
                      {left.map((ch, k) => renderCell(ch, row.start + k))}
                    </span>
                    <span className="text-center text-pn-muted/50 select-none" aria-hidden="true">
                      {right.length > 0 ? '·' : ''}
                    </span>
                    <span className="grid grid-cols-5 text-center">
                      {right.map((ch, k) => renderCell(ch, row.start + TAPE_HALF + k))}
                    </span>
                  </span>
                </SecretStepTile>
              );
            })}
          </div>
        )}

        {effectiveMode === 'step' && activeStepChunk && (
          <div className="space-y-3" data-large-secret-step="">
            <div className="rounded-lg border border-accent/40 bg-accent/6 p-4 flex flex-col items-center gap-3">
              <div className="w-full flex items-center justify-between gap-2 font-mono text-small text-pn-muted tabular-nums">
                <span>{t('security:phraseChange.step', { step: clampedIdx + 1, total: chunks4.length })}</span>
                <span>{t('vaultItem.largeTypeNextRange', { start: activeStepChunk.start, end: activeStepChunk.end, total: chars.length })}</span>
              </div>
              <div
                dir="ltr"
                className="flex flex-wrap items-center justify-center gap-2.5 py-1"
                /* rtl-ok: a secret is a code, never reordered */
                data-large-secret-step-hero=""
              >
                {activeStepChunk.chars.map((ch, k) => (
                  <div
                    key={k}
                    className="min-w-[3.5rem] rounded-lg border border-divider bg-surface-2 px-2.5 py-2 text-center select-all"
                  >
                    <div className="font-mono text-display-4 font-bold leading-tight">
                      {paintChar(ch)}
                    </div>
                    <div className="mt-1 font-mono text-meta text-pn-muted tabular-nums select-none">
                      {activeStepChunk.start + k}
                    </div>
                  </div>
                ))}
              </div>
              {chunks4.length > 1 && (
                <ButtonRow className="w-full max-w-sm">
                  <Button
                    action="back"
                    variant="secondary"
                    disabled={clampedIdx <= 0}
                    onClick={stepPrev}
                  >
                    {t('editor:find.previousTitle')}
                  </Button>
                  <Button
                    action="next"
                    variant="primary"
                    disabled={clampedIdx >= chunks4.length - 1}
                    onClick={stepNext}
                  >
                    {t('common:actions.next')}
                  </Button>
                </ButtonRow>
              )}
            </div>

            {chunks4.length > 1 && (
              <div
                dir="ltr"
                className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
                /* rtl-ok: a secret is a code, never reordered */
                data-large-secret-step-map=""
              >
                {chunks4.map((chunk, idx) => {
                  const isDone = idx < clampedIdx;
                  const isActive = idx === clampedIdx;
                  const state = isDone ? 'done' : isActive ? 'active' : 'upcoming';
                  return (
                    <SecretStepTile
                      key={chunk.start}
                      state={state}
                      onActivate={() => setActiveIdx(idx)}
                      className={`flex items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 font-mono transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        isActive
                          ? 'border-accent bg-accent/10 ring-1 ring-accent/30 font-semibold'
                          : isDone
                            ? 'border-divider bg-track opacity-40'
                            : 'border-divider bg-surface-2 hover:border-accent/50'
                      }`}
                    >
                      <span className={`text-meta tabular-nums select-none ${isActive ? 'text-accent' : 'text-pn-muted'}`}>
                        {chunk.start}
                      </span>
                      <span className="text-small font-semibold tracking-wider">
                        {chunk.chars.map((ch, k) => (
                          <span key={k}>{paintChar(ch)}</span>
                        ))}
                      </span>
                    </SecretStepTile>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {effectiveMode === 'grid' && (
          <div
            dir="ltr"
            className="grid grid-cols-6 sm:grid-cols-10 gap-1.5"
            /* rtl-ok: a secret is a code, never reordered */
            data-large-secret-grid=""
          >
            {chars.map((ch, i) => {
              const alt = i % 2 === 1;
              return (
                <div
                  key={i}
                  data-col-alt={alt ? '1' : '0'}
                  className={`rounded-md border border-divider px-1 py-1.5 text-center select-all ${alt ? 'bg-pn/[0.06]' : 'bg-surface-2'}`}
                >
                  <div className="font-mono text-display-2 font-semibold leading-tight">
                    {paintChar(ch)}
                  </div>
                  <div className="mt-0.5 font-mono text-meta text-pn-muted tabular-nums select-none">
                    {i + 1}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-meta text-pn-muted">
          <span className="tabular-nums">
            {effectiveMode === 'words' && phrase
              ? `${t('editor:wordCount.words', { count: phrase.words.length, formatted: phrase.words.length.toLocaleString(intlLocale()) })} · ${t('editor:wordCount.characters', { count: chars.length, formatted: chars.length.toLocaleString(intlLocale()) })}`
              : t('editor:wordCount.characters', { count: chars.length, formatted: chars.length.toLocaleString(intlLocale()) })}
          </span>
          {hasStyledClasses && (
            <div className="flex flex-wrap items-center gap-3">
              <span><span className="font-mono text-pn">a</span> {t('vaultItem.largeTypeLower')}</span>
              <span><span className={`font-mono ${passwordCharColor('upper')}`}>A</span> {t('vaultItem.largeTypeUpper')}</span>
              <span><span className={`font-mono ${passwordCharColor('digit')}`}>7</span> {t('vaultItem.largeTypeDigit')}</span>
              <span><span className={`font-mono ${passwordCharColor('symbol')}`}>#</span> {t('vaultItem.largeTypeSymbol')}</span>
            </div>
          )}
        </div>
      </div>

      {copyFailed && <Callout tone="danger" className="shrink-0 mx-4 mb-2">{t('common:ninja.lorem.copyFailed')}</Callout>}
      <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-t border-divider bg-surface-1">
        <span className="text-meta text-pn-muted min-w-0 truncate">
          {footerHint}
        </span>
        <Button
          action={copied === 'large' ? 'done' : 'copy'}
          variant="primary"
          onClick={() => copy(value, 'large', { secret: true })}
          className={copied === 'large' ? '[&_svg]:text-success' : undefined}
        >
          {copied === 'large' ? t('vaultItem.copied') : t('common:actions.copy')}
        </Button>
      </div>
    </Modal>,
    document.body,
  );
}
