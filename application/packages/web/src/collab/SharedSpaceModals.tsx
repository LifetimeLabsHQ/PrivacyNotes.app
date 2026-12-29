/**
 * Invite (QR + real/demo 4-word SAS + pending approvals) and People
 * (roles, Backup Admin toggle, device approvals, departed prompts, armed kick,
 * export, leave/close) modals for Shared Spaces using canonical `ui` parts.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QRCodeSVG } from 'qrcode.react';
import type { CollabDeviceIdentity } from '@notes/shared/collab';
import {
  ArrowLeft,
  Check,
  DownloadSimple,
  Key,
  LockSimple,
  PencilSimple,
  Shield,
  ShieldCheck,
  SignOut,
  SquaresFour,
  Trash,
  UserPlus,
  UsersThree,
  X,
} from '../icons';
import { ConfirmModal } from '../ConfirmModal';
import { clipGraphemes } from '../clipText';
import { isSpaceSection, SPACE_NAME_MAX, SPACE_SECTIONS, type SpaceSection } from '../spaces';
import { SETTINGS_CARD, SETTINGS_CARD_GRID, SETTINGS_CARD_ON, SETTINGS_CARD_REST, SETTINGS_HELP } from '../settingsUI';
import { SharedSpaceGlyph, SpaceIconPicker } from '../SpaceSwitch';
import { viewRows } from '../viewRows';
import { Badge, Button, Callout, CopyButton, DeleteButton, FieldLabel, GlyphTile, IconButton, InlineRenameField, Modal, ModalFooter, SectionEyebrow, Select, SettingsSegmented, Switch } from '../ui';
import { formatRelative } from '../intlFormat';
import type { useBrowserAutofill } from './useBrowserAutofill';
import type { SharedLandingView } from './sharedSpaceModel';
import type {
  ServerDepartedMemberRow,
  ServerDeviceApprovalRow,
  ServerSharedInviteRow,
} from './collabClient';
import type { VerifiedApprovalSas, VerifiedInviteSas } from './collabSas';
import type { EncryptedYjsSessionStatus } from './encryptedYjsSession';
import { admissionBlocker } from './useSharedSpaceMembers';
import { buildSharedSpaceInviteUrl } from './joinLink';

export interface ActiveInviteLink {
  inviteId: string;
  inviteToken: string;
  inviterCommit: string;
  expiresAt: string;
  seatId?: string | null;
}

const DEMO_INVITE_COMMIT = '11'.repeat(32);

export function SharedSpaceInviteModal({
  spaceName,
  spaceId,
  selfDeviceId,
  deviceCount,
  liveMode,
  activeInvite,
  pendingInvites,
  verifiedInvites = {},
  availableSeatIds = [],
  sasWords,
  partnerAdmitted,
  onCreateInvite,
  onAdmitServerInvite,
  onRevokeInvite,
  onAdmitDemoPartner,
  onClose,
}: {
  spaceName: string;
  spaceId: string;
  selfDeviceId: string;
  deviceCount: number;
  liveMode: boolean;
  activeInvite: ActiveInviteLink | null;
  pendingInvites: readonly ServerSharedInviteRow[];
  verifiedInvites?: Readonly<Record<string, VerifiedInviteSas>>;
  availableSeatIds?: readonly string[];
  sasWords: [string, string, string, string] | null;
  partnerAdmitted: boolean;
  onCreateInvite: (seatId?: string) => Promise<void>;
  onAdmitServerInvite: (invite: ServerSharedInviteRow, role: 'member' | 'backup') => Promise<void>;
  onRevokeInvite: (inviteId: string) => Promise<void>;
  onAdmitDemoPartner: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation('collab');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [includeSeat, setIncludeSeat] = useState(false);
  const blocker = admissionBlocker(deviceCount);
  const spareSeatId = availableSeatIds[0];
  const createWithSeat = () => onCreateInvite(includeSeat && spareSeatId ? spareSeatId : undefined);
  const inviteLink = activeInvite
    ? buildSharedSpaceInviteUrl(spaceId, activeInvite.inviteToken, activeInvite.inviterCommit)
    : !liveMode
      ? buildSharedSpaceInviteUrl(spaceId, 'demo-one-use-token-000000000000', DEMO_INVITE_COMMIT)
      : null;

  const acceptedInvites = pendingInvites.filter(
    (inv) => inv.status === 'accepted' && inv.invitee_device_id && inv.invitee_box_hex,
  );

  const runAction = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.actionFailed'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Modal title={t('invite.title', { spaceName })} onClose={onClose} layer="z-[60]" className="max-w-lg p-6 space-y-4">
      <p className="text-help text-pn-muted">
        {t('invite.intro')}
      </p>

      {error && <Callout tone="danger">{error}</Callout>}
      {blocker && <Callout tone="warning">{blocker}</Callout>}

      {liveMode && availableSeatIds.length > 0 && (
        <div className="rounded-lg border border-divider bg-surface-0 px-3 py-2">
          <Switch
            label={t('invite.includeSeatLabel')}
            description={t('invite.includeSeatDesc', { available: availableSeatIds.length })}
            checked={includeSeat}
            onChange={setIncludeSeat}
          />
        </div>
      )}

      {inviteLink ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-divider bg-surface-0 p-4 sm:flex-row">
          <div className="shrink-0 rounded-lg bg-white p-2">
            <QRCodeSVG value={inviteLink} size={112} level="M" />
          </div>
          <div className="flex w-full min-w-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <SectionEyebrow icon={UserPlus}>{t('invite.oneUseLink')}</SectionEyebrow>
              {activeInvite?.seatId && <Badge tone="success">{t('join.includesProSeat')}</Badge>}
            </div>
            <div dir="ltr" className="truncate rounded-md border border-divider bg-surface-2 px-2.5 py-1.5 font-mono text-meta text-pn">
              {inviteLink}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <CopyButton value={inviteLink} label={t('invite.copyInviteLink')} />
              {liveMode && (
                <Button
                  variant="secondary"
                  icon={<UserPlus aria-hidden="true" />}
                  disabled={busyId === 'create'}
                  onClick={() => void runAction('create', createWithSeat)}
                >
                  {t('seats.newLink')}
                </Button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-divider bg-surface-0 p-4">
          <SectionEyebrow icon={UserPlus}>{t('invite.generateHeading')}</SectionEyebrow>
          <p className="text-help text-pn-muted">
            {t('invite.generateHint')}
          </p>
          <Button
            variant="primary"
            icon={<UserPlus aria-hidden="true" />}
            disabled={busyId === 'create'}
            onClick={() => void runAction('create', createWithSeat)}
          >
            {t('invite.generateButton')}
          </Button>
        </div>
      )}

      {liveMode ? (
        <div className="space-y-2">
          <SectionEyebrow icon={Shield}>{t('invite.waitingHeading', { n: acceptedInvites.length })}</SectionEyebrow>
          {acceptedInvites.length === 0 ? (
            <p className="rounded-lg border border-divider bg-surface-0 p-3 text-help text-pn-muted">
              {t('invite.waitingEmpty')}
            </p>
          ) : (
            acceptedInvites.map((inv) => {
              const verified = verifiedInvites[inv.id] ?? (
                inv.inviter_device_id !== selfDeviceId
                  ? { status: 'other-device' as const }
                  : { status: 'verifying' as const }
              );
              const words = verified.status === 'ready' ? verified.words : null;
              return (
                <div key={inv.id} className="space-y-2 rounded-lg border border-divider bg-surface-0 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-row font-medium text-pn">{inv.invitee_label || t('defaults.collaborator')}</span>
                      {inv.seat_id && <Badge tone="success">{t('join.includesProSeat')}</Badge>}
                    </div>
                    <span className="font-mono text-meta text-pn-muted">dev:{inv.invitee_device_id!.slice(0, 10)}</span>
                  </div>
                  {words ? (
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                      {words.map((w) => (
                        <div key={w} className="rounded bg-surface-2 px-2 py-1.5 text-center font-mono text-compact font-semibold text-pn">
                          {w}
                        </div>
                      ))}
                    </div>
                  ) : verified.status === 'tampered' ? (
                    <Callout tone="danger">
                      {t('invite.verificationTampered')}
                    </Callout>
                  ) : verified.status === 'missing-local' ? (
                    <Callout tone="warning">
                      {t('invite.inviterKeyMissing')}
                    </Callout>
                  ) : verified.status === 'verifying' ? (
                    <p className="text-help text-pn-muted">{t('invite.verifyingWords')}</p>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {verified.status === 'other-device' && (
                      <span className="me-auto text-meta text-pn-muted">
                        {t('invite.otherDeviceHint')}
                      </span>
                    )}
                    <Button
                      variant="secondary"
                      icon={<X aria-hidden="true" />}
                      disabled={busyId === inv.id}
                      onClick={() => void runAction(inv.id, () => onRevokeInvite(inv.id))}
                    >
                      {t('invite.decline')}
                    </Button>
                    <Button
                      variant="primary"
                      icon={<Check aria-hidden="true" />}
                      disabled={!!blocker || busyId === inv.id || verified.status !== 'ready'}
                      onClick={() => void runAction(inv.id, () => onAdmitServerInvite(inv, 'member'))}
                    >
                      {inv.seat_id ? t('invite.admitWithSeat') : t('invite.admit')}
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <>
          <div className="space-y-2 rounded-lg border border-divider bg-surface-0 p-4">
            <SectionEyebrow icon={Shield}>{t('invite.compareWords')}</SectionEyebrow>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {sasWords?.map((word) => (
                <div
                  key={word}
                  className="rounded-md border border-divider bg-surface-2 px-2 py-2 text-center font-mono text-compact font-semibold text-pn"
                >
                  {word}
                </div>
              ))}
            </div>
          </div>

          {!partnerAdmitted ? (
            <Callout
              tone="info"
              title={t('invite.demoPartnerTitle')}
              action={
                <Button variant="primary" icon={<UserPlus aria-hidden="true" />} disabled={!!blocker || busyId === 'demo'} onClick={() => void runAction('demo', onAdmitDemoPartner)}>
                  {t('invite.demoAdmitPartner')}
                </Button>
              }
            >
              {t('invite.demoPartnerBody')}
            </Callout>
          ) : (
            <Callout tone="success" title={t('invite.demoAdmittedTitle')}>
              {t('invite.demoAdmittedBody', { spaceName })}
            </Callout>
          )}
        </>
      )}

      <ModalFooter>
        <Button action="done" onClick={onClose} />
      </ModalFooter>
    </Modal>
  );
}

export type SharedSpaceModalTab = 'members' | 'settings';

export function SharedSpacePeopleModal({
  spaceName,
  spaceIcon = null,
  initialTab = 'members',
  autofill,
  browserAutofill,
  selfDevice,
  selfPubkey,
  selfRole,
  keyVersion,
  members,
  deviceApprovals,
  verifiedApprovals = {},
  departedMembers,
  hiddenSections = [],
  defaultView = 'home',
  onRenameSpace,
  onChangeSpaceIcon,
  onToggleSection,
  onChangeDefaultView,
  onSetRole,
  onRemoveMember,
  onChallengeDevice,
  onApproveDevice,
  onDenyDevice,
  onInvite,
  onExport,
  onLeaveSpace,
  onCloseSpace,
  onClose,
}: {
  spaceName: string;
  spaceIcon?: string | null;
  initialTab?: SharedSpaceModalTab;
  browserAutofill?: ReturnType<typeof useBrowserAutofill>['settings'];
  autofill?: { enabled: boolean; ready: boolean; set: (checked: boolean) => void };
  selfDevice: CollabDeviceIdentity;
  selfPubkey: string | null;
  selfRole: 'owner' | 'backup' | 'member';
  keyVersion: number;
  members: EncryptedYjsSessionStatus['members'];
  deviceApprovals: readonly ServerDeviceApprovalRow[];
  verifiedApprovals?: Readonly<Record<string, VerifiedApprovalSas>>;
  departedMembers: readonly ServerDepartedMemberRow[];
  hiddenSections?: readonly SpaceSection[];
  defaultView?: SharedLandingView;
  onRenameSpace?: (name: string) => void;
  onChangeSpaceIcon?: (icon: string | null) => void;
  onToggleSection?: (section: SpaceSection, visible: boolean) => void;
  onChangeDefaultView?: (view: SharedLandingView) => void;
  onSetRole: (deviceId: string, role: 'backup' | 'member') => Promise<void>;
  onRemoveMember: (deviceId: string) => Promise<void>;
  onChallengeDevice: (approval: ServerDeviceApprovalRow) => Promise<void>;
  onApproveDevice: (approval: ServerDeviceApprovalRow, rotateKey: boolean, selectedDeviceId?: string) => Promise<void>;
  onDenyDevice: (approvalId: string) => Promise<void>;
  onInvite?: () => void;
  onExport: () => void;
  onLeaveSpace: () => Promise<void>;
  onCloseSpace: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation(['collab', 'common', 'settings', 'security', 'trackers']);
  const { t: tShell } = useTranslation('shell');
  const [tab, setTab] = useState<SharedSpaceModalTab>(initialTab);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(spaceName);
  const [pickingIcon, setPickingIcon] = useState(false);
  const [confirmExit, setConfirmExit] = useState<'close' | 'leave' | null>(null);
  const [selectedDevices, setSelectedDevices] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canManage = selfRole === 'owner' || selfRole === 'backup';
  const sectionRows = viewRows(tShell).filter((r) => isSpaceSection(r.key));
  const hiddenSet = new Set<SpaceSection>(hiddenSections);
  const enabledSectionRows = sectionRows.filter((r) => !hiddenSet.has(r.key as SpaceSection));
  const onlyOneSectionLeft = SPACE_SECTIONS.length - hiddenSet.size <= 1;
  const resolvedDefaultLabel = defaultView === 'home'
    ? tShell('tagsRail.allItems')
    : (enabledSectionRows.find((r) => r.key === defaultView)?.label ?? tShell('tagsRail.allItems'));

  const runAction = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errors.actionFailed'));
    } finally {
      setBusyId(null);
    }
  };

  const commitRename = () => {
    const clean = nameDraft.trim();
    if (clean && clean !== spaceName) onRenameSpace?.(clean);
    setRenaming(false);
  };

  return (
    <>
      <Modal title={t('people.modalTitle', { spaceName })} onClose={onClose} layer="z-[60]" className="max-w-lg p-6 space-y-4">
        <SettingsSegmented
          fill
          label={t('people.modalTitle', { spaceName })}
          value={tab}
          onChange={(v) => setTab(v as SharedSpaceModalTab)}
          options={[
            { value: 'members', label: t('people.membersTab', { n: members.length }) },
            { value: 'settings', label: tShell('spaces.spaceSettings') },
          ]}
        />

        {error && <Callout tone="danger">{error}</Callout>}

        {tab === 'members' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionEyebrow icon={UsersThree}>{t('people.approvedDevices', { n: members.length })}</SectionEyebrow>
              <div className="flex items-center gap-2">
                <Badge tone="neutral" icon={<Key aria-hidden="true" />}>
                  {t('people.spaceKeyVersion', { version: keyVersion })}
                </Badge>
                {onInvite && (
                  <Button variant="primary" icon={<UserPlus aria-hidden="true" />} onClick={onInvite}>
                    {t('workspace.invite')}
                  </Button>
                )}
              </div>
            </div>

            <div className="divide-y divide-divider rounded-lg border border-divider bg-surface-0">
              {members.map((m) => {
                const isSelf = m.deviceId === selfDevice.deviceId;
                const canRemoveRow = canManage && !isSelf && !(selfRole === 'backup' && m.role === 'owner');
                return (
                  <div key={m.deviceId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span dir="auto" className="truncate text-row font-medium text-pn">{m.label}</span>
                        <Badge tone={m.role === 'owner' ? 'info' : m.role === 'backup' ? 'success' : 'neutral'}>
                          {t(`roles.${m.role}`)}
                        </Badge>
                      </div>
                      <div className="font-mono text-meta text-pn-muted">dev:{m.deviceId.slice(0, 12)}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {selfRole === 'owner' && !isSelf && !m.grantOnly && m.role !== 'owner' && (
                        <Button
                          variant="secondary"
                          icon={<ShieldCheck aria-hidden="true" />}
                          disabled={busyId === m.deviceId}
                          onClick={() => void runAction(m.deviceId, () => onSetRole(m.deviceId, m.role === 'backup' ? 'member' : 'backup'))}
                        >
                          {m.role === 'backup' ? t('roles.member') : t('roles.backup')}
                        </Button>
                      )}
                      {canRemoveRow ? (
                        <DeleteButton
                          label={t('people.removeMember', { name: m.label })}
                          confirmLabel={t('people.rotateKeyConfirm')}
                          onConfirm={() => void runAction(m.deviceId, () => onRemoveMember(m.deviceId))}
                        />
                      ) : isSelf ? (
                        <Badge tone="success">{t('settings:devices.thisDevice')}</Badge>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>

            {canManage && departedMembers.length > 0 && (
              <div className="space-y-2">
                <SectionEyebrow icon={Key}>{t('people.leftRecently', { n: departedMembers.length })}</SectionEyebrow>
                {departedMembers.map((dep) => (
                  <div key={dep.device_id} className="flex items-center justify-between gap-2 rounded-lg border border-divider bg-surface-0 px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-row font-medium text-pn">{t('people.deviceLeft')}</div>
                      <div className="font-mono text-meta text-pn-muted">dev:{dep.device_id.slice(0, 12)}</div>
                    </div>
                    <Button
                      variant="secondary"
                      icon={<Key aria-hidden="true" />}
                      disabled={busyId === dep.device_id}
                      onClick={() => void runAction(dep.device_id, () => onRemoveMember(dep.device_id))}
                    >
                      {t('people.rotateKey')}
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {(() => {
              const visibleApprovals = canManage
                ? deviceApprovals
                : deviceApprovals.filter((req) => Boolean(selfPubkey && req.pubkey === selfPubkey));
              if (visibleApprovals.length === 0) return null;
              return (
                <div className="space-y-2">
                  <SectionEyebrow icon={Shield}>{t('people.pendingApprovals', { n: visibleApprovals.length })}</SectionEyebrow>
                  {visibleApprovals.map((req) => {
                    const verified = verifiedApprovals[req.id] ?? { status: 'needs-challenge' as const };
                    const words = verified.status === 'ready' ? verified.words : null;
                    const isSelfNewDevice = Boolean(selfPubkey && req.pubkey === selfPubkey);
                    const candidates = members.filter(m => m.deviceId !== selfDevice.deviceId && m.role !== 'owner');
                    const selected = candidates.find(m => m.deviceId === selectedDevices[req.id]);
                    const role = isSelfNewDevice ? selfRole : selected?.role;
                    return (
                      <div key={req.id} className="space-y-2 rounded-lg border border-divider bg-surface-0 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-row font-medium text-pn">{req.requester_label || t('security:custody.rowDevice')}</span>
                          <Badge tone={isSelfNewDevice ? 'info' : 'warning'}>
                            {isSelfNewDevice ? t('people.yourNewDevice') : t('people.memberDeviceRequest')}
                          </Badge>
                        </div>
                        {words ? (
                          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                            {words.map((w) => (
                              <div key={w} className="rounded bg-surface-2 px-2 py-1 text-center font-mono text-compact font-semibold text-pn">
                                {w}
                              </div>
                            ))}
                          </div>
                        ) : verified.status === 'tampered' || verified.status === 'missing-local' ? (
                          <Callout tone="danger">{t('people.approvalTampered')}</Callout>
                        ) : verified.status === 'other-device' ? (
                          <p className="text-help text-pn-muted">{t('people.approvalOtherDevice')}</p>
                        ) : verified.status === 'waiting-reveal' ? (
                          <p className="text-help text-pn-muted">{t('people.waitingDeviceWords')}</p>
                        ) : null}
                        {words && !isSelfNewDevice && (
                          <div>
                            <FieldLabel htmlFor={`approval-device-${req.id}`}>{t('people.chooseExistingDevice')}</FieldLabel>
                            <Select
                              id={`approval-device-${req.id}`}
                              value={selected?.deviceId ?? ''}
                              onChange={(e) => setSelectedDevices({ ...selectedDevices, [req.id]: e.target.value })}
                            >
                              <option value="">{tShell('dashboard.choose')}</option>
                              {candidates.map(m => (
                                <option key={m.deviceId} value={m.deviceId}>{m.label} (dev:{m.deviceId.slice(0, 12)})</option>
                              ))}
                            </Select>
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {words && role && <Badge tone={role === 'member' ? 'neutral' : 'warning'}>{t(`roles.${role}`)}</Badge>}
                          <Button
                            variant="secondary"
                            icon={<X aria-hidden="true" />}
                            disabled={busyId === req.id}
                            onClick={() => void runAction(req.id, () => onDenyDevice(req.id))}
                          >
                            {t('security:releaseApproval.deny')}
                          </Button>
                          {verified.status === 'needs-challenge' ? (
                            <Button
                              variant="primary"
                              icon={<Shield aria-hidden="true" />}
                              disabled={busyId === req.id}
                              onClick={() => void runAction(req.id, () => onChallengeDevice(req))}
                            >
                              {t('people.startVerification')}
                            </Button>
                          ) : isSelfNewDevice ? (
                            <Button
                              variant="primary"
                              icon={<Check aria-hidden="true" />}
                              disabled={busyId === req.id || verified.status !== 'ready'}
                              onClick={() => void runAction(req.id, () => onApproveDevice(req, false))}
                            >
                              {t('people.approveDevice')}
                            </Button>
                          ) : (
                            <>
                              <Button
                                variant="secondary"
                                icon={<Check aria-hidden="true" />}
                                disabled={busyId === req.id || verified.status !== 'ready' || !selected}
                                onClick={() => void runAction(req.id, () => onApproveDevice(req, false, selected?.deviceId))}
                              >
                                {t('people.addDevice')}
                              </Button>
                              <Button
                                variant="primary"
                                icon={<Key aria-hidden="true" />}
                                disabled={busyId === req.id || verified.status !== 'ready' || !selected}
                                onClick={() => void runAction(req.id, () => onApproveDevice(req, true, selected?.deviceId))}
                              >
                                {t('people.lostDeviceRotate')}{selected && ` (dev:${selected.deviceId.slice(0, 12)})`}
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            <Callout tone="warning">
              {t('people.removeWarning')}
            </Callout>
          </div>
        ) : (
          <div className="space-y-4">
            {browserAutofill && (
              <div className="space-y-2">
                <SectionEyebrow icon={Shield}>{t('people.autofill')}</SectionEyebrow>
                {browserAutofill.failed && <Callout tone="danger">{t('people.autofillError')}</Callout>}
                {!browserAutofill.failed && (
                  <p className="text-help text-pn-muted">
                    {!browserAutofill.choices ? t('common:state.loading') :
                      browserAutofill.choices.length ? t('people.autofillBrowser') : t('people.autofillPair')}
                  </p>
                )}
                {browserAutofill.choices?.map(row => (
                  <Switch
                    key={row.id}
                    label={row.label}
                    description={row.elsewhere ? t('people.autofillElsewhere') : t('settings:devices.added', { time: formatRelative(row.added) })}
                    checked={!!row.grant}
                    disabled={browserAutofill.busy || (!browserAutofill.available && !row.grant)}
                    onChange={checked => void browserAutofill.toggle(row, checked)}
                  />
                ))}
              </div>
            )}
            {autofill && (
              <Switch
                label={t('people.autofill')}
                description={t('people.autofillPhone')}
                checked={autofill.enabled}
                disabled={!autofill.ready && !autofill.enabled}
                onChange={autofill.set}
              />
            )}
            <div className="flex items-center gap-3 rounded-lg border border-divider bg-surface-0 px-3 py-2.5">
              {onChangeSpaceIcon ? (
                <IconButton
                  label={t('trackers:config.chooseIcon')}
                  onClick={() => setPickingIcon(true)}
                  className="!h-9 !w-9 shrink-0 hover:!bg-transparent"
                >
                  <GlyphTile size={36} color="var(--color-accent)">
                    <SharedSpaceGlyph icon={spaceIcon} size={18} />
                  </GlyphTile>
                </IconButton>
              ) : (
                <GlyphTile size={36} color="var(--color-accent)">
                  <SharedSpaceGlyph icon={spaceIcon} size={18} />
                </GlyphTile>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-meta font-medium text-pn-muted">{t('people.spaceNameLabel')}</div>
                {renaming ? (
                  <InlineRenameField
                    value={nameDraft}
                    aria-label={t('people.spaceNameLabel')}
                    onFocus={(e) => e.currentTarget.select()}
                    onValueChange={(v) => setNameDraft(clipGraphemes(v, SPACE_NAME_MAX))}
                    onCommit={commitRename}
                    onCancel={() => {
                      setNameDraft(spaceName);
                      setRenaming(false);
                    }}
                    className="w-full rounded-md bg-track border border-accent px-2 py-0.5 text-body font-medium text-pn focus:outline-none"
                  />
                ) : (
                  <div dir="auto" className="truncate text-body font-semibold text-pn">{spaceName}</div>
                )}
              </div>
              {onRenameSpace && !renaming && (
                <IconButton
                  label={t('common:actions.rename')}
                  onClick={() => {
                    setNameDraft(spaceName);
                    setRenaming(true);
                  }}
                >
                  <PencilSimple aria-hidden="true" />
                </IconButton>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SectionEyebrow icon={SquaresFour}>{t('people.sectionsHeading')}</SectionEyebrow>
                <span className="text-meta text-pn-muted">
                  {onToggleSection ? t('people.sectionsOwnerHint') : t('people.sectionsMemberHint')}
                </span>
              </div>
              <div className={SETTINGS_CARD_GRID} role="group" aria-label={t('people.sectionsHeading')}>
                {sectionRows.map((r) => {
                  const sec = r.key as SpaceSection;
                  const on = !hiddenSet.has(sec);
                  const disabled = !onToggleSection || (on && onlyOneSectionLeft);
                  return (
                    <button
                      key={sec}
                      type="button"
                      aria-pressed={on}
                      disabled={disabled}
                      data-shared-section-tile={sec}
                      onClick={() => onToggleSection?.(sec, !on)}
                      className={`${SETTINGS_CARD} ${disabled ? 'cursor-default' : 'cursor-pointer'} ${on ? SETTINGS_CARD_ON : SETTINGS_CARD_REST}`}
                    >
                      <span className={on ? 'shrink-0 text-accent' : 'shrink-0 text-pn-muted opacity-55'}>
                        <r.icon size={16} aria-hidden="true" />
                      </span>
                      <span className={`min-w-0 flex-1 truncate text-small font-medium ${on ? 'text-pn' : 'text-pn-muted'}`}>
                        {r.label}
                      </span>
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          on ? 'border-accent bg-accent text-white' : 'border-divider bg-surface-0 text-transparent'
                        }`}
                      >
                        {on && <Check size={11} weight="bold" />}
                      </span>
                    </button>
                  );
                })}
              </div>
              {enabledSectionRows.length > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-divider bg-surface-0 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-small font-medium text-pn">{t('people.openOnLabel')}</div>
                    <div className={SETTINGS_HELP}>{t('people.openOnDesc')}</div>
                  </div>
                  {onChangeDefaultView ? (
                    <Select
                      size="sm"
                      aria-label={t('people.openOnLabel')}
                      value={defaultView}
                      onChange={(e) => onChangeDefaultView(e.target.value as SharedLandingView)}
                    >
                      <option value="home">{tShell('tagsRail.allItems')}</option>
                      {enabledSectionRows.map((r) => (
                        <option key={r.key} value={r.key}>{r.label}</option>
                      ))}
                    </Select>
                  ) : (
                    <Badge tone="neutral">{resolvedDefaultLabel}</Badge>
                  )}
                </div>
              )}
              <p className={`flex items-start gap-1.5 ${SETTINGS_HELP}`}>
                <LockSimple size={14} className="mt-0.5 shrink-0 text-pn-muted" aria-hidden="true" />
                <span>{t('people.privacyBoundaryNote')}</span>
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-divider pt-3">
              <Button variant="secondary" icon={<DownloadSimple aria-hidden="true" />} onClick={onExport}>
                {t('people.exportSpace')}
              </Button>
              {selfRole === 'owner' ? (
                <Button
                  variant="danger"
                  icon={<Trash aria-hidden="true" />}
                  disabled={busyId === 'close'}
                  onClick={() => setConfirmExit('close')}
                >
                  {t('people.closeSpace')}
                </Button>
              ) : (
                <Button
                  variant="danger"
                  icon={<SignOut aria-hidden="true" />}
                  disabled={busyId === 'leave'}
                  onClick={() => setConfirmExit('leave')}
                >
                  {t('people.leaveSpace')}
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>
      {confirmExit && (
        <ConfirmModal
          layer="z-[70]"
          variant="danger"
          focusCancel
          title={confirmExit === 'close' ? t('people.closeSpaceConfirm') : t('people.leaveSpaceConfirm')}
          confirmLabel={confirmExit === 'close' ? t('people.closeSpace') : t('people.leaveSpace')}
          confirmIcon={confirmExit === 'close' ? Trash : SignOut}
          onConfirm={() => void runAction(confirmExit, confirmExit === 'close' ? onCloseSpace : onLeaveSpace)}
          onClose={() => setConfirmExit(null)}
        >
          {confirmExit === 'close'
            ? t('people.closeSpaceBody', { spaceName })
            : t('people.leaveSpaceBody', { spaceName })}
        </ConfirmModal>
      )}
      {pickingIcon && onChangeSpaceIcon && (
        <SpaceIconPicker
          name={spaceName}
          icon={spaceIcon}
          defaultIcon="cube"
          onPick={(next) => onChangeSpaceIcon(next)}
          onClose={() => setPickingIcon(false)}
        />
      )}
    </>
  );
}

export function DeviceApprovalGate({
  spaceName,
  approvalError,
  approvalPending,
  approvalWords,
  approvalConfirmed,
  onConfirmWords,
  onRequestApproval,
  onExit,
}: {
  spaceName: string;
  approvalError: string | null;
  approvalPending: boolean;
  approvalWords: [string, string, string, string] | null;
  approvalConfirmed: boolean;
  onConfirmWords: () => Promise<void>;
  onRequestApproval: () => Promise<void>;
  onExit: () => void;
}) {
  const { t } = useTranslation('collab');
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 bg-surface-0 p-6">
      <div className="max-w-md space-y-4 rounded-xl border border-divider bg-surface-1 p-6">
        <div className="flex items-center gap-2 text-title font-semibold text-pn">
          <Shield className="text-accent" aria-hidden="true" />
          <span>{t('approval.title', { spaceName })}</span>
        </div>
        <p className="text-body text-pn-muted">
          {t('approval.body')}
        </p>
        {approvalError && <Callout tone="danger">{approvalError}</Callout>}
        {approvalWords ? (
          <div className="space-y-2 rounded-lg border border-divider bg-surface-0 p-3">
            <div className="text-small font-medium text-pn">{t('approval.wordsLabel')}</div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {approvalWords.map((w) => (
                <div key={w} className="rounded bg-surface-2 px-2 py-1.5 text-center font-mono text-compact font-semibold text-pn">
                  {w}
                </div>
              ))}
            </div>
            {approvalConfirmed ? (
              <p className="text-meta text-pn-muted">{t('approval.waitingHint')}</p>
            ) : (
              <Button action="confirm" onClick={() => void onConfirmWords()}>{t('approval.confirmWordsButton')}</Button>
            )}
          </div>
        ) : approvalPending ? (
          <Callout tone="info">
            {t('approval.waitingApproverHint')}
          </Callout>
        ) : (
          <Button variant="primary" icon={<Shield aria-hidden="true" />} onClick={() => void onRequestApproval()}>
            {t('approval.requestButton')}
          </Button>
        )}
        <Button variant="secondary" icon={<ArrowLeft aria-hidden="true" />} onClick={onExit}>
          {t('approval.backToMySpaces')}
        </Button>
      </div>
    </div>
  );
}
