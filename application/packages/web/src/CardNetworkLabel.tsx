import type { ReactNode } from 'react';
import { cardNetworkOf, detectCardNetwork, isUnknownCardNetwork } from './cardBody';

/** The network logos, one per credit-card-type id: the flat-rounded set of
 *  aaronfagan/svg-credit-card-payment-icons (Apache-2.0, `LICENSE` beside
 *  them, renamed to the ids). Each stays a file of its own (`no-inline`), so
 *  this module carries a list of URLs and a logo loads only when a card shows. */
const LOGOS = import.meta.glob<string>('./cardBrands/*.svg', { query: '?no-inline', import: 'default', eager: true });

/** A card number's network logo, or null when the network is unknown or has no logo. */
function cardLogoUrl(num: string): string | null {
  const type = cardNetworkOf(num)?.type;
  return type ? LOGOS[`./cardBrands/${type}.svg`] ?? null : null;
}

/** A card's network as its logo and name; `unknown` when no network matches,
 *  nothing while the digits typed so far could still be several. */
export function CardNetworkLabel({ number, unknown, className = '' }: { number: string; unknown?: string; className?: string }) {
  const name = detectCardNetwork(number);
  if (!name) return unknown && isUnknownCardNetwork(number) ? <span className={className}>{unknown}</span> : null;
  const url = cardLogoUrl(number);
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      {url && <img src={url} alt="" width={25} height={16} draggable={false} className="h-4 w-auto shrink-0" />}
      {name}
    </span>
  );
}

/** The logo in the card view's tile, or `fallback` (the card glyph) for a
 *  network with no logo. Decorative: the view's title names the network. */
export function CardNetworkLogo({ number, fallback }: { number: string; fallback: ReactNode }) {
  const url = cardLogoUrl(number);
  if (!url) return <>{fallback}</>;
  return <img src={url} alt="" width={36} height={23} draggable={false} className="w-9 h-auto" />;
}
