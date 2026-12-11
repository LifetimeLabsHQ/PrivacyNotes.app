import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UpdateToast } from './UpdateToast';
import { compareSemver } from './versionCheck';
import { VERSION } from './version';
import { detectPlatform } from './devices';
import { RELEASES_ORIGIN } from './hosts';
import { isUpdateSnoozed, snoozeUpdate } from './updateSnooze';
import { setUpdateAvailable } from './updateAvailable';
import { knownVersionFloor, reportVersionFloor } from './versionFloor';
import { fetchPolicy } from './policySignature';
import { installedByStore } from './androidInstaller';
import { openExternalAsync } from './openExternal';

/**
 * Update prompt for the direct-download APK, which no store updates. The floor
 * comes from its own signed policy (policySignature.ts), not the unsigned
 * manifest; below it the toast cannot be dismissed.
 */
const IS_DIRECT_APK =
  detectPlatform() === 'android' && import.meta.env.VITE_ANDROID_DIST === 'direct';

const MANIFEST_URL = `${RELEASES_ORIGIN}/android/latest.json`;
const POLICY_URL = `${RELEASES_ORIGIN}/android/update-policy.json`;
const POLL_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6h; direct APK releases are infrequent
const INITIAL_DELAY_MS = 20 * 1000;
const FIRST_REPORT_RETRY_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 30_000;

type AndroidManifest = {
  version: string;
  url: string;
  /** Oldest tolerated client, for older builds. This build sets it from the
   *  signed floor it holds, never from the manifest. */
  minVersion?: string;
  /** APK download size, so the user can judge the cost before spending it. */
  sizeBytes?: number;
};

/** True when the manifest's download is on the releases host. The Download
 *  button opens that address in the system browser, so a manifest that names
 *  any other host is not ours to act on. */
function onReleasesHost(url: string): boolean {
  try {
    return new URL(url).origin === RELEASES_ORIGIN;
  } catch {
    return false;
  }
}

/** True when the running build is below the release floor. */
function isRequired(m: AndroidManifest): boolean {
  return typeof m.minVersion === 'string' && compareSemver(VERSION, m.minVersion) < 0;
}

