import { Trans } from 'react-i18next';
import type { DeviceRow } from '../devices';
import type { DeviceSlot } from '../deviceSlots';
import { RatingStar } from '../RatingStar';
import { isNativeStoreBuild, type RestoreOutcome } from '../billing';
import { SectionEyebrow, SETTINGS_HELP } from '../settingsUI';
import { Button, IconUpgrade, ProgressBar } from '../ui';
import type { TFunction } from 'i18next';
import type { Authed } from '../notesView/shellTypes';

type Props = {
  authed: Authed | null;
  devices: DeviceRow[] | null;
  freeLimit: number;
  handleRestore: () => Promise<void>;
  isEarlySupporter: boolean;
  isPro: boolean | null;
  localOnly: boolean;
  onOpenRating?: () => void;
  restoreBusy: boolean;
  restoreOutcome: RestoreOutcome | 'storageRestored' | 'proRestored' | null;
  slots: DeviceSlot[];
  t: TFunction<'settings'>;
};

/**
 * Account > Overview, top half: the plan badge and Restore purchases. Props
 * only, no hooks: SyncOptionsModal owns the state, so switching a tab resets
 * nothing here.
 */
export function PlanSummary({ authed, devices, freeLimit, handleRestore, isEarlySupporter, isPro, localOnly, onOpenRating, restoreBusy, restoreOutcome, slots, t }: Props) {
  return (
    <>
      {/* Plan badge */}
      {authed && isPro !== null && (
        isPro ? (
          <div className="rounded-md border border-divider bg-surface-1 p-4">
            <div className="flex items-center gap-4">
              {/* Rocket medallion with hanging ribbon tails - the Pro mark, gilded for everyone. */}
              <div className="shrink-0 w-9 text-center">
                <div className="relative z-[2] mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-pro/15">
                  <IconUpgrade size={20} />
                </div>
                <div className="relative -mt-1 h-[18px]">
                  <span
                    className="absolute start-1.5 top-0 h-[18px] w-2.5 bg-pro"
                    style={{ clipPath: 'polygon(0 0,100% 0,100% 100%,50% 70%,0 100%)', transform: 'skewX(-8deg)' }}
                  />
                  <span
                    className="absolute end-1.5 top-0 h-[18px] w-2.5 bg-pro/85"
                    style={{ clipPath: 'polygon(0 0,100% 0,100% 100%,50% 70%,0 100%)', transform: 'skewX(8deg)' }}
                  />
                </div>
              </div>
              <div className="flex-1 text-small leading-relaxed">
                <div className="flex items-baseline gap-2">
                  <strong className="text-body text-pn">Pro</strong>
                  <span className="text-pn-soft">{t('plan.proUnlimited')}</span>
                </div>
                <p className="mt-1 text-warning">
                  {isEarlySupporter ? t('plan.earlySupporterThanks') : t('plan.proThanks')}
                </p>
              </div>
            </div>
            {onOpenRating && (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-divider pt-3 text-small">
                <div className="flex min-w-0 flex-[1_1_11rem] items-center gap-3">
                  <RatingStar size={16} />
                  <span className="min-w-0 flex-1 text-pn-soft">{t('plan.ratePro')}</span>
                </div>
                <Button icon={<RatingStar />} onClick={onOpenRating} className="shrink-0 max-w-full">
                  {t('plan.rateCta')}
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-md border border-divider bg-surface-1 p-4 text-small leading-relaxed">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-pn-soft">
                {localOnly ? (
                  <strong className="text-pn">{t('plan.freeLocalOnly')}</strong>
                ) : (
                  <Trans
                    i18nKey="settings:plan.freeLimit"
                    values={{ count: freeLimit }}
                    components={{ strong: <strong className="text-pn" /> }}
                  />
                )}
              </span>
              {devices && (
                <span className="text-pn-muted tabular-nums">
                  {t('plan.freeUsage', { used: slots.length, limit: freeLimit })}
                </span>
              )}
            </div>
            {devices && (
              <div className="mt-2">
                <ProgressBar
                  value={Math.min(slots.length / freeLimit, 1)}
                  tone={slots.length >= freeLimit ? 'warning' : 'info'}
                  label={t('plan.freeUsage', { used: slots.length, limit: freeLimit })}
                />
              </div>
            )}
            {onOpenRating && (
              <div className="mt-3 flex items-center gap-3 rounded-md bg-surface-2 p-3">
                <RatingStar size={18} />
                <div className="min-w-0 flex-1">
                  <div className="text-body font-medium text-pn">{t('plan.rateFreeTitle')}</div>
                  <div className="text-pn-soft">{t('plan.rateFreeBody')}</div>
                </div>
                <Button icon={<RatingStar />} onClick={onOpenRating} className="shrink-0">
                  {t('plan.rateCta')}
                </Button>
              </div>
            )}
          </div>
        )
      )}

      {/* Restore purchases - always visible on native store builds
          (Apple Guideline 3.1.1). While local-only, restoreNativePurchases
          checks StoreKit/Play locally without contacting our backend. */}
      {authed && isNativeStoreBuild() && (
        <div className="rounded-md border border-divider bg-surface-1 p-4">
          <SectionEyebrow setting="plan.restorePurchases" className="mb-1">{t('plan.restore.heading')}</SectionEyebrow>
          <p className={`${SETTINGS_HELP} leading-relaxed`}>{t('plan.restore.body')}</p>
          <Button
            action="restore"
            disabled={restoreBusy}
            onClick={() => void handleRestore()}
            className="mt-3"
          >
            {restoreBusy ? t('plan.restore.ctaBusy')
              : restoreOutcome === 'partialStorage' ? t('plan.restore.retryStorage')
              : restoreOutcome === 'partialPro' ? t('plan.restore.retryPro')
              : t('plan.restore.cta')}
          </Button>
          {restoreOutcome && (
            <p
              className={`mt-2 text-small leading-relaxed ${
                restoreOutcome === 'restored' || restoreOutcome === 'storageRestored' || restoreOutcome === 'proRestored'
                  ? 'text-success'
                  : restoreOutcome === 'none'
                    ? 'text-pn-muted'
                    : 'text-danger'
              }`}
            >
              {t(`plan.restore.${restoreOutcome}`)}
            </p>
          )}
        </div>
      )}

    </>
  );
}
