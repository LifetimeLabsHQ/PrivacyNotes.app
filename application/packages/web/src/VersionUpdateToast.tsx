import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UpdateToast } from './UpdateToast';
import { startVersionPolling } from './versionCheck';
import { detectPlatform } from './devices';
import { exitWritesRun, flushEditorsForExit, tabEditWaits } from './flushStash';
import { usesOfficialServer } from './hosts';
import { openExternal } from './openExternal';
import { siteHref } from './siteLinks';

const IS_DESKTOP = detectPlatform() !== 'web';
const RELOAD_FLUSH_SETTLE_MS = 300;
const RELOAD_FLUSH_MAX_MS = 2_000;
const RELOAD_FLUSH_POLL_MS = 50;

/**
 * Bottom-right toast for when the server runs a newer version than this
 * client. Update flushes open editors (including Markdown folder files,
 * which have no flush stash) and reloads; dismiss hides it until the next
 * poll re-detects the mismatch. Skipped in Tauri: the app bundles its own.
 */
export function VersionUpdateToast() {
  const { t } = useTranslation('common');
  const [serverVersion, setServerVersion] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    if (IS_DESKTOP) return;
    return startVersionPolling((v) => {
      setServerVersion(v);
      setHidden(false);
    });
  }, []);

  if (!serverVersion || hidden) return null;

  const handleRefresh = async () => {
    if (reloading) return;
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
    window.location.reload();
  };

  return (
    <UpdateToast
      version={serverVersion}
      actionLabel={t('updateToast.refresh')}
      busy={reloading}
      onAction={() => void handleRefresh()}
      onChangelog={usesOfficialServer() ? () => openExternal(siteHref('/changelog')) : undefined}
      onDismiss={reloading ? undefined : () => setHidden(true)}
    />
  );
}
