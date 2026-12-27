/** Store prices use the same offer as checkout. Web prices are not store quotes. */
import { createElement, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Product } from '@choochmeque/tauri-plugin-iap-api';
import { isNativeStoreBuild, PRO_PRODUCT_ID, SEAT_PRODUCT_ID, storageProductId } from './billing';
import { STORAGE_PACKAGES } from './pricing';
import { raceBounded } from './raceBounded';
import { Button } from './ui/Button';

type StorePrice = {
  /** Keep the store's localized text verbatim. */
  formatted: string;
  amount: number | null;
  currency: string | null;
};

type StorePriceMap = Record<string, StorePrice>;
type ProductKind = 'inapp' | 'subs';
export type StoreQuotes = {
  prices: StorePriceMap;
  pending: Record<ProductKind, boolean>;
  retry: (kind: ProductKind) => void;
  confirmPro?: () => Promise<boolean>;
};

const QUOTE_TIMEOUT_MS = 10_000;

export function StorePriceRetry({ quotes, kind }: { quotes: StoreQuotes | null; kind: ProductKind }) {
  const { t } = useTranslation('auth');
  if (!quotes || quotes.pending[kind]) return null;
  return createElement(Button, { action: 'retry', onClick: () => quotes.retry(kind) }, t('signIn.tryAgain'));
}

function toStorePrice(p: Product): StorePrice | null {
  // Play uses the recurring phase of the first offer selected by billing.ts.
  // Apple and one-time purchases supply the price on the product itself.
  const offer = p.subscriptionOfferDetails?.[0];
  const phases = offer?.pricingPhases;
  const quote = offer ? phases?.[phases.length - 1] : p;
  if (typeof quote?.formattedPrice !== 'string' || !quote.formattedPrice.trim()) return null;
  const micros = quote.priceAmountMicros;
  const currency = quote.priceCurrencyCode;
  return {
    formatted: quote.formattedPrice,
    amount: typeof micros === 'number' && Number.isFinite(micros) && micros > 0 ? micros / 1_000_000 : null,
    currency: typeof currency === 'string' ? currency.trim() || null : null,
  };
}

/** Keep successful quotes for this dialog. A reopened dialog never inherits
 * a stalled request or a late reply from the previous one. */
export function useStorePrices(opts?: { disabled?: boolean; includeSeat?: boolean }): StoreQuotes | null {
  const enabled = !opts?.disabled && isNativeStoreBuild();
  const includeSeat = !!opts?.includeSeat;
  const [quotes, setQuotes] = useState<StoreQuotes | null>(null);

  useEffect(() => {
    if (!enabled) {
      setQuotes(null);
      return;
    }
    const products = {
      inapp: [PRO_PRODUCT_ID, ...(includeSeat && SEAT_PRODUCT_ID ? [SEAT_PRODUCT_ID] : [])],
      subs: STORAGE_PACKAGES.map((p) => storageProductId(p.gb)),
    };
    let prices: StorePriceMap = {};
    let priceGen: Record<string, number> = {};
    let reconciled = { inapp: false, subs: false };
    const pending = { inapp: false, subs: false };
    let alive = true;
    let gen = 0;
    const retry = (kind: ProductKind) => { void fetchKind(kind, ++gen); };
    const publish = () => setQuotes({ prices: { ...prices }, pending: { ...pending }, retry, confirmPro });
    async function confirmPro() {
      const displayed = prices[PRO_PRODUCT_ID];
      if (!displayed || !alive || pending.inapp) return false;
      const request = import('@choochmeque/tauri-plugin-iap-api')
        .then(iap => iap.getProducts([PRO_PRODUCT_ID], 'inapp')).catch(() => null);
      const { value } = await raceBounded(request, QUOTE_TIMEOUT_MS, null);
      if (!alive || displayed !== prices[PRO_PRODUCT_ID]) return false;
      const product = value?.products?.find(p => p.productId === PRO_PRODUCT_ID);
      const refreshed = product && toStorePrice(product);
      if (refreshed && refreshed.formatted === displayed.formatted && refreshed.currency === displayed.currency
        && refreshed.amount === displayed.amount) return true;
      delete prices[PRO_PRODUCT_ID];
      publish();
      retry('inapp');
      return false;
    }

    // One request per family. A timeout releases only that family's retry,
    // and the losing promise cannot publish or replace a newer quote.
    async function fetchKind(kind: ProductKind, reqGen: number) {
      if (!alive || pending[kind]) return;
      const ids = products[kind].filter((id) => !prices[id]);
      if (!ids.length) return;
      const catalog = prices;
      pending[kind] = true;
      publish();
      const request = import('@choochmeque/tauri-plugin-iap-api')
        .then((iap) => iap.getProducts(ids, kind))
        .catch(() => null);
      const { value } = await raceBounded(request, QUOTE_TIMEOUT_MS, null);
      if (!alive || catalog !== prices) return;
      const incoming: Array<[string, StorePrice]> = [];
      for (const product of Array.isArray(value?.products) ? value.products : []) {
        if (!ids.includes(product?.productId)) continue;
        const price = toStorePrice(product);
        if (price) incoming.push([product.productId, price]);
      }
      let newerConflictGen = 0;
      let olderConflict = false;
      for (const [, price] of incoming) {
        if (!price.currency) continue;
        for (const [id, existing] of Object.entries(prices)) {
          if (!existing.currency || existing.currency === price.currency) continue;
          const existingGen = priceGen[id] ?? 0;
          if (existingGen > reqGen) newerConflictGen = Math.max(newerConflictGen, existingGen);
          else if (existingGen < reqGen) olderConflict = true;
        }
      }
      if (newerConflictGen > 0) {
        // Delayed reply from an earlier storefront: discard it and refresh
        // this family once at the newer wave so mixed catalogs cannot loop.
        pending[kind] = false;
        if (!document.hidden && !reconciled[kind]) {
          reconciled[kind] = true;
          void fetchKind(kind, newerConflictGen);
          return;
        }
        publish();
        return;
      }
      if (olderConflict) {
        // A storefront change also invalidates any outstanding sibling reply.
        prices = {};
        priceGen = {};
        reconciled = { inapp: false, subs: false };
        pending.inapp = false;
        pending.subs = false;
        publish();
        refresh();
        return;
      }
      for (const [id, price] of incoming) {
        prices[id] = price;
        priceGen[id] = reqGen;
      }
      pending[kind] = false;
      publish();
    }

    const refresh = () => {
      if (document.hidden) return;
      const wave = ++gen;
      void fetchKind('inapp', wave);
      void fetchKind('subs', wave);
    };
    const resume = () => {
      if (document.hidden) return;
      if (prices[PRO_PRODUCT_ID] && !pending.inapp) {
        delete prices[PRO_PRODUCT_ID];
        publish();
      }
      refresh();
    };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', resume);
    return () => {
      alive = false;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [enabled, includeSeat]);

  return enabled ? quotes : null;
}
