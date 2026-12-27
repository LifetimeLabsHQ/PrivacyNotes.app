import { COMPARE_YEARS } from '../src/pricing.ts';

export function usd(amount: number, locale: string, cents = false) {
  return amount.toLocaleString(locale, {
    style: 'currency', currency: 'USD', minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0,
  });
}

export function totals(annual: number, price: number, locale: string) {
  const comparison = annual * COMPARE_YEARS;
  const max = Math.max(comparison, price);
  return {
    total: usd(annual, locale, true), five: usd(comparison, locale),
    them: 100 * comparison / max, us: 100 * price / max,
    keep: usd(Math.abs(comparison - price), locale),
    difference: comparison >= price ? 'less' : 'more',
  };
}
