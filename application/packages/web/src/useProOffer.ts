import { useEffect, useMemo, useState } from 'react';
import { detectPlatform } from './devices/platform';
import { isDemoMode } from './demo';
import { EARLY_PRICE_ENDS_AT, earlyPriceDaysLeft } from './pricing';
import { futureQuote, offerRegion, webOffer } from './proOffer';
import type { StoreQuotes } from './storePrices';
import { PRO_PRODUCT_ID } from './billing';
import { isBetaPricing } from './paddle';

export function useOfferClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: number;
    function refresh() {
      window.clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      const days = earlyPriceDaysLeft(time);
      if (days) timer = window.setTimeout(refresh, EARLY_PRICE_ENDS_AT - time - (days - 1) * 86_400_000);
    }
    refresh();
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return now;
}

export function useProOffer(native: boolean, quotes: StoreQuotes | null, offline = false) {
  const now = useOfferClock();
  const [country, setCountry] = useState('');
  const regional = now >= EARLY_PRICE_ENDS_AT && !native && !offline && !isDemoMode();
  useEffect(() => {
    if (!regional || document.hidden) return;
    let active = true;
    void offerRegion().then(code => { if (active) setCountry(code); });
    return () => { active = false; };
  }, [regional, now]);
  const early = isBetaPricing();
  const days = native || early ? earlyPriceDaysLeft(now) : null;
  const web = useMemo(() => webOffer(country, early, now), [country, early, now]);
  const crypto = webOffer('US', early, now);
  const store = quotes?.prices[PRO_PRODUCT_ID];
  return {
    days, crypto, web,
    price: native ? store?.formatted : web.current,
    future: native ? futureQuote(detectPlatform() === 'ios' ? 'apple' : 'play', store, now) : web.future,
  };
}
