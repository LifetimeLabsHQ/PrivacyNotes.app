/**
 * The card's stored body: the JSON blob a card-type note keeps, its parser,
 * its serializer and the network detection. Split from CardForm.tsx so a
 * module without a window (the extension copy writer, the exports) can read
 * a card without loading the form, its icons and the app's i18n.
 */
import creditCardType from 'credit-card-type';
import { storedVaultKeys } from './vaultBody';

type CreditCardType = ReturnType<typeof creditCardType>[number];

/* ────────────────────────────────────────────────────────────────
 * CardData - the JSON blob stored in the note body for card-type
 * notes. The note's `title` field serves as the display name
 * (e.g. "Visa ending in 4242") and is auto-derived from the card
 * number when empty.
 * ──────────────────────────────────────────────────────────────── */
export interface CardData {
  cardholderName: string;
  cardNumber: string;
  expMonth: string;
  expYear: string;
  cvv: string;
  billingZip: string;
  notes: string;
}

export function parseCardBody(body: string): CardData {
  try {
    const p = JSON.parse(body);
    return {
      cardholderName: typeof p.cardholderName === 'string' ? p.cardholderName : '',
      cardNumber: typeof p.cardNumber === 'string' ? p.cardNumber : '',
      expMonth: typeof p.expMonth === 'string' ? p.expMonth : '',
      expYear: typeof p.expYear === 'string' ? p.expYear : '',
      cvv: typeof p.cvv === 'string' ? p.cvv : '',
      billingZip: typeof p.billingZip === 'string' ? p.billingZip : '',
      notes: typeof p.notes === 'string' ? p.notes : '',
    };
  } catch {
    return { cardholderName: '', cardNumber: '', expMonth: '', expYear: '', cvv: '', billingZip: '', notes: '' };
  }
}

/**
 * The stored expiry year as a full year, or null when it is not two or four
 * digits. The form stores two digits; the welcome card, the Bitwarden importer
 * and a card from the extension store four, so every reader goes through here.
 */
export function cardExpiryYear(expYear: string): number | null {
  const digits = expYear.trim();
  if (!/^(\d{2}|\d{4})$/.test(digits)) return null;
  return digits.length === 2 ? 2000 + Number(digits) : Number(digits);
}

/** `previous` is the stored body; keys a newer version wrote in it are kept. */
export function serializeCardBody(data: CardData, previous = ''): string {
  return JSON.stringify({ ...storedVaultKeys(previous), ...data });
}

/** The short names the app used before the network table came from
 *  credit-card-type, kept so a saved card's title ("Amex ending in 0005")
 *  and the extension's stored network stay what they were. */
const SHORT_NAMES: Record<string, string> = { 'american-express': 'Amex', 'diners-club': 'Diners' };

/** The network a card number belongs to, whole or partly typed, from the
 *  first digits (BIN), or null while the digits could still be more than one
 *  ("3" is Amex, Diners or JCB; "4011" Visa or Elo). A whole number always
 *  has one: credit-card-type picks the longest matching prefix ("4011 78" is
 *  Elo, not Visa). */
export function cardNetworkOf(num: string): CreditCardType | null {
  const d = num.replace(/\D/g, '');
  if (!d) return null;
  const matches = creditCardType(d);
  return matches.length === 1 ? matches[0]! : null;
}

/** True when typed digits match no network at all (not merely several yet). */
export function isUnknownCardNetwork(num: string): boolean {
  const d = num.replace(/\D/g, '');
  return !!d && creditCardType(d).length === 0;
}

/** The network's display name ("Visa", "Amex", "UnionPay"), or '' when unknown. */
export function detectCardNetwork(num: string): string {
  const n = cardNetworkOf(num);
  return n ? SHORT_NAMES[n.type] ?? n.niceType : '';
}

/** The longest number the network issues (15 for Amex, 16 for Mastercard), 19 when unknown. */
export function maxDigitsForNetwork(num: string): number {
  const n = cardNetworkOf(num);
  return n ? Math.max(...n.lengths) : 19;
}

/** The shortest number the network issues, for the short-number hint (16 when unknown). */
export function expectedDigitsForNetwork(num: string): number {
  const n = cardNetworkOf(num);
  return n ? Math.max(13, Math.min(...n.lengths)) : 16;
}

/** How many digits the network's security code has (4 for Amex), 4 when unknown. */
export function cvvDigitsForNetwork(num: string): number {
  return cardNetworkOf(num)?.code.size ?? 4;
}

/** Format a card number in the network's groups: fours for most, 4-6-5 for
 *  Amex and 4-6-4 for Diners. A network grouped in fours keeps fours past its
 *  last gap, so a 19-digit number reads 4-4-4-4-3. */
export function formatCardNumber(raw: string): string {
  const d = raw.replace(/\D/g, '');
  const gaps = cardNetworkOf(d)?.gaps ?? [];
  if (gaps.every((g) => g % 4 === 0)) return d.replace(/(.{4})/g, '$1 ').trim();
  let out = '';
  let from = 0;
  for (const g of gaps) {
    if (d.length <= g) break;
    out += `${d.slice(from, g)} `;
    from = g;
  }
  return out + d.slice(from);
}

/** Derive a display title like "Visa ending in 4242". */
export function deriveCardTitle(cardNumber: string): string {
  const digits = cardNumber.replace(/\D/g, '');
  if (digits.length < 4) return '';
  const last4 = digits.slice(-4);
  const network = detectCardNetwork(digits);
  return network ? `${network} ending in ${last4}` : `Card ending in ${last4}`;
}

const AUTO_CARD_TITLE_RE = /^(Visa|Mastercard|Amex|Diners|Discover|JCB|UnionPay|Maestro|Mir|Elo|Hiper|Hipercard|Verve|Naranja|Troy|Card) ending in \d{4}$/;

/** True when a card title matches the auto-derived `"<Network> ending in 1234"` format. */
export function isAutoCardTitle(title: string): boolean {
  return AUTO_CARD_TITLE_RE.test(title.trim());
}
