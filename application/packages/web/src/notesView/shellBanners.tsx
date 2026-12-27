import { Suspense, type RefObject } from 'react';
import { lazyPart } from '../chunkLoad';
import { isDemoMode } from '../demo';
import { pluginsShown } from '../onDeviceAi';
import { fromLockedRead } from '../settingsSeal';
import type { useSyncOrchestrator } from '../useSyncOrchestrator';
import type { Authed } from './shellTypes';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSettingsDoors, useSettingsWrites } from './useSettingsDoors';
import type { useNoteShortcuts } from './useNoteShortcuts';
import { isBetaHost } from '../hosts';
import { DemoBanner } from '../DemoBanner';
import { BetaBanner } from '../BetaBanner';
import { AnnouncementBanner } from '../AnnouncementBanner';
import { EarlyPriceBanner } from '../EarlyPriceBanner';
import { EARLY_PRICE_BANNER_ID } from '../announcements';
import { MoveBanner } from '../MoveBanner';
import { ProActivationPendingBanner } from './ProActivationPendingBanner';
import { CryptoPaymentBanner } from './CryptoPaymentBanner';
import { PhraseNotSavedBanner } from './PhraseNotSavedBanner';
import { DuplicatesReturnBanner } from './DuplicatesReturnBanner';
import { ReleaseNoticeBanner } from './ReleaseNoticeBanner';
import { ReleaseApprovalBanner } from './ReleaseApprovalBanner';
import { PresenceGateRemovedBanner } from './PresenceGateRemovedBanner';
import { SnapshotForbiddenBanner } from './SnapshotForbiddenBanner';
import { StoragePastDueBanner } from './StoragePastDueBanner';
import { MAC_DRAG_PROPS } from '../macTitlebar';
import { QuotaExceededBanner } from './QuotaExceededBanner';
import { isStorageConfigured } from '../paddle';
import { SyncErrorBanner } from './SyncErrorBanner';

const OwnStoragePausedBannerLazy = lazyPart(() => import('../OwnStoragePausedBanner').then((m) => m.OwnStoragePausedBanner));
const ShortcutDesktopBar = lazyPart(() => import('../ShortcutOffer').then((m) => m.ShortcutDesktopBar));

type BannerInputs = Pick<ReturnType<typeof useSyncOrchestrator>,
  | 'enqueueConflict' | 'quotaExceeded' | 'quotaExceededSince' | 'quotaRefusedReason'
  | 'setQuotaExceeded' | 'setQuotaRefusedReason' | 'setQuotaExceededSince' | 'runSync'
  | 'pushErrors' | 'pushErrorsDismissedKey' | 'setPushErrors'
  | 'storagePastDue' | 'storagePastDueDismissed' | 'setStoragePastDueDismissed'
> & Pick<ReturnType<typeof useNoteShortcuts>, 'desktopOffer' | 'setDesktopOffer'>
  & Pick<ReturnType<typeof useSettingsWrites>, 'mutateSettings' | 'openSettingsDoor'>
  & Pick<ReturnType<typeof useSettingsDoors>, 'openDevices'> & {
    shell: ReturnType<typeof useShellState>;
    settingsBag: ReturnType<typeof useSettingsState>;
    auth: Authed;
    refreshProStatus: () => Promise<void>;
    showDemoBanner: boolean;
    fullScreenMode: boolean;
    freshVaultSessionRef: RefObject<boolean>;
    notesPaused: boolean;
  };

