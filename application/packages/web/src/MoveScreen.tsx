import { lazy, Suspense, useState } from 'react';
import { PRIMARY_BTN_SKIN } from './settingsUI';
import { useTranslation } from 'react-i18next';
import { useAuth } from './auth';
import { db } from './db';
import { sync, type NoteConflict } from './sync';
import { announceBodyMerged, editorsLetMerge } from './editorMergeGuard';
import { APP_ORIGIN } from './hosts';
import { marketingHomeHref } from './siteLinks';
import { loadLocalSettings } from './userSettings';

const APP_HOME = `${APP_ORIGIN}/`;

// Settings' own phrase tab, fetched on the click that asks for it.
const PhraseTab = lazy(() =>
  import('./security/PhraseTab').then((m) => ({ default: m.PhraseTab })),
);

/**
 * Apex retirement screen (signed-in, non-demo). Its move is a button, not a link,
 * so no way of opening it skips the sync gate. Only stuck sessions take the
 * legacy boot (onOpenNotes), so NotesView-chunk fetches on the apex stay honest.
 */

type MoveState = 'idle' | 'syncing' | 'error' | 'conflict';

export function useMoveToApp(onConflict?: (conflict: NoteConflict) => void) {
  const { auth, supabase } = useAuth();
  const [state, setState] = useState<MoveState>('idle');
  if (auth.status !== 'authenticated') return null;
  // Capture the authenticated fields before the async move can outlive this session.
  const { pubkey, encryptionKey, deviceId } = auth;

  async function handleMove() {
    setState('syncing');
    let pushErrors = 0;
    let conflicts = 0;
    try {
      await sync(
        supabase,
        pubkey,
        encryptionKey,
        deviceId,
        undefined,
        () => {
          pushErrors++;
        },
        (conflict) => {
          conflicts++;
          onConflict?.(conflict);
        },
        // No line merge under an editor of another tab that may still change the note.
        { mayMergeBody: editorsLetMerge, onBodyMerged: announceBodyMerged },
      );
      const dirty = await db.notes.where('dirty').anyOf(1, 2).count();
      if (conflicts > 0) {
        setState('conflict');
        return;
      }
      if (pushErrors > 0 || dirty > 0) {
        setState('error');
        return;
      }
    } catch {
      setState('error');
      return;
    }
    // Clean state confirmed - leave for the app host's sign-in screen.
    // Navigates away; nothing wiped.
    window.location.assign(APP_HOME);
  }

  return { auth, state, handleMove };
}

export function MoveScreen({ onOpenNotes }: { onOpenNotes: () => void }) {
  const { t } = useTranslation('notesChrome');
  const move = useMoveToApp();
  // The PIN facts PhraseTab gates on, read from the local settings when
  // the phrase is asked for, the source Settings reads them from.
  const [phraseGate, setPhraseGate] = useState<{ hasPin: boolean; pinTimeoutMinutes: number } | null>(null);

  if (!move) return null;
  const { state, handleMove, auth: { phrase, pubkey } } = move;

  function openPhrase() {
    const settings = loadLocalSettings();
    setPhraseGate({
      hasPin: Boolean(settings.pinHash && settings.pinSalt),
      pinTimeoutMinutes: settings.pinTimeoutMinutes,
    });
  }

  const stuck = state === 'error' || state === 'conflict';

  return (
    <div className="min-h-dvh bg-surface-0 text-pn flex items-center justify-center p-4">
      <div className="w-full max-w-md space-y-5 rounded-xl border border-divider bg-surface-2 p-6 sm:p-8">
        <h1 className="text-display font-semibold">{t('moveScreen.title')}</h1>
        <p className="text-body leading-relaxed text-pn-muted">
          {t('moveScreen.bodySignIn', { scanQr: t('importPhrase.scanQr', { ns: 'auth' }) })}
        </p>
        {stuck && (
          <p className="text-body leading-relaxed text-warning">
            {state === 'conflict' ? t('moveBanner.conflict') : t('moveBanner.error')}
          </p>
        )}
        <button
          type="button"
          disabled={state === 'syncing'}
          onClick={() => void handleMove()}
          className={`w-full rounded-lg ${PRIMARY_BTN_SKIN} text-body font-semibold px-4 py-2.5 transition disabled:opacity-60`}
        >
          {state === 'syncing' ? t('moveBanner.syncing') : t('moveBanner.cta')}
        </button>
        {stuck && (
          <button
            type="button"
            onClick={onOpenNotes}
            className="w-full rounded-lg border border-divider hover:bg-surface-1 text-body font-medium px-4 py-2.5 transition"
          >
            {t('moveScreen.openNotes')}
          </button>
        )}
        {phraseGate ? (
          <Suspense fallback={null}>
            <PhraseTab
              phrase={phrase}
              pubkey={pubkey}
              pinTimeoutMinutes={phraseGate.pinTimeoutMinutes}
              hasPin={phraseGate.hasPin}
              onCancel={() => setPhraseGate(null)}
            />
          </Suspense>
        ) : (
          <button
            type="button"
            onClick={openPhrase}
            className="w-full rounded-lg border border-divider hover:bg-surface-1 text-body font-medium px-4 py-2.5 transition"
          >
            {t('moveScreen.showPhrase')}
          </button>
        )}
        <p className="text-center text-body">
          <a
            href={marketingHomeHref()}
            className="text-pn-muted underline underline-offset-2 hover:text-pn transition"
          >
            {t('moveScreen.website')}
          </a>
        </p>
      </div>
    </div>
  );
}
