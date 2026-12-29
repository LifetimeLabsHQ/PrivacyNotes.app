import { useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { generateTotpCode, parseTotpInput, totpSecondsRemaining, type TotpParams } from '@notes/shared';
import type { LocalNote } from '../db';
import { parseLoginBody } from '../loginBody';
import { useCopyToClipboard } from '../clipboard';
import { Check, Copy } from '../icons';
import { TotpRing } from '../TotpRing';
import { IconButton } from '../ui';

// One shared 1-second clock for all visible rows in the Vault 2FA filter so
// scrolling or listing dozens of codes never spawns per-row timers or re-renders
// the surrounding list. Stops immediately when the last row unmounts.
let clockNow = Date.now();
const clockListeners = new Set<() => void>();
let clockTimer: ReturnType<typeof setInterval> | null = null;
let visibilityBound = false;

function tickClock() {
  clockNow = Date.now();
  for (const listener of clockListeners) listener();
}

function startClockTimer() {
  if (clockTimer !== null) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  clockTimer = setInterval(tickClock, 1000);
}

function stopClockTimer() {
  if (clockTimer === null) return;
  clearInterval(clockTimer);
  clockTimer = null;
}

function onVisibilityChange() {
  if (document.hidden) {
    stopClockTimer();
  } else if (clockListeners.size > 0) {
    tickClock();
    startClockTimer();
  }
}

function subscribeClock(listener: () => void) {
  if (clockListeners.size === 0) {
    clockNow = Date.now();
    startClockTimer();
    if (!visibilityBound && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
      visibilityBound = true;
    }
  }
  clockListeners.add(listener);
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0) {
      stopClockTimer();
      if (visibilityBound && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
        visibilityBound = false;
      }
    }
  };
}

const getClockNow = () => clockNow;

/** Subscribe to the shared 1-second TOTP clock (pauses when hidden, stops when unused). */
export function useTotpClock(): number {
  return useSyncExternalStore(subscribeClock, getClockNow);
}

function VaultTotpLive({ params, selectionMode }: {
  params: TotpParams;
  selectionMode: boolean;
}) {
  const { t } = useTranslation('shell');
  const now = useTotpClock();
  const { copy, copied } = useCopyToClipboard();
  const code = generateTotpCode(params, now);
  const mid = Math.ceil(code.length / 2);
  const secondsLeft = totpSecondsRemaining(params.period, now);
  const danger = secondsLeft <= 5;
  return (
    <div data-slot="totp" className="mt-1 flex items-center gap-1.5 min-w-0">
      <span
        dir="ltr"
        className={`inline-flex items-baseline gap-1.5 font-mono text-title font-semibold tracking-wide leading-none tabular-nums ${danger ? 'text-danger' : 'text-pn'}`} /* rtl-ok: generated digits, must not reorder */
      >
        <span>{code.slice(0, mid)}</span>
        <span>{code.slice(mid)}</span>
      </span>
      <TotpRing secondsLeft={secondsLeft} period={params.period} danger={danger} />
      {!selectionMode && (
        <span className="-ms-1 -my-1 inline-flex shrink-0">
          <IconButton
            label={copied === 'totp' ? t('vaultItem.copied') : t('vaultItem.copyCode')}
            position="end"
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              copy(generateTotpCode(params, Date.now()), 'totp', { secret: true });
            }}
          >
            {copied === 'totp' ? <Check className="text-success" aria-hidden="true" /> : <Copy aria-hidden="true" />}
          </IconButton>
        </span>
      )}
    </div>
  );
}

/**
 * Live rolling 2FA code bar rendered inside Vault list rows and grid cards
 * when the `2FA codes` filter is active. Never reads behind a closed PIN lock.
 */
export function VaultTotpRow({ note, locked, selectionMode }: {
  note: LocalNote;
  locked: boolean;
  selectionMode: boolean;
}) {
  const params = useMemo(
    () => (locked || note.type !== 'login' ? null : parseTotpInput(parseLoginBody(note.body).totp)),
    [locked, note.type, note.body],
  );
  if (!params) return null;
  return <VaultTotpLive params={params} selectionMode={selectionMode} />;
}
