/**
 * /checkout in the system browser, for the desktop app whose webview CSP
 * blocks Paddle (billing.ts). Storage takes GB, resolved to this build's live
 * price ID, so a sandbox-built app can't push a sandbox ID into live Paddle.
 */

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Brand } from './Brand';
import {
  AccountBlock,
  Benefit,
  CheckoutButton,
  CheckoutCard,
  CheckoutHeader,
  CheckoutPaper,
  CheckoutSteps,
  ProBenefits,
} from './checkoutParts';
import {
  openProCheckout,
  openSeatCheckout,
  openStorageCheckout,
  getStoragePackages,
  initPaddleForTransaction,
  isBetaPricing,
  isSeatPaddleConfigured,
} from './paddle';
import { futureQuote, offerMoney, offerRegion, offerTotal, webOffer } from './proOffer';
import { useOfferClock } from './useProOffer';
import { EARLY_PRICE_ENDS_AT } from './pricing';
import { raceBounded } from './raceBounded';

const REPRICE_DELAY_MS = 650;

type State = 'invoice' | 'confirm' | 'opening' | 'done' | 'error';

/** Query parameters an auth server's answer can carry. The page reads none of them. */
const AUTH_RESPONSE_PARAMS = [
  'code',
  'access_token',
  'refresh_token',
  'expires_in',
  'expires_at',
  'token_type',
  'provider_token',
  'provider_refresh_token',
  'type',
  'error',
  'error_code',
  'error_description',
  'state',
];

/**
 * The address this page may hold while Paddle's script runs, or null when
 * `href` already is that address: no fragment and no sign-in response
 * parameters, where an auth server puts tokens and codes. The rest of the
 * query stays; `_ptxn` is how Paddle.js finds its transaction.
 */
export function scrubbedCheckoutUrl(href: string): string | null {
  const url = new URL(href);
  const present = AUTH_RESPONSE_PARAMS.filter((name) => url.searchParams.has(name));
  if (present.length === 0 && !href.includes('#')) return null;
  for (const name of present) url.searchParams.delete(name);
  url.hash = '';
  return url.href;
}

/** What the link asks to buy, once the URL has been read and checked. */
type Purchase =
  | { kind: 'pro'; pubkey: string; current: string; amount: number; currency: string; future: string | null }
  | { kind: 'seat'; pubkey: string; qty: number; current: string; unitCurrent: string; amount: number; currency: string; future: string | null }
  | { kind: 'storage'; pubkey: string; gb: number; price: number; priceId: string };

