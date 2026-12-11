import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEscapeToClose } from '../useEscapeToClose';
import type { DeviceRow } from '../devices';
import { shortDeviceId, type DeviceSlot } from '../deviceSlots';
import { PencilSimple } from '../icons';
import { InlineRenameField } from '../InlineRenameField';
import { DEVICE_LABEL_MAX, deviceLabelOf, type DeviceLabels } from '../deviceLabels';
import { HoverLabel } from '../HoverLabel';
import { DeviceIcon } from '../DeviceIcon';
import { deviceVersionFloor, isBelowFloor } from '../deviceLook';
import { formatRelative } from '../intlFormat';
import { Badge, Button, IconButton, Modal, ModalFooter } from '../ui';

/** What Remove acts on: one row of a slot, or every row in it. */
export type RevokeTarget = { slot: DeviceSlot; rows: [DeviceRow, ...DeviceRow[]] };

/**
 * Name line plus the meta that tells two identically named rows apart. The
 * name is the label the person gave the device when it has one, and the
 * server's name then moves into the meta line.
 */
export function DeviceRowLabel({
  row,
  isSelf,
  label,
  onRename,
  meta,
  badge,
}: {
  row: DeviceRow;
  isSelf: boolean;
  label: string | null;
  onRename?: (deviceId: string, name: string, serverName: string) => void;
  /** The line under the name, for a row that is not a device (an extension). */
  meta?: ReactNode;
  /** A mark after the name, for a row that is not a device (a new extension). */
  badge?: ReactNode;
}) {
  const { t } = useTranslation('settings');
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  // The settings window closes on a capture-phase Escape; while the field is
  // open it is the topmost overlay, so Escape cancels the rename instead.
  useEscapeToClose(() => setEditing(false), editing);

  const start = () => {
    setValue(label ?? row.device_name);
    setEditing(true);
  };
  const commit = () => {
    setEditing(false);
    onRename?.(row.device_id, value, row.device_name);
  };

  const behind = isBelowFloor(row.app_version, deviceVersionFloor());
  const versionChip = row.app_version ? (
    <span
      dir="ltr"
      className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-meta whitespace-nowrap ${behind ? 'border-warning/40 bg-warning/10 text-warning' : 'border-divider text-pn-muted'}`}
    >
      {behind ? `v${row.app_version} · ${t('devices.update')}` : `v${row.app_version}`}
    </span>
  ) : (
    <span className="shrink-0 text-meta text-pn-muted/75 whitespace-nowrap">{t('devices.versionUnknown')}</span>
  );

  return (
    <div className="min-w-0 flex-1 flex items-center gap-3">
      <DeviceIcon row={row} />
      <div className="min-w-0 flex-1">
        <div className="text-body font-medium flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          {editing ? (
            <InlineRenameField
              value={value}
              onValueChange={setValue}
              onCommit={commit}
              onCancel={() => setEditing(false)}
              // Opens selected: a new name usually replaces the old one whole.
              onFocus={(e) => e.currentTarget.select()}
              maxLength={DEVICE_LABEL_MAX}
              placeholder={row.device_name}
              aria-label={t('devices.renameField')}
              className="min-w-0 flex-1 bg-transparent border-b border-accent/50 focus:border-accent outline-none text-body font-medium text-pn"
            />
          ) : (
            <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
              <span className="break-words min-w-0" dir="auto">{label ?? row.device_name}</span>
              {onRename && (
                <IconButton label={t('common:actions.rename')} onClick={start} className="-m-1 shrink-0">
                  <PencilSimple aria-hidden="true" />
                </IconButton>
              )}
            </span>
          )}
          {badge}
          {isSelf && (
            <Badge tone="info">{t('devices.thisDevice')}</Badge>
          )}
        </div>
        <div className="text-meta text-pn-muted">
          {meta ?? (
            <>
              {/* An app names itself ("Desktop app on macOS"); a browser row is
                  named by its OS only, so it says Browser here. */}
              {label && <><span dir="auto">{row.device_name}</span>{' · '}</>}
              {row.platform === 'web' && `${t('devices.browser')} · `}
              <DeviceId id={row.device_id} />
              {` · ${t('devices.added', { time: formatRelative(row.created_at) })}`}
              {` · ${t('devices.lastActive', { time: formatRelative(row.last_seen_at) })}`}
            </>
          )}
        </div>
        {/* A phone has no room beside the name, so the chip drops below it. */}
        <div className="sm:hidden mt-1 flex">{versionChip}</div>
      </div>
      <div className="hidden sm:flex shrink-0">
        {behind ? <HoverLabel label={t('devices.updateHint')}>{versionChip}</HoverLabel> : versionChip}
      </div>
    </div>
  );
}

/** The short device id with its label, so the code reads as an id. */
export function DeviceId({ id }: { id: string }) {
  const { t } = useTranslation('settings');
  return (
    <span className="whitespace-nowrap">
      {t('devices.idLabel')} <span dir="ltr" className="font-mono">{shortDeviceId(id)}</span>
    </span>
  );
}

// ------------------------------------------------------------------
// Revoke-device confirmation sub-modal
// ------------------------------------------------------------------

export function RevokeConfirm({
  target,
  labels,
  isPro,
  busy,
  selfDeviceId,
  onCancel,
  onConfirm,
}: {
  target: RevokeTarget;
  labels: DeviceLabels;
  isPro: boolean | null;
  busy: string | null;
  selfDeviceId: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('settings');

  const { slot, rows } = target;
  // A whole-slot removal frees the slot; a single row out of several does not.
  const wholeSlot = rows.length === slot.rows.length;
  const removesSelf = rows.some((row) => row.device_id === selfDeviceId);
  const row = rows[0];
  const othersLeft = slot.rows.length - rows.length;
  const name = deviceLabelOf(labels, row.device_id) ?? row.device_name;

  return (
    <Modal onClose={onCancel} layer="z-[60]" title={wholeSlot ? t('revoke.title', { name }) : t('revoke.titleInstall')} className="max-w-sm p-6 space-y-4">
        {!wholeSlot && (
          <p className="text-body text-pn-soft">
            <span dir="auto">{name}</span>
            {' · '}
            <DeviceId id={row.device_id} />
            {` · ${t('devices.added', { time: formatRelative(row.created_at) })} · ${t('devices.lastActive', { time: formatRelative(row.last_seen_at) })}`}
          </p>
        )}
        <p className="text-body text-pn-muted leading-relaxed">
          {removesSelf
            ? `${t('revoke.bodySelf')}${rows.length > 1 ? ` ${t('revoke.bodyRemoveAll', { count: rows.length })}` : ''}`
            : wholeSlot
              ? `${t('revoke.bodyOther')}${rows.length > 1 ? ` ${t('revoke.bodyRemoveAll', { count: rows.length })}` : ''}`
              : `${t('revoke.bodyInstall')} ${t('revoke.bodyInstallOthers', { count: othersLeft })}`}
        </p>
        {!isPro && !removesSelf && (
          <p className="text-small text-pn-muted leading-relaxed">
            {wholeSlot ? t('revoke.freeNote') : t('revoke.freeNoteKept')}
          </p>
        )}
        <ModalFooter>
          <Button action="cancel" onClick={onCancel} disabled={busy !== null} />
          <Button action="remove" variant="danger" onClick={onConfirm} disabled={busy !== null}>
            {busy === slot.key ? t('security:deviceLimit.removing') : t('common:actions.remove')}
          </Button>
        </ModalFooter>
    </Modal>
  );
}
