import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { BIP39_WORDS, isValidPhrase } from '@notes/shared';
import { Check, Eye, EyeSlash, Scan, Upload, Warning } from './icons';
import { extractPhraseFromText } from './phraseFile';
import { useSecretOnScreen } from './privacyScreen';
import { Badge, Callout } from './ui/feedback';

const BIP39_SET: ReadonlySet<string> = new Set(BIP39_WORDS);

/** True when `word` is either a valid BIP-39 word or (while still being typed
 *  at the end of the field with no trailing space) a prefix of one. */
function isPlausiblePhraseWord(word: string, isActiveLastWord: boolean): boolean {
  const lower = word.toLowerCase();
  if (BIP39_SET.has(lower)) return true;
  if (!isActiveLastWord) return false;
  return BIP39_WORDS.some((candidate) => candidate.startsWith(lower));
}

/**
 * How long a revealed phrase stays visible before masking itself again.
 * Matches Settings > Security > Phrase (`PhraseView.tsx`).
 */
export const PHRASE_INPUT_AUTO_HIDE_SECONDS = 60;

/**
 * How long an entered phrase may sit untouched before the field clears itself,
 * so an unattended tab cannot be submitted later.
 */
export const PHRASE_INPUT_IDLE_CLEAR_SECONDS = 120;

/**
 * Keep the textarea's own letters transparent while masked so neither Firefox
 * (which lacks `-webkit-text-security`) nor Android's key-preview flash can
 * paint a typed letter, while leaving the caret visible in the bullet grid.
 * Inline for the same reason as `PinInput.tsx` and `PasscodeInput.tsx`.
 */
const MASKED_TEXT: CSSProperties = {
  color: 'transparent',
  caretColor: 'rgb(var(--pn-accent))',
};

/** Replace every non-whitespace character with a bullet, preserving spaces and
 *  line breaks so word structure and monospace line wraps match 1:1. */
export function maskPhrase(value: string): string {
  return value.replace(/\S/g, '•');
}

