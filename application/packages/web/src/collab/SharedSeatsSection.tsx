/**
 * Settings > Spaces > Shared & seats (lazy-loaded).
 * Cross-platform seat checkout (Paddle, BlockBee, StoreKit 2, Play) with explicit confirmation.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { QRCodeSVG } from 'qrcode.react';
import { HEX32_KEY } from '@notes/shared';
import { useAuth } from '../auth';
import {
  cryptoCheckoutOffered,
  isNativeStoreBuild,
  PRO_PRODUCT_ID,
  SEAT_PRODUCT_ID,
  startCryptoSeatCheckout,
  startSeatCheckout,
} from '../billing';
import { CRYPTO_SEATS_PAID_EVENT } from '../cryptoCheckout';
import { detectPlatform } from '../devices';
import { isDemoMode } from '../demo';
import { Check, CreditCard, CurrencyBtc, QrCode, Shield, Sparkle, UserPlus, UsersThree, X } from '../icons';
import { isPaddleConfigured, isSeatPaddleConfigured } from '../paddle';
import { offerTotal } from '../proOffer';
import { StorePriceRetry, useStorePrices } from '../storePrices';
import { useProOffer } from '../useProOffer';
import { Badge, Button, Callout, CopyButton, DeleteButton, Disclosure, Modal, ModalFooter, SectionEyebrow, Select, Step, TextField } from '../ui';
import { collabServerClient, type CollabEdgeConfig, type ServerOrganizerSeatRow } from './collabClient';
import { collabEnabled, MAX_ORGANIZER_SEATS, MAX_SHARED_SPACES } from './collabConfig';
import { friendlyCollabError } from './collabErrors';
import { buildSeatClaimUrl } from './joinLink';
import { useSharedSpacesContext } from './SharedSpacesContext';

export default function SharedSeatsSection({
  isPro,
  onOpenUpgrade,
  topBorder = true,
}: {
  isPro: boolean;
  onOpenUpgrade: () => void;
  topBorder?: boolean;
}) {
  const { t } = useTranslation(['collab', 'billing', 'settings', 'common', 'shell']);
  const { auth, supabase } = useAuth();
  const sharedSpaces = useSharedSpacesContext();
  const demo = isDemoMode();
  const nativeStore = isNativeStoreBuild();
  const quotes = useStorePrices({ disabled: demo, includeSeat: true });
  const storeProPrice = quotes?.prices[PRO_PRODUCT_ID]?.formatted;
  const storeSeatPrice = quotes?.prices[SEAT_PRODUCT_ID]?.formatted;
  const liveStoreSeatPrice = useRef(storeSeatPrice);
  liveStoreSeatPrice.current = storeSeatPrice;

  const [seats, setSeats] = useState<ServerOrganizerSeatRow[]>(() =>
    demo
      ? [
          {
            id: '00000000-0000-4000-8000-000000005ea1',
            purchase_ref: 'demo-seat-1',
            assigned_pubkey: null,
            assigned_label: '',
            assigned_at: null,
            created_at: new Date().toISOString(),
          },
        ]
      : [],
  );
  const [assigningSeatId, setAssigningSeatId] = useState<string | null>(null);
  const [sharingSeatId, setSharingSeatId] = useState<string | null>(null);
  const [shareLabel, setShareLabel] = useState('');
  const [activeSeatLinks, setActiveSeatLinks] = useState<Record<string, { url: string; expiresAt: string }>>({});
  const [seatBusyId, setSeatBusyId] = useState<string | null>(null);
  const [assigneePubkey, setAssigneePubkey] = useState('');
  const [assigneeLabel, setAssigneeLabel] = useState('');
  const [buyCount, setBuyCount] = useState(1);
  const [confirmBuyOpen, setConfirmBuyOpen] = useState(false);
  const [purchasing, setPurchasing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);

  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  const authedPubkey = auth.status === 'authenticated' ? auth.pubkey : null;
  const liveMode =
    !demo &&
    collabEnabled() &&
    Boolean(authedPubkey && supabaseUrl && anonKey);

  const edgeCfg = useCallback((): CollabEdgeConfig => ({
    supabaseUrl: supabaseUrl!,
    anonKey: anonKey!,
    getToken: async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session?.access_token) throw new Error(t('errors.signInRequired'));
      return data.session.access_token;
    },
  }), [supabaseUrl, anonKey, supabase, t]);

  const reloadSeats = useCallback(async () => {
    if (!liveMode || !isPro) return;
    try {
      const snap = await collabServerClient.list(edgeCfg());
      setSeats(snap.seats);
    } catch {
      // Leave existing list intact on transient fetch errors.
    }
  }, [liveMode, isPro, edgeCfg]);

  useEffect(() => {
    if (!liveMode || !isPro) return;
    let cancelled = false;
    void collabServerClient
      .list(edgeCfg())
      .then((snap) => {
        if (!cancelled) setSeats(snap.seats);
      })
      .catch(() => {});
    const onCryptoPaid = () => {
      void reloadSeats();
    };
    window.addEventListener(CRYPTO_SEATS_PAID_EVENT, onCryptoPaid);
    return () => {
      cancelled = true;
      window.removeEventListener(CRYPTO_SEATS_PAID_EVENT, onCryptoPaid);
    };
  }, [liveMode, isPro, edgeCfg, reloadSeats]);

  const changeAssignee = async (seatId: string, pubkey: string | null) => {
    if (seatBusyId) return;
    if (pubkey !== null && !HEX32_KEY.test(pubkey)) {
      setNotice(t('seats.errorPubkey'));
      return;
    }
    const label = pubkey ? assigneeLabel.trim() || t('defaults.collaborator') : '';
    setNotice(null);
    setSeatBusyId(seatId);
    try {
      if (liveMode) {
        if (pubkey) await collabServerClient.assignSeat(edgeCfg(), { seatId, assigneePubkey: pubkey, label });
        else await collabServerClient.reclaimSeat(edgeCfg(), { seatId });
      }
      const assignedAt = pubkey ? new Date().toISOString() : null;
      setSeats((prev) =>
        prev.map((s) => s.id !== seatId ? s : {
          ...s, assigned_pubkey: pubkey, assigned_label: label, assigned_at: assignedAt,
          has_claim_link: false, claim_expires_at: null,
        }),
      );
      setActiveSeatLinks((prev) => {
        const next = { ...prev };
        delete next[seatId];
        return next;
      });
      if (pubkey) {
        setAssigningSeatId(null);
        setAssigneePubkey('');
        setAssigneeLabel('');
      }
    } catch {
      setNotice(t('errors.actionFailed'));
    } finally {
      setSeatBusyId(null);
    }
  };

  const handleCreateSeatLink = async (seatId: string) => {
    setNotice(null);
    setSeatBusyId(seatId);
    try {
      const label = shareLabel.trim().slice(0, 64);
      if (liveMode) {
        const res = await collabServerClient.createSeatLink(edgeCfg(), {
          seatId,
          ...(label ? { label } : {}),
        });
        setActiveSeatLinks((prev) => ({
          ...prev,
          [seatId]: { url: buildSeatClaimUrl(res.seatToken), expiresAt: res.expiresAt },
        }));
      } else {
        const demoToken = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
        setActiveSeatLinks((prev) => ({
          ...prev,
          [seatId]: {
            url: buildSeatClaimUrl(demoToken),
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
          },
        }));
      }
      setSeats((prev) =>
        prev.map((s) =>
          s.id === seatId
            ? { ...s, assigned_label: label || s.assigned_label, has_claim_link: true }
            : s,
        ),
      );
      setSharingSeatId(seatId);
    } catch (err) {
      setNotice(friendlyCollabError(err, t));
    } finally {
      setSeatBusyId(null);
    }
  };

  const handleCancelSeatLink = async (seatId: string) => {
    setSeatBusyId(seatId);
    try {
      if (liveMode) await collabServerClient.cancelSeatLink(edgeCfg(), { seatId });
      setActiveSeatLinks((prev) => {
        const next = { ...prev };
        delete next[seatId];
        return next;
      });
      setSeats((prev) =>
        prev.map((s) => (s.id === seatId ? { ...s, has_claim_link: false, claim_expires_at: null } : s)),
      );
      if (sharingSeatId === seatId) setSharingSeatId(null);
    } catch (err) {
      setNotice(friendlyCollabError(err, t));
    } finally {
      setSeatBusyId(null);
    }
  };

  const effectiveCount = nativeStore ? 1 : buyCount;
  const { web: webUnit, crypto: cryptoUnit } = useProOffer(nativeStore, quotes, !liveMode);
  const webTotal = offerTotal(webUnit, effectiveCount);
  const cryptoTotal = offerTotal(cryptoUnit, effectiveCount);
  // Dynamic prices obey fair global pricing on web and verbatim store quotes on Apple/Play.
  const ownProPrice = nativeStore ? storeProPrice : webUnit.current;
  const seatUnitPrice = nativeStore ? storeSeatPrice : webUnit.current;
  const ownPriceTag = ownProPrice ? t('seats.priceOnce', { price: ownProPrice }) : t('seats.oneTimeLabel');
  const seatPriceTag = seatUnitPrice ? t('seats.priceOnce', { price: seatUnitPrice }) : t('seats.oneTimeLabel');
  const assignedCount = seats.filter((s) => Boolean(s.assigned_pubkey)).length;
  const hasSeats = seats.length > 0;
  const canBuyMore = seats.length + effectiveCount <= MAX_ORGANIZER_SEATS;
  // Desktop and direct-APK open pay.privacynotes.app/checkout in the system browser,
  // where the payment host resolves the seat price ID itself.
  const paddleReady = isSeatPaddleConfigured() || (!nativeStore && detectPlatform() !== 'web' && isPaddleConfigured());
  const showCrypto = !demo && cryptoCheckoutOffered();
  const nativePriceReady = !nativeStore || Boolean(storeSeatPrice?.trim());

  const handleCardOrStoreConfirm = () => {
    setPurchaseError(null);
    if (demo) {
      const added: ServerOrganizerSeatRow[] = Array.from({ length: effectiveCount }, (_, i) => ({
        id: crypto.randomUUID(),
        purchase_ref: `demo-seat-${Date.now()}-${i}`,
        assigned_pubkey: null,
        assigned_label: '',
        assigned_at: null,
        created_at: new Date().toISOString(),
      }));
      setSeats((prev) => [...prev, ...added]);
      setNotice(t('seats.demoAdded', { count: effectiveCount, total: webTotal.formatted }));
      setConfirmBuyOpen(false);
      return;
    }
    if (!authedPubkey) {
      setPurchaseError(t('seats.errorSignIn'));
      return;
    }
    if (nativeStore) {
      const acceptedPrice = storeSeatPrice;
      if (!acceptedPrice?.trim() || liveStoreSeatPrice.current !== acceptedPrice) return;
      setPurchasing(true);
      void startSeatCheckout(
        authedPubkey,
        1,
        () => {
          setPurchasing(false);
          setConfirmBuyOpen(false);
          setNotice(t('seats.addedToAccount'));
          void reloadSeats();
        },
        undefined,
        (reason) => {
          setPurchasing(false);
          setPurchaseError(t(`billing:purchaseError.${reason}`));
        },
      ).finally(() => setPurchasing(false));
      return;
    }
    if (!paddleReady) {
      setPurchaseError(t('seats.errorPaddleNotConfigured'));
      return;
    }
    // Keep synchronous inside the click handler so web popups are never blocked.
    void startSeatCheckout(
      authedPubkey,
      effectiveCount,
      () => {
        setNotice(t('seats.checkoutComplete'));
        void reloadSeats();
      },
      () => {
        void reloadSeats();
      },
    );
    setConfirmBuyOpen(false);
    setNotice(t('seats.checkoutOpened'));
  };

  const handleCryptoConfirm = () => {
    if (!authedPubkey || !showCrypto) return;
    setPurchaseError(null);
    startCryptoSeatCheckout(authedPubkey, effectiveCount);
    setConfirmBuyOpen(false);
    setNotice(t('seats.cryptoOpened'));
  };

  const buyControls = (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-divider bg-surface-2 p-3">
      {nativeStore ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-small font-medium text-pn">
              {t('seats.oneSeatStore', {
                price: storeSeatPrice
                  ? storeSeatPrice
                  : t(quotes?.pending.inapp === false ? 'billing:storePrice.unavailable' : 'billing:storePrice.loading'),
              })}
            </span>
            {!demo && !storeSeatPrice && <StorePriceRetry quotes={quotes} kind="inapp" />}
          </div>
          <Button
            variant={hasSeats ? 'secondary' : 'primary'}
            icon={<CreditCard aria-hidden="true" />}
            disabled={!canBuyMore || !nativePriceReady}
            onClick={() => {
              setPurchaseError(null);
              setConfirmBuyOpen(true);
            }}
          >
            {storeSeatPrice ? t('seats.reviewWithPrice', { price: storeSeatPrice }) : t('seats.reviewSeat')}
          </Button>
        </>
      ) : (
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-small font-medium text-pn">
              {hasSeats ? t('seats.addMoreSeatsLabel') : t('seats.addSeatsLabel')}
            </span>
            <Select
              size="sm"
              className="max-w-full"
              aria-label={t('seats.seatCountAria')}
              value={buyCount}
              onChange={(e) => setBuyCount(Number(e.target.value))}
            >
              {[1, 2, 3, 5].map((n) => (
                <option key={n} value={n}>
                  {t('seats.seatOption', { count: n, total: offerTotal(webUnit, n).formatted })}
                </option>
              ))}
            </Select>
          </div>
          <Button
            variant={hasSeats ? 'secondary' : 'primary'}
            icon={<CreditCard aria-hidden="true" />}
            disabled={!canBuyMore}
            onClick={() => {
              setPurchaseError(null);
              setConfirmBuyOpen(true);
            }}
          >
            {hasSeats
              ? t('seats.reviewWithPrice', { price: webTotal.formatted })
              : t('seats.reviewTotal', { total: webTotal.formatted })}
          </Button>
        </>
      )}
    </div>
  );

  const comparisonCards = (compact: boolean) => (
    <div className="@container">
      <div className="grid grid-cols-1 @[26rem]:grid-cols-2 gap-2.5">
        <div className="rounded-lg border border-divider bg-surface-2 p-3 space-y-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
            <span className="text-small font-semibold text-pn">{t('seats.compareOwnTitle')}</span>
            <span className="text-meta font-medium text-pn-muted tabular-nums">{ownPriceTag}</span>
          </div>
          {compact ? (
            <p className="text-help text-pn-soft">{t('seats.compareOwnShort')}</p>
          ) : (
            <ul className="list-disc space-y-1 ps-4 text-help text-pn-soft">
              <li>
                <Trans i18nKey="collab:seats.compareOwnBullet1" components={{ strong: <strong className="font-semibold text-pn" /> }} />
              </li>
              <li>{t('seats.compareOwnBullet2')}</li>
              <li>{t('seats.compareOwnBullet3')}</li>
            </ul>
          )}
        </div>
        <div className="rounded-lg border border-divider bg-surface-2 p-3 space-y-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
            <span className="text-small font-semibold text-pn">{t('seats.compareSeatTitle')}</span>
            <span className="text-meta font-medium text-pn-muted tabular-nums">{seatPriceTag}</span>
          </div>
          {compact ? (
            <p className="text-help text-pn-soft">{t('seats.compareSeatShort')}</p>
          ) : (
            <ul className="list-disc space-y-1 ps-4 text-help text-pn-soft">
              <li>
                <Trans i18nKey="collab:seats.compareSeatBullet1" components={{ strong: <strong className="font-semibold text-pn" /> }} />
              </li>
              <li>{t('seats.compareSeatBullet2')}</li>
              <li>
                <Trans i18nKey="collab:seats.compareSeatBullet3" components={{ strong: <strong className="font-semibold text-pn" /> }} />
              </li>
            </ul>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className={topBorder ? 'space-y-4 border-t border-divider pt-4' : 'space-y-4'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionEyebrow icon={UsersThree}>
          {isPro && hasSeats
            ? (topBorder ? t('seats.eyebrowSeats') : t('seats.eyebrow'))
            : t('shell:spaces.sharedSpaces')}
        </SectionEyebrow>
        {!isPro ? (
          <Badge tone="neutral">{t('common:pro.feature')}</Badge>
        ) : hasSeats ? (
          <Badge tone="info">
            {t('seats.assignedSummary', { assigned: assignedCount, total: seats.length })}
          </Badge>
        ) : (
          <Badge tone="success">
            {t('seats.includedSpacesBadge', { max: MAX_SHARED_SPACES })}
          </Badge>
        )}
      </div>

      {!isPro ? (
        <Callout
          tone="info"
          title={t('seats.includedTitle')}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" icon={<Sparkle aria-hidden="true" />} onClick={onOpenUpgrade}>
                {t('seats.upgradeThisAccount')}
              </Button>
              {sharedSpaces.enabled && (
                <Button variant="secondary" icon={<QrCode aria-hidden="true" />} onClick={() => sharedSpaces.openJoinSharedSpace()}>
                  {t('seats.scanSeatQr')}
                </Button>
              )}
            </div>
          }
        >
          {ownProPrice
            ? t('seats.includedBodyWithPrice', { price: ownProPrice })
            : t('seats.includedBodyNoPrice')}
        </Callout>
      ) : (
        <>
          <p className="text-help text-pn-soft">
            {hasSeats
              ? t('seats.activeSummary', { max: MAX_SHARED_SPACES })
              : t('seats.spacesIncludedPro', { max: MAX_SHARED_SPACES })}
          </p>

          {notice && <Callout tone="info">{notice}</Callout>}
          {purchaseError && <Callout tone="danger">{purchaseError}</Callout>}

          {!hasSeats ? (
            <div className="space-y-3 rounded-lg border border-divider bg-track p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SectionEyebrow icon={UserPlus}>{t('seats.eyebrowOptional')}</SectionEyebrow>
                <Badge tone="neutral">{t('seats.zeroSeatsBadge')}</Badge>
              </div>

              <p className="text-help text-pn-soft leading-relaxed">
                {seatUnitPrice ? (
                  <Trans
                    i18nKey="collab:seats.notAccountLeadWithPrice"
                    values={{ price: seatUnitPrice }}
                    components={{ strong: <strong className="font-semibold text-pn" /> }}
                  />
                ) : (
                  <Trans
                    i18nKey="collab:seats.notAccountLeadNoPrice"
                    components={{ strong: <strong className="font-semibold text-pn" /> }}
                  />
                )}
              </p>

              {comparisonCards(false)}

              <ol className="rounded-lg border border-divider bg-surface-2 p-3.5">
                <Step n={1} done={false} title={t('seats.step1Title')} hint={t('seats.step1Hint')} />
                <Step n={2} done={false} title={t('seats.step2Title')} hint={t('seats.step2Hint')} />
                <Step n={3} done={false} last title={t('seats.step3Title')} hint={t('seats.step3Hint')} />
              </ol>

              {buyControls}

              <div className="flex items-start gap-2 text-meta text-pn-muted">
                <Shield className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{t('seats.reclaimFootNote')}</span>
              </div>
            </div>
          ) : (
            <>
              <div className="divide-y divide-divider rounded-lg border border-divider bg-surface-2">
                {seats.map((seat) => {
                  const activeLink = activeSeatLinks[seat.id];
                  const isSharing = sharingSeatId === seat.id || Boolean(activeLink);
                  return (
                    <div key={seat.id} className="min-w-0 space-y-2 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-row font-medium text-pn">
                              {seat.assigned_pubkey
                                ? seat.assigned_label || t('seats.assignedMember')
                                : seat.assigned_label || t('seats.unassignedSeat')}
                            </span>
                            <Badge tone={seat.assigned_pubkey ? 'info' : seat.has_claim_link ? 'warning' : 'success'}>
                              {seat.assigned_pubkey
                                ? t('seats.statusAssigned')
                                : seat.has_claim_link
                                  ? t('seats.statusLinkReady')
                                  : t('seats.statusAvailable')}
                            </Badge>
                          </div>
                          {seat.assigned_pubkey ? (
                            <div className="text-meta text-pn-muted">
                              <span className="font-mono">acct:{seat.assigned_pubkey.slice(0, 14)}...</span>
                              {' · '}
                              <span>{t('seats.assignedDetail')}</span>
                            </div>
                          ) : (
                            <p className="text-meta text-pn-muted">{t('seats.unassignedHint')}</p>
                          )}
                        </div>
                        {seat.assigned_pubkey ? (
                          <DeleteButton
                            label={t('seats.reclaimSeat')}
                            confirmLabel={t('seats.reclaimConfirm')}
                            onConfirm={() => void changeAssignee(seat.id, null)}
                          />
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              variant="primary"
                              icon={<QrCode aria-hidden="true" />}
                              disabled={seatBusyId === seat.id}
                              onClick={() => {
                                setAssigningSeatId(null);
                                if (isSharing && !activeLink) {
                                  setSharingSeatId(null);
                                } else {
                                  setShareLabel(seat.assigned_label || '');
                                  setSharingSeatId(seat.id);
                                }
                              }}
                            >
                              {t('seats.shareLinkQr')}
                            </Button>
                            <Button
                              variant="secondary"
                              icon={<UserPlus aria-hidden="true" />}
                              onClick={() => {
                                setSharingSeatId(null);
                                setAssigningSeatId(assigningSeatId === seat.id ? null : seat.id);
                              }}
                            >
                              {t('settings:accountId.heading')}
                            </Button>
                          </div>
                        )}
                      </div>

                      {!seat.assigned_pubkey && isSharing && (
                        <div className="min-w-0 space-y-2 rounded-md border border-divider bg-track p-3">
                          {activeLink ? (
                            <div className="flex min-w-0 flex-col items-center gap-3 sm:flex-row">
                              <div className="shrink-0 rounded-lg bg-white p-2">
                                <QRCodeSVG value={activeLink.url} size={104} level="M" />
                              </div>
                              <div className="flex w-full min-w-0 flex-1 flex-col gap-2">
                                <SectionEyebrow icon={QrCode}>{t('seats.oneUseSeatLink')}</SectionEyebrow>
                                <div
                                  dir="ltr"
                                  data-seat-link
                                  className="w-full min-w-0 truncate rounded-md border border-divider bg-surface-2 px-2.5 py-1.5 font-mono text-meta text-pn"
                                >
                                  {activeLink.url}
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <CopyButton value={activeLink.url} label={t('seats.copySeatLink')} />
                                  <Button
                                    variant="secondary"
                                    icon={<QrCode aria-hidden="true" />}
                                    disabled={seatBusyId === seat.id}
                                    onClick={() => void handleCreateSeatLink(seat.id)}
                                  >
                                    {t('seats.newLink')}
                                  </Button>
                                  <Button
                                    variant="secondary"
                                    icon={<X aria-hidden="true" />}
                                    disabled={seatBusyId === seat.id}
                                    onClick={() => void handleCancelSeatLink(seat.id)}
                                  >
                                    {t('seats.cancelLink')}
                                  </Button>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <p className="text-help text-pn-soft">
                                {t('seats.seatLinkHint')}
                              </p>
                              <div className="flex flex-wrap items-center gap-2">
                                <div className="min-w-[12rem] flex-1">
                                  <TextField
                                    aria-label={t('seats.seatLabelAria')}
                                    placeholder={t('seats.seatLabelPlaceholder')}
                                    value={shareLabel}
                                    onChange={(e) => setShareLabel(e.target.value)}
                                  />
                                </div>
                                <Button
                                  variant="primary"
                                  icon={<QrCode aria-hidden="true" />}
                                  disabled={seatBusyId === seat.id}
                                  onClick={() => void handleCreateSeatLink(seat.id)}
                                >
                                  {seat.has_claim_link ? t('seats.generateNewLinkQr') : t('seats.createLinkQr')}
                                </Button>
                                {seat.has_claim_link && (
                                  <Button
                                    variant="secondary"
                                    icon={<X aria-hidden="true" />}
                                    disabled={seatBusyId === seat.id}
                                    onClick={() => void handleCancelSeatLink(seat.id)}
                                  >
                                    {t('seats.cancelActiveLink')}
                                  </Button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {assigningSeatId === seat.id && (
                        <div className="flex flex-wrap items-center gap-2 rounded-md border border-divider bg-track p-2.5">
                          <div className="min-w-[10rem] flex-1">
                            <TextField
                              aria-label={t('seats.collaboratorLabelAria')}
                              placeholder={t('seats.collaboratorNamePlaceholder')}
                              value={assigneeLabel}
                              onChange={(e) => setAssigneeLabel(e.target.value)}
                            />
                          </div>
                          <div className="min-w-[10rem] flex-1">
                            <TextField
                              aria-label={t('seats.collaboratorPubkeyAria')}
                              placeholder={t('seats.collaboratorPubkeyPlaceholder')}
                              value={assigneePubkey}
                              onChange={(e) => setAssigneePubkey(e.target.value)}
                            />
                          </div>
                          <Button variant="primary" icon={<Check aria-hidden="true" />} disabled={!!seatBusyId} onClick={() => void changeAssignee(seat.id, assigneePubkey.trim().toLowerCase())}>
                            {t('common:actions.save')}
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {buyControls}

              <Disclosure label={t('seats.compareDisclosure')}>
                {comparisonCards(true)}
              </Disclosure>

              <div className="flex items-start gap-2 text-meta text-pn-muted">
                <Shield className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{t('seats.reclaimFootNote')}</span>
              </div>
            </>
          )}
        </>
      )}

      {confirmBuyOpen && (
        <Modal
          title={t('seats.confirmTitle', { count: effectiveCount })}
          onClose={() => !purchasing && setConfirmBuyOpen(false)}
          layer="z-[70]"
          className="max-w-md p-6 space-y-4"
        >
          <p className="text-body text-pn">
            {nativeStore ? (
              <Trans
                i18nKey="collab:seats.confirmStoreTotal"
                values={{ price: storeSeatPrice ?? t('billing:storePrice.unavailable') }}
                components={{ strong: <strong /> }}
              />
            ) : (
              <Trans
                i18nKey="collab:seats.confirmWebTotal"
                count={effectiveCount}
                values={{ total: webTotal.formatted, price: webUnit.current }}
                components={{ strong: <strong /> }}
              />
            )}
          </p>
          <Callout tone="info" title={t('seats.confirmNotAccountTitle')}>
            {t('seats.confirmInfo')}
          </Callout>
          <p className="text-meta text-pn-muted">
            {nativeStore
              ? t('seats.storeRefundNote')
              : showCrypto
                ? t('billing:upgrade.refundNoteBoth')
                : t('billing:upgrade.refundNoteCard')}
          </p>
          {purchaseError && <Callout tone="danger">{purchaseError}</Callout>}
          <div className="grid gap-2">
            <Button
              variant="primary"
              icon={<CreditCard aria-hidden="true" />}
              disabled={purchasing || (!demo && !nativeStore && !paddleReady) || (nativeStore && !nativePriceReady)}
              onClick={handleCardOrStoreConfirm}
            >
              {purchasing
                ? t('billing:upgrade.ctaOpening')
                : nativeStore
                  ? t('seats.buySeatStore', { price: storeSeatPrice ?? '' })
                  : demo
                    ? t('seats.simulateOneTime', { total: webTotal.formatted })
                    : t('seats.payCardPaypal', { total: webTotal.formatted })}
            </Button>
            {showCrypto && (
              <Button
                variant="secondary"
                icon={<CurrencyBtc aria-hidden="true" />}
                disabled={purchasing}
                onClick={handleCryptoConfirm}
              >
                {t('seats.payCryptoOnce', { label: t('billing:upgrade.payWithCrypto'), total: cryptoTotal.formatted })}
              </Button>
            )}
          </div>
          <ModalFooter>
            <Button action="cancel" disabled={purchasing} onClick={() => setConfirmBuyOpen(false)} />
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}
