/**
 * Classifying payment card form controls (`<input>`, `<select>`) into card
 * slots, choosing the best card group on the page, and resolving formatted
 * values and `<select>` aliases for each slot.
 */
import { readCardControls, type ControlField, type IdentityGroup, type IdentityPage } from './read';
import { anyHas, AUTO_MODIFIERS, compileWordList as w, isSearchField, MONTHS, visibleSections } from './identityRules';
import { fold } from './text';
import type { CardFillValues } from './types';
import { VOCAB } from './vocab';

export type CardSlot = 'holder' | 'number' | 'expMonth' | 'expYear' | 'expCombined' | 'cvv' | 'billingZip';

interface CardMatch {
  field: ControlField;
  slot: CardSlot;
  explicitAuto: boolean;
}

export interface CardPlan {
  group: IdentityGroup | null;
  matches: CardMatch[];
  focused: boolean;
}

const AUTO_SLOT = new Map<string, CardSlot>([
  ['cc-name', 'holder'],
  ['cc-number', 'number'],
  ['cc-exp', 'expCombined'],
  ['cc-exp-month', 'expMonth'],
  ['cc-exp-year', 'expYear'],
  ['cc-csc', 'cvv'],
]);

const AUTO_IGNORE = new Set([
  'current-password',
  'new-password',
  'one-time-code',
  'username',
  'email',
  'given-name',
  'family-name',
  'street-address',
  'address-line1',
  'address-line2',
  'address-level1',
  'address-level2',
  'country',
  'country-name',
  'tel',
  'bday',
]);

const EXCLUDE_ALWAYS = w(
  [
    'captcha', 'coupon', 'promo', 'promocode', 'voucher', 'gift card', 'giftcard', 'gift code',
    'discount', 'gutschein', 'code promo', 'referral', 'loyalty', 'rewards', 'member number',
    'iban', 'swift', 'routing number', 'bank account', 'sort code', 'account number',
    'social security', 'passport', 'driver license', 'license number',
    'one-time', 'onetime', 'totp', 'authenticator', 'sms code', 'email code',
  ],
  ['bic', 'ssn', 'otp', 'mfa', '2fa'],
);

const NUMBER_WORDS = w(
  [
    'card number', 'cardnumber', 'credit card', 'debit card', 'payment card',
    'kartennummer', 'kreditkartennummer', 'numero de carte', 'numéro de carte',
    'numero de tarjeta', 'número de tarjeta', 'numero carta', 'numero do cartao', 'kaartnummer',
  ],
  ['ccnum', 'cardno', 'ccnumber', 'pan'],
);

const CVV_WORDS = w(
  [
    'security code', 'card code', 'card security', 'verification number', 'verification value',
    'prufziffer', 'prüfziffer', 'sicherheitscode', 'cryptogramme', 'codigo de seguridad',
    'código de seguridad', 'codice di sicurezza', 'codigo de seguranca', 'beveiligingscode',
  ],
  ['cvv', 'cvc', 'csc', 'cvn', 'cvv2', 'cvc2', 'cid'],
);

const EXP_MONTH_WORDS = w(
  [
    'exp month', 'expiry month', 'expiration month', 'card month', 'valid month',
    'ablaufmonat', 'monat', "mois d'expiration", 'mes de vencimiento', 'mese scadenza',
  ],
  ['expmonth', 'ccmonth', 'expmm'],
);

const EXP_YEAR_WORDS = w(
  [
    'exp year', 'expiry year', 'expiration year', 'card year', 'valid year',
    'ablaufjahr', 'jahr', "annee d'expiration", 'ano de vencimiento', 'anno scadenza',
  ],
  ['expyear', 'ccyear', 'expyy', 'expyyyy'],
);

const EXP_COMBINED_WORDS = w(
  [
    'expiration', 'expiry', 'exp date', 'exp. date', 'valid thru', 'valid through', 'valid until',
    'mm/yy', 'mm / yy', 'mm/yyyy', 'mm / yyyy', 'ablaufdatum', 'gultig bis', 'gültig bis',
    "date d'expiration", 'fecha de vencimiento', 'caducidad', 'scadenza', 'vervaldatum',
  ],
  ['exp', 'expdate', 'ccexp', 'mmyy', 'mmyyyy'],
);

const HOLDER_WORDS = w(
  [
    'cardholder', 'card holder', 'name on card', 'card name', 'holder name', 'owner name',
    'karteninhaber', 'inhaber', 'titulaire', 'titular', 'intestatario', 'kaarthouder',
  ],
  ['ccname', 'cardowner'],
);