/** Count whitespace-separated words entered in the phrase field. */
export function countPhraseWords(value: string): number {
  const trimmed = value.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** The word chips allow any whitespace, but the checksum expects single spaces. */
export function parsePhraseInput(value: string): string | null {
  const phrase = value.trim().toLowerCase().replace(/\s+/g, ' ');
  return isValidPhrase(phrase) ? phrase : null;
}

/** True when the entered text has 12 or 24 words and every word is in the
 *  public BIP-39 wordlist (never checks against any account secret). */
export function isValidPhraseShape(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  const parts = trimmed.split(/\s+/);
  return (parts.length === 12 || parts.length === 24)
    && parts.every((w) => BIP39_SET.has(w.toLowerCase()));
}

/**
 * @catalog PhraseInput
 * use: every multi-word recovery-phrase entry (LockScreen, PinRecoveryForm, PhraseReplacedScreen, ForeignPhrasePhase, Onboarding with `tone="washi"`): unified phrase well with 1:1 bullet mirror, inline status + Show / File / QR toolbar, 60-second auto-hide hairline, numbered word chips shown on reveal or typo, screenshot protection while revealed, and 2-minute idle clear.
 * never: a plain unmasked `<textarea>` or `<TextField>` for a full recovery phrase; checking against the account's secret phrase per word (dictionary check uses the public BIP-39 list only).
 */
export function PhraseInput({
  value,
  onChange,
  idleCheck,
  placeholder,
  autoFocus = false,
  disabled = false,
  tone = 'app',
  onUploadFile,
  uploadingFile = false,
  onScanQr,
}: {
  value: string;
  onChange: (value: string) => void;
  /** A confirmation can arrive before a suspended tab's next timer tick. */
  idleCheck?: React.RefObject<((activity?: 'scan') => boolean) | null>;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  /** `app` uses semantic theme tokens; `washi` matches Onboarding's paper palette. */
  tone?: 'app' | 'washi';
  /** Optional `.txt` / QR upload action placed inside the well toolbar. */
  onUploadFile?: () => void;
  /** True while a chosen recovery file is being decoded. */
  uploadingFile?: boolean;
  /** Optional camera QR scan action placed inside the well toolbar. */
  onScanQr?: () => void;
}) {
  const { t } = useTranslation(['auth', 'common', 'editor', 'shell']);
  const [shown, setShown] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(PHRASE_INPUT_AUTO_HIDE_SECONDS);
  const [timedOut, setTimedOut] = useState(false);
  const mask = !shown;
  const hasValue = value.length > 0;
  const words = countPhraseWords(value);
  const washi = tone === 'washi';

  const parsedWords = useMemo(() => {
    const trimmed = value.trim();
    if (!trimmed) return [];
    const parts = trimmed.split(/\s+/);
    const trailingSpace = /\s$/.test(value);
    return parts.map((word, index) => {
      const activeLast = index === parts.length - 1 && !trailingSpace;
      const valid = isPlausiblePhraseWord(word, activeLast);
      const exact = BIP39_SET.has(word.toLowerCase());
      return { index: index + 1, word, valid, exact };
    });
  }, [value]);

  const hasInvalidWord = parsedWords.some((item) => !item.valid);
  const allExactBip39 =
    (words === 12 || words === 24) && parsedWords.every((item) => item.exact);
  const checksumValid = allExactBip39 && parsePhraseInput(value) !== null;
  const checksumMismatch = allExactBip39 && !checksumValid;
  const phraseStatus = hasInvalidWord
    ? 'invalid-word'
    : checksumMismatch
      ? 'bad-checksum'
      : checksumValid
        ? 'valid'
        : 'incomplete';
  // Hide the 12/24 bullet chips when masked and clean so the box stays calm;
  // show them immediately on reveal or whenever a word needs fixing.
  const showChips = parsedWords.length > 0 && (shown || hasInvalidWord);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const lastActivityRef = useRef(Date.now());

  // Any edit or QR fill resets the idle clock and dismisses an earlier timeout notice.
  useEffect(() => {
    if (!hasValue) return;
    lastActivityRef.current = Date.now();
    setTimedOut(false);
  }, [value, hasValue]);

  // Block native screenshots/recordings and cover the app switcher while the
  // entered phrase is revealed on screen.
  useSecretOnScreen(shown);

  // Wall-clock 60s auto-hide (mirrors PhraseView.tsx) plus immediate re-mask
  // when the tab hides, so returning to a forgotten tab never flashes words.
  useEffect(() => {
    if (!shown) return;
    const deadline = Date.now() + PHRASE_INPUT_AUTO_HIDE_SECONDS * 1000;
    setSecondsLeft(PHRASE_INPUT_AUTO_HIDE_SECONDS);

    function syncCountdown(): boolean {
      const left = Math.ceil((deadline - Date.now()) / 1000);
      if (left > 0) {
        setSecondsLeft(left);
        return false;
      }
      setShown(false);
      return true;
    }

    const id = setInterval(() => {
      if (syncCountdown()) clearInterval(id);
    }, 1000);

    function handleVisibility() {
      if (document.visibilityState === 'hidden') {
        clearInterval(id);
        setShown(false);
        return;
      }
      if (syncCountdown()) clearInterval(id);
    }

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [shown]);

  // Wall-clock idle clear: checks on an interval and on tab return / focus so
  // background-tab throttling cannot keep an abandoned phrase ready to submit.
  useEffect(() => {
    if (!hasValue) return;

    function checkIdle(activity?: 'scan'): boolean {
      // Scanning the same phrase twice leaves the value effect unchanged.
      if (activity === 'scan') lastActivityRef.current = Date.now();
      if (Date.now() - lastActivityRef.current < PHRASE_INPUT_IDLE_CLEAR_SECONDS * 1000) {
        return false;
      }
      setShown(false);
      setTimedOut(true);
      onChangeRef.current('');
      return true;
    }

    if (idleCheck) idleCheck.current = checkIdle;
    const id = setInterval(() => {
      if (checkIdle()) clearInterval(id);
    }, 1000);

    function onReturn() {
      if (checkIdle()) clearInterval(id);
    }

    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    return () => {
      if (idleCheck) idleCheck.current = null;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
  }, [hasValue, idleCheck]);

  function handleToggleShown() {
    if (hasValue) lastActivityRef.current = Date.now();
    setShown((s) => !s);
  }

  const wellClass = washi
    ? 'bg-[var(--wl-bg)] border-[var(--wl-line)]'
    : 'bg-track border-divider';
  const toolbarClass = washi
    ? 'border-[var(--wl-line)] bg-[var(--wl-tint)]/60'
    : 'border-divider bg-surface-2/60';
  const inkClass = washi ? 'text-[var(--wl-ink)]' : 'text-pn';
  const mutedClass = washi ? 'text-[var(--wl-muted)]' : 'text-pn-muted';
  const placeholderClass = washi ? 'placeholder:text-[var(--wl-muted)]' : 'placeholder:text-pn-muted';
  const toolBtnClass = washi
    ? 'border-transparent text-[var(--wl-ink)] hover:bg-[var(--wl-card)] hover:border-[var(--wl-line)]'
    : 'border-transparent text-pn hover:bg-surface-2 hover:border-divider';
  const toolActiveClass = washi
    ? 'border-warning/45 bg-warning/10 text-[var(--wl-amber-text)] hover:bg-warning/15'
    : 'border-warning/45 bg-warning/10 text-warning hover:bg-warning/15';
  const barTrackClass = washi ? 'bg-[var(--wl-line)]' : 'bg-divider';
  const chipOkClass = washi
    ? 'border-[var(--wl-line)] bg-[var(--wl-bg)] text-[var(--wl-ink)]'
    : 'border-divider bg-surface-1 text-pn';
  const toggleAriaLabel = shown
    ? t('importPhrase.hidePhraseIn', { seconds: secondsLeft })
    : t('importPhrase.showPhrase');

  return (
    <div className="space-y-2.5 text-start">
      <div
        className={`overflow-hidden rounded-lg border focus-within:border-accent transition-colors ${wellClass}`}
      >
        <div
          dir="ltr" // rtl-ok: BIP-39 phrase words, always LTR
          className="max-h-[24rem] overflow-y-auto"
        >
          <div className="grid">
            <div
              aria-hidden="true"
              className={`pn-phrase-mirror col-start-1 row-start-1 pointer-events-none select-none whitespace-pre-wrap break-words p-3 text-body font-mono ${
                mask && hasValue ? inkClass : 'invisible'
              }`}
            >
              {hasValue ? `${mask ? maskPhrase(value) : value}\u200b` : ''}
            </div>
            <textarea
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onPaste={(e) => {
                if (disabled) return;
                const pasted = e.clipboardData?.getData('text/plain');
                if (!pasted) return;
                const el = e.currentTarget;
                const replacesAll = !value.trim()
                  || (el.selectionStart === 0 && el.selectionEnd === value.length);
                if (!replacesAll) return;
                const extracted = extractPhraseFromText(pasted);
                if (!extracted) return;
                e.preventDefault();
                onChange(extracted.phrase);
              }}
              onDragStart={(e) => {
                if (mask) e.preventDefault();
              }}
              onCopy={(e) => {
                if (mask) e.preventDefault();
              }}
              onCut={(e) => {
                if (mask) e.preventDefault();
              }}
              placeholder={placeholder}
              rows={3}
              dir="ltr" // rtl-ok: BIP-39 phrase words, always LTR
              // A phone keyboard must neither rewrite a phrase word nor learn it.
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              disabled={disabled}
              autoFocus={autoFocus}
              style={mask ? MASKED_TEXT : undefined}
              className={`col-start-1 row-start-1 w-full resize-none overflow-hidden bg-transparent p-3 text-body font-mono focus:outline-none ${placeholderClass} ${
                mask ? 'selection:text-transparent selection:bg-accent/25' : inkClass
              }`}
            />
          </div>
        </div>

        {shown && (
          <span className={`block h-0.5 ${barTrackClass}`}>
            <span
              className="block h-full bg-warning transition-[width] duration-1000 ease-linear"
              style={{ width: `${(secondsLeft / PHRASE_INPUT_AUTO_HIDE_SECONDS) * 100}%` }}
            />
          </span>
        )}

        <div
          data-phrase-status={phraseStatus}
          className={`flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-t px-2.5 py-1.5 ${toolbarClass}`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {words > 0 ? (
              <Badge
                tone={hasInvalidWord || checksumMismatch ? 'danger' : checksumValid ? 'success' : 'neutral'}
                icon={
                  hasInvalidWord || checksumMismatch
                    ? <Warning aria-hidden="true" />
                    : checksumValid
                      ? <Check aria-hidden="true" />
                      : undefined
                }
              >
                {t('editor:wordCount.words', { count: words, formatted: String(words) })}
              </Badge>
            ) : (
              <span
                title={t('importPhrase.maskedHint')}
                className={`text-small ${mutedClass}`}
              >
                {t('importPhrase.maskedShort')}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={handleToggleShown}
              disabled={disabled}
              aria-pressed={shown}
              aria-label={toggleAriaLabel}
              title={toggleAriaLabel}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-small font-medium transition disabled:opacity-50 disabled:cursor-not-allowed ${
                shown ? toolActiveClass : toolBtnClass
              }`}
            >
              {shown
                ? <EyeSlash aria-hidden="true" className="shrink-0" />
                : <Eye aria-hidden="true" className="shrink-0" />}
              <span className="tabular-nums">
                {shown ? `${secondsLeft}s` : t('common:sshKeyForm.show')}
              </span>
            </button>

            {onUploadFile && (
              <button
                type="button"
                onClick={onUploadFile}
                disabled={disabled || uploadingFile}
                aria-label={t('importPhrase.uploadFile')}
                title={t('importPhrase.uploadFile')}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-small font-medium transition disabled:opacity-50 disabled:cursor-not-allowed ${toolBtnClass}`}
              >
                <Upload aria-hidden="true" className="shrink-0" />
                <span>{uploadingFile ? t('importPhrase.readingFile') : t('shell:fileTypes.file')}</span>
              </button>
            )}

            {onScanQr && (
              <button
                type="button"
                onClick={onScanQr}
                disabled={disabled}
                aria-label={t('importPhrase.scanQr')}
                title={t('importPhrase.scanQr')}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-small font-medium transition disabled:opacity-50 disabled:cursor-not-allowed ${toolBtnClass}`}
              >
                <Scan aria-hidden="true" className="shrink-0" />
                <span>{t('importPhrase.qrShort')}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {showChips && (
        <ol
          dir="ltr" // rtl-ok: BIP-39 phrase word positions 1..24 always run LTR
          aria-hidden="true"
          tabIndex={-1}
          data-phrase-chips=""
          className={`grid grid-cols-3 sm:grid-cols-4 gap-1.5 select-none${
            parsedWords.length > 24 ? ' max-h-72 overflow-y-auto sm:max-h-none sm:overflow-visible' : ''
          }`}
        >
          {parsedWords.map((item) => (
            <li
              key={item.index}
              data-word-valid={item.valid ? 'true' : 'false'}
              className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-meta font-mono min-w-0 ${
                item.valid
                  ? chipOkClass
                  : 'border-danger/50 bg-danger/10 text-danger'
              }`}
            >
              <span className={`shrink-0 tabular-nums ${item.valid ? mutedClass : 'text-danger/80'}`}>
                {item.index}.
              </span>
              <span className="truncate">
                {mask ? maskPhrase(item.word) : item.word}
              </span>
            </li>
          ))}
        </ol>
      )}

      {hasInvalidWord && (
        <Callout tone="danger">{t('importPhrase.invalidPhrase')}</Callout>
      )}
      {checksumMismatch && (
        <Callout tone="danger">{t('importPhrase.checksumMismatch')}</Callout>
      )}
      {timedOut && (
        <Callout tone="warning">
          {t('importPhrase.clearedIdle')}
        </Callout>
      )}
    </div>
  );
}
