import type { ReactNode, Dispatch, SetStateAction } from 'react';
import type { QuotaUsage, StorageSubRow, StorageUpgradeQuote } from '../devices';
import { Check, HardDrives } from '../icons';
import { HoverLabel } from '../HoverLabel';
import { QuotaRing } from '../QuotaRing';
import { isStorageConfigured, getStoragePackages, isBetaPricing } from '../paddle';
import { useProOffer } from '../useProOffer';
import { startStorageCheckout, storageProductId, isNativeStoreBuild } from '../billing';
import { STORAGE_ADDON_PRICE, STORAGE_PACKAGES, PRO_PRICE, EARLY_PRICE, PRO_BASE_STORAGE_GB } from '../pricing';
import { StorePriceRetry, type StoreQuotes } from '../storePrices';
import { formatInstant } from '../intlFormat';
import { SectionEyebrow, SETTINGS_HELP } from '../settingsUI';
import { Badge, Button, Callout, FeedbackButton, IconUpgrade, Modal, ModalFooter, StatusLine, Step } from '../ui';
import { HelpChip } from '../HelpChip';
import { LocalOnlyNotice } from '../LocalOnlyNotice';
import type { TFunction } from 'i18next';
import type { Authed } from '../notesView/shellTypes';

type UpgradeChoice = { gb: number; priceId: string; pricePerYear: number; priceLabel: string };

type Props = {
  activeStorageSub: StorageSubRow | null;
  canCheckout: boolean;
  openStoreSettings: (sub: StorageSubRow) => Promise<void>;
  billingIssues: StorageSubRow[];
  storeMismatch: boolean;
  authed: Authed | null;
  confirmingUpgrade: UpgradeChoice | null;
  error: string | null;
  handleStorageAction: (action: 'cancel' | 'switch', target?: { priceId: string; gb: number; quote?: string }, sub?: StorageSubRow | null) => Promise<void>;
  isPro: boolean | null;
  localOnly: boolean;
  onOpenImageSettings?: () => void;
  onOpenSync?: () => void;
  onOpenUpgrade?: () => void;
  onOpenUsage?: () => void;
  ownFiles: boolean;
  ownRow: ReactNode;
  quota: QuotaUsage | null;
  quotaLabel: string;
  setBillingRefresh: Dispatch<SetStateAction<number>>;
  setConfirmingUpgrade: Dispatch<SetStateAction<UpgradeChoice | null>>;
  setStorageBusy: Dispatch<SetStateAction<boolean>>;
  setStoragePurchaseError: Dispatch<SetStateAction<string | null>>;
  setUpgradePreviewRun: Dispatch<SetStateAction<number>>;
  storageActionBusy: boolean;
  storageBusy: boolean;
  storageCancelControls: (sub: StorageSubRow, confirmLine: string) => ReactNode;
  storagePurchaseError: string | null;
  storeQuotes: StoreQuotes | null;
  storeSheetUpgrade: boolean;
  t: TFunction<'settings'>;
  upgradeDue: StorageUpgradeQuote | null;
  upgradePreviewFailed: boolean;
  vaultUsedBytes?: number;
  waitingStorageSub: StorageSubRow | null;
};

