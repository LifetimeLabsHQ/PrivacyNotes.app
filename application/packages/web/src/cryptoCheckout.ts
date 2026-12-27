/**
 * Client side of the crypto checkout (`crypto-checkout` calls, the pending order, coin
 * names); names no Paddle. The order and its secret are registered to the session, so
 * the order pays for this account only; the secret never goes to BlockBee.
 */
import { pinFunctionRegion } from '@notes/shared';
import { isDemoMode } from './demo';
import { isBackendNetworkAllowed, isLocalOnly } from './localOnly';
import { detectPlatform } from './devices';
import { APEX_ORIGIN } from './hosts';

/** 'new': registered by the app, not confirmed on the page yet, so no checkout exists. */
export type CryptoState = 'none' | 'new' | 'open' | 'seen' | 'partial' | 'expired' | 'paid';
export type CryptoProduct = 'pro' | 'seat';

/** What the server says about one order. Every field but `state` is absent for 'none'. Never the pubkey. */
export type CryptoStatus = {
  state: CryptoState;
  amount_cents?: number;
  created_at?: string;
  expires_at?: string;
  paid_at?: string | null;
  payment_id?: string;
  payment_url?: string | null;
  paid_coin?: string | null;
  paid_amount?: string | null;
  product_type?: CryptoProduct;
  quantity?: number;
};

export type CryptoResult<T> = { ok: true; data: T } | { ok: false; code: string };

const STATES: readonly CryptoState[] = ['none', 'new', 'open', 'seen', 'partial', 'expired', 'paid'];

