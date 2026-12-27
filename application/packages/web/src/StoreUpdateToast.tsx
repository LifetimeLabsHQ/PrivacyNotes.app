import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UpdateToast } from './UpdateToast';
import { detectPlatform } from './devices';
import { APP_STORE_URL, PLAY_STORE_URL, RELEASES_ORIGIN } from './hosts';
import { knownVersionFloor, reportVersionFloor, useBelowVersionFloor } from './versionFloor';
import { fetchPolicy } from './policySignature';
import { openExternalAsync } from './openExternal';

/**
 * Release-floor check for the store builds, which own ordinary updates: this
 * channel is floor-only. An unreachable, missing, malformed or unsigned policy
 * keeps the floor already held, so a CDN error never lifts a pause.
 */
const PLATFORM = detectPlatform();
const IS_PLAY =
  PLATFORM === 'android' && import.meta.env.VITE_ANDROID_DIST !== 'direct';
const IS_IOS = PLATFORM === 'ios';
// updateAvailable.ts is never set here: the rail's Downloads dot links the
// downloads page, which is wrong on a store install.
const IS_STORE_BUILD = IS_PLAY || IS_IOS;

// Published by publish-store-policy.sh only after the release is live in the
// store at 100%; signed for this channel (policySignature.ts).
const POLICY_URL = IS_IOS
  ? `${RELEASES_ORIGIN}/ios/update-policy.json`
  : `${RELEASES_ORIGIN}/play/update-policy.json`;

// Store listing URLs. The https forms route straight into the store apps on
// device (verified app links), so no market:// / itms-apps:// schemes needed.
const STORE_URL = IS_IOS ? APP_STORE_URL : PLAY_STORE_URL;

// Mobile WebViews freeze timers in the background. Check again on resume,
// throttled by the same floor, even while showing a required update.
const POLL_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6h
const INITIAL_DELAY_MS = 20 * 1000;
const FIRST_REPORT_RETRY_MS = 60 * 1000;

export function pollMobileUpdates(check: () => Promise<boolean>, lastCheckRef: React.RefObject<number>, immediate = false) {
  // Retry within a minute until a signed floor is held. Keep polling after a
  // prompt appears so a rollback can lift the pause without a relaunch.
  const run = async (): Promise<void> => {
    const reported = await check();
    if (timer === null) return;
    const unguarded = !reported && knownVersionFloor() === null;
    timer = setTimeout(() => void run(), unguarded ? FIRST_REPORT_RETRY_MS : POLL_INTERVAL_MS);
  };
  let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => void run(), immediate ? 0 : INITIAL_DELAY_MS);

  // Android WebView reliably fires visibilitychange on resume, unlike focus.
  const onVisible = (): void => {
    if (document.hidden || Date.now() - lastCheckRef.current < POLL_INTERVAL_MS) return;
    void check();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    document.removeEventListener('visibilitychange', onVisible);
  };
}

export function StoreUpdateToast() {
  const { t } = useTranslation('common');
  const belowFloor = useBelowVersionFloor();
  // Dev-only escape hatch to render the toast in a browser (see below).
  const [forced, setForced] = useState(false);
  const lastCheckRef = useRef(0);

  useEffect(() => {
    // Dev-only console hook, same family as __pnUpdateToast: the toast is
    // gated on a store build and can never render in a browser. Presentation
    // only - pair with __pnVersionFloor('999.0.0') to exercise the sync
    // pause. Folded out of shipped builds by import.meta.env.DEV.
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__pnStoreUpdateToast = () =>
        setForced(true);
    }

    if (!IS_STORE_BUILD) return;
    let cancelled = false;
    let checking = false;

    /** True when the policy was read, signed, and carried a floor. */
    async function check(): Promise<boolean> {
      if (cancelled || checking) return false;
      checking = true;
      let reported = false;
      try {
        const fetched = await fetchPolicy(POLICY_URL, IS_IOS ? 'ios' : 'play');
        if (cancelled || !fetched?.signed) return false;
        const { minVersion } = fetched.policy;
        if (typeof minVersion !== 'string') return false;
        reportVersionFloor(minVersion, fetched.issued);
        reported = true;
        return true;
      } catch {
        // Offline or blocked: keep whatever versionFloor.ts already holds.
        return false;
      } finally {
        if (reported || knownVersionFloor() !== null) {
          lastCheckRef.current = Date.now();
        }
        checking = false;
      }
    }

    const stop = pollMobileUpdates(check, lastCheckRef, knownVersionFloor() === null);
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  if (!((IS_STORE_BUILD && belowFloor) || forced)) return null;

  return (
    <UpdateToast
      actionLabel={t('updateToast.update')}
      required
      onAction={() => openExternalAsync(STORE_URL, { browser: true })}
      // No version (we only know the floor, not what the store will install),
      // no changelog, no dismiss: required is the only shape this toast has.
    />
  );
}
