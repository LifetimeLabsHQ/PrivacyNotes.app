import { useOfferClock } from '../useProOffer';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type { DeviceRow } from '../devices';
import type { DeviceSlot } from '../deviceSlots';
import { Devices, SignOut } from '../icons';
import { deviceLabelOf, type DeviceLabels } from '../deviceLabels';
import { DangerZone } from '../DangerZone';
import { isBetaPricing } from '../paddle';
import { isNativeStoreBuild } from '../billing';
import { PRO_PRICE, EARLY_PRICE, earlyPriceDaysLeft } from '../pricing';
import { formatRelative } from '../intlFormat';
import { SectionEyebrow, SETTINGS_HELP } from '../settingsUI';
import { Badge, Button, Callout, IconUpgrade } from '../ui';
import { HelpChip } from '../HelpChip';
import { isDemoMode } from '../demo';
import { LocalOnlyNotice } from '../LocalOnlyNotice';
import type { TFunction } from 'i18next';
import type { Authed } from '../notesView/shellTypes';
import { DeviceId, DeviceRowLabel, type RevokeTarget } from './DeviceRows';
import { ensureOwnStorageLoaded } from '../i18n';

const INITIAL_SLOTS = 5;

type Props = {
  authed: Authed | null;
  busy: string | null;
  cooldownDevices: DeviceRow[];
  deviceLabels: DeviceLabels;
  devices: DeviceRow[] | null;
  error: string | null;
  expandedSlots: Set<string>;
  isPro: boolean | null;
  localOnly: boolean;
  onClose: () => void;
  onOpenSync?: () => void;
  onOpenUpgrade?: () => void;
  onRenameDevice?: (deviceId: string, name: string, serverName: string) => void;
  onSignOut?: () => void;
  ownFiles: boolean;
  setConfirm: Dispatch<SetStateAction<RevokeTarget | null>>;
  setExpandedSlots: Dispatch<SetStateAction<Set<string>>>;
  setShowAllDevices: Dispatch<SetStateAction<boolean>>;
  showAllDevices: boolean;
  slots: DeviceSlot[];
  t: TFunction<'settings'>;
};

/**
 * Account > Overview, bottom half: the device slots and the account actions.
 * Props only, no hooks: SyncOptionsModal owns the device list and the remove
 * handler, which the confirm outside this section also reads.
 */
