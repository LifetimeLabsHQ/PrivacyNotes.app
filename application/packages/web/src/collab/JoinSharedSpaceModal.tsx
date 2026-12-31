/**
 * Join Shared Space (`#join-space=...`) or claim reusable Pro seat (`#seat=...`).
 */

import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  collabVerificationWords,
  deriveVaultCollabIdentity,
  generateCollabSasNonce,
  type CollabDeviceIdentity,
  type VaultCollabAnchor,
} from '@notes/shared/collab';
import { useAuth } from '../auth';
import { clipGraphemes } from '../clipText';
import { isDemoMode, proUnlocked } from '../demo';
import { Check, Copy, QrCode, Shield, Sparkle, UserPlus, X } from '../icons';
import { Badge, Button, Callout, Modal, ModalFooter, SectionEyebrow, TextField } from '../ui';
import { isUuid } from '../uuid';
import { collabServerClient, type CollabEdgeConfig } from './collabClient';
import { collabEnabled } from './collabConfig';
import { friendlyCollabError } from './collabErrors';
import {
  persistJoinWaitSas,
  saveJoinWaitWords,
  verifyInviteAcceptResponse,
  verifyInviteReveal,
  type WaitingInviteJoin,
} from './collabSas';
import {
  deleteCollabSas,
  loadLatestCollabSasForSpace,
  loadOrCreateCollabDevice,
  saveSpaceTrustAnchor,
  type StoredJoinWaitSas,
} from './collabStore';
import {
  mergeVaultAnchors,
  mutateSyncedVaultState,
  openSyncedVaultState,
  zeroCollabIdentity,
} from './collabVaultState';
import {
  formatCollabLinkUrl,
  parseCollabLinkInput,
  type ParsedCollabLink,
} from './joinLink';
import { SHARED_MEMBER_NAME_MAX } from './sharedSpaceModel';
import type { SharedSpaceSummary } from './sharedSpacesIndex';
import { CollabEdgeError } from './wsRelay';

const QrScannerModalLazy = lazy(() => import('../QrScannerModal').then((m) => ({ default: m.QrScannerModal })));

