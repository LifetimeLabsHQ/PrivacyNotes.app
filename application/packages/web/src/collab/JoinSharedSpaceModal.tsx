/**
 * Unified modal for joining a Shared Space (`#join-space=...`) or claiming a
 * standalone reusable Pro seat (`#seat=...`), via pasted link, deep link, or
 * in-app QR scan. Pins the SAS-verified inviter device ID before opening a Space.
 */

import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { collabVerificationWords, generateCollabSasNonce } from '@notes/shared/collab';
import { useAuth } from '../auth';
import { isDemoMode, proUnlocked } from '../demo';
import { Check, QrCode, Shield, Sparkle, UserPlus } from '../icons';
import { Badge, Button, Callout, Modal, ModalFooter, SectionEyebrow, TextField } from '../ui';
import { collabServerClient, type CollabEdgeConfig } from './collabClient';
import { collabEnabled } from './collabConfig';
import {
  verifyInviteAcceptResponse,
  verifyInviteReveal,
  type WaitingInviteJoin,
} from './collabSas';
import { loadOrCreateCollabDevice, saveSpaceTrustAnchor } from './collabStore';
import {
  formatCollabLinkUrl,
  parseCollabLinkInput,
  type ParsedCollabLink,
} from './joinLink';
import type { SharedSpaceSummary } from './sharedSpacesIndex';

const QrScannerModalLazy = lazy(() => import('../QrScannerModal').then((m) => ({ default: m.QrScannerModal })));

function friendlyCollabError(err: unknown, t: TFunction<'collab'>): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (msg.includes('already_pro')) return t('errors.alreadyPro');
  if (msg.includes('already_has_seat')) return t('errors.alreadyHasSeat');
  if (msg.includes('cannot_claim_own_seat')) return t('errors.cannotClaimOwnSeat');
  if (msg.includes('seat_link_invalid')) return t('errors.seatLinkInvalid');
  if (msg.includes('invite_invalid')) return t('errors.inviteInvalid');
  return msg || t('errors.actionFailed');
}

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
  const [label, setLabel] = useState(() => t('defaults.myDevice'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsPro, setNeedsPro] = useState(false);
  const [seatClaimed, setSeatClaimed] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [waiting, setWaiting] = useState<WaitingInviteJoin | null>(null);

  const isPro = proUnlocked(auth.status === 'authenticated' && Boolean(auth.isPro));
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

  const finishJoin = useEffectEvent((space: SharedSpaceSummary, granted: boolean) => {
    if (granted) onProGranted?.();
    onJoined(space);
    onClose();
  });

  useEffect(() => {
    if (!waiting || !liveMode) return;
    let stopped = false;
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const snap = await collabServerClient.list(edgeCfg());
        if (stopped) return;
        const device = await loadOrCreateCollabDevice();
        if (!waiting.words) {
          const joinRow = snap.pendingJoins?.find(
            (j) => j.id === waiting.inviteId && j.space_id === waiting.spaceId,
          );
          const check = verifyInviteReveal({ waiting, selfDevice: device, joinRow });
          if (check.status === 'tampered') {
            window.clearInterval(timer);
            setWaiting(null);
            setError(t('errors.inviteVerificationFailed'));
            return;
          }
          if (check.status === 'ready') {
            setWaiting((prev) => (prev && prev.inviteId === waiting.inviteId ? { ...prev, words: check.words } : prev));
          }
          // Never accept server membership before commit-reveal verification completes.
          return;
        }
        const found = snap.memberships.find(
          (m) => m.space_id === waiting.spaceId && m.device_id === device.deviceId,
        );
        if (found && !stopped) {
          if (found.wrapped_key.senderDeviceId !== waiting.inviterDeviceId) {
            window.clearInterval(timer);
            setWaiting(null);
            setError(t('errors.inviteVerificationFailed'));
            return;
          }
          await saveSpaceTrustAnchor({
            spaceId: waiting.spaceId,
            pinnedApprovers: [waiting.inviterDeviceId],
            wrapSender: { deviceId: waiting.inviterDeviceId, keyVersion: found.key_version },
            minRevision: 1,
            minKeyVersion: 1,
          });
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
        polling = false;
      }
    };
    void poll();
    const timer = window.setInterval(poll, 2500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [waiting, liveMode, edgeCfg, t]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setNeedsPro(false);
    const parsed = parseCollabLinkInput(linkText);
    if (!parsed) {
      setError(t('errors.invalidLink'));
      return;
    }

    setBusy(true);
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

      const device = await loadOrCreateCollabDevice();
      if (liveMode) {
        const cfg = edgeCfg();
        await collabServerClient.registerDevice(cfg, device, label.trim() || 'Web');
        const inviteeNonce = generateCollabSasNonce();
        const res = await collabServerClient.acceptInvite(cfg, {
          inviteToken: parsed.inviteToken,
          deviceId: device.deviceId,
          boxPublicHex: device.boxPublicHex,
          inviteeNonce,
          label: label.trim() || t('defaults.collaborator'),
        });
        if (!res.inviterDeviceId || !res.inviterBoxHex) {
          throw new Error(t('errors.inviterKeyMissing'));
        }
        if (!verifyInviteAcceptResponse({ parsed, response: res })) {
          throw new Error(t('errors.inviteVerificationFailed'));
        }
        setWaiting({
          inviteId: res.inviteId,
          spaceId: res.spaceId,
          inviterDeviceId: res.inviterDeviceId,
          inviterBoxHex: res.inviterBoxHex,
          inviterCommit: parsed.inviterCommit,
          inviteeNonce,
          words: null,
          includesSeat: Boolean(res.includesSeat),
        });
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
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('pro_required')) {
        setNeedsPro(true);
      } else {
        setError(friendlyCollabError(err, t));
      }
    } finally {
      setBusy(false);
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
            <Callout tone="info" title={t('join.waitingTitle')}>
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
            <ModalFooter>
              <Button action="cancel" onClick={onClose} />
            </ModalFooter>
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
              <div className="flex items-center justify-between gap-2">
                <span className="text-small font-medium text-pn-muted">
                  {isSeatMode ? t('join.linkLabelSeat') : t('join.linkLabelSpace')}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  icon={<QrCode aria-hidden="true" />}
                  onClick={() => setScannerOpen(true)}
                >
                  {t('join.scanQr')}
                </Button>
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
              <span className="text-small font-medium text-pn-muted">
                {isSeatMode ? t('join.nameLabelSeat') : t('join.nameLabelSpace')}
              </span>
              <TextField
                aria-label={t('common:personaForm.displayName')}
                placeholder={t('defaults.myDevice')}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </div>
            <ModalFooter>
              <Button action="cancel" onClick={onClose} />
              <Button
                type="submit"
                variant="primary"
                icon={isSeatMode ? <Check aria-hidden="true" /> : <Shield aria-hidden="true" />}
                disabled={busy || !linkText.trim()}
              >
                {isSeatMode ? t('join.submitSeat') : t('join.submitSpace')}
              </Button>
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
