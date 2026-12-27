/**
 * Platform-aware checkout dispatch.
 *
 * The Paddle.js overlay only works in a real browser. In the native (Tauri)
 * webview the app's CSP (`script-src 'self'`) blocks Paddle's CDN script, and
 * loosening it would let a third-party script run in the same context that
 * holds the user's decrypted notes - a threat-model regression we will not
 * make. So desktop hands checkout to the system browser; iOS and Android use
 * native in-app purchase (Apple/Google require it for digital goods).
 *
 * Native checkout: desktop opens the system browser, iOS/Android use IAP.
 */

import { detectPlatform, isNativeStoreBuild } from './devices';

export { isNativeStoreBuild };
import { pinFunctionRegion } from '@notes/shared';
import { isDemoMode } from './demo';
import { isBackendNetworkAllowed, isLocalOnly, LocalOnlyNetworkBlockedError } from './localOnly';
import { PAY_ORIGIN } from './hosts';
import { cryptoCheckoutLink, newCryptoOrderId, rememberCryptoOrder, reusableCryptoOrder, type CryptoProduct } from './cryptoCheckout';
import { cryptoCheckoutReleased } from './cryptoRelease';
import { openExternal, openExternalAsync } from './openExternal';

// The CheckoutLauncher page runs the Paddle overlay on an approved Paddle
// domain, its own host. Desktop sends users here in their system browser.
// Builds that shipped with the apex still work: the Worker 301s the apex
// /checkout here with its query.
const WEB_CHECKOUT_ORIGIN = PAY_ORIGIN;

// Native store product IDs (App Store + Google Play, mirrored). Pro is a
// non-consumable one-time unlock; seats are repeatable consumables; storage
// tiers are auto-renewable subs.
export const PRO_PRODUCT_ID = 'app.privacynotes.pro';
export const SEAT_PRODUCT_ID = 'app.privacynotes.seat';
export const storageProductId = (gb: number): string => `app.privacynotes.storage.${gb}gb`;

