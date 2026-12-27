import { useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isDemoMode } from './demo';
import { formatInstant, formatRelative } from './intlFormat';
import { CaretRight, ShieldCheck, ShieldWarning } from './icons';
import { checkVaultLeaks, isLeakedLogin, leakRunState, subscribeLeakRun } from './passwordLeaks';
import { LeakCheckAsk, LeakCheckConfirm, RocketGlyph } from './PasswordHealth';
import { currentVaultLogins } from './passwordStrength';
import { TOUCH_ROW } from './touchTarget';
import { CloseButton, ProgressBar } from './ui';

/**
 * "Check all logins for leaks" (Pro), the last row of the Vault's type
 * picker: a login's own window with the count, then one range lookup per
 * password (`checkVaultLeaks`) whose hits fill the Leaked filter. A free
 * account gets the teaser. Not in the demo, nor while Leak checks is off.
 */
export function VaultLeakCheck({ children, onShowLeaked }: { children: (footer: ((close: () => void) => ReactNode) | undefined) => ReactNode; onShowLeaked: () => void }) {
  const { t } = useTranslation('auth');
  const { pro, ask, save, enabled } = useContext(LeakCheckAsk);
  const state = useSyncExternalStore(subscribeLeakRun, leakRunState);
  const [asking, setAsking] = useState(0);
  // The run's outcome, kept under the picker until dismissed or opened:
  // the leaked count, or 'failed' when no lookup got an answer.
  const [outcome, setOutcome] = useState<number | 'failed' | null>(null);
  const wasRunning = useRef(false);
  useEffect(() => {
    if (state.running) { wasRunning.current = true; setOutcome(null); return; }
    if (!state.last && !state.failedAll) {
      wasRunning.current = false;
      setOutcome(null);
      return;
    }
    if (!wasRunning.current) return;
    wasRunning.current = false;
    setOutcome(state.failedAll ? 'failed' : currentVaultLogins().filter(isLeakedLogin).length);
  }, [state.running, state.failedAll, state.last]);
  if (isDemoMode() || !enabled) return children(undefined);
  const run = () => void checkVaultLeaks(currentVaultLogins()).then((r) => r && save?.(r));
  const progress = state.running && t('loginForm.leakCheckingAll', { done: state.running.done, total: state.running.total });
  // One look for the menu's row and the line under the picker while it runs.
  const rowBody = (note: string | null | false | undefined, at?: string | null) => (
    <>
      <ShieldCheck aria-hidden="true" className="shrink-0 text-pn-muted" />
      <span className="flex-1 min-w-0 flex flex-col gap-0.5">
        <span className="truncate">{t('loginForm.leakCheckAllRow')}</span>
        {note && <span className="text-meta text-pn-muted truncate" title={at ? formatInstant(at, 'dateTime') : undefined}>{note}</span>}
        {state.running && <ProgressBar value={state.running.done / state.running.total} label={t('loginForm.leakCheckAllRow')} />}
      </span>
    </>
  );
  const lastNote = (last: typeof state.last) => last && (last.failed
    ? t('loginForm.leakCheckFailedSome', { count: last.failed })
    : t('loginForm.leakCheckedAll', { count: last.checked, when: formatRelative(last.at) }));
  const note0 = lastNote(state.last);
  const found = typeof outcome === 'number' ? outcome : 0;
  const footer = (close: () => void) => {
    const count = currentVaultLogins().length;
    if (!count && !state.running) return null;
    const note = progress || note0;
    return (
      <>
        <div className="h-px bg-divider my-1" role="separator" />
        <button
          type="button"
          disabled={!!state.running}
          onClick={() => {
            close();
            if (ask || !pro) setAsking(count);
            else run();
          }}
          className={`w-full inline-flex items-center gap-2.5 px-2.5 py-1.5 ${TOUCH_ROW} rounded-md text-small text-start font-medium text-pn hover:bg-pn/5 transition cursor-pointer disabled:cursor-default disabled:opacity-70`}
        >
          {rowBody(note, state.running ? null : state.last?.at)}
          {!pro && <RocketGlyph />}
        </button>
      </>
    );
  };
  return (
    <>
      {children(footer)}
      {state.running && (
        // The menu closes when the check starts, so its progress shows here too.
        <div className="shrink-0 px-3 py-1.5 border-b border-divider">
          <div className={`flex items-center gap-2.5 px-2.5 py-1.5 ${TOUCH_ROW} rounded-lg border border-divider bg-surface-2 text-small font-medium text-pn`} aria-live="polite">
            {rowBody(progress)}
          </div>
        </div>
      )}
      {!state.running && outcome !== null && (
        <div className="shrink-0 px-3 py-1.5 border-b border-divider">
          <div className={`flex items-center gap-1 rounded-lg border ${outcome ? 'border-danger/40 bg-danger/10' : 'border-success/40 bg-success/10'}`} role="status">
            <button
              type="button"
              disabled={!found}
              onClick={() => { setOutcome(null); onShowLeaked(); }}
              className={`flex-1 min-w-0 flex items-center gap-2.5 px-2.5 py-1.5 ${TOUCH_ROW} text-start text-small font-medium cursor-pointer disabled:cursor-default`}
            >
              {outcome ? <ShieldWarning aria-hidden="true" className="shrink-0 text-danger" /> : <ShieldCheck aria-hidden="true" className="shrink-0 text-success" />}
              <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                <span className={outcome ? 'text-danger' : 'text-success'}>
                  {outcome === 'failed' ? t('loginForm.leakFailed') : found ? t('loginForm.leakOutcomeFound', { count: found }) : t('loginForm.leakOutcomeNone')}
                </span>
                {note0 && outcome !== 'failed' && <span className="text-meta text-pn-muted">{note0}</span>}
              </span>
              {found > 0 && <CaretRight aria-hidden="true" className="shrink-0 text-pn-muted" />}
            </button>
            <CloseButton onClick={() => setOutcome(null)} />
          </div>
        </div>
      )}
      {asking > 0 && <LeakCheckConfirm count={asking} onConfirm={() => { setAsking(0); run(); }} onClose={() => setAsking(0)} />}
    </>
  );
}