const ZIP_WORDS = w(
  ['billing zip', 'billing postal', 'postal code', 'postcode', 'zip code', 'zipcode', 'postleitzahl', 'code postal'],
  ['zip', 'plz'],
);

function autoDecision(field: ControlField): { kind: 'slot'; slot: CardSlot; explicit: boolean } | { kind: 'ignore' } | null {
  for (const tok of field.auto) {
    if (AUTO_IGNORE.has(tok)) return { kind: 'ignore' };
  }
  const core = field.auto.filter((t) => !AUTO_MODIFIERS.test(t) && t !== 'on' && t !== 'off');
  for (let i = core.length - 1; i >= 0; i--) {
    const tok = core[i]!;
    const slot = AUTO_SLOT.get(tok);
    if (slot) return { kind: 'slot', slot, explicit: true };
    if (tok === 'postal-code') return { kind: 'slot', slot: 'billingZip', explicit: false };
  }
  return null;
}

function sniffCardSelect(el: HTMLSelectElement): 'expMonth' | 'expYear' | null {
  const opts = Array.from(el.options).filter((o) => !o.disabled && o.value.trim() !== '');
  if (opts.length < 4 || opts.length > 40) return null;
  let monthHits = 0;
  let yearHits = 0;
  const currentYear = new Date().getFullYear();
  for (const opt of opts) {
    const raw = fold(opt.value.trim());
    const txt = fold((opt.textContent ?? '').trim());
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 1 && n <= 12) monthHits++;
    else if (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/.test(txt)) monthHits++;
    const y = Number(/^\d{2,4}$/.exec(raw)?.[0] ?? /^\d{4}$/.exec(txt)?.[0] ?? '');
    if (y >= currentYear - 1 && y <= currentYear + 25) yearHits++;
    else if (y >= (currentYear % 100) - 1 && y <= (currentYear % 100) + 25 && opts.length <= 25 && monthHits === 0) yearHits++;
  }
  if (monthHits === 12 && opts.length <= 14) return 'expMonth';
  if (yearHits >= 5 && yearHits >= opts.length - 2) return 'expYear';
  return null;
}

function classifyControl(field: ControlField): { slot: CardSlot; explicitAuto: boolean } | null {
  const auto = autoDecision(field);
  if (auto?.kind === 'ignore') return null;
  if (auto?.kind === 'slot') return { slot: auto.slot, explicitAuto: auto.explicit };

  const texts = [field.dev, field.human, field.selectHint];
  if (field.type === 'email' || field.type === 'date' || isSearchField(field, texts)) return null;
  if (anyHas(texts, EXCLUDE_ALWAYS) || anyHas(texts, VOCAB.password)) return null;

  if (field.tag === 'select') {
    const hasMonth = anyHas(texts, EXP_MONTH_WORDS);
    const hasYear = anyHas(texts, EXP_YEAR_WORDS);
    if (hasMonth && !hasYear) return { slot: 'expMonth', explicitAuto: false };
    if (hasYear && !hasMonth) return { slot: 'expYear', explicitAuto: false };
    const sniffed = sniffCardSelect(field.el as HTMLSelectElement);
    if (sniffed) return { slot: sniffed, explicitAuto: false };
    return null;
  }

  // Password-type inputs are allowed ONLY for CVV/CVC (some banks mask CVV with type="password").
  if (field.type === 'password') {
    if (anyHas(texts, CVV_WORDS)) return { slot: 'cvv', explicitAuto: false };
    return null;
  }

  if (anyHas(texts, CVV_WORDS)) return { slot: 'cvv', explicitAuto: false };
  if (anyHas(texts, NUMBER_WORDS)) return { slot: 'number', explicitAuto: false };
  if (anyHas(texts, HOLDER_WORDS)) return { slot: 'holder', explicitAuto: false };

  const hasExpMonth = anyHas(texts, EXP_MONTH_WORDS);
  const hasExpYear = anyHas(texts, EXP_YEAR_WORDS);
  if (hasExpMonth && !hasExpYear) return { slot: 'expMonth', explicitAuto: false };
  if (hasExpYear && !hasExpMonth) return { slot: 'expYear', explicitAuto: false };
  if (field.type === 'month' || anyHas(texts, EXP_COMBINED_WORDS)) return { slot: 'expCombined', explicitAuto: false };

  if (anyHas(texts, ZIP_WORDS)) return { slot: 'billingZip', explicitAuto: false };
  return null;
}

interface CandidateCardGroup {
  group: IdentityGroup;
  matches: CardMatch[];
  focused: boolean;
  firstIndex: number;
}