export function renderShellBanners(args: BannerInputs) {
  const {
    shell, settingsBag, auth, refreshProStatus, showDemoBanner, fullScreenMode, desktopOffer, setDesktopOffer,
    freshVaultSessionRef, mutateSettings, openSettingsDoor, openDevices, enqueueConflict, quotaExceeded, quotaExceededSince,
    quotaRefusedReason, setQuotaExceeded, setQuotaRefusedReason, setQuotaExceededSince, notesPaused, runSync,
    pushErrors, pushErrorsDismissedKey, setPushErrors, storagePastDue, storagePastDueDismissed, setStoragePastDueDismissed,
  } = args;
  const {
    setShowUpgrade, setSettingsCategory, setShowSettings, proActivationPending, setProActivationPending,
    snapshotForbidden, snapshotBannerDismissed, setSnapshotBannerDismissed,
  } = shell;
  const { userSettings, notes } = settingsBag;
  return (
    <div className="pn-mac-banners shrink-0 flex flex-col" {...MAC_DRAG_PROPS}>
      <MoveBanner onConflict={enqueueConflict} />
      {showDemoBanner && !fullScreenMode && <DemoBanner />}
      {isBetaHost() && !isDemoMode() && !fullScreenMode && <BetaBanner />}
      {desktopOffer && !fullScreenMode && (
        <Suspense fallback={null}>
          <ShortcutDesktopBar target={desktopOffer} onClose={() => setDesktopOffer(null)} />
        </Suspense>
      )}
      {/* Not while the settings come from a locked read: the dismissed list
          is then an empty stand-in, and the bar would show for the moment
          until the key opens the real list. */}
      {!fullScreenMode && !isDemoMode() && !freshVaultSessionRef.current && !fromLockedRead(userSettings) && (
        <AnnouncementBanner
          surface="app"
          dismissedIds={userSettings.dismissedAnnouncements}
          onDismiss={(id) =>
            mutateSettings((prev) =>
              prev.dismissedAnnouncements.includes(id)
                ? prev
                : { ...prev, dismissedAnnouncements: [...prev.dismissedAnnouncements, id] }
            )
          }
        />
      )}
      {!fullScreenMode && !isDemoMode() && !auth.isPro && !freshVaultSessionRef.current && !fromLockedRead(userSettings) && !userSettings.dismissedAnnouncements.includes(EARLY_PRICE_BANNER_ID) && (
        <EarlyPriceBanner
          onUpgrade={() => setShowUpgrade({ trigger: 'storage' })}
          onDismiss={() =>
            mutateSettings((prev) =>
              prev.dismissedAnnouncements.includes(EARLY_PRICE_BANNER_ID)
                ? prev
                : { ...prev, dismissedAnnouncements: [...prev.dismissedAnnouncements, EARLY_PRICE_BANNER_ID] }
            )
          }
        />
      )}
      {quotaExceeded && (
        <QuotaExceededBanner
          quotaExceededSince={quotaExceededSince}
          reason={quotaRefusedReason}
          isPro={Boolean(auth.isPro)}
          storageConfigured={isStorageConfigured()}
          onManageStorage={() => { setSettingsCategory('storage'); setShowSettings(true); }}
          onOpenUpgrade={() => setShowUpgrade({ trigger: 'storage' })}
          onDismiss={() => { setQuotaExceeded(false); setQuotaRefusedReason('storage'); setQuotaExceededSince(null); }}
        />
      )}

      {notesPaused && OwnStoragePausedBannerLazy && <OwnStoragePausedBannerLazy onTryNow={() => void runSync()} />}

      {pushErrors && pushErrors.count > 0 && pushErrorsDismissedKey.current !== `${pushErrors.count}:${pushErrors.lastMessage}` && (
        <SyncErrorBanner
          count={pushErrors.count}
          lastMessage={pushErrors.lastMessage}
          onDismiss={() => {
            pushErrorsDismissedKey.current = `${pushErrors.count}:${pushErrors.lastMessage}`;
            setPushErrors(null);
          }}
        />
      )}

      {proActivationPending && (
        <ProActivationPendingBanner
          onDismiss={() => setProActivationPending(false)}
        />
      )}

      {/* A crypto payment confirms in minutes, not seconds, so it has a
          wait of its own. */}
      <CryptoPaymentBanner pubkey={auth.pubkey} isPro={!!auth.isPro} onPaid={() => void refreshProStatus()} />

      {/* The browser could not wrap the phrase, so this tab holds it in memory
          only (#844). */}
      <PhraseNotSavedBanner />

      {/* Shown while comparing a pair opened from Find duplicates (#1181). */}
      {pluginsShown() && (
        <DuplicatesReturnBanner notes={notes} dismissed={userSettings.dismissedSuggestions} />
      )}

      {/* A custodial account's phrase went to another sign-in. Spec: */}
      <ReleaseNoticeBanner onOpenDevices={openDevices} />

      {/* A new sign-in asks for the phrase and waits for this device's answer. */}
      <ReleaseApprovalBanner />

      {/* An unlock removed a browser presence gate beside the PIN wrap (#842). */}
      <PresenceGateRemovedBanner />

      {snapshotForbidden && !snapshotBannerDismissed && (
        <SnapshotForbiddenBanner
          onRestorePro={() => setShowUpgrade({ trigger: 'history' })}
          onDismiss={() => setSnapshotBannerDismissed(true)}
        />
      )}

      {storagePastDue && !storagePastDueDismissed && (
        <StoragePastDueBanner
          onManageStorage={() => openSettingsDoor('storage')}
          onDismiss={() => setStoragePastDueDismissed(true)}
        />
      )}
    </div>
  );
}
