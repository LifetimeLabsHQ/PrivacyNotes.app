/**
 * Invite (QR + 4-word check + pending approvals) and People (grouped members,
 * inline member renames, pending joins, space settings, export, leave/close)
 * modals for Shared Spaces using canonical `ui` parts.
 */

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QRCodeSVG } from 'qrcode.react';
import type { CollabDeviceIdentity } from '@notes/shared/collab';
import {
  ArrowLeft,
  ArrowSquareOut,
  ArrowsClockwise,
  Check,
  Copy,
  DownloadSimple,
  LockSimple,
  PencilSimple,
  Shield,
  SignOut,
  SquaresFour,
  Trash,
  UserPlus,
  UsersThree,
  X,
} from '../icons';
import { useCopyToClipboard } from '../clipboard';
import { ConfirmModal } from '../ConfirmModal';
import { clipGraphemes } from '../clipText';
import { isSpaceSection, SPACE_NAME_MAX, SPACE_SECTIONS, type SpaceSection } from '../spaces';
import { SETTINGS_CARD, SETTINGS_CARD_GRID, SETTINGS_CARD_ON, SETTINGS_CARD_REST, SETTINGS_HELP } from '../settingsUI';
import { SharedSpaceGlyph, SpaceIconPicker } from '../SpaceSwitch';
import { viewRows } from '../viewRows';
import { Badge, Button, ButtonRow, Callout, CopyButton, DeleteButton, GlyphTile, IconButton, InlineRenameField, Modal, ModalFooter, SectionEyebrow, Select, SettingsSegmented, Switch } from '../ui';
import { formatRelative } from '../intlFormat';
import type { useBrowserAutofill } from './useBrowserAutofill';
import {
  resolveSharedMemberName,
  SHARED_MEMBER_NAME_MAX,
  type SharedLandingView,
} from './sharedSpaceModel';
import type { ServerDepartedMemberRow, ServerSharedInviteRow } from './collabClient';
import { friendlyCollabError } from './collabErrors';
import type { VerifiedInviteSas } from './collabSas';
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

function PendingInviteCards({
  acceptedInvites,
  selfDeviceId,
  verifiedInvites,
  blocker,
  busyId,
  onRevokeInvite,
  onAdmitServerInvite,
  runAction,
}: {
  acceptedInvites: readonly ServerSharedInviteRow[];
  selfDeviceId: string;
  verifiedInvites: Readonly<Record<string, VerifiedInviteSas>>;
  blocker: string | null;
  busyId: string | null;
  onRevokeInvite: (inviteId: string) => Promise<void>;
  onAdmitServerInvite: (invite: ServerSharedInviteRow) => Promise<void>;
  runAction: (id: string, fn: () => Promise<void>) => Promise<void>;
}) {
  const { t } = useTranslation('collab');
  return (
    <>
      {acceptedInvites.map((inv) => {
        const verified = verifiedInvites[inv.id] ?? (
          inv.inviter_device_id !== selfDeviceId
            ? { status: 'other-device' as const }
            : { status: 'verifying' as const }
        );
        const words = verified.status === 'ready' ? verified.words : null;
        const inviteeName = inv.invitee_label || t('defaults.collaborator');
        return (
          <div key={inv.id} className="space-y-2 rounded-lg border border-divider bg-surface-0 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-row font-medium text-pn">{inviteeName}</span>
              {inv.seat_id && <Badge tone="success">{t('join.includesProSeat')}</Badge>}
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
              <Callout tone="danger">{t('invite.verificationTampered')}</Callout>
            ) : verified.status === 'missing-local' ? (
              <Callout tone="warning">{t('invite.inviterKeyMissing')}</Callout>
            ) : verified.status === 'verifying' ? (
              <p className="text-help text-pn-muted">{t('invite.verifyingWords')}</p>
            ) : null}
            {verified.status === 'other-device' && (
              <p className="text-meta text-pn-muted">
                {t('invite.otherDeviceHint')}
              </p>
            )}
            <ButtonRow>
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
                onClick={() => void runAction(inv.id, () => onAdmitServerInvite(inv))}
              >
                {inv.seat_id
                  ? t('invite.admitWithSeat')
                  : t('invite.approveName', { name: inviteeName, defaultValue: 'Approve {{name}}' })}
              </Button>
            </ButtonRow>
          </div>
        );
      })}
    </>
  );
}