function isRealCardGroup(raw: readonly CardMatch[]): boolean {
  if (raw.some((m) => m.explicitAuto)) return true;
  const slots = new Set(raw.map((m) => m.slot));
  if (slots.has('number')) return true;
  const hasExp = slots.has('expCombined') || slots.has('expMonth') || slots.has('expYear');
  return slots.has('cvv') && hasExp;
}

/** Pick the single best card form group on the page for payment card autofill. */
export function analyzeCard(page: IdentityPage, active: Element | null): CardPlan {
  const candidates: CandidateCardGroup[] = [];
  for (const group of page.groups) {
    for (const visible of visibleSections(group, 'card')) {
      const raw: CardMatch[] = [];
      for (const field of visible) {
        const classified = classifyControl(field);
        if (classified && !(classified.slot === 'billingZip' && field.auto.includes('shipping'))) raw.push({ field, ...classified });
      }
      if (!isRealCardGroup(raw)) continue;
      const seen = new Set<CardSlot>();
      const matches: CardMatch[] = [];
      for (const item of raw) {
        if (seen.has(item.slot)) continue;
        seen.add(item.slot);
        matches.push(item);
      }
      const focused = !!active && matches.some((m) => m.field.el === active);
      candidates.push({ group, matches, focused, firstIndex: matches[0]!.field.index });
    }
  }
  if (!candidates.length) return { group: null, matches: [], focused: false };
  candidates.sort(
    (a, b) =>
      Number(b.focused) - Number(a.focused) ||
      b.matches.length - a.matches.length ||
      Number(b.group.form !== null) - Number(a.group.form !== null) ||
      a.firstIndex - b.firstIndex,
  );
  const best = candidates[0]!;
  return { group: best.group, matches: best.matches, focused: best.focused };
}

/** True when `el` is a live payment card input in a qualifying card form. */
export function classifyCardField(doc: Document, el: Element | null): boolean {
  if (!el || el.tagName?.toLowerCase() !== 'input') return false;
  const input = el as HTMLInputElement;
  if (input.dataset?.pnIgnore === '1' || input.closest('[role~="search"]')) return false;
  const plan = analyzeCard(readCardControls(doc), input);
  return plan.matches.some((m) => m.field.el === input);
}

function normalizeExpMonth(raw: string): { mm: string; aliases: readonly string[] } | null {
  const num = Number(raw.replace(/\D/g, ''));
  if (!Number.isInteger(num) || num < 1 || num > 12) return null;
  const mm = String(num).padStart(2, '0');
  return { mm, aliases: MONTHS[num - 1] ?? [mm, String(num)] };
}

function normalizeExpYear(raw: string): { year4: string; year2: string } | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 2) return { year4: `20${digits}`, year2: digits };
  if (digits.length === 4) return { year4: digits, year2: digits.slice(-2) };
  return null;
}

export interface ResolvedCardValue {
  value: string;
  aliases: readonly string[];
}

/** Resolve the formatted string (and `<select>` aliases) for one matched card slot. */
export function resolveCardValue(slot: CardSlot, field: ControlField, card: CardFillValues): ResolvedCardValue {
  const none: ResolvedCardValue = { value: '', aliases: [] };
  switch (slot) {
    case 'holder':
      return { value: card.holder.trim(), aliases: [] };
    case 'number':
      return { value: card.number.replace(/\D/g, ''), aliases: [] };
    case 'cvv':
      return { value: card.cvv.replace(/\D/g, ''), aliases: [] };
    case 'billingZip':
      return { value: card.billingZip.trim(), aliases: [] };
    case 'expMonth': {
      const m = normalizeExpMonth(card.expMonth);
      return m ? { value: m.mm, aliases: m.aliases } : none;
    }
    case 'expYear': {
      const y = normalizeExpYear(card.expYear);
      if (!y) return none;
      if (field.tag === 'select') return { value: y.year4, aliases: [y.year2] };
      const max = (field.el as HTMLInputElement).maxLength;
      const twoDigit = max === 2 || (/\byy\b/i.test(field.placeholder) && !/yyyy/i.test(field.placeholder));
      return { value: twoDigit ? y.year2 : y.year4, aliases: [] };
    }
    case 'expCombined': {
      const m = normalizeExpMonth(card.expMonth);
      const y = normalizeExpYear(card.expYear);
      if (!m || !y) return none;
      if (field.type === 'month') return { value: `${y.year4}-${m.mm}`, aliases: [] };
      const max = (field.el as HTMLInputElement).maxLength;
      if (max === 4) return { value: `${m.mm}${y.year2}`, aliases: [] };
      if (max === 7 || /yyyy/i.test(field.placeholder)) return { value: `${m.mm}/${y.year4}`, aliases: [] };
      return { value: `${m.mm}/${y.year2}`, aliases: [] };
    }
  }
}