export function AndroidUpdateToast() {
  const { t } = useTranslation('common');
  const [update, setUpdate] = useState<AndroidManifest | null>(null);
  const lastCheckRef = useRef(0);

  useEffect(() => {
    // Dev-only console hook. The toast is gated on the direct-APK build, so it
    // can never render in a browser - this fires either variant by hand against
    // `pnpm dev`. import.meta.env.DEV folds to false in every shipped build, so
    // the whole block is dropped at bundle time.
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__pnUpdateToast = (opts?: {
        required?: boolean;
      }) => {
        setUpdateAvailable('999.0.0');
        setUpdate({
          version: '999.0.0',
          url: `${RELEASES_ORIGIN}/latest/PrivacyNotes.apk`,
          minVersion: opts?.required ? '999.0.0' : undefined,
          sizeBytes: 24_100_000,
        });
      };
    }

    if (!IS_DIRECT_APK) return;
    let cancelled = false;
    let checking = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    /** The floor, whether or not a newer APK exists, so the sync pause
     *  (versionFloor.ts) always tracks the latest published floor. Only a
     *  signed policy of this channel that names a floor changes it. */
    async function checkFloor(): Promise<boolean> {
      try {
        const fetched = await fetchPolicy(POLICY_URL, 'android');
        if (cancelled || !fetched?.signed) return false;
        const { minVersion } = fetched.policy;
        if (typeof minVersion !== 'string') return false;
        reportVersionFloor(minVersion, fetched.issued);
        return true;
      } catch {
        // Offline or blocked: keep whatever versionFloor.ts already holds.
        return false;
      }
    }

    async function check(): Promise<{ floorReported: boolean; manifestOk: boolean }> {
      if (cancelled || checking) return { floorReported: false, manifestOk: false };
      checking = true;
      let floorReported = false;
      let manifestOk = false;
      try {
        floorReported = await checkFloor();
        const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
          ? AbortSignal.timeout(FETCH_TIMEOUT_MS)
          : undefined;
        const res = await fetch(`${MANIFEST_URL}?t=${Date.now()}`, { cache: 'no-store', signal });
        if (cancelled || !res.ok) return { floorReported, manifestOk };
        const read = (await res.json()) as Partial<AndroidManifest>;
        if (cancelled || typeof read?.version !== 'string' || typeof read.url !== 'string' || !onReleasesHost(read.url)) {
          return { floorReported, manifestOk };
        }
        manifestOk = true;
        // Required or not goes by the floor the app holds, not the manifest.
        const m: AndroidManifest = { ...read, version: read.version, url: read.url, minVersion: knownVersionFloor() ?? undefined };
        // A store that carries this APK installs updates in place (same signing
        // certificate), so a prompt would only push its users to a slower
        // manual download, undismissable below the floor. The floor is still
        // reported above: the sync pause is right either way.
        if (installedByStore()) return { floorReported, manifestOk };
        if (compareSemver(m.version, VERSION) <= 0) {
          setUpdateAvailable(null);
          setUpdate(null);
          return { floorReported, manifestOk };
        }
        // Badge the rail's Downloads button first, so the dot stays put even
        // when the toast below is snoozed away.
        setUpdateAvailable(m.version);
        // Dismissed within the last 48h: stay quiet, and clear any previously
        // forced toast when a lowered floor returns a snoozed version to optional.
        // Polling never stops once a toast is up either: a floor raised later
        // in the session must still reach versionFloor.ts and turn the toast required.
        if (!isRequired(m) && isUpdateSnoozed(m.version)) {
          setUpdate(null);
          return { floorReported, manifestOk };
        }
        setUpdate(m);
        return { floorReported, manifestOk };
      } catch {
        // Offline or manifest missing - ignore and try again next poll.
        return { floorReported, manifestOk };
      } finally {
        if ((floorReported || knownVersionFloor() !== null) && manifestOk) {
          lastCheckRef.current = Date.now();
        }
        checking = false;
      }
    }

    const run = async (): Promise<void> => {
      const { floorReported } = await check();
      if (cancelled) return;
      const unguarded = !floorReported && knownVersionFloor() === null;
      timer = setTimeout(() => void run(), unguarded ? FIRST_REPORT_RETRY_MS : POLL_INTERVAL_MS);
    };
    const initial = setTimeout(() => void run(), INITIAL_DELAY_MS);

    // Android freezes the WebView's timers while the app is backgrounded, so the 6h poll
    // above drifts arbitrarily far on an app that is opened daily but never closed - the
    // user then sits on a stale APK until a cold start. Re-check on resume, throttled by
    // the same 6h floor, mirroring the focus re-check in DesktopUpdater.tsx. Uses
    // visibilitychange rather than focus: Android WebView fires it reliably on
    // background/resume, while window focus does not.
    const onVisible = (): void => {
      if (document.hidden) return;
      if (Date.now() - lastCheckRef.current < POLL_INTERVAL_MS) return;
      void check();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      clearTimeout(initial);
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  if (!update) return null;

  const required = isRequired(update);

  return (
    <UpdateToast
      version={update.version}
      actionLabel={t('updateToast.download')}
      required={required}
      sizeBytes={update.sizeBytes}
      onAction={() => openExternalAsync(update.url, { browser: true })}
      // No changelog link on Android, deliberately: at 375px the meta line only
      // fits two of {version, size, changelog} next to the Download button and
      // the dismiss X, and the download size is the one that answers the
      // question the user actually has before spending mobile data on it.
      onDismiss={
        required
          ? undefined
          : () => {
              snoozeUpdate(update.version);
              setUpdate(null);
            }
      }
    />
  );
}
