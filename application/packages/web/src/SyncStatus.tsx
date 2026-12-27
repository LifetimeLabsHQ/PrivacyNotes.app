import { TOUCH_TARGET } from './touchTarget';
import { useEffect, useId, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { ArrowCircleDown, ArrowsClockwise, Clock, CloudSlash, Database, Key, Laptop, Lock, PauseCircle, WifiHigh } from './icons';
import { useOnlineStatus } from './useOnlineStatus';
import { usePendingUploads, type PendingUploads } from './usePendingUploads';
import { useSyncing, useSyncProgress } from './syncingStore';
import { HoverLabel } from './HoverLabel';
import { keyText } from './shortcutMatch';
import { isDemoMode } from './demo';
import { useUnsyncedLocalVault } from './localOnly';
import { useBelowVersionFloor } from './versionFloor';
import { useSyncPaused } from './syncPause';
import { useFilesWifiOnly } from './wifiOnly';
import { usePushFailures, usePushHalt } from './pushFailures';
import { pullStanding, useSyncLog } from './syncLog';
import { notesInStorageNow, onOwnStorageChoice, ownStorageStanding, type OwnStorageStanding } from './ownStorageUse';
import { readSyncFaults } from './syncFaults';
import { useSharedSpacesContext } from './collab/SharedSpacesContext';
import { Spinner } from './ui';

/** Phosphor bold `ArrowsClockwise` path (256x256 viewBox), shared across the
 *  sync ring states so every footer status icon shares one round silhouette
 *  with the Settings gear and the storage ring. */
const ARROWS_CLOCKWISE_BOLD_D =
  'M228,48V96a12,12,0,0,1-12,12H168a12,12,0,0,1,0-24h19l-7.8-7.8a75.55,75.55,0,0,0-53.32-22.26h-.43A75.49,75.49,0,0,0,72.39,75.57,12,12,0,1,1,55.61,58.41a99.38,99.38,0,0,1,69.87-28.47H126A99.42,99.42,0,0,1,196.2,59.23L204,67V48a12,12,0,0,1,24,0ZM183.61,180.43a75.49,75.49,0,0,1-53.09,21.63h-.43A75.55,75.55,0,0,1,76.77,179.8L69,172H88a12,12,0,0,0,0-24H40a12,12,0,0,0-12,12v48a12,12,0,0,0,24,0V189l7.8,7.8A99.42,99.42,0,0,0,130,226.06h.56a99.38,99.38,0,0,0,69.87-28.47,12,12,0,0,0-16.78-17.16Z';

export type SyncArrowsMark = 'x' | 'slash' | 'warning';

/**
 * Circular `ArrowsClockwise` glyph carrying its state (`warning` bottom-right
 * cutout badge for not synced, `x` bottom-right danger cutout badge for demo
 * not saved, or a masked diagonal `slash` for offline), matching Phosphor's
 * bold weight. Synced uses plain `ArrowsClockwise` in `text-success`.
 */
export function SyncArrowsIcon({
  mark,
  size = 20,
  className = '',
}: {
  mark: SyncArrowsMark;
  size?: number;
  className?: string;
}) {
  const maskId = useId();
  const badgeMaskId = useId();
  if (mark === 'slash') {
    return (
      <svg
        viewBox="0 0 256 256"
        width={size}
        height={size}
        fill="currentColor"
        aria-hidden="true"
        data-pn-icon=""
        className={className}
      >
        <defs>
          <mask id={maskId}>
            <rect width="256" height="256" fill="white" />
            <line x1="48" y1="40" x2="208" y2="216" stroke="black" strokeWidth="48" strokeLinecap="round" />
          </mask>
        </defs>
        <path d={ARROWS_CLOCKWISE_BOLD_D} mask={`url(#${maskId})`} />
        <line
          x1="48"
          y1="40"
          x2="208"
          y2="216"
          fill="none"
          stroke="currentColor"
          strokeWidth="22"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  const badgeFill = mark === 'x' ? 'rgb(var(--pn-danger))' : 'rgb(var(--pn-warning))';
  return (
    <svg
      viewBox="0 0 256 256"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      data-pn-icon=""
      className={className}
    >
      <defs>
        <mask id={maskId}>
          <rect width="256" height="256" fill="white" />
          <circle cx="198" cy="196" r="66" fill="black" />
        </mask>
        <mask id={badgeMaskId}>
          <rect width="256" height="256" fill="white" />
          {mark === 'warning' ? (
            <>
              <line x1="198" y1="171" x2="198" y2="198" stroke="black" strokeWidth="17" strokeLinecap="round" />
              <circle cx="198" cy="221" r="10" fill="black" />
            </>
          ) : (
            <path
              d="M179 177 L217 215 M217 177 L179 215"
              fill="none"
              stroke="black"
              strokeWidth="17"
              strokeLinecap="round"
            />
          )}
        </mask>
      </defs>
      <path d={ARROWS_CLOCKWISE_BOLD_D} mask={`url(#${maskId})`} />
      <circle cx="198" cy="196" r="50" fill={badgeFill} mask={`url(#${badgeMaskId})`} />
    </svg>
  );
}

export function syncStatusOf(t: TFunction<'settings'>, {
  belowFloor, paused, online, syncing, failed, halt, standing, own, ownNotes, pending, wifiHeld,
}: {
  belowFloor: boolean;
  paused: boolean;
  online: boolean;
  syncing: boolean;
  failed: number;
  halt: ReturnType<typeof usePushHalt>;
  standing: ReturnType<typeof pullStanding>;
  own: OwnStorageStanding | null;
  ownNotes: boolean;
  pending: PendingUploads;
  wifiHeld: boolean;
}) {
  // An update blocks writes. A deliberate pause also takes precedence over activity.
  if (belowFloor) return { state: 'floor', word: t('common:updateToast.required') } as const;
  if (paused) return { state: 'paused', word: t('syncStatus.paused') } as const;
  if (!online) return { state: 'offline', word: t('syncStatus.offline') } as const;
  if (syncing) return { state: 'syncing', word: t('syncStatus.syncing') } as const;
  // Upload progress must never hide notes the server refused or never received.
  if (failed > 0 || halt) {
    const detail = halt ? t('syncStatus.haltedAria', { count: halt.unreached }) : t('syncStatus.notBackedUpAria', { count: failed });
    return { state: 'notBackedUp', word: t('syncStatus.notBackedUp'), detail } as const;
  }
  // A clean pull is required for a check. If the notes are in storage, a
  // storage failure explains why the pull cannot finish.
  if (standing !== 'ok' && !(own && ownNotes)) {
    const detail = standing === 'never' ? t('syncStatus.firstSyncPending') : t('syncStatus.pullFailed');
    return { state: 'notSynced', word: t('syncStatus.notSynced'), detail } as const;
  }
  const { count, blocked, refused } = pending;
  if (own) {
    const alert = own === 'no-reach'
      ? { Icon: CloudSlash, word: t('ownStorage:app.noReach'), detail: t('ownStorage:app.noReachAria') }
      : own === 'enter-secret'
      ? { Icon: Lock, word: t('ownStorage:app.enterSecret'), detail: t('ownStorage:app.enterSecretAria') }
      : own === 'secret-refused'
      ? { Icon: Key, word: t('ownStorage:app.secretRefused'), detail: t('ownStorage:app.secretRefusedAria') }
      : own === 'keys-refused'
      ? { Icon: Key, word: t('ownStorage:app.keysRefused'), detail: t('ownStorage:app.keysRefusedAria') }
      : own === 'clock'
      ? { Icon: Clock, word: t('ownStorage:app.clock'), detail: t('ownStorage:app.clockAria', { count }) }
      : { Icon: CloudSlash, word: t('ownStorage:app.unreachable'), detail: ownNotes ? t('ownStorage:app.unreachableAriaAll') : t('ownStorage:app.unreachableAria', { count }) };
    const cls = own === 'secret-refused' || own === 'keys-refused' ? 'text-danger' : 'text-warning';
    return { state: 'own', ...alert, cls } as const;
  }
  if (count > 0 && wifiHeld) return { state: 'wifiHold', word: t('syncStatus.wifiHold') } as const;
  // A full queue of quota-blocked files has no upload in progress.
  if (count > 0 && blocked >= count) {
    return { state: 'storageFull', word: t('syncStatus.storageFull'), detail: t('syncStatus.pendingBlobsBlocked', { count: blocked }) } as const;
  }
  if (count > 0) return { state: 'uploading', word: t('syncStatus.uploading'), detail: t('syncStatus.pendingBlobs', { count }) } as const;
  if (refused > 0) return { state: 'refusedFiles', word: t('syncStatus.notBackedUp'), detail: t('syncStatus.refusedFilesAria', { count: refused }) } as const;
  return { state: 'synced', word: t('syncStatus.synced') } as const;
}

interface SyncStatusProps {
  /** Icon size in px: the footer's 20, the phone bar's 22. The icon is the whole status, so it is larger than a glyph beside a word. */
  size?: number;
  /**
   * Opens ID & Sync, which is where the detail lives: what is still
   * waiting to upload, and the check of this device against the server.
   * Wired on every state, not just "Synced" - a stalled upload or an
   * offline spell is exactly when you want that panel, and a control
   * that only responds in one of three states reads as broken.
   * Omitted where there is nowhere to navigate to (lock screen, demo).
   */
  onOpen?: () => void;
  /**
   * Where the tooltip opens. Start-aligned suits the desktop footer, where
   * the status sits at the start of its zone; the phone footer centres it,
   * so its tooltip centres too instead of hanging past the screen's edge.
   */
  tipPosition?: 'above-start' | 'above';
  /**
   * Classes for the hover box. The phone bar makes it as tall as its 44px
   * buttons, so the tip opens above the bar like theirs instead of on its
   * top edge.
   */
  tipHostClassName?: string;
  /**
   * The first read of this device's vault has finished. Until then the
   * list is empty while the store opens, and a "Synced" check over it
   * reads as lost notes (beta issue 3), so nothing shows.
   */
  ready?: boolean;
  /**
   * The account whose files may be in its own storage, and the tab to open
   * for it: when the device cannot reach
   * that storage, the status says why and a click opens Settings > Storage >
   * Your own storage instead of ID & Sync. A developer build only.
   */
  ownStorage?: { account: string; onOpen: () => void };
}

/**
 * Reporting "Synced" while uploads wait could prompt someone to close
 * the app before their files leave the device.
 */
export function SyncStatus({ size = 20, onOpen, tipPosition = 'above-start', tipHostClassName, ready = true, ownStorage }: SyncStatusProps) {
  const { t } = useTranslation('settings');
  const { activeNav: sharedNav } = useSharedSpacesContext();
  const online = useOnlineStatus();
  const pendingUploads = usePendingUploads();
  // Subscribed here, at the leaf, so a sync-pass status flip renders only
  // this pill instead of the whole NotesView tree (backlog #141).
  const syncing = useSyncing();
  const syncProgress = useSyncProgress();
  const belowFloor = useBelowVersionFloor();
  const paused = useSyncPaused();
  const unsyncedLocal = useUnsyncedLocalVault();
  const wifi = useFilesWifiOnly();
  const failures = usePushFailures();
  const halt = usePushHalt();
  const standing = pullStanding(useSyncLog());
  // Read as it renders: a choice that settles or changes renders the pill
  // again at once, a refusal since shows by the next sync pass.
  const [, setOwnSeen] = useState(0);
  useEffect(() => (onOwnStorageChoice(() => setOwnSeen((n) => n + 1))), []);
  const own = ownStorage ? ownStorageStanding(ownStorage.account, pendingUploads.count, readSyncFaults()) : null;
  // Step 3: with the notes in the storage too, a storage that does not answer pauses all of sync.
  const ownNotes = ownStorage ? notesInStorageNow(ownStorage.account) : false;

  if (!ready) return null;

  // Demo mode never saves anything - don't show a "Synced" check
  // that implies durability. Say so plainly instead.
  if (isDemoMode()) {
    return (
      <HoverLabel label={t('syncStatus.notSaved')} position={tipPosition} className={tipHostClassName}>
        <span
          className="inline-flex items-center justify-center p-1"
          aria-live="polite"
          aria-label={t('syncStatus.demoAria')}
        >
          <SyncArrowsIcon mark="x" size={size} className="text-warning" />
        </span>
      </HoverLabel>
    );
  }

  // While a Shared Space is open, the footer sync slot reflects its live Yjs relay status.
  if (sharedNav) {
    const sharedState = sharedNav.syncState === 'revoked'
      ? {
          body: <SyncArrowsIcon mark="x" size={size} className="text-danger" />,
          label: t('collab:workspace.statusRevoked'),
        }
      : sharedNav.syncState === 'offline'
        ? {
            body: <SyncArrowsIcon mark="slash" size={size} className="text-warning" />,
            label: t('syncStatus.offline'),
          }
        : sharedNav.syncState === 'reconnecting'
          ? {
              body: <Spinner size={size} className="!text-pn-muted opacity-60 [animation-duration:2s]" />,
              label: t('collab:workspace.statusReconnecting'),
            }
          : {
              body: <ArrowsClockwise size={size} className="text-success" />,
              label: t('collab:workspace.statusLive'),
            };
    const sharedTip = `${sharedState.label} · ${t('collab:workspace.keyVersion', { version: sharedNav.keyVersion })}`;
    return (
      <HoverLabel label={sharedTip} position={tipPosition} className={tipHostClassName}>
        <button
          type="button"
          onClick={sharedNav.onOpenPeople}
          className={`inline-flex items-center justify-center rounded-md p-1 hover:bg-pn/5 transition ${TOUCH_TARGET}`}
          aria-live="polite"
          aria-label={sharedTip}
        >
          {sharedState.body}
        </button>
      </HoverLabel>
    );
  }

  const status = unsyncedLocal
    ? { state: 'local', word: t('syncStatus.localOnly'), detail: t('syncStatus.localOnlyAria') } as const
    : syncStatusOf(t, { belowFloor, paused, online, syncing, failed: failures.size, halt, standing, own, ownNotes, pending: pendingUploads, wifiHeld: wifi.held });
  const { state, word } = status;
  const body =
    state === 'local' ? <Laptop size={size} className="text-pn-muted" />
    : state === 'floor' ? <ArrowCircleDown size={size} className="text-warning" />
    : state === 'paused' ? <PauseCircle size={size} className="text-warning" />
    : state === 'offline' ? <SyncArrowsIcon mark="slash" size={size} className="text-warning" />
    : state === 'syncing' || state === 'uploading' ? <Spinner size={size} className="!text-pn-muted opacity-60 [animation-duration:2s]" />
    : state === 'own' ? <status.Icon size={size} className={status.cls} />
    : state === 'wifiHold' ? <WifiHigh size={size} className="text-warning" />
    : state === 'storageFull' ? <Database size={size} className="text-warning" />
    : state === 'synced' ? <ArrowsClockwise size={size} className="text-success" />
    : <SyncArrowsIcon mark="warning" size={size} className="text-warning" />;
  const progressSuffix = state === 'syncing' && syncProgress
    ? syncProgress.total !== undefined
      ? ` (${syncProgress.done.toLocaleString()} / ${syncProgress.total.toLocaleString()})`
      : ` (${syncProgress.done.toLocaleString()})`
    : '';
  const tip = state === 'synced' ? t('syncStatus.syncedTooltip')
    : state === 'notBackedUp' ? t('syncStatus.notSynced')
    : word + progressSuffix;
  const aria = state === 'floor' ? t('syncStatus.updateRequiredAria')
    : state === 'syncing' ? t('syncStatus.syncingAria') + progressSuffix
    : state === 'synced' && onOpen ? t('syncStatus.syncedVerifyAria')
    : 'detail' in status ? status.detail : word;
  const canForceSync = !unsyncedLocal && !paused && online && !belowFloor;
  // An own storage state that shows opens its own tab, where it is fixed; any other state opens ID & Sync.
  const open = state === 'own' && ownStorage ? ownStorage.onOpen : onOpen;

  return (
    <HoverLabel label={tip} keys={canForceSync ? keyText('syncNow') : undefined} position={tipPosition} className={tipHostClassName}>
      {open ? (
        <button
          type="button"
          onClick={open}
          className={`inline-flex items-center justify-center rounded-md p-1 hover:bg-pn/5 transition ${TOUCH_TARGET}`}
          aria-live="polite"
          aria-label={aria}
        >
          {body}
        </button>
      ) : (
        <span
          className="inline-flex items-center justify-center p-1"
          aria-live="polite"
          aria-label={aria}
        >
          {body}
        </span>
      )}
    </HoverLabel>
  );
}