export default function JoinSharedSpaceModal({
  initialLink,
  onJoined,
  onProGranted,
  onOpenUpgrade,
  onClose,
}: {
  initialLink: ParsedCollabLink | null;
  onJoined: (space: SharedSpaceSummary) => void;
  onProGranted?: () => void;
  onOpenUpgrade?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(['collab', 'settings', 'common', 'shell']);
  const { auth, supabase } = useAuth();
  const [linkText, setLinkText] = useState(() => (initialLink ? formatCollabLinkUrl(initialLink) : ''));
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alreadyMemberSpaceId, setAlreadyMemberSpaceId] = useState<string | null>(null);
  const [needsPro, setNeedsPro] = useState(false);
  const [seatClaimed, setSeatClaimed] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [waiting, setWaiting] = useState<WaitingInviteJoin | null>(null);

  const isPro = proUnlocked(auth.status === 'authenticated' && Boolean(auth.isPro));
  const authPubkey = auth.status === 'authenticated' ? auth.pubkey : null;
  const authSyncKey = auth.status === 'authenticated' ? auth.encryptionKey : undefined;
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  const liveMode =
    !isDemoMode() &&
    collabEnabled() &&
    auth.status === 'authenticated' &&
    Boolean(supabaseUrl && anonKey);

  const parsedLink = parseCollabLinkInput(linkText);
  const isSeatMode = parsedLink?.kind === 'seat';

  const edgeCfg = useCallback((): CollabEdgeConfig => ({
    supabaseUrl: supabaseUrl!,
    anonKey: anonKey!,
    getToken: async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session?.access_token) throw new Error(t('errors.signInRequired'));
      return data.session.access_token;
    },
  }), [supabaseUrl, anonKey, supabase, t]);

  const deriveSelfDevice = useCallback(async (): Promise<{ device: CollabDeviceIdentity; ephemeral: boolean }> => {
    if (authSyncKey && authSyncKey.length === 32 && authSyncKey.some((b) => b !== 0)) {
      const copy = new Uint8Array(authSyncKey);
      try {
        return { device: await deriveVaultCollabIdentity(copy), ephemeral: true };
      } finally {
        copy.fill(0);
      }
    }
    return { device: await loadOrCreateCollabDevice(), ephemeral: false };
  }, [authSyncKey]);

  const finishJoin = useEffectEvent((space: SharedSpaceSummary, granted: boolean) => {
    if (granted) onProGranted?.();
    onJoined(space);
    onClose();
  });

  const initDoneRef = useRef(false);

  // Pre-fill display name, resume persisted join-wait, and poll server while waiting for approval.
  useEffect(() => {
    let stopped = false;
    if (!initDoneRef.current) {
      initDoneRef.current = true;
      void (async () => {
        if (liveMode && authPubkey && authSyncKey && authSyncKey.length === 32 && authSyncKey.some((b) => b !== 0)) {
          const keyCopy = new Uint8Array(authSyncKey);
          try {
            const snap = await collabServerClient.list(edgeCfg());
            if (!stopped && snap.vaultState) {
              const opened = await openSyncedVaultState(snap.vaultState, keyCopy, authPubkey);
              if (!stopped && opened?.state.defaultDisplayName) {
                setLabel((prev) => prev || opened.state.defaultDisplayName!);
              }
            }
          } catch {
            /* ignore prefill error */
          } finally {
            keyCopy.fill(0);
          }
        }
        if (!stopped && initialLink?.kind === 'space') {
          const saved = await loadLatestCollabSasForSpace<StoredJoinWaitSas>('join-wait', initialLink.spaceId).catch(() => null);
          if (!stopped && saved) {
            setWaiting({
              inviteId: saved.inviteId,
              spaceId: saved.spaceId,
              inviterDeviceId: saved.inviterDeviceId,
              inviterBoxHex: saved.inviterBoxHex,
              inviterCommit: saved.inviterCommit,
              inviteeNonce: saved.inviteeNonce,
              words: saved.words ?? null,
              includesSeat: saved.includesSeat,
            });
          }
        }
      })();
    }
    if (!waiting || !liveMode) return () => { stopped = true; };
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      let dev: { device: CollabDeviceIdentity; ephemeral: boolean } | null = null;
      try {
        const cfg = edgeCfg();
        const snap = await collabServerClient.list(cfg);
        if (stopped) return;
        dev = await deriveSelfDevice();
        const { device } = dev;
        if (!waiting.words) {
          const joinRow = snap.pendingJoins?.find(
            (j) => j.id === waiting.inviteId && j.space_id === waiting.spaceId,
          );
          const check = verifyInviteReveal({ waiting, selfDevice: device, joinRow });
          if (check.status === 'tampered') {
            window.clearInterval(timer);
            await deleteCollabSas('join-wait', waiting.inviteId).catch(() => {});
            setWaiting(null);
            setError(t('errors.inviteVerificationFailed'));
            return;
          }
          if (check.status === 'ready') {
            // Persist verified words BEFORE rendering them so reopening still recovers the anchor.
            await saveJoinWaitWords(waiting, check.words);
            if (!stopped) {
              setWaiting((prev) => (prev && prev.inviteId === waiting.inviteId ? { ...prev, words: check.words } : prev));
            }
          }
          return;
        }
        const found = snap.memberships.find(
          (m) => m.space_id === waiting.spaceId && m.device_id === device.deviceId,
        );
        if (found && !stopped) {
          if (found.wrapped_key.senderDeviceId !== waiting.inviterDeviceId) {
            window.clearInterval(timer);
            await deleteCollabSas('join-wait', waiting.inviteId).catch(() => {});
            setWaiting(null);
            setError(t('errors.inviteVerificationFailed'));
            return;
          }
          const pinned: VaultCollabAnchor = {
            pinnedApprovers: [waiting.inviterDeviceId],
            wrapSender: { deviceId: waiting.inviterDeviceId, keyVersion: found.key_version },
            minRevision: 1,
            minKeyVersion: 1,
          };
          await saveSpaceTrustAnchor({ spaceId: waiting.spaceId, ...pinned });
          if (authPubkey && authSyncKey && authSyncKey.length === 32 && authSyncKey.some((b) => b !== 0)) {
            const keyCopy = new Uint8Array(authSyncKey);
            try {
              const trimmedName = label.trim();
              await mutateSyncedVaultState({
                edgeCfg: cfg,
                syncKey: keyCopy,
                pubkey: authPubkey,
                initialRow: snap.vaultState ?? null,
                mutate: (cur) => ({
                  next: {
                    ...cur,
                    ...(!cur.defaultDisplayName && trimmedName ? { defaultDisplayName: trimmedName } : {}),
                    anchors: {
                      ...cur.anchors,
                      [waiting.spaceId]: cur.anchors[waiting.spaceId]
                        ? mergeVaultAnchors(cur.anchors[waiting.spaceId]!, pinned)
                        : pinned,
                    },
                  },
                }),
              });
            } catch {
              /* local db.trust already holds the anchor */
            } finally {
              keyCopy.fill(0);
            }
          }
          await deleteCollabSas('join-wait', waiting.inviteId).catch(() => {});
          if (stopped) return;
          window.clearInterval(timer);
          finishJoin({
            spaceId: waiting.spaceId,
            name: t('shell:spaces.sharedDefaultName'),
            icon: null,
            role: found.role,
            memberCount: 2,
            createdAt: Date.now(),
          }, waiting.includesSeat || Boolean(snap.proCovered));
        }
      } catch {
        /* retry on next tick */
      } finally {
        if (dev?.ephemeral) zeroCollabIdentity(dev.device);
        polling = false;
      }
    };
    void poll();
    const timer = window.setInterval(poll, 2500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [waiting, liveMode, initialLink, edgeCfg, deriveSelfDevice, authPubkey, authSyncKey, label, t]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setAlreadyMemberSpaceId(null);
    setNeedsPro(false);
    const parsed = parseCollabLinkInput(linkText);
    if (!parsed) {
      setError(t('errors.invalidLink'));
      return;
    }

    setBusy(true);
    let dev: { device: CollabDeviceIdentity; ephemeral: boolean } | null = null;
    try {
      if (parsed.kind === 'seat') {
        if (liveMode) {
          await collabServerClient.claimSeat(edgeCfg(), {
            seatToken: parsed.seatToken,
            label: label.trim() || t('roles.member'),
          });
          onProGranted?.();
        }
        setSeatClaimed(true);
        return;
      }

      dev = await deriveSelfDevice();
      const { device } = dev;
      if (liveMode) {
        const cfg = edgeCfg();
        const displayName = label.trim() || t('defaults.collaborator');
        await collabServerClient.registerDevice(cfg, device, 'Vault');
        const inviteeNonce = generateCollabSasNonce();
        const res = await collabServerClient.acceptInvite(cfg, {
          inviteToken: parsed.inviteToken,
          deviceId: device.deviceId,
          boxPublicHex: device.boxPublicHex,
          inviteeNonce,
          label: displayName,
          isVaultIdentity: true,
        });
        if (!res.inviterDeviceId || !res.inviterBoxHex) {
          throw new Error(t('errors.inviterKeyMissing'));
        }
        if (!verifyInviteAcceptResponse({ parsed, response: res })) {
          throw new Error(t('errors.inviteVerificationFailed'));
        }
        const nextWaiting: WaitingInviteJoin = {
          inviteId: res.inviteId,
          spaceId: res.spaceId,
          inviterDeviceId: res.inviterDeviceId,
          inviterBoxHex: res.inviterBoxHex,
          inviterCommit: parsed.inviterCommit,
          inviteeNonce,
          words: null,
          includesSeat: Boolean(res.includesSeat),
        };
        await persistJoinWaitSas({
          inviteId: nextWaiting.inviteId,
          spaceId: nextWaiting.spaceId,
          inviterDeviceId: nextWaiting.inviterDeviceId,
          inviterBoxHex: nextWaiting.inviterBoxHex,
          inviterCommit: nextWaiting.inviterCommit,
          inviteeNonce: nextWaiting.inviteeNonce,
          includesSeat: nextWaiting.includesSeat,
        });
        setWaiting(nextWaiting);
      } else {
        const inviteeNonce = generateCollabSasNonce();
        const words = collabVerificationWords({
          spaceId: parsed.spaceId,
          inviterDeviceId: device.deviceId,
          inviterBoxHex: device.boxPublicHex,
          inviteeDeviceId: device.deviceId,
          inviteeBoxHex: device.boxPublicHex,
          inviterNonce: parsed.inviterCommit,
          inviteeNonce,
        });
        setWaiting({
          inviteId: 'demo-invite',
          spaceId: parsed.spaceId,
          inviterDeviceId: device.deviceId,
          inviterBoxHex: device.boxPublicHex,
          inviterCommit: parsed.inviterCommit,
          inviteeNonce,
          words,
          includesSeat: !isPro,
        });
      }
    } catch (err) {
      if (err instanceof CollabEdgeError && err.code === 'already_member') {
        const existingId = typeof err.data.spaceId === 'string' && isUuid(err.data.spaceId)
          ? err.data.spaceId
          : parsed.kind === 'space' ? parsed.spaceId : null;
        if (existingId) {
          setAlreadyMemberSpaceId(existingId);
        } else {
          setError(friendlyCollabError(err, t));
        }
      } else if (err instanceof CollabEdgeError && err.code === 'pro_required') {
        setNeedsPro(true);
      } else if (err instanceof Error && err.message.includes('pro_required')) {
        setNeedsPro(true);
      } else {
        setError(friendlyCollabError(err, t));
      }
    } finally {
      if (dev?.ephemeral) zeroCollabIdentity(dev.device);
      setBusy(false);
    }
  };

  const handlePasteLink = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return;
      setLinkText(text);
      setError(null);
      setAlreadyMemberSpaceId(null);
      setNeedsPro(false);
    } catch {
      /* clipboard permission blocked - the user can still paste into the field */
    }
  };

  return (
    <>
      <Modal
        title={isSeatMode || seatClaimed ? t('join.titleSeat') : t('join.titleSpace')}
        onClose={onClose}
        layer="z-[60]"
        className="max-w-lg p-6 space-y-4"
      >
        {seatClaimed ? (
          <>
            <Callout tone="success" title={t('join.seatActiveTitle')}>
              {t('join.seatActiveBody')}
            </Callout>
            <ModalFooter>
              <Button action="done" onClick={onClose} />
            </ModalFooter>
          </>
        ) : alreadyMemberSpaceId ? (
          <>
            <Callout tone="info" title={t('join.alreadyMemberTitle')}>
              {t('errors.alreadyMember')}
            </Callout>
            <ModalFooter>
              <Button action="cancel" onClick={onClose} />
              <Button
                action="open"
                variant="primary"
                onClick={() => {
                  onJoined({
                    spaceId: alreadyMemberSpaceId,
                    name: t('shell:spaces.sharedDefaultName'),
                    icon: null,
                    role: 'member',
                    memberCount: 2,
                    createdAt: Date.now(),
                  });
                  onClose();
                }}
              >
                {t('join.openSpace')}
              </Button>
            </ModalFooter>
          </>
        ) : needsPro ? (
          <>
            <Callout
              tone="warning"
              title={t('join.proRequiredTitle')}
              action={
                onOpenUpgrade ? (
                  <Button variant="primary" icon={<Sparkle aria-hidden="true" />} onClick={onOpenUpgrade}>
                    {t('settings:plan.upgradeToPro')}
                  </Button>
                ) : undefined
              }
            >
              {t('join.proRequiredBody')}
            </Callout>
            <ModalFooter>
              <Button variant="secondary" icon={<QrCode aria-hidden="true" />} onClick={() => setNeedsPro(false)}>
                {t('join.tryAnotherLink')}
              </Button>
              <Button action="done" onClick={onClose} />
            </ModalFooter>
          </>
        ) : waiting ? (
          <>
            <Callout tone="info" title={!waiting.words ? t('join.waitingOwnerTitle') : t('join.compareWordsTitle')}>
              {!waiting.words
                ? t('join.waitingForWords')
                : waiting.includesSeat
                  ? t('join.waitingWithSeat')
                  : t('join.waitingNoSeat')}
            </Callout>
            {waiting.words && (
              <div className="space-y-2 rounded-lg border border-divider bg-surface-0 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SectionEyebrow icon={Shield}>{t('join.verificationWords')}</SectionEyebrow>
                  {waiting.includesSeat && <Badge tone="success">{t('join.includesProSeat')}</Badge>}
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {waiting.words.map((w) => (
                    <div
                      key={w}
                      className="rounded-md border border-divider bg-surface-2 px-2 py-2 text-center font-mono text-compact font-semibold text-pn"
                    >
                      {w}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {!liveMode && (
              <Button
                variant="primary"
                icon={<UserPlus aria-hidden="true" />}
                onClick={() => {
                  void saveSpaceTrustAnchor({
                    spaceId: waiting.spaceId,
                    pinnedApprovers: [waiting.inviterDeviceId],
                    minRevision: 1,
                    minKeyVersion: 1,
                  }).then(() => {
                    onJoined({
                      spaceId: waiting.spaceId,
                      name: t('defaults.joinedSharedSpace'),
                      icon: null,
                      role: 'member',
                      memberCount: 2,
                      createdAt: Date.now(),
                    });
                    onClose();
                  });
                }}
              >
                {t('join.demoComplete')}
              </Button>
            )}
            <div className="space-y-2">
              <Button variant="secondary" icon={<X aria-hidden="true" />} className="w-full" onClick={onClose}>
                {t('common:actions.close')}
              </Button>
              <p className="text-center text-meta text-pn-muted">{t('join.closeKeepsWaiting')}</p>
            </div>
          </>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <p className="text-help text-pn-muted">
              {isSeatMode
                ? t('join.introSeat')
                : t('join.introSpace')}
            </p>
            {!isPro && !isSeatMode && (
              <Callout tone="info">
                {t('join.freeAccountHint')}
              </Callout>
            )}
            {error && <Callout tone="danger">{error}</Callout>}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-small font-medium text-pn">
                  {isSeatMode ? t('join.linkLabelSeat') : t('join.linkLabelSpace')}{' '}
                  <span className="text-danger" aria-hidden="true">*</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function' && (
                    <Button
                      type="button"
                      variant="secondary"
                      icon={<Copy aria-hidden="true" />}
                      onClick={() => void handlePasteLink()}
                    >
                      {t('join.pasteLink')}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    icon={<QrCode aria-hidden="true" />}
                    onClick={() => setScannerOpen(true)}
                  >
                    {t('join.scanQr')}
                  </Button>
                </div>
              </div>
              <TextField
                autoFocus
                aria-label={t('join.linkLabelSpace')}
                placeholder={t('join.linkPlaceholder')}
                value={linkText}
                onChange={(e) => setLinkText(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <span className="text-small font-medium text-pn">
                {isSeatMode ? t('join.nameLabelSeat') : t('join.nameLabelSpace')}
                {!isSeatMode && <> <span className="text-danger" aria-hidden="true">*</span></>}
              </span>
              <TextField
                required={!isSeatMode}
                aria-label={t('common:personaForm.displayName')}
                placeholder={t('defaults.yourName')}
                value={label}
                onChange={(e) => setLabel(clipGraphemes(e.target.value, SHARED_MEMBER_NAME_MAX))}
              />
              {!isSeatMode && (
                <p className="text-meta text-pn-muted">{t('join.nameRequiredHelp')}</p>
              )}
            </div>
            <ModalFooter>
              <Button action="cancel" onClick={onClose} />
              {isSeatMode ? (
                <Button type="submit" variant="primary" icon={<Check aria-hidden="true" />} disabled={busy || !linkText.trim()}>
                  {t('join.submitSeat')}
                </Button>
              ) : (
                <Button type="submit" action="next" variant="primary" disabled={busy || !linkText.trim() || !label.trim()}>
                  {t('auth:continue')}
                </Button>
              )}
            </ModalFooter>
          </form>
        )}
      </Modal>

      {scannerOpen && (
        <Suspense fallback={null}>
          <QrScannerModalLazy
            mode="collab"
            onScanned={(scanned) => {
              setLinkText(scanned);
              setError(null);
              setAlreadyMemberSpaceId(null);
              setNeedsPro(false);
              setScannerOpen(false);
            }}
            onClose={() => setScannerOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}