export default function CheckoutLauncher() {
  const { t } = useTranslation('billing');
  const [state, setState] = useState<State>('opening');
  const started = useRef(false);
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const repriceReadyAtRef = useRef(0);
  const previousTotal = useRef<string | null>(null);
  const total = purchase?.kind === 'pro' || purchase?.kind === 'seat' ? `${purchase.currency} ${purchase.amount}` : null;

  const january = useOfferClock() >= EARLY_PRICE_ENDS_AT;
  const onDone = () => setState('done');

  useEffect(() => {
    if (started.current) return;
    // First, before any branch below can load Paddle.
    const scrubbed = scrubbedCheckoutUrl(window.location.href);
    if (scrubbed) window.history.replaceState(null, '', scrubbed);

    const params = new URLSearchParams(window.location.search);
    const product = params.get('product');
    const pubkey = params.get('pubkey') ?? '';

    // Paddle opens the transaction as soon as its SDK initializes. An
    // invoice URL cannot prove which account benefits.
    if (params.has('_ptxn')) {
      const invoices = params.getAll('_ptxn');
      const valid = invoices.length === 1 && /^txn_[0-9a-zA-Z]+$/.test(invoices[0]!)
        && !['product', 'pubkey', 'gb', 'qty', 'priceId'].some((key) => params.has(key));
      setState(valid ? 'invoice' : 'error');
      return;
    }

    // The webhook grants only to a 64-hex Account ID, so any other value
    // would take the money and grant nothing: refuse it before Paddle opens.
    if (!/^[0-9a-f]{64}$/.test(pubkey) || (product !== 'pro' && product !== 'storage' && product !== 'seat')) {
      setState('error');
      return;
    }

    // Nothing here proves the link came from the reader's own app: the
    // pubkey is a URL parameter, so a link somebody else wrote pays for
    // somebody else's account with this card. So the page names what is
    // being bought, at what price, and which account it lands on, and
    // waits for a click before any payment window opens.
    if (product === 'pro') {
      let active = true;
      const update = (country: string) => {
        if (!active || started.current) return;
        setPurchase({ kind: 'pro', pubkey, ...webOffer(country, isBetaPricing()) });
        setState('confirm');
      };
      if (january) void offerRegion().then(update);
      else update('');
      return () => { active = false; };
    }

    if (product === 'seat') {
      const qty = Number(params.get('qty') ?? '1');
      if (!Number.isInteger(qty) || qty < 1 || qty > 25 || !isSeatPaddleConfigured()) {
        setState('error');
        return;
      }
      let active = true;
      const update = (country: string) => {
        if (!active || started.current) return;
        const unit = webOffer(country, isBetaPricing());
        const sum = offerTotal(unit, qty);
        setPurchase({
          kind: 'seat',
          pubkey,
          qty,
          current: sum.formatted,
          unitCurrent: unit.current,
          amount: sum.amount,
          currency: sum.currency,
          future: unit.future,
        });
        setState('confirm');
      };
      if (january) void offerRegion().then(update);
      else update('');
      return () => { active = false; };
    }

    const gb = Number(params.get('gb'));
    const pkg = getStoragePackages().find((p) => p.gb === gb);
    if (!pkg) {
      setState('error');
      return;
    }
    setPurchase({
      kind: 'storage',
      pubkey,
      gb: pkg.gb,
      price: pkg.pricePerYear,
      priceId: pkg.priceId,
    });
    setState('confirm');
  }, [january]);

  // Two taps can both arrive as single clicks. Start the wait when the revised total renders.
  useLayoutEffect(() => {
    const previous = previousTotal.current;
    previousTotal.current = total;
    if (!previous || !total || previous === total) return;
    repriceReadyAtRef.current = Date.now() + REPRICE_DELAY_MS;
    setReviewing(true);
    let cancel!: () => void;
    const reset = new Promise<void>(resolve => { cancel = resolve; });
    void raceBounded(reset, REPRICE_DELAY_MS, undefined).then(({ timedOut }) => {
      if (timedOut) setReviewing(false);
    });
    return () => { cancel(); repriceReadyAtRef.current = 0; };
  }, [total]);

  function start(event: MouseEvent<HTMLButtonElement>): void {
    if ((purchase?.kind === 'pro' || purchase?.kind === 'seat') && (event.detail > 1 || Date.now() < repriceReadyAtRef.current)) return;
    started.current = true;
    if (state === 'invoice') {
      setState('opening');
      initPaddleForTransaction(onDone).catch(() => setState('error'));
      return;
    }
    if (!purchase) return;
    setState('opening');
    const opened =
      purchase.kind === 'pro'
        ? openProCheckout(purchase.pubkey, onDone, purchase, (quote) => {
          const future = futureQuote('paddle', { ...quote, formatted: quote.current });
          setPurchase({ ...purchase, ...quote, future });
          setState('confirm');
        })
        : purchase.kind === 'seat'
          ? openSeatCheckout(purchase.pubkey, purchase.qty, onDone, purchase, (quote) => {
            const precision = new Intl.NumberFormat('en', { style: 'currency', currency: quote.currency }).resolvedOptions().maximumFractionDigits ?? 2;
            const scale = 10 ** precision;
            const unitAmount = Math.round((quote.amount / purchase.qty) * scale) / scale;
            const unitCurrent = offerMoney(quote.currency, unitAmount);
            const future = futureQuote('paddle', { currency: quote.currency, amount: unitAmount, formatted: unitCurrent });
            setPurchase({ ...purchase, ...quote, unitCurrent, future });
            setState('confirm');
          })
          : openStorageCheckout(purchase.pubkey, purchase.priceId, onDone);
    opened.catch(() => setState('error'));
  }

  // The page and its parts are the cream paper of the homepage in every
  // theme; they live in checkoutParts.tsx, shared with the crypto checkout.
  return (
    <CheckoutPaper>
      {state === 'invoice' ? (
        <CheckoutCard>
          <CheckoutHeader title={t('checkout.title')} />
          <div className="px-4 py-4">
            <p className="text-body">{t('checkout.invoiceWarning')}</p>
            <p className="mt-1 text-small text-[#6A6152]">{t('checkout.invoiceStorageNote')}</p>
          </div>
          <div className="bg-[#1E40AF] px-4 pt-4 pb-3">
            <CheckoutButton onClick={start}>{t('checkout.confirmButton')}</CheckoutButton>
          </div>
        </CheckoutCard>
      ) : state === 'confirm' && purchase ? (
        <CheckoutCard>
          <CheckoutHeader title={t('checkout.title')} />

          <div className="px-4 py-4">
            <p className="text-body">
              <Trans
                t={t}
                i18nKey={
                  purchase.kind === 'pro'
                    ? 'checkout.proLine'
                    : purchase.kind === 'seat'
                      ? 'checkout.seatLine'
                      : 'checkout.storageLine'
                }
                values={
                  purchase.kind === 'pro'
                    ? { price: purchase.current }
                    : purchase.kind === 'seat'
                      ? { count: purchase.qty, price: purchase.current, unit: purchase.unitCurrent }
                      : { gb: purchase.gb, price: purchase.price.toFixed(2) }
                }
                components={{ brand: <Brand /> }}
              />
            </p>
            {purchase.kind === 'pro' && purchase.future && (
              <p className="mt-1 text-small">{t('upgrade.futurePrice', { price: purchase.future })}</p>
            )}
            {/* An upgrade from the app charges this card the difference,
                and the person paying may not be the account owner (beta #185). */}
            {purchase.kind === 'storage' && (
              <p className="mt-1 text-small text-[#6A6152]">{t('checkout.storagePayerNote')}</p>
            )}

            <ul className="mt-3 inline-flex flex-col gap-2 text-start">
              {purchase.kind === 'pro' ? (
                <ProBenefits />
              ) : purchase.kind === 'seat' ? (
                <>
                  <Benefit title={t('checkout.benefitSeatReusable')} sub={t('checkout.benefitSeatReusableSub')} />
                  <Benefit title={t('checkout.benefitSeatPrivate')} sub={t('checkout.benefitSeatPrivateSub')} />
                  <Benefit title={t('checkout.benefitSeatRefund')} sub={t('checkout.benefitSeatRefundSub')} />
                </>
              ) : (
                <>
                  <Benefit title={t('checkout.benefitRoom', { gb: purchase.gb })} sub={t('checkout.benefitRoomSub')} />
                  <Benefit title={t('checkout.benefitFileSize')} sub={t('checkout.benefitFileSizeSub')} />
                  <Benefit title={t('checkout.benefitCancel')} sub={t('checkout.benefitCancelSub')} />
                </>
              )}
            </ul>

            <AccountBlock pubkey={purchase.pubkey} />
          </div>

          <div className="bg-[#1E40AF] px-4 pt-4 pb-3">
            <CheckoutButton onClick={start} disabled={reviewing}>{t('checkout.confirmButton')}</CheckoutButton>
            <CheckoutSteps />
          </div>
        </CheckoutCard>
      ) : (
        <div className="max-w-sm w-full text-center space-y-3">
          {state === 'error' ? (
            <>
              <h1 className="text-heading font-semibold">{t('checkout.invalidTitle')}</h1>
              <p className="text-body text-[#6A6152]">{t('checkout.invalidBody')}</p>
            </>
          ) : state === 'done' ? (
            <>
              <h1 className="text-heading font-semibold">{t('checkout.completeTitle')}</h1>
              <p className="text-body text-[#6A6152]">{t('checkout.completeBody')}</p>
            </>
          ) : (
            <>
              <h1 className="text-heading font-semibold">{t('checkout.openingTitle')}</h1>
              <p className="text-body text-[#6A6152]">{t('checkout.openingBody')}</p>
            </>
          )}
        </div>
      )}
    </CheckoutPaper>
  );
}
