import prices from './proPrices.json';
import { EARLY_PRICE, EARLY_PRICE_ENDS_AT, PRO_PRICE } from './pricing';
import { APEX_ORIGIN } from './hosts';

// The last value keeps the calculator in USD.
type Pair = [currency: string, current: number, future: number];
const web = prices.paddle as [...Pair, markets: string, usd: number][];

export function offerMoney(currency: string, amount: number) {
  return new Intl.NumberFormat(typeof document === 'undefined' ? 'en-US' : document.documentElement.lang || undefined, {
    style: 'currency', currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : undefined,
  }).format(amount);
}

/** Multiply a single-unit offer by quantity, keeping currency minor-unit precision. */
export function offerTotal(offer: { currency: string; amount: number }, quantity: number) {
  const precision = new Intl.NumberFormat('en', { style: 'currency', currency: offer.currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const scale = 10 ** precision;
  const amount = Math.round(offer.amount * quantity * scale) / scale;
  return { currency: offer.currency, amount, formatted: offerMoney(offer.currency, amount) };
}

export function webOffer(country: string, early: boolean, now = Date.now()) {
  if (now < EARLY_PRICE_ENDS_AT) {
    const usd = early ? EARLY_PRICE : PRO_PRICE;
    return { current: '$' + usd, future: null, usd, currency: 'USD', amount: usd };
  }
  const pair = /^[A-Z]{2}$/.test(country) && web.find(p => p[3].split(' ').includes(country));
  const [currency, amount, future, , usd] = pair || web.find(p => p[3].split(' ').includes('US'))!;
  return { current: offerMoney(currency, amount), future: offerMoney(currency, future), usd, currency, amount };
}

export async function offerRegion() {
  try {
    const url = location.protocol === 'https:' && location.hostname.endsWith('.privacynotes.app')
      ? '/pro-region' : APEX_ORIGIN + '/pro-region';
    const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(5000) });
    const code = res.ok ? await res.text() : '';
    return /^[A-Z]{2}$/.test(code) ? code : '';
  } catch {
    return '';
  }
}

type Quote = { currency: string | null; amount: number | null; formatted: string };

// The iOS plugin supplies zero micros. Match only an exact currency and price, never user language.
// The generator rejects ambiguous pairs and collisions with early or final quotes.
export function futureQuote(provider: 'apple' | 'play' | 'paddle', quote: Quote | undefined, now = Date.now()) {
  if (!quote?.currency || now < EARLY_PRICE_ENDS_AT) return null;
  const digits = quote.formatted.replace(/[^0-9]/g, '');
  const hits = (prices[provider] as Pair[]).filter(([currency, current]) => {
    if (quote.currency !== currency) return false;
    if (quote.amount !== null) return quote.amount === current;
    if (provider !== 'apple' || !digits) return false;
    const precision = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
    return digits === current.toFixed(precision).replace('.', '') || (Number.isInteger(current) && digits === String(current));
  });
  return hits.length === 1 ? offerMoney(quote.currency, hits[0]![2]) : null;
}

export function updateOfferMetadata(offer: ReturnType<typeof webOffer>) {
  const script = document.querySelector<HTMLScriptElement>('script[type="application/ld+json"]');
  if (!script?.textContent) return;
  const data = JSON.parse(script.textContent);
  for (const item of data['@graph'] ?? []) {
    for (const entry of item.offers ?? []) {
      if (entry.name !== 'Pro') continue;
      entry.price = String(offer.amount);
      entry.priceCurrency = offer.currency;
      delete entry.priceValidUntil;
    }
  }
  script.textContent = JSON.stringify(data).replace(/</g, '\\u003c');
}