// Deterministic UUID derived from the pubkey for StoreKit's appAccountToken.
// It binds the purchase to the account so a transaction can't be replayed for a
// different pubkey; appstore-validate recomputes and verifies it. Android binds
// via obfuscatedAccountId instead.
function pubkeyToAppAccountToken(pubkey: string): string {
  const h = (pubkey.slice(0, 32) + '0'.repeat(32)).slice(0, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

async function openWebCheckout(query: string): Promise<void> {
  await openExternalAsync(`${WEB_CHECKOUT_ORIGIN}/checkout?${query}`, { browser: true });
}

/**
 * Browser checkout: open the same /checkout page in a new tab rather than
 * loading Paddle's script into this document.
 *
 * The point is the ORIGIN. The app runs on use.privacynotes.app; the checkout
 * page is on pay.privacynotes.app, and a different origin cannot read this
 * one's localStorage, where the recovery phrase and the wrapped-phrase blobs
 * live. Not the apex: the app ran there until 2026-08-25, and a browser that
 * signed in there before the move still stores its phrase there (beta #224).
 * Loading paddle.js into this document instead would put a third-party script
 * (and, through it, Paddle's own ProfitWell analytics) in the same document as
 * the phrase and the in-memory keys - the same threat-model regression the
 * header comment on this file refuses on desktop.
 *
 * Must stay synchronous inside the click handler or a popup blocker eats the
 * tab. Both callers are click-driven, and `noopener` keeps the new tab from
 * reaching back through window.opener.
 * Checkout on a separate origin, can't read app's localStorage.
 */
function openBrowserCheckout(query: string): void {
  openExternal(`${WEB_CHECKOUT_ORIGIN}/checkout?${query}`, { browser: true });
}

// Desktop checkout completes in the browser, not the app, so Paddle's success
// callback never reaches us. Re-run the caller's refresh when the user returns
// to the app. Gate on a prior blur/hide so opening the browser (which blurs the
// window) doesn't fire it before the user has actually left and come back.
//
// Two event pairs cover the platforms: window blur/focus works in the desktop
// webviews, but the Android WebView does not fire them reliably on
// background/resume - it fires document visibilitychange instead (same reason
// AndroidUpdateToast listens to it). Wire both; whichever fires first wins.
// Burned in #219: the direct-APK checkout return was invisible to the app, so
// Pro never refreshed until a sign-out.
//
// Singleton: only one pending return is tracked. Starting checkout again
// replaces the previous listener, so clicking Upgrade several times can't stack
// up multiple re-checks that all fire on the next return.
let cancelPendingReturn: (() => void) | null = null;

function refreshOnReturn(onComplete: () => void): void {
  cancelPendingReturn?.();
  let left = false;
  const onLeave = () => {
    left = true;
  };
  const cleanup = () => {
    window.removeEventListener('focus', onReturn);
    window.removeEventListener('blur', onLeave);
    document.removeEventListener('visibilitychange', onVisibility);
    cancelPendingReturn = null;
  };
  const onReturn = () => {
    if (!left) return;
    cleanup();
    onComplete();
  };
  const onVisibility = () => {
    if (document.hidden) onLeave();
    else onReturn();
  };
  cancelPendingReturn = cleanup;
  window.addEventListener('blur', onLeave);
  window.addEventListener('focus', onReturn);
  document.addEventListener('visibilitychange', onVisibility);
}

// A store exception or an unavailable validator cannot establish charge
// status. Only a specific account mismatch identifies another owner.
export type NativePurchaseError = 'store' | 'validate' | 'alreadyOwned';

function dispatchCheckout(
  pubkey: string,
  productQuery: string,
  onReturn: () => void,
  purchase: (validator: NativeValidateFn) => Promise<void>,
): void | Promise<void> {
  const platform = detectPlatform();
  if (platform === 'ios') return purchase('appstore-validate');
  // Only Play builds use Play Billing. The direct APK buys on the web like desktop.
  if (platform === 'android' && import.meta.env.VITE_ANDROID_DIST !== 'direct') return purchase('playstore-validate');

  // Checkout completes on another origin, so refresh when the buyer comes back.
  refreshOnReturn(onReturn);
  const query = `${productQuery}&pubkey=${encodeURIComponent(pubkey)}`;
  return platform === 'web' ? openBrowserCheckout(query) : openWebCheckout(query);
}

/**
 * Start the Pro one-time purchase on the current platform.
 *
 * @param pubkey - the user's hex pubkey (attaches the purchase to the account)
 * @param onComplete - called on a real purchase completion (the web overlay's
 *   `checkout.completed` event)
 * @param onReturn - desktop only: called when the user returns from the browser
 *   checkout. We cannot tell a completed payment from a cancelled one here, so
 *   this must re-check Pro SILENTLY (flip if the server confirms, no "payment
 *   received" banner). Falls back to onComplete when omitted.
 * @param onError - native (iOS/Android IAP) only: called when the purchase
 *   fails for a reason other than the user cancelling. Without this the tap
 *   fails silently and the buy button looks dead (burned in Play internal
 *   testing).
 */
export async function startProCheckout(
  pubkey: string,
  onComplete: () => void,
  onReturn?: () => void,
  onError?: (reason: NativePurchaseError) => void,
): Promise<void> {
  return dispatchCheckout(pubkey, 'product=pro', onReturn ?? onComplete, (validator) =>
    runNativePurchase(validator, PRO_PRODUCT_ID, 'inapp', pubkey, onComplete, onError));
}

/**
 * Whether this build offers the crypto checkout. Not while its release
 * switch is off (`cryptoRelease.ts`), and never on a store build:
 * Apple and Google require their own billing for digital goods. Web, desktop
 * and the direct APK open it like the card checkout.
 */
export function cryptoCheckoutOffered(): boolean {
  return cryptoCheckoutReleased() && !isNativeStoreBuild();
}

/**
 * Start a crypto purchase of Pro: the order this account is already waiting
 * on while it is open, else a fresh order id and its secret (beta #172),
 * remembered so the app can wait on it, and the /crypto-checkout page in a
 * new tab (web) or the system browser (desktop, direct APK). The waiting banner registers a new order
 * with the session (CryptoPaymentBanner.tsx), so it can only pay for this
 * account. A separate page from /checkout on purpose: Paddle approved the
 * crypto route on the condition that it stays apart from theirs, so this path
 * names nothing of Paddle's.
 *
 * Must stay synchronous on the web, inside the click, or a popup blocker eats
 * the tab.
 */
export function startCryptoProCheckout(pubkey: string): void {
  startCryptoCheckout(pubkey, 'pro', 1);
}

function seatQuantity(quantity: number): number {
  return Math.max(1, Math.min(25, Math.trunc(quantity)));
}

function startCryptoCheckout(pubkey: string, product: CryptoProduct, quantity: number): void {
  if (isDemoMode() || !cryptoCheckoutOffered()) return;
  const qty = product === 'seat' ? seatQuantity(quantity) : 1;
  const reused = reusableCryptoOrder(pubkey, product, qty);
  const order = reused?.order ?? newCryptoOrderId();
  // The secret has the order id's shape; an order an older app remembered has none.
  const secret = reused ? reused.secret : newCryptoOrderId();
  if (!reused) rememberCryptoOrder(order, secret, pubkey, product, qty);
  const url = cryptoCheckoutLink(order, pubkey, secret, { product, qty });
  openExternal(url, { browser: true });
}

/**
 * Start a reusable organizer seat purchase on the current platform.
 * Web, desktop and direct APK open Paddle /checkout with quantity; iOS and
 * Google Play buy one repeatable consumable seat per store sheet.
 */
export async function startSeatCheckout(
  pubkey: string,
  quantity: number,
  onComplete: () => void,
  onReturn?: () => void,
  onError?: (reason: NativePurchaseError) => void,
): Promise<void> {
  return dispatchCheckout(pubkey, `product=seat&qty=${seatQuantity(quantity)}`, onReturn ?? onComplete, (validator) =>
    runNativePurchase(validator, SEAT_PRODUCT_ID, 'inapp', pubkey, onComplete, onError, undefined, true));
}

/**
 * Start a crypto purchase of reusable organizer seats on /crypto-checkout.
 * Must stay synchronous on the web, inside the click, or a popup blocker eats the tab.
 */
export function startCryptoSeatCheckout(pubkey: string, quantity: number): void {
  startCryptoCheckout(pubkey, 'seat', quantity);
}

/**
 * Start a storage add-on purchase on the current platform.
 *
 * @param pubkey - the user's hex pubkey
 * @param gb - the package size (1/2/5). We pass GB, not a price ID, so the web
 *   checkout page resolves it to its OWN live price ID - a sandbox-built
 *   desktop app then can't hand a sandbox price ID to live Paddle.
 * @param onSuccess - refresh callback (see startProCheckout)
 * @param onError - native IAP failure callback (see startProCheckout)
 */
export async function startStorageCheckout(
  pubkey: string,
  gb: number,
  onSuccess: () => void,
  onError?: (reason: NativePurchaseError) => void,
): Promise<void> {
  return dispatchCheckout(pubkey, `product=storage&gb=${gb}`, onSuccess, (validator) =>
    runNativePurchase(validator, storageProductId(gb), 'subs', pubkey, onSuccess, onError));
}

/* ──────────────────────────────────────────────────────────────────
 * Native in-app purchase (iOS / macOS App Store / Android)
 *
 * StoreKit (iOS + macOS) and Google Play Billing (Android) via the single
 * `@choochmeque/tauri-plugin-iap-api`. Apple and Google require their own
 * billing for digital goods, so these cannot route to Paddle. Flow: buy
 * through the plugin, hand the purchase token to a server validator that flips
 * the SAME `pro_pubkeys` / storage entitlement the Paddle webhook does, then
 * refresh.
 *
 * Validator flips the same entitlement the Paddle webhook sets.
 * ────────────────────────────────────────────────────────────────── */

type NativeValidateFn = 'playstore-validate' | 'appstore-validate';

/**
 * Delays before re-attempting a validation that failed for a reason that
 * could succeed on a second try. Deliberately more patient than the
 * edge-function ladder in devices.ts: by the time this runs the store has
 * ALREADY taken the money, so the cost of giving up early is a charged
 * user with no entitlement, while the cost of waiting is a few more
 * seconds of spinner. Roughly 9s worst case.
 */
const VALIDATE_RETRY_DELAYS_MS = [500, 1200, 2500, 5000];

/**
 * Outcome of a server-side validation. `mismatch` is its own case: the
 * store sold a purchase that belongs to a DIFFERENT PrivacyNotes account,
 * which is not an error the user can retry their way out of - they need
 * the recovery phrase they owned it with. Outages are retryable.
 */
type ValidateOutcome = 'ok' | 'mismatch' | 'failed' | 'unavailable';

async function validateNativePurchase(
  fn: NativeValidateFn,
  pubkey: string,
  productId: string,
  purchaseToken: string,
): Promise<ValidateOutcome> {
  // Retrying is safe: the validators are idempotent by construction, so
  // re-presenting a token the server already accepted is a no-op that
  // returns the same success (the restore path in this file relies on the
  // same property). Burned 2026-08-26 on a phone whose NAT had killed the
  // idle connection pool: the raw fetch threw, validation failed, and a
  // completed purchase surfaced as "payment went through but activating
  // it failed" - the single worst place in the app to give up on one dead
  // socket. Retries are safe: validators are idempotent by design.
  if (isLocalOnly() && !isBackendNetworkAllowed()) {
    throw new LocalOnlyNetworkBlockedError();
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(pinFunctionRegion(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${fn}`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
        },
        body: JSON.stringify({ pubkey, productId, purchaseToken }),
      });
      if (res.ok) return 'ok';
      // 4xx is a real refusal and will read the same on every attempt -
      // stop. 5xx is the server having a moment, which is what a retry is
      // for, and so is 429: the validators' per-address limit
      // (`rate_limited`, storeCallerLimit) judged nothing about the purchase.
      const retryable = res.status >= 500 || res.status === 429;
      if (!retryable || attempt >= VALIDATE_RETRY_DELAYS_MS.length) {
        console.error(`[billing] ${fn} returned ${res.status}`);
        // One refusal is worth telling apart: the purchase is real but
        // bound to another account. The server names it so the user gets
        // "sign in with the phrase you bought it with" instead of a
        // generic activation failure that retries forever.
        if (retryable) return 'unavailable';
        let code: string | undefined;
        try { code = (await res.json())?.error; } catch { /* no body */ }
        return code === 'account_mismatch' ? 'mismatch' : 'failed';
      }
    } catch (err) {
      // Transport failure: the request never reached the function, so
      // nothing was decided and another attempt is free of side effects.
      if (attempt >= VALIDATE_RETRY_DELAYS_MS.length) {
        console.error(`[billing] ${fn} request failed`, err);
        return 'unavailable';
      }
    }
    await new Promise((resolve) => setTimeout(resolve, VALIDATE_RETRY_DELAYS_MS[attempt]));
  }
}

// The user closing the store sheet is a normal outcome, not an error. Detect
// it from the plugin/store error text (Play returns USER_CANCELED, StoreKit
// throws with "cancelled") so onError never fires for a deliberate cancel.
function isUserCancel(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /cancel/i.test(msg);
}

// Play refuses to sell an item the store account already owns
// (ITEM_ALREADY_OWNED / "You already own this item"). That buyer is exactly
// the stuck user restore exists for: the store says owned, our server never
// validated it. Restore recovers purchases the store shows owned but we never validated.
function isAlreadyOwned(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /already[ _]?own/i.test(msg);
}

export function matchesStore(source: string): boolean {
  return isNativeStoreBuild() && (source === 'apple' ? detectPlatform() === 'ios' : source === 'play' && detectPlatform() === 'android');
}

// Buy a product through the native store, validate it, then refresh on success.
// Android-only steps (subscription offer token, obfuscated account id, the
// 3-day acknowledge) are gated on platform; acknowledgePurchase is a no-op on
// iOS/macOS so calling it unconditionally is safe.
//
// Every failure path MUST report through onError: a swallowed error leaves the
// buy button looking dead, which is indistinguishable from a broken app
// (burned in Play internal testing when no IAP products existed yet).
async function runNativePurchase(
  validateFn: NativeValidateFn,
  productId: string,
  productType: 'inapp' | 'subs',
  pubkey: string,
  onSuccess: () => void,
  onError?: (reason: NativePurchaseError) => void,
  // Android subscription replacement (upgrade): merged into the purchase
  // options so Play swaps the old sub instead of selling a parallel one.
  androidReplaceOptions?: { oldPurchaseToken: string; subscriptionReplacementMode: number },
  // Consumable IAP (e.g. reusable organizer seat): call consumePurchase on
  // Android instead of acknowledgePurchase so the buyer can purchase again.
  consumable = false,
): Promise<void> {
  const isAndroid = detectPlatform() === 'android';
  if (!matchesStore(validateFn === 'playstore-validate' ? 'play' : 'apple')) {
    onError?.('store');
    return;
  }
  try {
    const iap = await import('@choochmeque/tauri-plugin-iap-api');

    const options: Record<string, unknown> = {};
    if (isAndroid) {
      // Ties the purchase to the account for Google's fraud checks. The pubkey
      // is public and 64 hex chars, within the 64-char obfuscatedAccountId cap.
      options.obfuscatedAccountId = pubkey;
      // Android subscriptions require an offer token from the product.
      if (productType === 'subs') {
        const { products } = await iap.getProducts([productId], 'subs');
        const offerToken = products?.[0]?.subscriptionOfferDetails?.[0]?.offerToken;
        if (offerToken) options.offerToken = offerToken;
      }
      if (androidReplaceOptions) {
        options.oldPurchaseToken = androidReplaceOptions.oldPurchaseToken;
        options.subscriptionReplacementMode = androidReplaceOptions.subscriptionReplacementMode;
      }
    } else {
      // iOS / macOS: bind the purchase to the account (replay protection). The
      // server verifies this against the transaction's appAccountToken.
      options.appAccountToken = pubkeyToAppAccountToken(pubkey);
    }

    const result = await iap.purchase(productId, productType, options);
    // Server validation token: Google's opaque purchaseToken on Android; on
    // iOS/macOS the signed JWS (appstore-validate decodes bundleId,
    // transactionId, and environment from it - the numeric purchaseToken is
    // rejected as invalid_purchase). iOS validation needs the JWS, not the numeric purchaseToken.
    const validationToken = isAndroid ? result?.purchaseToken : result?.jwsRepresentation;
    if (!result?.purchaseToken || !validationToken) {
      // A missing token cannot prove that the store declined the purchase.
      onError?.('store');
      return;
    }

    const outcome = await validateNativePurchase(validateFn, pubkey, productId, validationToken);
    if (outcome !== 'ok') {
      // A mismatch needs a different account. A transport failure
      // establishes neither ownership nor payment status.
      onError?.(outcome === 'mismatch' ? 'alreadyOwned' : 'validate');
      return;
    }

    // Android: consumables MUST call consumePurchase (which acknowledges and
    // clears ownership for repeat purchases); non-consumables/subs call
    // acknowledgePurchase. Both are no-ops on iOS/macOS.
    try {
      if (consumable) await iap.consumePurchase(result.purchaseToken);
      else await iap.acknowledgePurchase(result.purchaseToken);
    } catch {
      // The server already granted this purchase and also consumes/acknowledges Play.
      console.error('[billing] local purchase finalization failed');
    }

    onSuccess();
  } catch (err) {
    // "You already own this item" is a dead end only until the purchase is
    // re-validated: restore what the store holds and treat success as a
    // completed purchase. Only when that also fails does the user see an
    // error, and it names the real cause instead of a generic failure.
    if (isAlreadyOwned(err)) {
      const outcome = await restoreNativePurchases(pubkey, productId);
      if (outcome === 'restored') {
        onSuccess();
        return;
      }
      // 'notApplied' = the validator refused what the store holds, with an explicit mismatch.
      onError?.(outcome === 'notApplied' ? 'alreadyOwned' : 'validate');
      return;
    }
    console.error('[billing] native purchase failed', err);
    if (!isUserCancel(err)) onError?.('store');
  }
}

export type RestoreOutcome = 'restored' | 'none' | 'notApplied' | 'error' | 'partialStorage' | 'partialPro' | 'unverified';
type ProductResult = { productId: string; outcome: ValidateOutcome };

// The store queries can fail independently. Keep successful entitlements
// and allow the failed category or the exact checkout SKU to retry alone.
export async function restoreNativePurchases(
  pubkey: string,
  requested?: string,
  report?: (products: ProductResult[]) => void,
): Promise<RestoreOutcome> {
  // Demo promises zero server calls; web/desktop/direct-APK have no store
  // account to restore from.
  if (isDemoMode() || !isNativeStoreBuild()) return 'none';
  const isAndroid = detectPlatform() === 'android';
  const validateFn: NativeValidateFn = isAndroid ? 'playstore-validate' : 'appstore-validate';
  try {
    const iap = await import('@choochmeque/tauri-plugin-iap-api');
    const kinds = (['inapp', 'subs'] as const).filter((kind) =>
      !requested || kind === (requested === PRO_PRODUCT_ID || requested === SEAT_PRODUCT_ID || requested === 'inapp' ? 'inapp' : 'subs'));
    const replies = await Promise.allSettled(kinds.map((kind) => iap.restorePurchases(kind)));
    const results: ProductResult[] = [];
    const purchases = replies.flatMap((reply, i) => {
      if (reply.status === 'fulfilled') return reply.value?.purchases ?? [];
      results.push({ productId: kinds[i] === 'inapp' ? PRO_PRODUCT_ID : 'subs', outcome: 'unavailable' });
      return [];
    }).filter((p) => p.purchaseState === iap.PurchaseState.PURCHASED
      && (!requested || requested === p.productId
        || (requested === 'inapp' && p.productId === PRO_PRODUCT_ID)
        || (requested === 'subs' && /^app\.privacynotes\.storage\.\d+gb$/.test(p.productId))));
    if (purchases.length === 0) {
      report?.(results);
      return results.length ? 'error' : 'none';
    }
    // A freshly generated unregistered local-only vault can never own a prior
    // store purchase (upgrading registers the vault before StoreKit/Play opens,
    // and returning users sign in online via Phrase login). Returning
    // 'notApplied' immediately tells the user to sign in with the purchasing
    // phrase while keeping Restore purchases visible for Apple Guideline 3.1.1
    // and sending nothing to our backend.
    if (isLocalOnly() && !isBackendNetworkAllowed()) return 'notApplied';

    for (const p of purchases) {
      // Same token rule as the purchase path: Google's opaque purchaseToken
      // on Android, the signed JWS on iOS/macOS (appstore-validate rejects
      // the numeric purchaseToken as invalid_purchase).
      const token = isAndroid ? p.purchaseToken : p.jwsRepresentation;
      const outcome = token ? await validateNativePurchase(validateFn, pubkey, p.productId, token) : 'unavailable';
      results.push({ productId: p.productId, outcome });
      if (outcome !== 'ok') continue;
      // Android: an unconsumed seat or unacknowledged durable purchase would
      // otherwise block re-purchase or auto-refund after 3 days.
      if (isAndroid) {
        if (p.productId === SEAT_PRODUCT_ID) {
          await iap
            .consumePurchase(p.purchaseToken)
            .catch((err) => console.error('[billing] restore consume failed', err));
        } else if (!p.isAcknowledged) {
          await iap
            .acknowledgePurchase(p.purchaseToken)
            .catch((err) => console.error('[billing] restore acknowledge failed', err));
        }
      }
    }
    report?.(results);
    const failures = results.filter((item) => item.outcome !== 'ok');
    if (!failures.length || results.some((item) => item.productId === requested && item.outcome === 'ok')) return 'restored';
    if (failures.length < results.length) {
      return failures.some((item) => item.productId === PRO_PRODUCT_ID) ? 'partialPro' : 'partialStorage';
    }
    if (failures.some((item) => item.outcome === 'unavailable')) return 'error';
    return failures.every((item) => item.outcome === 'mismatch') ? 'notApplied' : 'unverified';
  } catch (err) {
    console.error('[billing] restore purchases failed', err);
    return 'error';
  }
}

/* ──────────────────────────────────────────────────────────────────
 * Native storage subscription management (upgrade / cancel)
 *
 * Paddle subs are managed server-side via manage-storage-sub; these two
 * cover subs bought through the native stores, where Apple/Google own the
 * billing relationship. Routing key is the sub row's `source` column, not
 * the current platform.
 * ────────────────────────────────────────────────────────────────── */

// Google Play ReplacementMode.CHARGE_PRORATED_PRICE: the switch is immediate,
// the user pays the prorated price difference today, and the renewal date is
// unchanged - the same story our Paddle upgrade dialog tells. Upgrade-only
// (Play requires the new price to be higher; the UI already blocks downgrades).
const PLAY_CHARGE_PRORATED_PRICE = 2;

/**
 * Upgrade a native-store storage subscription to a bigger package.
 *
 * Play ('play'): launches the billing flow for the new product with
 * subscription replacement (old token + CHARGE_PRORATED_PRICE). Google shows
 * the exact prorated charge in its own sheet - there is no preview API, which
 * is why the upgrade dialog shows no figure for native subs. Validation runs
 * through playstore-validate, which also retires the replaced sub's row via
 * linkedPurchaseToken.
 *
 * Apple ('apple'): the three storage products live in one subscription group,
 * so buying the target product IS the upgrade - StoreKit crossgrades and keeps
 * originalTransactionId, so appstore-validate updates the same row in place.
 */
export async function startStorageUpgrade(
  pubkey: string,
  gb: number,
  sub: { subscription_id: string; source: string },
  onSuccess: () => void,
  onError?: (reason: NativePurchaseError) => void,
): Promise<void> {
  if (!matchesStore(sub.source)) {
    onError?.('store');
    return;
  }
  if (sub.source === 'apple') {
    return runNativePurchase('appstore-validate', storageProductId(gb), 'subs', pubkey, onSuccess, onError);
  }
  return runNativePurchase(
    'playstore-validate',
    storageProductId(gb),
    'subs',
    pubkey,
    onSuccess,
    onError,
    { oldPurchaseToken: sub.subscription_id, subscriptionReplacementMode: PLAY_CHARGE_PRORATED_PRICE },
  );
}

/**
 * Open the store's own subscription management page for a native-store sub.
 * Cancelling happens there (we cannot cancel Apple/Google subs server-side);
 * the lifecycle notification (play-rtdn / appstore-notifications) records the
 * result in paddle_storage_subs.
 */
export async function openNativeSubscriptionManagement(
  source: string,
  productId: string,
): Promise<void> {
  if (source === 'apple') {
    if (detectPlatform() !== 'ios') {
      return openExternalAsync('https://apps.apple.com/account/subscriptions', { browser: true });
    }
    // itms-apps opens the App Store app's subscription page directly, no
    // Safari hop. The scheme needs its own opener scope entry - it is not
    // in the plugin's default http/https allowlist - which lives in
    // capabilities/ios.json. The https form stays as the fallback so a
    // refusal of the scheme (or a future scope regression) still lands the
    // user somewhere they can cancel, instead of a dead button. Reported
    // broken on-device 2026-08-26 with the generic storage error; the
    // caller now surfaces the underlying message so the next report names
    // the failing layer.
    try {
      await openExternalAsync('itms-apps://apps.apple.com/account/subscriptions', {
        browser: true,
        allowStoreScheme: true,
      });
    } catch {
      await openExternalAsync('https://apps.apple.com/account/subscriptions', { browser: true });
    }
    return;
  }
  await openExternalAsync(
    `https://play.google.com/store/account/subscriptions?sku=${encodeURIComponent(productId)}&package=app.privacynotes`,
    { browser: true },
  );
}
