/**
 * A banner for the open crypto order; Pro turns on when it confirms. Never in the demo.
 * Bitcoin takes 10 to 60 minutes, so this polls the order; a paid read grants Pro even
 * if the webhook never arrives. Registered first with its secret: pays for this account only.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth';
import {
  CRYPTO_ORDER_EVENT,
  CRYPTO_SEATS_PAID_EVENT,
  cryptoCheckoutLink,
  cryptoCheckoutStatus,
  cryptoWaitGoesOn,
  forgetCryptoOrder,
  noteCryptoOrder,
  pendingCryptoOrder,
  registerCryptoOrder,
  type CryptoProduct,
  type CryptoState,
  type CryptoStatus,
} from '../cryptoCheckout';
import { cryptoCheckoutReleased } from '../cryptoRelease';
import { isLocalOnly } from '../localOnly';
import { openExternal } from '../openExternal';
import { Banner, FeedbackButton } from '../ui';

const FAST_MS = 10_000;
const SLOW_MS = 30_000;
const FAST_FOR_MS = 10 * 60 * 1000;

// A registration the server refused for good; any other failure is retried
// on the next tick.
const FINAL_REFUSALS = new Set([
  'already_pro',
  'pro_required',
  'seat_limit_reached',
  'refused',
  'order_taken',
  'too_many_orders',
  'missing_token',
  'invalid_session',
  'pubkey_not_linked',
  'bad_request',
]);

type Shown = {
  pubkey: string;
  order: string;
  secret: string | null;
  product: CryptoProduct;
  quantity: number;
  state: CryptoState | 'ended';
  paymentUrl: string | null;
};

export function CryptoPaymentBanner({
  pubkey,
  isPro,
  onPaid,
}: {
  pubkey: string | null | undefined;
  isPro: boolean;
  onPaid: () => void;
}) {
  const { t } = useTranslation('notes');
  const { supabase } = useAuth();
  const [shown, setShown] = useState<Shown | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const onPaidRef = useRef(onPaid);
  onPaidRef.current = onPaid;

  // A new order from the Upgrade window starts a new wait.
  useEffect(() => {
    const onOrder = () => setGeneration((g) => g + 1);
    window.addEventListener(CRYPTO_ORDER_EVENT, onOrder);
    return () => window.removeEventListener(CRYPTO_ORDER_EVENT, onOrder);
  }, []);

  useEffect(() => {
    // A paid receipt stays readable. Discard pending Pro actions on an
    // account change or a Pro grant through another checkout; keep seat orders.
    setShown((last) =>
      last && last.pubkey === pubkey && (last.product === 'seat' || !isPro || last.state === 'paid') ? last : null,
    );
    // Release switch off or local-only vault: no order can start, so nothing to wait for.
    if (!cryptoCheckoutReleased() || isLocalOnly()) return;
    const pending = pendingCryptoOrder(pubkey);
    if (!pending) return;
    const isSeat = pending.product === 'seat';
    // Pro from another route meanwhile: nothing left to wait for on a Pro order.
    if (!isSeat && isPro) {
      forgetCryptoOrder();
      return;
    }
    let timer: number | null = null;
    let stopped = false;

    const schedule = () => {
      if (stopped) return;
      if (document.hidden) {
        document.addEventListener('visibilitychange', onVisibility);
        return;
      }
      const fast = Date.now() - pending.startedAt < FAST_FOR_MS;
      timer = window.setTimeout(() => void tick(), fast ? FAST_MS : SLOW_MS);
    };

    const tick = async () => {
      timer = null;
      if (!pending.registered) {
        const session = await supabase.auth.getSession().catch(() => null);
        if (stopped) return;
        if (!session) return schedule();
        const token = session.data.session?.access_token;
        const reg = token
          ? await registerCryptoOrder(pending.order, pending.secret, token, pending.product, pending.quantity)
          : ({ ok: false, code: 'missing_token' } as const);
        if (stopped) return;
        if (!reg.ok) {
          if (!FINAL_REFUSALS.has(reg.code)) return schedule();
          forgetCryptoOrder();
          // Pro already: let the app see it.
          if (reg.code === 'already_pro') onPaidRef.current();
          return;
        }
        noteCryptoOrder(pending.order, reg.data.expires_at);
        pending.registered = true;
      }
      // An order an older app remembered has no secret: then the state alone.
      const res = await cryptoCheckoutStatus(pending.order, pending.secret ? pending.pubkey : null, pending.secret);
      if (stopped) return;
      if (!res.ok) return schedule();
      const status: CryptoStatus = res.data;
      noteCryptoOrder(pending.order, status.expires_at);
      if (status.state === 'paid') {
        forgetCryptoOrder();
        setShown({
          pubkey: pending.pubkey,
          order: pending.order,
          secret: pending.secret,
          product: pending.product,
          quantity: pending.quantity,
          state: 'paid',
          paymentUrl: null,
        });
        if (isSeat) window.dispatchEvent(new Event(CRYPTO_SEATS_PAID_EVENT));
        onPaidRef.current();
        return;
      }
      if (!cryptoWaitGoesOn(status)) {
        forgetCryptoOrder();
        setShown({
          pubkey: pending.pubkey,
          order: pending.order,
          secret: pending.secret,
          product: pending.product,
          quantity: pending.quantity,
          state: 'ended',
          paymentUrl: null,
        });
        return;
      }
      setShown({
        pubkey: pending.pubkey,
        order: pending.order,
        secret: pending.secret,
        product: pending.product,
        quantity: pending.quantity,
        state: status.state,
        paymentUrl: status.payment_url ?? null,
      });
      schedule();
    };

    const onVisibility = () => {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', onVisibility);
      void tick();
    };
    void tick();
    return () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [pubkey, isPro, generation, supabase]);

  if (!shown || shown.pubkey !== pubkey || (shown.product !== 'seat' && isPro && shown.state !== 'paid')) return null;
  const key = `${shown.order}:${shown.state}`;
  if (dismissed === key) return null;

  const isSeat = shown.product === 'seat';
  const tone = shown.state === 'paid' ? 'success' : shown.state === 'partial' || shown.state === 'ended' ? 'warning' : 'info';
  const text =
    shown.state === 'paid'
      ? t(isSeat ? 'banner.crypto.seatPaid' : 'banner.crypto.paid')
      : shown.state === 'seen'
        ? t(isSeat ? 'banner.crypto.seatSeen' : 'banner.crypto.seen')
        : shown.state === 'partial'
          ? t('banner.crypto.partial')
          : shown.state === 'ended' || shown.state === 'expired'
            ? t('banner.crypto.ended')
            : t(isSeat ? 'banner.crypto.seatWaiting' : 'banner.crypto.waiting');

  const action =
    shown.state === 'paid' ? (
      <FeedbackButton
        action="open"
        onClick={() =>
          openExternal(
            cryptoCheckoutLink(
              shown.order,
              pubkey ?? '',
              shown.secret,
              isSeat ? { product: 'seat', qty: shown.quantity } : undefined,
            ),
          )
        }
      >
        {t('billing:cryptoCheckout.receipt.heading')}
      </FeedbackButton>
    ) : shown.paymentUrl ? (
      <FeedbackButton action="open" onClick={() => openExternal(shown.paymentUrl!)}>
        {t('banner.crypto.openPayment')}
      </FeedbackButton>
    ) : undefined;

  return (
    <Banner tone={tone} action={action} onDismiss={() => setDismissed(key)} dismissLabel={t('common:updateToast.dismiss')}>
      {text}
    </Banner>
  );
}
