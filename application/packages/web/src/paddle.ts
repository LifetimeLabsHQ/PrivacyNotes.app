/**
 * Paddle.js checkout integration: loads the SDK for the right environment
 * and opens the overlay. The pubkey goes in customData so paddle-webhook
 * can write it to pro_pubkeys on transaction.completed.
 */

import { EARLY_PRICE_ENDS_AT, STORAGE_PACKAGES, type StoragePackage } from './pricing';

// Paddle.js types (subset we use)
interface PaddleInstance {
  Environment: { set: (env: 'sandbox' | 'production') => void };
  Setup: (opts: { token: string }) => void;
  PricePreview: (params: { items: { priceId: string; quantity: number }[]; discountId?: string }) =>
    Promise<{ data: { currencyCode: string; details: { lineItems: { totals: { total: string }; formattedTotals: { total: string } }[] } } }>;
  Checkout: {
    open: (opts: {
      items: Array<{ priceId: string; quantity: number }>;
      discountId?: string;
      customData?: Record<string, string>;
      successCallback?: (data: unknown) => void;
      closeCallback?: () => void;
    }) => void;
  };
  Initialize: (opts: {
    token: string;
    environment?: 'sandbox' | 'production';
    eventCallback?: (event: PaddleEvent) => void;
  }) => void;
}

interface PaddleEvent {
  name: string;
  data?: {
    status?: string;
    transaction_id?: string;
  };
}

declare global {
  interface Window {
    Paddle?: PaddleInstance;
  }
}

const PADDLE_SANDBOX = import.meta.env.VITE_PADDLE_SANDBOX === 'true';
const PADDLE_CLIENT_TOKEN = import.meta.env.VITE_PADDLE_CLIENT_TOKEN ?? '';
const PADDLE_PRO_PRICE_ID = import.meta.env.VITE_PADDLE_PRO_PRICE_ID ?? '';
const PADDLE_SEAT_PRICE_ID = import.meta.env.VITE_PADDLE_SEAT_PRICE_ID ?? '';
const PADDLE_BETA_DISCOUNT_ID = import.meta.env.VITE_PADDLE_BETA_DISCOUNT_ID ?? '';
const PADDLE_STORAGE_10GB_PRICE_ID = import.meta.env.VITE_PADDLE_STORAGE_10GB_PRICE_ID ?? '';
const PADDLE_STORAGE_50GB_PRICE_ID = import.meta.env.VITE_PADDLE_STORAGE_50GB_PRICE_ID ?? '';
const PADDLE_STORAGE_100GB_PRICE_ID = import.meta.env.VITE_PADDLE_STORAGE_100GB_PRICE_ID ?? '';

const STORAGE_PRICE_IDS: Record<number, string> = {
  10: PADDLE_STORAGE_10GB_PRICE_ID,
  50: PADDLE_STORAGE_50GB_PRICE_ID,
  100: PADDLE_STORAGE_100GB_PRICE_ID,
};

export type StoragePackageOption = StoragePackage & { priceId: string };

/** Configured storage packages (those with a price ID set), smallest first. */
export function getStoragePackages(): StoragePackageOption[] {
  return STORAGE_PACKAGES
    .map((p) => ({ ...p, priceId: STORAGE_PRICE_IDS[p.gb] ?? '' }))
    .filter((p) => p.priceId);
}

let paddleLoaded = false;
let loadPromise: Promise<void> | null = null;

// Mutable ref so the eventCallback always calls the latest handler,
// even though Paddle.Initialize only runs once.
let latestOnComplete: (() => void) | null = null;