async function call<T>(body: Record<string, unknown>, accessToken?: string): Promise<CryptoResult<T>> {
  if (isDemoMode()) return { ok: false, code: 'demo' };
  if (isLocalOnly() && !isBackendNetworkAllowed()) return { ok: false, code: 'local_only' };
  try {
    const res = await fetch(pinFunctionRegion(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/crypto-checkout`), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
    });
    let parsed: unknown = null;
    try {
      parsed = await res.json();
    } catch {
      // No body: the code below says what happened.
    }
    if (!res.ok) {
      const code = (parsed as { error?: unknown } | null)?.error;
      return { ok: false, code: typeof code === 'string' ? code : `http_${res.status}` };
    }
    return { ok: true, data: parsed as T };
  } catch {
    return { ok: false, code: 'network' };
  }
}

/**
 * The /crypto-checkout page link for an order. The secret goes only here and to
 * `register`, never into BlockBee's return address. The page lives on the apex,
 * apart from the app origin; a web dev build uses its own origin.
 */
export function cryptoCheckoutLink(
  order: string,
  pubkey: string,
  secret: string | null,
  opts?: { product?: CryptoProduct; qty?: number },
): string {
  const origin = detectPlatform() === 'web' && import.meta.env.DEV ? window.location.origin : APEX_ORIGIN;
  const query = new URLSearchParams({
    order,
    pubkey,
    ...(secret ? { secret } : {}),
    ...(opts?.product === 'seat' ? { product: 'seat', qty: String(opts.qty ?? 1) } : {}),
  });
  return `${origin}/crypto-checkout?${query}`;
}

/** A fresh order id, and the order's secret too: 16 random bytes, base64url, 22 characters. */
export function newCryptoOrderId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Same rule as the server and the table. An order's secret has the same shape. */
export const isCryptoOrderId = (s: string | null | undefined): s is string => !!s && /^[A-Za-z0-9_-]{22,64}$/.test(s);

export const quoteCryptoPrice = (product?: CryptoProduct, quantity?: number) =>
  call<{ amount_cents: number; currency: string }>(
    product === 'seat' ? { action: 'quote', product: 'seat', quantity: quantity ?? 1 } : { action: 'quote' },
  );

/** The app, signed in: the order pays for the session's account and nobody else's. The server keeps only a hash of `secret`. */
export const registerCryptoOrder = (
  order: string,
  secret: string | null,
  accessToken: string,
  product?: CryptoProduct,
  quantity?: number,
) =>
  call<{ order: string; expires_at: string }>(
    {
      action: 'register',
      order,
      ...(secret ? { secret } : {}),
      ...(product === 'seat' ? { product: 'seat', quantity: quantity ?? 1 } : {}),
    },
    accessToken,
  );

/**
 * The page, after the confirm step. `order` in the answer can be another one
 * of this account's: the one whose checkout is already open, never a second.
 */
export const createCryptoCheckout = (order: string, pubkey: string, secret: string | null, expectedCents?: number) =>
  call<{ order: string; payment_url: string } | { order: string; amount_cents: number }>({ action: 'create', order, pubkey, expected_cents: expectedCents, ...(secret ? { secret } : {}) });

/**
 * With `pubkey`, the order's secret goes too: a wrong Account ID or secret
 * reads as `none`, like an unknown order. With no pubkey, the state alone.
 */
export async function cryptoCheckoutStatus(
  order: string,
  pubkey?: string | null,
  secret?: string | null,
): Promise<CryptoResult<CryptoStatus>> {
  const res = await call<CryptoStatus>(
    pubkey ? { action: 'status', order, pubkey, ...(secret ? { secret } : {}) } : { action: 'status', order },
  );
  if (res.ok && !STATES.includes(res.data?.state)) return { ok: false, code: 'bad_answer' };
  return res;
}

// ── The order the app waits on ──────────────────────────────────────
// Kept in this device's storage so the wait survives closing the app: the order
// id, its secret, the account, whether the server took the registration, the
// last-heard close time; nothing about the payment. It goes when the order is
// paid or expired, on sign-out (authStorage.ts), or when another account signs in.

const PENDING_KEY = 'privacynotes.cryptoOrder';

/** Sent on `window` when a new order is remembered, so the waiting banner picks it up at once. */
export const CRYPTO_ORDER_EVENT = 'privacynotes:crypto-order';
/** Sent on `window` when a crypto seat order confirms, so Settings > Plan reloads seats. */
export const CRYPTO_SEATS_PAID_EVENT = 'privacynotes:crypto-seats-paid';

/** The wait ends this long after the link expires, so a payment seen at the last minute can still confirm. */
const WAIT_AFTER_EXPIRY_MS = 60 * 60 * 1000;
/**
 * The latest a link can close: the registration waits an hour (REGISTRATION_TTL_SECONDS
 * in crypto-checkout), the link lives 24 hours (CHECKOUT_TTL_SECONDS), plus the wait
 * above. Past that an order is dropped with no server answer; before, `expires_at` decides.
 */
const MAX_WAIT_MS = 60 * 60 * 1000 + 24 * 60 * 60 * 1000 + WAIT_AFTER_EXPIRY_MS;

type PendingOrder = {
  order: string;
  /** Made beside the order id; null for an order an older app remembered. */
  secret: string | null;
  pubkey: string;
  startedAt: number;
  /** The server took the registration. Until then the banner registers it. */
  registered: boolean;
  /** When the order (registration, then link) closes, as last heard from the server; null before. */
  expiresAt: number | null;
  /** Product bought: 'pro' (default) or reusable organizer 'seat'. */
  product: CryptoProduct;
  /** Number of reusable seats when product === 'seat' (1 for 'pro'). */
  quantity: number;
};

/** The order, when storage refused it. */
let sessionOrder: PendingOrder | null = null;

function store(pending: PendingOrder): void {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    sessionOrder = null;
  } catch {
    // Storage full or blocked: the banner still hears the event, so the wait
    // lasts this session.
    sessionOrder = pending;
  }
}

function readPending(): Partial<PendingOrder> | null {
  let parsed: Partial<PendingOrder> | null = null;
  try {
    parsed = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null');
  } catch {
    parsed = null;
  }
  return parsed ?? sessionOrder;
}

export function rememberCryptoOrder(
  order: string,
  secret: string | null,
  pubkey: string,
  product: CryptoProduct = 'pro',
  quantity = 1,
): void {
  if (isDemoMode()) return;
  store({ order, secret, pubkey, startedAt: Date.now(), registered: false, expiresAt: null, product, quantity });
  window.dispatchEvent(new Event(CRYPTO_ORDER_EVENT));
}

/** What the server said about the remembered order: registered, and when it closes. */
export function noteCryptoOrder(order: string, expiresAt: string | null | undefined): void {
  const current = readPending();
  if (!current || current.order !== order || typeof current.pubkey !== 'string' || typeof current.startedAt !== 'number') return;
  const at = expiresAt ? Date.parse(expiresAt) : NaN;
  store({
    order,
    secret: isCryptoOrderId(current.secret) ? current.secret : null,
    pubkey: current.pubkey,
    startedAt: current.startedAt,
    registered: true,
    expiresAt: Number.isNaN(at) ? (current.expiresAt ?? null) : at,
    product: current.product === 'seat' ? 'seat' : 'pro',
    quantity: typeof current.quantity === 'number' && Number.isInteger(current.quantity) && current.quantity >= 1 ? current.quantity : 1,
  });
}

/** The order this account is waiting on, or null. Another account's order, or a stale one, is dropped. */
export function pendingCryptoOrder(pubkey: string | null | undefined): PendingOrder | null {
  if (isDemoMode() || !pubkey) return null;
  const parsed = readPending();
  if (!parsed || !isCryptoOrderId(parsed.order) || typeof parsed.startedAt !== 'number') return null;
  if (parsed.pubkey !== pubkey || Date.now() - parsed.startedAt > MAX_WAIT_MS) {
    forgetCryptoOrder();
    return null;
  }
  return {
    order: parsed.order,
    secret: isCryptoOrderId(parsed.secret) ? parsed.secret : null,
    pubkey,
    startedAt: parsed.startedAt,
    registered: parsed.registered === true,
    expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : null,
    product: parsed.product === 'seat' ? 'seat' : 'pro',
    quantity: typeof parsed.quantity === 'number' && Number.isInteger(parsed.quantity) && parsed.quantity >= 1 ? parsed.quantity : 1,
  };
}

/**
 * The remembered order a new click should reuse instead of making another:
 * one whose registration is still in flight, or whose link is still open as
 * last heard. The server gives an account one open checkout in any case; this
 * keeps the app watching that one.
 */
export function reusableCryptoOrder(
  pubkey: string,
  product: CryptoProduct = 'pro',
  quantity = 1,
): PendingOrder | null {
  const pending = pendingCryptoOrder(pubkey);
  if (!pending) return null;
  if (pending.product !== product || pending.quantity !== quantity) return null;
  if (!pending.registered) return pending;
  return pending.expiresAt !== null && Date.now() < pending.expiresAt ? pending : null;
}

export function forgetCryptoOrder(): void {
  sessionOrder = null;
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    // Nothing to do.
  }
}

/** Whether the app should keep polling an order in this state. */
export function cryptoWaitGoesOn(status: CryptoStatus): boolean {
  // 'none' after a registration the server took: the order is gone.
  if (status.state === 'paid' || status.state === 'none') return false;
  const expires = status.expires_at ? Date.parse(status.expires_at) : NaN;
  if (Number.isNaN(expires)) return status.state !== 'expired';
  return Date.now() < expires + WAIT_AFTER_EXPIRY_MS;
}

/** The coins the BlockBee page takes, as the Pro window names them: tickers,
 *  the same in every language. Add a coin here when it is turned on in the
 *  BlockBee dashboard. */
export const CRYPTO_TICKERS = ['BTC', 'ETH', 'LN', 'USDC', 'USDT', 'LTC', 'BCH', 'DOGE', 'TON'] as const;

// ── How a coin is named ─────────────────────────────────────────────
//
// BlockBee names a coin by its ticker: `btc`, or a network and a token such
// as `trc20_usdt`, `polygon/usdc` or `base_usdc`. Network names are proper
// nouns and stay as they are in every language.

const NETWORKS: Record<string, string> = {
  erc20: 'Ethereum',
  bep20: 'BNB Smart Chain',
  trc20: 'Tron',
  polygon: 'Polygon',
  base: 'Base',
  arbitrum: 'Arbitrum',
  optimism: 'Optimism',
  avaxc: 'Avalanche',
  sol: 'Solana',
};

/** The token and, for a token on a chain, the network. Unknown shapes come back as the ticker in capitals. */
export function describeCoin(coin: string): { token: string; network: string | null } {
  const [first, second] = coin.toLowerCase().split(/[_/]/);
  if (second && Object.hasOwn(NETWORKS, first!)) return { token: second.toUpperCase(), network: NETWORKS[first!]! };
  return { token: coin.toUpperCase(), network: null };
}
