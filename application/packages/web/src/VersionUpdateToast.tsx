import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UpdateToast } from './UpdateToast';
import { startVersionPolling } from './versionCheck';
import { detectPlatform } from './devices';
import { exitWritesRun, flushEditorsForExit, tabEditWaits } from './flushStash';
import { finishFileWrites, resumeFileEditing } from './markdownFolder/fileExit';
import { usesOfficialServer } from './hosts';
import { openExternal } from './openExternal';
import { siteHref } from './siteLinks';
import { reportVersionFloor, useBelowVersionFloor } from './versionFloor';

const IS_DESKTOP = detectPlatform() !== 'web';
const RELOAD_FLUSH_SETTLE_MS = 300;
const RELOAD_FLUSH_MAX_MS = 2_000;
const RELOAD_FLUSH_POLL_MS = 50;

/**
 * Bottom-right toast when the server serves a newer version than this tab.
 * Flushes open editors and Markdown files before reload; below /version.json's
 * minVersion, sync pauses and the toast stays non-dismissible. Skipped in Tauri.
 */
export function VersionUpdateToast() {
  const { t } = useTranslation('common');
  const [serverVersion, setServerVersion] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [reloading, setReloading] = useState(false);
  const belowFloor = useBelowVersionFloor();

  useEffect(() => {
    if (IS_DESKTOP) return;
    return startVersionPolling(
      (v) => {
        setServerVersion(v);
        setHidden(false);
      },
      (minVersion) => {
        reportVersionFloor(minVersion);
      },
    );
  }, []);

  const required = !IS_DESKTOP && belowFloor;
  if ((!serverVersion && !required) || (hidden && !required)) return null;

  const handleRefresh = async () => {
    if (reloading || navigator.onLine === false) return;
    setReloading(true);
    flushEditorsForExit();
    const start = Date.now();
    const settled = start + RELOAD_FLUSH_SETTLE_MS;
    const deadline = start + RELOAD_FLUSH_MAX_MS;
    // Wait at least 300 ms so unstashed async writes (note titles, source-mode
    // encrypted bodies, or saves whose debounce just fired) finish IndexedDB
    // commits before reloading, mirroring lockReload.ts.
    while ((Date.now() < settled || tabEditWaits() || exitWritesRun()) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, RELOAD_FLUSH_POLL_MS));
    }
    if (await finishFileWrites(RELOAD_FLUSH_MAX_MS)) {
      if (navigator.onLine) return window.location.reload();
      resumeFileEditing();
    }
    setReloading(false);
  };

  return (
    <UpdateToast
      version={serverVersion ?? undefined}
      actionLabel={t('updateToast.refresh')}
      required={required}
      busy={reloading}
      onAction={() => void handleRefresh()}
      onChangelog={required || !usesOfficialServer() ? undefined : () => openExternal(siteHref('/changelog'))}
      onDismiss={required || reloading ? undefined : () => setHidden(true)}
    />
  );
}