export function SharedSpaceInviteModal({
  spaceName,
  spaceId,
  selfDeviceId,
  memberCount,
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
  memberCount: number;
  liveMode: boolean;
  activeInvite: ActiveInviteLink | null;
  pendingInvites: readonly ServerSharedInviteRow[];
  verifiedInvites?: Readonly<Record<string, VerifiedInviteSas>>;
  availableSeatIds?: readonly string[];
  sasWords: [string, string, string, string] | null;
  partnerAdmitted: boolean;
  onCreateInvite: (seatId?: string) => Promise<void>;
  onAdmitServerInvite: (invite: ServerSharedInviteRow) => Promise<void>;
  onRevokeInvite: (inviteId: string) => Promise<void>;
  onAdmitDemoPartner: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation('collab');
  const { t: tShell } = useTranslation('shell');
  const { copy, copied } = useCopyToClipboard();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [includeSeat, setIncludeSeat] = useState(false);
  const canWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleShareInvite = async (url: string) => {
    try {
      await navigator.share({ title: t('invite.title', { spaceName }), url });
    } catch (e: unknown) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      copy(url, 'value');
    }
  };
  const blocker = admissionBlocker(memberCount);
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
      setError(friendlyCollabError(err, t));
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
            <div className="flex items-center gap-1.5 rounded-md border border-divider bg-surface-2 ps-2.5 pe-1 py-1">
              <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-meta text-pn">
                {inviteLink}
              </span>
              <CopyButton value={inviteLink} label={t('invite.copyInviteLink')} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canWebShare ? (
                <Button
                  variant="primary"
                  icon={<ArrowSquareOut aria-hidden="true" />}
                  onClick={() => void handleShareInvite(inviteLink)}
                >
                  {t('invite.shareInvite')}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  icon={copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  onClick={() => copy(inviteLink, 'value')}
                >
                  {copied ? tShell('copied') : t('invite.copyInviteLink')}
                </Button>
              )}
              {liveMode && (
                <Button
                  variant="secondary"
                  icon={<ArrowsClockwise aria-hidden="true" />}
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
            <PendingInviteCards
              acceptedInvites={acceptedInvites}
              selfDeviceId={selfDeviceId}
              verifiedInvites={verifiedInvites}
              blocker={blocker}
              busyId={busyId}
              onRevokeInvite={onRevokeInvite}
              onAdmitServerInvite={onAdmitServerInvite}
              runAction={runAction}
            />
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

interface GroupedMemberRow {
  key: string;
  primaryDeviceId: string;
  deviceIds: string[];
  displayName: string;
  isOwner: boolean;
  isSelf: boolean;
}

export type SharedSpaceModalTab = 'members' | 'settings';

export function SharedSpacePeopleModal({
  spaceName,
  spaceIcon = null,
  initialTab = 'members',
  autofill,
  browserAutofill,
  selfDevice,
  selfRole,
  members,
  memberDeviceGroups = [],
  memberNames = {},
  pendingInvites = [],
  verifiedInvites = {},
  departedMembers,
  hiddenSections = [],
  defaultView = 'home',
  onRenameSpace,
  onChangeSpaceIcon,
  onToggleSection,
  onChangeDefaultView,
  onRenameMember,
  onAdmitServerInvite,
  onRevokeInvite,
  onRemoveMember,
  onInvite,
  onManageBrowsers,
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
  selfRole: 'owner' | 'backup' | 'member';
  members: EncryptedYjsSessionStatus['members'];
  memberDeviceGroups?: ReadonlyArray<{ space_id: string; device_ids: string[]; is_self: boolean }>;
  memberNames?: Readonly<Record<string, string>>;
  pendingInvites?: readonly ServerSharedInviteRow[];
  verifiedInvites?: Readonly<Record<string, VerifiedInviteSas>>;
  departedMembers: readonly ServerDepartedMemberRow[];
  hiddenSections?: readonly SpaceSection[];
  defaultView?: SharedLandingView;
  onRenameSpace?: (name: string) => void;
  onChangeSpaceIcon?: (icon: string | null) => void;
  onToggleSection?: (section: SpaceSection, visible: boolean) => void;
  onChangeDefaultView?: (view: SharedLandingView) => void;
  onRenameMember?: (deviceIds: readonly string[], name: string) => Promise<void>;
  onAdmitServerInvite?: (invite: ServerSharedInviteRow) => Promise<void>;
  onRevokeInvite?: (inviteId: string) => Promise<void>;
  onRemoveMember: (deviceId: string) => Promise<void>;
  onInvite?: () => void;
  onManageBrowsers?: () => void;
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
  const [renamingMemberKey, setRenamingMemberKey] = useState<string | null>(null);
  const [memberNameDraft, setMemberNameDraft] = useState('');
  const [pickingIcon, setPickingIcon] = useState(false);
  const [showAllBrowsers, setShowAllBrowsers] = useState(false);
  const [confirmExit, setConfirmExit] = useState<'close' | 'leave' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isOwner = selfRole === 'owner';
  const sectionRows = viewRows(tShell).filter((r) => isSpaceSection(r.key));
  const hiddenSet = new Set<SpaceSection>(hiddenSections);
  const enabledSectionRows = sectionRows.filter((r) => !hiddenSet.has(r.key as SpaceSection));
  const onlyOneSectionLeft = SPACE_SECTIONS.length - hiddenSet.size <= 1;
  const resolvedDefaultRow = defaultView === 'home'
    ? null
    : (enabledSectionRows.find((r) => r.key === defaultView) ?? null);
  const resolvedDefaultLabel = resolvedDefaultRow?.label ?? tShell('tagsRail.allItems');
  const ActiveOpenOnIcon = resolvedDefaultRow?.icon ?? SquaresFour;

  const orderedBrowsers = useMemo(() => {
    const list = browserAutofill?.choices;
    if (!list) return undefined;
    return [...list].sort((a, b) => {
      const enabledDiff = Number(Boolean(b.grant)) - Number(Boolean(a.grant));
      if (enabledDiff !== 0) return enabledDiff;
      return (Date.parse(b.added) || 0) - (Date.parse(a.added) || 0);
    });
  }, [browserAutofill?.choices]);
  const collapsedBrowserCount = orderedBrowsers
    ? Math.max(3, orderedBrowsers.filter((b) => Boolean(b.grant)).length)
    : 3;
  const visibleBrowsers = orderedBrowsers
    ? (showAllBrowsers ? orderedBrowsers : orderedBrowsers.slice(0, collapsedBrowserCount))
    : undefined;
  const hasHiddenBrowsers = Boolean(orderedBrowsers && orderedBrowsers.length > collapsedBrowserCount);

  const personRows = useMemo<GroupedMemberRow[]>(() => {
    const byId = new Map(members.map((m) => [m.deviceId, m]));
    const consumed = new Set<string>();
    const rows: GroupedMemberRow[] = [];

    const makeRow = (deviceIds: string[], isSelfHint: boolean): GroupedMemberRow | null => {
      const matched = deviceIds.map((id) => byId.get(id)).filter((m): m is NonNullable<typeof m> => Boolean(m));
      if (!matched.length) return null;
      const isSelf = isSelfHint || matched.some((m) => m.deviceId === selfDevice.deviceId);
      const isOwnerRow = matched.some((m) => m.role === 'owner');
      const primary = (isSelf ? matched.find((m) => m.deviceId === selfDevice.deviceId) : undefined)
        ?? matched.find((m) => m.role === 'owner')
        ?? matched[0]!;
      const orderedIds = [primary.deviceId, ...matched.map((m) => m.deviceId).filter((id) => id !== primary.deviceId)];
      const fallbackRole = isOwnerRow ? t('roles.owner') : t('roles.member');
      return {
        key: orderedIds[0]!,
        primaryDeviceId: primary.deviceId,
        deviceIds: orderedIds,
        displayName: resolveSharedMemberName(memberNames, orderedIds, primary.label, fallbackRole),
        isOwner: isOwnerRow,
        isSelf,
      };
    };

    for (const g of memberDeviceGroups) {
      const row = makeRow(g.device_ids, g.is_self);
      if (row) {
        for (const id of row.deviceIds) consumed.add(id);
        rows.push(row);
      }
    }
    for (const m of members) {
      if (consumed.has(m.deviceId)) continue;
      const row = makeRow([m.deviceId], m.deviceId === selfDevice.deviceId);
      if (row) {
        consumed.add(m.deviceId);
        rows.push(row);
      }
    }
    return rows.sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || Number(b.isSelf) - Number(a.isSelf));
  }, [members, memberDeviceGroups, memberNames, selfDevice.deviceId, t]);

  const acceptedInvites = pendingInvites.filter(
    (inv) => inv.status === 'accepted' && inv.invitee_device_id && inv.invitee_box_hex,
  );
  const blocker = admissionBlocker(personRows.length);

  const runAction = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(friendlyCollabError(err, t));
    } finally {
      setBusyId(null);
    }
  };

  const commitRename = () => {
    const clean = nameDraft.trim();
    if (clean && clean !== spaceName) onRenameSpace?.(clean);
    setRenaming(false);
  };

  const commitMemberRename = (row: GroupedMemberRow) => {
    const clean = memberNameDraft.trim();
    setRenamingMemberKey(null);
    if (clean && clean !== row.displayName && onRenameMember) {
      void runAction(`rename:${row.key}`, () => onRenameMember(row.deviceIds, clean));
    }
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
            { value: 'members', label: t('people.membersTab', { n: personRows.length }) },
            { value: 'settings', label: tShell('spaces.spaceSettings') },
          ]}
        />

        {error && <Callout tone="danger">{error}</Callout>}

        {tab === 'members' ? (
          <div className="space-y-4">
            {isOwner && acceptedInvites.length > 0 && onAdmitServerInvite && onRevokeInvite && (
              <div className="space-y-2">
                <SectionEyebrow icon={Shield}>{t('invite.waitingHeading', { n: acceptedInvites.length })}</SectionEyebrow>
                <PendingInviteCards
                  acceptedInvites={acceptedInvites}
                  selfDeviceId={selfDevice.deviceId}
                  verifiedInvites={verifiedInvites}
                  blocker={blocker}
                  busyId={busyId}
                  onRevokeInvite={onRevokeInvite}
                  onAdmitServerInvite={onAdmitServerInvite}
                  runAction={runAction}
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionEyebrow icon={UsersThree}>{t('people.membersTab', { n: personRows.length })}</SectionEyebrow>
              {onInvite && (
                <Button variant="primary" icon={<UserPlus aria-hidden="true" />} onClick={onInvite}>
                  {t('workspace.invite')}
                </Button>
              )}
            </div>

            <div className="divide-y divide-divider rounded-lg border border-divider bg-surface-0">
              {personRows.map((row) => {
                const canRenameRow = Boolean(onRenameMember && (isOwner || row.isSelf));
                const canRemoveRow = isOwner && !row.isSelf;
                const isEditing = renamingMemberKey === row.key;
                return (
                  <div key={row.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <InlineRenameField
                          value={memberNameDraft}
                          aria-label={t('common:customForm.fields.memberName')}
                          onFocus={(e) => e.currentTarget.select()}
                          onValueChange={(v) => setMemberNameDraft(clipGraphemes(v, SHARED_MEMBER_NAME_MAX))}
                          onCommit={() => commitMemberRename(row)}
                          onCancel={() => setRenamingMemberKey(null)}
                          className="w-full rounded-md bg-track border border-accent px-2 py-0.5 text-row font-medium text-pn focus:outline-none"
                        />
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <span dir="auto" className="truncate text-row font-medium text-pn">{row.displayName}</span>
                          {row.isOwner && <Badge tone="info">{t('roles.owner')}</Badge>}
                          {row.isSelf && <Badge tone="success">{t('workspace.you')}</Badge>}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {canRenameRow && !isEditing && (
                        <IconButton
                          label={t('people.renameMember', { name: row.displayName, defaultValue: 'Rename member {{name}}' })}
                          onClick={() => {
                            setMemberNameDraft(row.displayName);
                            setRenamingMemberKey(row.key);
                          }}
                        >
                          <PencilSimple aria-hidden="true" />
                        </IconButton>
                      )}
                      {canRemoveRow && (
                        <DeleteButton
                          label={t('people.removeMember', { name: row.displayName })}
                          confirmLabel={t('common:actions.removeConfirm')}
                          onConfirm={() => void runAction(row.primaryDeviceId, () => onRemoveMember(row.primaryDeviceId))}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {isOwner && departedMembers.length > 0 && (
              <div className="space-y-2">
                <SectionEyebrow icon={UsersThree}>{t('people.leftRecently', { n: departedMembers.length })}</SectionEyebrow>
                {departedMembers.map((dep) => {
                  const departedMember = members.find((m) => m.deviceId === dep.device_id);
                  const depName = resolveSharedMemberName(memberNames, [dep.device_id], departedMember?.label, t('defaults.collaborator'));
                  return (
                    <div key={dep.device_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-divider bg-surface-0 px-3 py-2">
                      <span className="min-w-0 flex-1 truncate text-row font-medium text-pn">
                        {t('people.memberLeft', { name: depName, defaultValue: '{{name}} left this Space' })}
                      </span>
                      <Button
                        variant="secondary"
                        icon={<ArrowsClockwise aria-hidden="true" />}
                        disabled={busyId === dep.device_id}
                        onClick={() => void runAction(dep.device_id, () => onRemoveMember(dep.device_id))}
                      >
                        {t('people.refreshAccess', { defaultValue: 'Refresh access' })}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}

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
                {visibleBrowsers?.map((row) => (
                  <Switch
                    key={row.id}
                    label={row.label}
                    description={row.elsewhere ? t('people.autofillElsewhere') : t('settings:devices.added', { time: formatRelative(row.added) })}
                    checked={!!row.grant}
                    disabled={browserAutofill.busy || (!browserAutofill.available && !row.grant)}
                    onChange={(checked) => void browserAutofill.toggle(row, checked)}
                  />
                ))}
                {(hasHiddenBrowsers || (onManageBrowsers && (orderedBrowsers?.length ?? 0) > 0)) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {hasHiddenBrowsers ? (
                      <button
                        type="button"
                        onClick={() => setShowAllBrowsers((v) => !v)}
                        className="text-small text-accent hover:underline"
                      >
                        {showAllBrowsers
                          ? t('people.showFewerBrowsers')
                          : t('people.showAllBrowsers', { count: orderedBrowsers!.length })}
                      </button>
                    ) : <span />}
                    {onManageBrowsers && (
                      <button
                        type="button"
                        onClick={onManageBrowsers}
                        className="text-small text-pn-muted hover:text-pn hover:underline"
                      >
                        {t('people.manageBrowsers')}
                      </button>
                    )}
                  </div>
                )}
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
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 rounded-lg border border-divider bg-surface-0 px-3 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-accent">
                      <ActiveOpenOnIcon size={16} aria-hidden="true" />
                    </span>
                    <span className="text-small font-medium text-pn">{t('people.openOnLabel')}</span>
                  </div>
                  {onChangeDefaultView ? (
                    <Select
                      size="sm"
                      className="w-full sm:w-auto sm:min-w-[8.5rem] shrink-0"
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

            <ButtonRow className="border-t border-divider pt-3">
              <Button variant="secondary" icon={<DownloadSimple aria-hidden="true" />} onClick={onExport}>
                {t('people.exportSpace')}
              </Button>
              {isOwner ? (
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
            </ButtonRow>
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

export function OriginalDeviceUpgradeGate({
  spaceName,
  onExit,
}: {
  spaceName: string;
  onExit: () => void;
}) {
  const { t } = useTranslation('collab');
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 bg-surface-0 p-6">
      <div className="max-w-md space-y-4 rounded-xl border border-divider bg-surface-2 p-6">
        <div className="flex items-center gap-2 text-title font-semibold text-pn">
          <UsersThree className="text-accent" aria-hidden="true" />
          <span>{spaceName}</span>
        </div>
        <p className="text-body text-pn-muted">
          {t('upgrade.openOnOriginalDevice')}
        </p>
        <Button variant="secondary" icon={<ArrowLeft aria-hidden="true" />} onClick={onExit}>
          {t('upgrade.backToMySpaces')}
        </Button>
      </div>
    </div>
  );
}