export function DevicesSection({ authed, busy, cooldownDevices, deviceLabels, devices, error, expandedSlots, isPro, localOnly, onClose, onOpenSync, onOpenUpgrade, onRenameDevice, onSignOut, ownFiles, setConfirm, setExpandedSlots, setShowAllDevices, showAllDevices, slots, t }: Props) {
  const priceTime = useOfferClock();
  // The "show all" line lives in the own storage catalog, which loads late: no button until it is read.
  const many = slots.length > INITIAL_SLOTS;
  const [words, setWords] = useState(false);
  useEffect(() => {
    if (!many) return;
    let alive = true;
    const read = () => alive && setWords(true);
    void ensureOwnStorageLoaded().then(read, read);
    return () => { alive = false; };
  }, [many]);
  return (
    <>
      {/* Active devices */}
      <div data-setting="plan.devices">
        {localOnly ? (
          <LocalOnlyNotice feature="multiDevice" onOpenSync={onOpenSync} />
        ) : (
          <>
            <SectionEyebrow setting="plan.devices" className="mb-2" icon={Devices}>
              {t('devices.heading')}
            </SectionEyebrow>
            {devices === null ? (
              <div className="text-body text-pn-muted">{t('common:state.loading')}</div>
            ) : slots.length === 0 ? (
              <div className={SETTINGS_HELP}>
                {t('devices.empty')}
              </div>
            ) : (() => {
              const INITIAL_SHARED = 5;
              const visibleSlots = showAllDevices ? slots : slots.slice(0, INITIAL_SLOTS);
              const totalActive = slots.reduce((sum, s) => sum + s.rows.length, 0);
              const toggleSlot = (key: string) => setExpandedSlots((prev) => {
                const next = new Set(prev);
                if (next.has(key)) next.delete(key);
                else next.add(key);
                return next;
              });
              return (
              <>
              <ul className="space-y-2">
                {visibleSlots.map((slot) => (
                  slot.rows.length === 1 ? (
                    <li
                      key={slot.key}
                      className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-3 gap-y-2 rounded-md border border-divider px-3 py-2"
                    >
                      <DeviceRowLabel row={slot.rows[0]} isSelf={slot.isSelf} label={deviceLabelOf(deviceLabels, slot.rows[0].device_id)} onRename={onRenameDevice} />
                      <Button
                        action="remove"
                        variant="danger"
                        onClick={() => setConfirm({ slot, rows: slot.rows })}
                        disabled={busy !== null}
                        className="shrink-0"
                      />
                    </li>
                  ) : (() => {
                    /* Several rows share one slot: a reinstall, a second
                       browser, or a second machine the fingerprint merged.
                       Collapse long shared lists behind a "Show all" toggle
                       so large accounts stay navigable on a phone. */
                    const slotExpanded = expandedSlots.has(slot.key);
                    const visibleRows = slotExpanded || slot.rows.length <= INITIAL_SHARED
                      ? slot.rows
                      : [
                          ...slot.rows.filter((r) => authed?.deviceId === r.device_id),
                          ...slot.rows.filter((r) => authed?.deviceId !== r.device_id),
                        ].slice(0, INITIAL_SHARED);
                    return (
                    <li key={slot.key} className="rounded-md border border-divider px-3 pt-2 pb-1.5">
                      <div className="text-meta text-pn-muted">
                        {t('devices.sharedSlot', { count: slot.rows.length })}
                      </div>
                      <ul className="divide-y divide-divider">
                        {visibleRows.map((row) => (
                          <li key={row.device_id} className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-3 gap-y-2 py-2">
                            <DeviceRowLabel row={row} isSelf={authed?.deviceId === row.device_id} label={deviceLabelOf(deviceLabels, row.device_id)} onRename={onRenameDevice} />
                            <Button
                              action="remove"
                              variant="danger"
                              onClick={() => setConfirm({ slot, rows: [row] })}
                              disabled={busy !== null}
                              className="shrink-0"
                            />
                          </li>
                        ))}
                      </ul>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-divider pt-1.5">
                        {slot.rows.length > INITIAL_SHARED ? (
                          <button
                            type="button"
                            onClick={() => toggleSlot(slot.key)}
                            className="text-small font-medium text-accent hover:underline"
                          >
                            {slotExpanded
                              ? t('editor:codeBlock.showLess')
                              : t('devices.showAllInstalls', { count: slot.rows.length })}
                          </button>
                        ) : <span />}
                        <button
                          type="button"
                          onClick={() => setConfirm({ slot, rows: slot.rows })}
                          disabled={busy !== null}
                          className="text-small text-pn-muted hover:text-pn transition disabled:opacity-50"
                        >
                          {t('devices.removeAll')}
                        </button>
                      </div>
                    </li>
                    );
                  })()
                ))}
              </ul>
              {slots.length > INITIAL_SLOTS && words && (
                <Button
                  variant="secondary"
                  icon={<Devices aria-hidden="true" />}
                  onClick={() => setShowAllDevices((v) => !v)}
                  className="w-full mt-2"
                >
                  {showAllDevices
                    ? t('editor:codeBlock.showLess')
                    : t('ownStorage:before.showAllDevices', { count: totalActive })}
                </Button>
              )}
              </>
              );
            })()}
          </>
        )}
      </div>

      {/* Recently removed devices - informational, do not occupy a slot. */}
      {!localOnly && cooldownDevices.length > 0 && !isPro && (
        <div>
          <SectionEyebrow className="mb-2">
            {t('devices.recentlyRemoved')}
          </SectionEyebrow>
          <ul className="space-y-2">
            {cooldownDevices.map((d) => (
              <li
                key={d.device_id}
                className="flex items-center justify-between gap-3 rounded-md border border-divider/60 px-3 py-2 opacity-60"
              >
                <div className="min-w-0">
                  <div className="text-body font-medium truncate text-pn-muted">
                    <span dir="auto">{deviceLabelOf(deviceLabels, d.device_id) ?? d.device_name}</span>
                    <span className="text-meta font-normal ms-2"><DeviceId id={d.device_id} /></span>
                  </div>
                  <div className="text-meta text-pn-muted">
                    {t('devices.removedAt', { time: formatRelative(d.revoked_at!) })}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <Callout tone="danger">
          {error}
        </Callout>
      )}

      {/* Upgrade CTA (free users only) */}
      {!isPro && authed && (
        <div className="space-y-2.5">
          {(() => {
            const daysLeft = (isBetaPricing() || isNativeStoreBuild()) ? earlyPriceDaysLeft(priceTime) : null;
            if (daysLeft === null) return null;
            return (
              <Callout tone="warning">
                <div className="flex flex-col items-start gap-2">
                  <Badge tone="warning" size="md" solid>
                    <span className="tabular-nums">
                      {t('billing:upgrade.earlyPriceLimited')} · {t('billing:upgrade.earlyPriceDaysLeft', { count: daysLeft })}
                    </span>
                  </Badge>
                  <span className="font-medium text-pn">
                    {isNativeStoreBuild()
                      ? t('billing:upgrade.earlyPriceEndsStore')
                      : t('billing:upgrade.earlyPriceEndsPrice', { early: EARLY_PRICE, price: PRO_PRICE })}
                  </span>
                </div>
              </Callout>
            );
          })()}
          <Button
            variant="upgrade"
            icon={<IconUpgrade size={16} />}
            data-setting="plan.upgrade"
            onClick={onOpenUpgrade}
            disabled={!onOpenUpgrade}
            className="w-full"
          >
            {t('plan.upgradeToPro')}
          </Button>
        </div>
      )}

      {/* Sign out; the demo has no account to sign out of. */}
      {authed && onSignOut && !isDemoMode() && (
        <Button
          icon={<SignOut className="text-accent" aria-hidden="true" />}
          data-setting="plan.signOut"
          onClick={() => {
            onClose();
            onSignOut();
          }}
          className="w-full"
        >
          {t('account.signOut')}
        </Button>
      )}

      {/* Danger zone - lives with the account actions, right below
          sign out, deliberately not in the sync readout. */}
      {authed && <DangerZone ownFiles={ownFiles} onDeleteStarted={() => { /* page reloads after wipe */ }} />}

      <HelpChip surface={isPro ? 'devicesPro' : 'devices'} />
    </>
  );
}