/** Load the Paddle.js SDK script. Idempotent. */
function loadPaddleScript(): Promise<void> {
  if (paddleLoaded && window.Paddle) return Promise.resolve();
  if (loadPromise) return loadPromise;

  loadPromise = new Promise<void>((resolve, reject) => {
    // Check if already in DOM (e.g. from a previous attempt)
    if (document.querySelector('script[src*="paddle.com"]')) {
      if (window.Paddle) {
        paddleLoaded = true;
        resolve();
      } else {
        // Script tag exists but Paddle isn't ready yet - wait for it
        const check = setInterval(() => {
          if (window.Paddle) {
            clearInterval(check);
            paddleLoaded = true;
            resolve();
          }
        }, 100);
        setTimeout(() => {
          clearInterval(check);
          reject(new Error('Paddle.js load timeout'));
        }, 10000);
      }
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
    script.async = true;
    script.onload = () => {
      paddleLoaded = true;
      resolve();
    };
    script.onerror = () => reject(new Error('Failed to load Paddle.js'));
    document.head.appendChild(script);
  });

  return loadPromise;
}

/** Initialise Paddle with the client token. Must be called after loadPaddleScript. */
function initPaddle() {
  if (!window.Paddle) throw new Error('Paddle.js not loaded');

  // Environment must be set BEFORE Initialize - it's a separate call.
  if (PADDLE_SANDBOX) {
    window.Paddle.Environment.set('sandbox');
  }

  window.Paddle.Initialize({
    token: PADDLE_CLIENT_TOKEN,
    eventCallback: (event) => {
      if (import.meta.env.DEV) console.log('[paddle] event:', event.name);
      if (event.name === 'checkout.completed') {
        latestOnComplete?.();
      }
    },
  });
}

let initialized = false;

/**
 * Open the Paddle checkout overlay for the Pro one-time purchase.
 *
 * @param pubkey - the user's hex pubkey, forwarded as customData
 * @param onSuccess - called when the checkout completes successfully
 */
export async function openProCheckout(
  pubkey: string,
  onSuccess: () => void,
  confirmed: { amount: number; currency: string },
  reprice: (offer: { amount: number; currency: string; current: string }) => void,
): Promise<void> {
  if (!PADDLE_CLIENT_TOKEN || !PADDLE_PRO_PRICE_ID) {
    console.error('Paddle env vars not configured');
    return;
  }
  return openPricedCheckout(PADDLE_PRO_PRICE_ID, 1, pubkey, onSuccess, confirmed, reprice);
}

async function openPricedCheckout(
  priceId: string,
  quantity: number,
  pubkey: string,
  onSuccess: () => void,
  confirmed: { amount: number; currency: string },
  reprice: (offer: { amount: number; currency: string; current: string }) => void,
): Promise<void> {
  await loadPaddleScript();

  if (!initialized) {
    initPaddle();
    initialized = true;
  }

  // A suspended tab can cross the cutoff. Confirm the provider total before opening the overlay.
  const early = isBetaPricing();
  const params = {
    items: [{ priceId, quantity }],
    ...(early ? { discountId: PADDLE_BETA_DISCOUNT_ID } : {}),
  };
  const { data } = await window.Paddle!.PricePreview(params);
  const line = data.details.lineItems[0];
  const currency = data.currencyCode;
  const precision = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const amount = Number(line?.totals.total) / 10 ** precision;
  if (!line?.formattedTotals.total || !Number.isFinite(amount) || amount <= 0) throw new Error('Invalid price preview');
  if (early !== isBetaPricing()) return openPricedCheckout(priceId, quantity, pubkey, onSuccess, confirmed, reprice);
  if (amount !== confirmed.amount || currency !== confirmed.currency) {
    reprice({ current: line.formattedTotals.total, currency, amount });
    return;
  }

  // Always update so the callback is fresh for this checkout session.
  latestOnComplete = onSuccess;

  // No attribution field: the source is cleared from sessionStorage at
  // signup, long before a purchase, so it would always be null here.
  // Revenue per placement comes from account_origin joined to pro_pubkeys.
  window.Paddle!.Checkout.open({
    ...params,
    customData: { pubkey },
  });
}

/**
 * Load + initialize Paddle.js WITHOUT opening a checkout ourselves: for
 * `/checkout?_ptxn=<id>` links, Paddle.js watches the URL and opens that
 * transaction once initialized. onComplete fires on checkout.completed.
 */
export async function initPaddleForTransaction(
  onComplete: () => void,
): Promise<void> {
  if (!PADDLE_CLIENT_TOKEN) {
    throw new Error('Paddle env vars not configured');
  }

  await loadPaddleScript();

  // Set the completion handler BEFORE initialize: Paddle.js may open
  // the _ptxn checkout the moment Initialize runs.
  latestOnComplete = onComplete;

  if (!initialized) {
    initPaddle();
    initialized = true;
  }
}

/** Whether Paddle checkout is configured (env vars present). */
export function isPaddleConfigured(): boolean {
  return !!(PADDLE_CLIENT_TOKEN && PADDLE_PRO_PRICE_ID);
}

/** Whether Paddle reusable organizer seat checkout is configured. */
export function isSeatPaddleConfigured(): boolean {
  return !!(PADDLE_CLIENT_TOKEN && PADDLE_SEAT_PRICE_ID);
}

/** Open the Paddle checkout overlay for reusable organizer Pro seats (same schedule as Pro). */
export async function openSeatCheckout(
  pubkey: string,
  quantity: number,
  onSuccess: () => void,
  confirmed: { amount: number; currency: string },
  reprice: (offer: { amount: number; currency: string; current: string }) => void,
): Promise<void> {
  const qty = Math.trunc(quantity);
  if (!PADDLE_CLIENT_TOKEN || !PADDLE_SEAT_PRICE_ID || !Number.isInteger(qty) || qty < 1 || qty > 25) {
    console.error('Paddle seat checkout not configured or invalid quantity');
    return;
  }

  return openPricedCheckout(PADDLE_SEAT_PRICE_ID, qty, pubkey, onSuccess, confirmed, reprice);
}

/** Whether beta/early-supporter pricing is active. */
export function isBetaPricing(): boolean {
  return !!PADDLE_BETA_DISCOUNT_ID && Date.now() < EARLY_PRICE_ENDS_AT;
}

/** Whether the storage add-on checkout is configured (at least one package). */
export function isStorageConfigured(): boolean {
  return !!(PADDLE_CLIENT_TOKEN && getStoragePackages().length > 0);
}

/**
 * Open the Paddle checkout overlay for the first storage add-on purchase.
 * Switching packages later goes through the manage-storage-sub edge function.
 * `pubkey` is forwarded as customData; `onSuccess` runs when checkout completes.
 */
export async function openStorageCheckout(
  pubkey: string,
  priceId: string,
  onSuccess: () => void,
): Promise<void> {
  if (!PADDLE_CLIENT_TOKEN || !priceId) {
    console.error('Paddle storage env vars not configured');
    return;
  }

  return openItemCheckout(pubkey, priceId, 1, onSuccess);
}

async function openItemCheckout(pubkey: string, priceId: string, quantity: number, onSuccess: () => void) {
  await loadPaddleScript();

  if (!initialized) {
    initPaddle();
    initialized = true;
  }

  latestOnComplete = onSuccess;

  window.Paddle!.Checkout.open({
    items: [{ priceId, quantity }],
    customData: { pubkey },
  });
}