/** SyncOptionsModal owns the preview and the charge. The picker and confirm must agree on the renewal price. */
export function StoragePanel({ activeStorageSub, canCheckout, openStoreSettings, storeMismatch, billingIssues, authed, confirmingUpgrade, error, handleStorageAction, isPro, localOnly, onOpenImageSettings, onOpenSync, onOpenUpgrade, onOpenUsage, ownFiles, ownRow, quota, quotaLabel, setBillingRefresh, setConfirmingUpgrade, setStorageBusy, setStoragePurchaseError, setUpgradePreviewRun, storageActionBusy, storageBusy, storageCancelControls, storagePurchaseError, storeQuotes, storeSheetUpgrade, t, upgradeDue, upgradePreviewFailed, vaultUsedBytes, waitingStorageSub }: Props) {
  const { nativeStore, storeFor, startingPrice, priceStatus } = storagePricing(storeQuotes, t);
  const { price: proPrice, days: daysLeft, future } = useProOffer(nativeStore, storeQuotes, !!localOnly || !!isPro);
  const selectedPrice = confirmingUpgrade && storeFor(confirmingUpgrade.gb)?.formatted;
  const canConfirm = !storageActionBusy && (storeSheetUpgrade || !!upgradeDue?.quote?.trim())
    && ((!nativeStore && !storeSheetUpgrade) || (!!selectedPrice?.trim() && selectedPrice === confirmingUpgrade?.priceLabel));
  // Match server quota_limits_for_pubkey (Pro base + complimentary storage + active add-on).
  const activeAddonGb = activeStorageSub?.gb_count ?? 0;
  const baseGb = quota
    ? Math.max(PRO_BASE_STORAGE_GB, Math.round((quota.maxTotalBytes / 1_000_000_000 - activeAddonGb) * 100) / 100)
    : PRO_BASE_STORAGE_GB;
  const nowGb = Math.round((baseGb + activeAddonGb) * 100) / 100;
  const totalAfterGb = (pkgGb: number) => Math.round((baseGb + pkgGb) * 100) / 100;
  return (
    localOnly ? (
      <>
        <LocalOnlyNotice feature="cloudStorage" onOpenSync={onOpenSync} />
        <HelpChip surface="storage" />
      </>
    ) : (
    <>
      {billingIssues.map((sub) => (
        <Callout key={sub.subscription_id} className="mb-3">
          {sub.status === 'refunded' ? t('storage.refundNotice') : t('notes:banner.storagePastDue')}{' '}
          {sub.source === 'apple' || sub.source === 'play' ? (
            <FeedbackButton action="open" onClick={() => void openStoreSettings(sub)}>
              {t('storage.paymentMethod', { provider: sub.source === 'apple' ? 'Apple' : 'Google Play' })}
            </FeedbackButton>
          ) : (
            <FeedbackButton action="open" href="https://customer.paddle.com" target="_blank" rel="noopener noreferrer">
              {sub.status === 'refunded' ? t('storage.manageSubscription') : t('storage.paymentMethod', { provider: 'Paddle' })}
            </FeedbackButton>
          )}
          {sub.status === 'refunded' && !sub.scheduled_cancel_at && storageCancelControls(sub, t('storage.cancelRefunded'))}
        </Callout>
      ))}
      {/* Storage quota + add-on packages */}
      {authed && quota && isPro !== null && (
        <div data-setting="storage.quota">
          <div className="space-y-6">
            <QuotaRing
              compact
              label={quotaLabel}
              usedBytes={vaultUsedBytes ?? (ownFiles ? quota.totalBytes : quota.totalBytes + quota.imageBytes)}
              maxBytes={quota.maxTotalBytes}
            />
            {(onOpenUsage || onOpenImageSettings) && (
              <p className={`${SETTINGS_HELP} -mt-3 flex flex-wrap items-center gap-x-2 gap-y-1`}>
                {onOpenUsage && (
                  <button type="button" onClick={onOpenUsage} className="text-accent hover:underline">
                    {t('storage.seeBreakdown')}
                  </button>
                )}
                {onOpenUsage && onOpenImageSettings && <span aria-hidden="true">·</span>}
                {onOpenImageSettings && (
                  <button type="button" onClick={onOpenImageSettings} className="text-accent hover:underline">
                    {t('storage.imageSettingsLink')}
                  </button>
                )}
              </p>
            )}
            {ownRow}
            {isPro ? (
              <>
                {(activeStorageSub || isStorageConfigured()) ? (
                    <div>
                      <SectionEyebrow setting="storage.addon" className="mb-1" icon={HardDrives}>
                        {t('storage.addonHeading')}
                      </SectionEyebrow>
                      <Callout className="mb-4">
                        {t('storage.addonFileSizePerk')}
                      </Callout>
                      {storeMismatch && (
                        <Callout className="mb-3">
                          {t(activeStorageSub?.source === 'apple' ? 'storage.upgradeApple' : 'storage.upgradePlay')}{' '}
                          {activeStorageSub?.price_id && activeStorageSub.status !== 'past_due' && (
                            <FeedbackButton action="open" onClick={() => void openStoreSettings(activeStorageSub)}>
                              {t('storage.manageSubscription')}
                            </FeedbackButton>
                          )}
                        </Callout>
                      )}
                      {storagePurchaseError && (
                        <Callout tone="danger" className="mb-3">
                          {storagePurchaseError}
                        </Callout>
                      )}
                      {(() => {
                        /* Dual-layout package picker. The PANE's own width decides the
                           form (container query `pn-storage`, index.css): tier CARDS in
                           the wide desktop shell, growth ROWS in the max-w-md modal and
                           on phones. Both variants render the same views/handlers; the
                           inactive one is display:none. */
                        const packages = getStoragePackages();
                        const largestGb = packages.reduce((m, p) => Math.max(m, p.gb), 0);
                        const fmtGb = (gb: number) =>
                          gb < 1 ? t('quota.mb', { value: Math.round(gb * 1000) }) : t('quota.gb', { value: gb });
                        // Only web shows derived amounts. Store labels remain usable
                        // even when numeric metadata for comparing tiers is absent.
                        const smallestPkg = packages[0];
                        const baseRate = smallestPkg ? smallestPkg.pricePerYear / smallestPkg.gb : STORAGE_ADDON_PRICE / 10;
                        const baseTier = smallestPkg ? storeFor(smallestPkg.gb) : null;
                        const storeBaseRate = smallestPkg && baseTier?.amount ? baseTier.amount / smallestPkg.gb : null;
                        const hasLegacyActiveSub = !!activeStorageSub && !packages.some((p) => p.gb === activeStorageSub.gb_count);
                        const fmtWebPrice = (amount: number) =>
                          Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
                        const views = packages.map((pkg) => {
                          const owned = !!activeStorageSub && activeStorageSub.gb_count === pkg.gb;
                          const isDowngrade = !!activeStorageSub && pkg.gb < activeStorageSub.gb_count;
                          const store = storeFor(pkg.gb);
                          const priceLabel = nativeStore ? store?.formatted : fmtWebPrice(pkg.pricePerYear);
                          const perGb = pkg.pricePerYear / pkg.gb;
                          let pct = 0;
                          if (!nativeStore) pct = Math.round((1 - perGb / baseRate) * 100);
                          else if (storeBaseRate && store?.amount && store.currency && store.currency === baseTier?.currency) {
                            pct = Math.round((1 - store.amount / pkg.gb / storeBaseRate) * 100);
                          }
                          return {
                            pkg,
                            owned,
                            isDowngrade,
                            isBest: pkg.gb === largestGb,
                            perGb,
                            priceLabel,
                            discounted: !nativeStore && perGb < baseRate - 0.001,
                            saving: (baseRate - perGb) * pkg.gb,
                            pct: pct < 100 ? pct : 0,
                            actionable: !!priceLabel?.trim() && !storeMismatch && (!!activeStorageSub || canCheckout)
                              && !owned && !isDowngrade && !storageBusy && !storageActionBusy,
                          };
                        });
                        type PkgView = (typeof views)[number];
                        const selectPkg = (v: PkgView) => {
                          if (!authed || !v.actionable || !v.priceLabel?.trim()) return;
                          if (activeStorageSub) {
                            // Paddle charges immediately, so selection can only open the confirmation.
                            setConfirmingUpgrade({
                              gb: v.pkg.gb,
                              priceId: v.pkg.priceId,
                              pricePerYear: v.pkg.pricePerYear,
                              priceLabel: v.priceLabel,
                            });
                            return;
                          }
                          setStorageBusy(true);
                          setStoragePurchaseError(null);
                          startStorageCheckout(
                            authed.pubkey,
                            v.pkg.gb,
                            () => {
                              setBillingRefresh((run) => run + 1);
                            },
                            // Native IAP failure: surface it inline, a silent
                            // no-op reads as a dead button.
                            (reason) => setStoragePurchaseError(t(`billing:purchaseError.${reason}`)),
                          )
                            .catch((err) => console.error('Storage checkout error:', err))
                            .finally(() => setStorageBusy(false));
                        };
                        // Cards center the floating badge on the top edge; rows anchor it left.
                        const badgePos = (compact: boolean) =>
                          compact ? 'left-1/2 -translate-x-1/2' : 'start-3';
                        const badgeFor = (v: PkgView, compact: boolean) =>
                          v.owned ? (
                            <span className={`absolute -top-2 ${badgePos(compact)} text-meta px-2 py-px rounded bg-track text-accent whitespace-nowrap`}>
                              {activeStorageSub?.status === 'past_due' ? t('storage.pastDue') : t('storage.active')}
                            </span>
                          ) : v.isBest ? (
                            <span className={`absolute -top-2 ${badgePos(compact)} text-meta px-2 py-px rounded bg-track text-success whitespace-nowrap`}>
                              {/* Card cells are ~160px in a narrow pane; the localized
                                  best-value copy runs 3x that (fr), so cards get a
                                  numeric badge and rows keep the full string. */}
                              {compact && v.pct > 0
                                ? <bdi dir="ltr">{`-${v.pct}%`}</bdi>
                                : v.pct > 0
                                  ? t('storage.bestValueOff', { pct: v.pct })
                                  : t('storage.bestValue')}
                            </span>
                          ) : null;
                        const renewLineFor = (v: PkgView) =>
                          v.owned && activeStorageSub && (activeStorageSub.scheduled_cancel_at || activeStorageSub.current_period_ends_at) ? (
                            <div className="mt-1.5 px-1 text-meta text-pn-muted">
                              {activeStorageSub.scheduled_cancel_at
                                ? t('storage.cancelsOn', { date: formatInstant(activeStorageSub.scheduled_cancel_at, 'date') })
                                : t('storage.renewsOn', { date: formatInstant(activeStorageSub.current_period_ends_at as string, 'date') })}
                            </div>
                          ) : null;
                        const ctaLabel = (v: PkgView) =>
                          v.owned
                            ? t('storage.currentAddon')
                            : !v.isDowngrade && activeStorageSub
                              ? t('storage.upgradeTitle', { gb: v.pkg.gb })
                              : t('storage.addGbCta', { gb: v.pkg.gb });
                        return (
                          <div className="pn-storage-picker pt-2">
                            {/* Grandfathered legacy add-on (e.g. 3 GB or 5 GB) not in the active tier cards. */}
                            {hasLegacyActiveSub && activeStorageSub && (
                              <div className="mb-3 rounded-lg border-2 border-accent bg-surface-1 px-3.5 py-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <span className="text-body font-semibold text-pn">
                                      +{t('quota.gb', { value: activeStorageSub.gb_count })}
                                    </span>
                                    <span className="text-meta text-pn-muted">
                                      {t('storage.currentAddon')}
                                    </span>
                                  </div>
                                  <span className="text-meta px-2 py-px rounded bg-track text-accent whitespace-nowrap">
                                    {activeStorageSub.status === 'past_due' ? t('storage.pastDue') : t('storage.active')}
                                  </span>
                                </div>
                                {(activeStorageSub.scheduled_cancel_at || activeStorageSub.current_period_ends_at) && (
                                  <div className="mt-1 text-meta text-pn-muted">
                                    {activeStorageSub.scheduled_cancel_at
                                      ? t('storage.cancelsOn', { date: formatInstant(activeStorageSub.scheduled_cancel_at, 'date') })
                                      : t('storage.renewsOn', { date: formatInstant(activeStorageSub.current_period_ends_at as string, 'date') })}
                                  </div>
                                )}
                              </div>
                            )}
                            {/* Wide pane: three tier cards side by side. */}
                            <div className="pn-storage-cards">
                              {views.map((v) => (
                                <div key={v.pkg.gb} className="flex flex-col">
                                  <HoverLabel label={t('storage.downgradeUnavailable')} disabled={!v.isDowngrade} position="above" multiline className="flex-1">
                                    <div
                                      className={`relative flex h-full flex-col rounded-lg border ${
                                        v.owned
                                          ? 'border-accent border-2'
                                          : v.isBest
                                            ? 'border-success/60 border-2 bg-success/10'
                                            : 'border-divider'
                                      } p-3.5 ${v.isDowngrade ? 'opacity-40' : ''}`}
                                    >
                                      {badgeFor(v, true)}
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="rounded-md bg-track px-2 py-0.5 text-small font-medium text-pn whitespace-nowrap">
                                          +{t('quota.gb', { value: v.pkg.gb })}
                                        </span>
                                        {!nativeStore && v.saving > 0.005 && (
                                          <span className="text-meta text-success truncate">
                                            {t('storage.savePerYear', { amount: v.saving.toFixed(2) })}
                                          </span>
                                        )}
                                      </div>
                                      <div className="mt-3 text-display-2 leading-none font-semibold tracking-tight text-pn">
                                        {v.priceLabel ? (
                                          <>{v.priceLabel}<span className="text-small font-normal text-pn-muted">{t('storage.perYear')}</span></>
                                        ) : priceStatus('subs')}
                                      </div>
                                      {!nativeStore && (
                                        <div className="mt-1.5 text-meta text-pn-muted">
                                          {v.discounted && (
                                            <span className="me-1 line-through text-pn-muted">
                                              ${baseRate.toFixed(2)}
                                            </span>
                                          )}
                                          {t('storage.pricePerGb', { price: v.perGb.toFixed(2) })}
                                        </div>
                                      )}
                                      <div className="mt-3 flex flex-1 flex-col gap-1.5 border-t border-divider pt-2.5">
                                        <span className="flex items-start gap-1.5 text-small leading-snug text-pn-soft">
                                          <Check className="mt-0.5 shrink-0 text-success" />
                                          {t('storage.totalStorageFeat', { total: totalAfterGb(v.pkg.gb) })}
                                        </span>
                                        <span className="flex items-start gap-1.5 text-small leading-snug text-pn-soft">
                                          <Check className="mt-0.5 shrink-0 text-success" />
                                          {t('storage.maxFileSizeFeat')}
                                        </span>
                                      </div>
                                      <Button
                                        variant={v.owned || v.isDowngrade ? 'secondary' : v.isBest ? 'primary' : 'secondary'}
                                        icon={v.owned ? <Check aria-hidden="true" /> : <HardDrives aria-hidden="true" />}
                                        disabled={!v.actionable}
                                        onClick={() => selectPkg(v)}
                                        className="mt-3 w-full"
                                      >
                                        {ctaLabel(v)}
                                      </Button>
                                    </div>
                                  </HoverLabel>
                                  {renewLineFor(v)}
                                </div>
                              ))}
                            </div>
                            {/* Narrow pane: growth rows, current plan vs total after. */}
                            <div className="pn-storage-rows">
                              {views.map((v) => (
                                <div key={v.pkg.gb} className="flex flex-col">
                                  <HoverLabel label={t('storage.downgradeUnavailable')} disabled={!v.isDowngrade} position="above" multiline>
                                    <button
                                      type="button"
                                      disabled={!v.actionable}
                                      onClick={() => selectPkg(v)}
                                      className={`relative w-full flex flex-col gap-2 rounded-md border ${
                                        v.owned
                                          ? 'border-accent border-2'
                                          : v.isBest
                                            ? 'border-success/60 border-2'
                                            : 'border-divider'
                                      } px-3.5 py-3 text-start transition ${
                                        v.actionable
                                          ? 'hover:bg-surface-1 cursor-pointer'
                                          : 'cursor-default'
                                      } ${v.isDowngrade ? 'opacity-40' : ''}`}
                                    >
                                      {badgeFor(v, false)}
                                      <span className="flex items-baseline justify-between gap-2">
                                        <span className="text-row font-medium text-pn whitespace-nowrap">
                                          +{t('quota.gb', { value: v.pkg.gb })}
                                        </span>
                                        <span className="text-row font-medium text-pn text-end">
                                          {v.priceLabel ? (
                                            <>{v.priceLabel}<span className="text-compact font-normal text-pn-muted">{t('storage.perYear')}</span></>
                                          ) : priceStatus('subs')}
                                        </span>
                                      </span>
                                      <span className="flex h-2 overflow-hidden rounded-full bg-track" aria-hidden="true">
                                        <span
                                          className="bg-pn-muted"
                                          style={{ width: `${Math.min(100, (nowGb / totalAfterGb(v.pkg.gb)) * 100)}%` }}
                                        />
                                        <span className="ms-px flex-1 bg-accent-fill" />
                                      </span>
                                      <span className="flex items-center justify-between gap-2 text-meta">
                                        <span className="text-pn-muted">
                                          {t('storage.growthNow', { size: fmtGb(nowGb) })}
                                        </span>
                                        <span className="text-pn-muted">
                                          <span aria-hidden="true" className="inline-block rtl:-scale-x-100">→</span>{' '}
                                          <span className="font-medium">{t('storage.growthAfter', { size: fmtGb(totalAfterGb(v.pkg.gb)) })}</span>
                                        </span>
                                      </span>
                                      {!nativeStore && v.discounted && (
                                        <span className="flex items-center justify-between gap-2 text-meta">
                                          <span className="text-pn-muted">
                                            <span className="me-1 line-through text-pn-muted">
                                              ${baseRate.toFixed(2)}
                                            </span>
                                            {t('storage.pricePerGb', { price: v.perGb.toFixed(2) })}
                                          </span>
                                          <span className="text-success whitespace-nowrap">
                                            {t('storage.savePerYear', { amount: v.saving.toFixed(2) })}
                                          </span>
                                        </span>
                                      )}
                                    </button>
                                  </HoverLabel>
                                  {renewLineFor(v)}
                                </div>
                              ))}
                            </div>
                            {views.some((v) => !v.priceLabel) && (
                              <div className="mt-3"><StorePriceRetry quotes={storeQuotes} kind="subs" /></div>
                            )}
                          </div>
                        );
                      })()}
                      {!storeMismatch && confirmingUpgrade && (
                        <Modal
                          layer="z-[60]"
                          onClose={storageActionBusy ? undefined : () => setConfirmingUpgrade(null)}
                          escape={!storageActionBusy}
                          closeOnBackdrop={!storageActionBusy}
                          icon={<IconUpgrade size={16} />}
                          title={t('storage.upgradeTitle', { gb: confirmingUpgrade.gb })}
                          subtitle={t('storage.upgradeTotal', { total: totalAfterGb(confirmingUpgrade.gb) })}
                          className="max-w-sm p-6 space-y-4"
                        >
                          <div className="rounded-md bg-track px-3 py-2.5 text-body text-start text-pn-soft leading-relaxed">
                            {(() => {
                              const amount = storeSheetUpgrade || upgradePreviewFailed
                                ? t('storage.proratedAmount')
                                : (upgradeDue?.dueToday ?? '…');
                              const renewPrice = confirmingUpgrade.priceLabel;
                              // Paddle and Play charge the difference now and keep the renewal
                              // date (Play via PLAY_CHARGE_PRORATED_PRICE), as the two strings
                              // below say. Apple charges the new price in full, refunds the
                              // unused old term itself and restarts the year today, so it
                              // needs its own sentence.
                              if (activeStorageSub?.source === 'apple') {
                                return t('storage.upgradeChargeApple', { price: renewPrice });
                              }
                              return activeStorageSub?.current_period_ends_at
                                ? t('storage.upgradeChargeUntil', { amount, date: formatInstant(activeStorageSub.current_period_ends_at, 'date'), price: renewPrice })
                                : t('storage.upgradeCharge', { amount, price: renewPrice });
                            })()}
                            {upgradePreviewFailed && (
                              <div role="alert" className="mt-2 text-small text-danger">
                                {t('storage.upgradeAmountFailed')}{' '}
                                <button
                                  type="button"
                                  onClick={() => setUpgradePreviewRun((n) => n + 1)}
                                  className="font-medium text-accent hover:underline"
                                >
                                  {t('auth:signIn.tryAgain')}
                                </button>
                              </div>
                            )}
                          </div>
                          <ModalFooter>
                            <Button
                              action="cancel"
                              disabled={storageActionBusy}
                              onClick={() => setConfirmingUpgrade(null)}
                            >
                              {t('billing:donation.maybeLater')}
                            </Button>
                            <Button
                              action="confirm"
                              variant="primary"
                              disabled={!canConfirm}
                              onClick={() => {
                                if (!canConfirm || (!storeSheetUpgrade && !upgradeDue?.quote?.trim())) return;
                                const target = { priceId: confirmingUpgrade.priceId, gb: confirmingUpgrade.gb, quote: upgradeDue?.quote };
                                setConfirmingUpgrade(null);
                                void handleStorageAction('switch', target);
                              }}
                            >
                              {storageActionBusy ? t('storage.upgrading') : t('storage.upgradeAndPay')}
                            </Button>
                          </ModalFooter>
                        </Modal>
                      )}
                      {storageBusy && (
                        <div className="mt-1.5"><StatusLine busy>{t('billing:upgrade.ctaOpening')}</StatusLine></div>
                      )}
                      {storageActionBusy && (
                        <div className="mt-1.5"><StatusLine busy>{t('storage.updatingPlan')}</StatusLine></div>
                      )}
                      {error && (
                        <Callout tone="danger" className="mt-2">
                          {error}
                        </Callout>
                      )}
                      {activeStorageSub && !activeStorageSub.scheduled_cancel_at && storageCancelControls(activeStorageSub, t('storage.cancelConfirm'))}
                      {/* App Store guideline 3.1.2 wants title, length, price and
                          both legal links visible where the subscription is bought;
                          the picker above carries title, price and "/yr", so this
                          line completes it. */}
                      <p className="mt-4 text-meta text-pn-muted leading-relaxed">
                        {t('storage.legalNote')}
                        {' '}
                        <a
                          href="https://lifetimelabs.dev/terms/"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-accent hover:underline"
                        >
                          {t('landing:about.termsOfService')}
                        </a>
                        {' · '}
                        <a
                          href="https://lifetimelabs.dev/privacy/"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-accent hover:underline"
                        >
                          {t('landing:about.privacyPolicy')}
                        </a>
                      </p>
                    </div>
                  ) : null}
              </>
            ) : (
              <>
                {waitingStorageSub && (
                  <div className="rounded-md border border-divider bg-surface-1 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-body font-medium text-pn">
                        {t('storage.waitingAddon', { gb: waitingStorageSub.gb_count })}
                      </span>
                      <span className="text-meta px-2 py-px rounded bg-track text-pn-soft whitespace-nowrap">
                        {t('storage.startsWithPro')}
                      </span>
                    </div>
                    {(waitingStorageSub.scheduled_cancel_at || waitingStorageSub.current_period_ends_at) && (
                      <div className="mt-1.5 text-meta text-pn-muted">
                        {waitingStorageSub.scheduled_cancel_at
                          ? t('storage.cancelsOn', { date: formatInstant(waitingStorageSub.scheduled_cancel_at, 'date') })
                          : t('storage.renewsOn', { date: formatInstant(waitingStorageSub.current_period_ends_at as string, 'date') })}
                      </div>
                    )}
                    {error && <Callout tone="danger" className="mt-2">{error}</Callout>}
                    {!waitingStorageSub.scheduled_cancel_at && storageCancelControls(waitingStorageSub, t('storage.cancelWaitingConfirm'))}
                  </div>
                )}
                <div className="rounded-xl border border-divider bg-surface-2 p-5">
                  <div className="text-title font-medium text-pn mb-3 flex items-center gap-2">
                    <IconUpgrade size={18} />
                    {t('storage.needMore')}
                  </div>
                  {/* Two steps: Pro first, then the add-ons it unlocks. A free
                      user never sees the add-on cards, so this is the one
                      place the ceiling and the add-on price are stated
                      before the purchase. The price is the store's own
                      string on a native build, pricing.ts otherwise. */}
                  <ol className="space-y-0">
                    <Step n={1} done={false} title={t('plan.upgradeToPro')} hint={t('storage.stepProBody')}>
                      {isBetaPricing() && !nativeStore ? (
                        <div className="pt-0.5 flex flex-wrap items-center gap-2.5">
                          <span className="text-display-2 font-bold tracking-tight text-pn">${EARLY_PRICE}</span>
                          <span className="text-heading font-semibold line-through text-warning">${PRO_PRICE}</span>
                          <Badge tone="warning" size={daysLeft !== null ? 'md' : 'sm'} solid={daysLeft !== null}>
                            {daysLeft !== null ? (
                              <span className="tabular-nums">
                                {t('billing:upgrade.earlyPriceLimited')} · {t('billing:upgrade.earlyPriceDaysLeft', { count: daysLeft })}
                              </span>
                            ) : (
                              t('storage.earlyAdopterSave', { amount: PRO_PRICE - EARLY_PRICE })
                            )}
                          </Badge>
                        </div>
                      ) : (
                        <div className="pt-0.5 flex flex-wrap items-center gap-2">
                          {proPrice ? (
                            <>
                              <span className="text-display-2 font-bold tracking-tight text-pn">{proPrice}</span>
                              <span className="text-body font-medium text-pn-muted">{t('billing:upgrade.oneTime')}</span>
                            </>
                          ) : (
                            <>{priceStatus('inapp')}<StorePriceRetry quotes={storeQuotes} kind="inapp" /></>
                          )}
                          {daysLeft !== null && (
                            <Badge tone="warning" size="md" solid>
                              <span className="tabular-nums">
                                {t('billing:upgrade.earlyPriceLimited')} · {t('billing:upgrade.earlyPriceDaysLeft', { count: daysLeft })}
                              </span>
                            </Badge>
                          )}
                        </div>
                      )}
                      {future && <p className="mt-1 text-small text-pn-muted">{t('billing:upgrade.futurePrice', { price: future })}</p>}
                      {daysLeft !== null && (
                        <p className="mt-1 text-small font-medium text-pn">
                          {nativeStore
                            ? t('billing:upgrade.earlyPriceEndsStore')
                            : t('billing:upgrade.earlyPriceEndsPrice', { early: EARLY_PRICE, price: PRO_PRICE })}
                        </p>
                      )}
                      <Button
                        variant="upgrade"
                        icon={<IconUpgrade size={16} />}
                        onClick={onOpenUpgrade}
                        disabled={!onOpenUpgrade}
                        className="mt-1"
                      >
                        {t('plan.upgradeToPro')}
                      </Button>
                    </Step>
                    <Step
                      n={2}
                      done={false}
                      last
                      title={t('storage.stepAddonTitle')}
                      hint={startingPrice ? t('storage.stepAddonBody', {
                        price: startingPrice,
                        total: PRO_BASE_STORAGE_GB + STORAGE_PACKAGES.reduce((m, p) => Math.max(m, p.gb), 0),
                      }) : priceStatus('subs')}
                    >
                      {!startingPrice && <StorePriceRetry quotes={storeQuotes} kind="subs" />}
                    </Step>
                  </ol>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      <HelpChip surface="storage" />
    </>
    )
  );
}

function storagePricing(storeQuotes: StoreQuotes | null, t: TFunction<'settings'>) {
  const nativeStore = isNativeStoreBuild();
  const storeFor = (gb: number) => storeQuotes?.prices[storageProductId(gb)];
  const startingPrice = nativeStore ? storeFor(STORAGE_PACKAGES[0]?.gb ?? 10)?.formatted : `$${STORAGE_ADDON_PRICE}`;
  const priceStatus = (kind: 'inapp' | 'subs') => storeQuotes && (
    <span className="text-small font-normal text-pn-muted" aria-live="polite">
      {t(storeQuotes.pending[kind] ? 'billing:storePrice.loading' : 'billing:storePrice.unavailable')}
    </span>
  );
  return { nativeStore, storeFor, startingPrice, priceStatus };
}
