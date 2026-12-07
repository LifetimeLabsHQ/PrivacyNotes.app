/**
 * Central pricing constants.
 * Update HERE when prices change - all UI references import from this file.
 *
 * Server-side mirrors (require manual migration / edge-function redeploy):
 *   - quota_limits_for_pubkey(): 50 MB / 10k items free, 1 GB / 100k items Pro (schema.sql, migrations 0182, 0204)
 *   - admin_dashboard_overview(): early_supporters < threshold, remaining = limit - count
 *   - paddle-webhook/index.ts: ?? PRO_PRICE_CENTS fallback
 */

export const PRO_PRICE = 89;
export const EARLY_PRICE = 48;
export const EARLY_SUPPORTER_LIMIT = 480;
export const STORAGE_ADDON_PRICE = 18;     // starting yearly add-on price (+10 GB)

/** End of Early Adopter pricing (2027-01-01 00:00:00 UTC). Pro moves from $48 to $89. */
// Spec: docs/internal/plans/storage-pricing.md (2026-11-27)
export const EARLY_PRICE_ENDS_AT = Date.UTC(2027, 0, 1, 0, 0, 0);

/** Whole days left before Early Adopter pricing ends, or null once passed. */
export function earlyPriceDaysLeft(nowMs = Date.now()): number | null {
  const diff = EARLY_PRICE_ENDS_AT - nowMs;
  if (diff <= 0) return null;
  return Math.ceil(diff / 86_400_000);
}

/** Accounts granted Pro strictly before this UTC instant bought under the 500 MB base and received the free upgrade to 1 GB. */
// Spec: docs/internal/plans/storage-pricing.md (2026-11-27)
export const PRO_1GB_UPGRADE_CUTOFF = Date.UTC(2026, 11, 2, 0, 0, 0);
/** Auto-hide the one-time 500 MB -> 1 GB upgrade banner after 3 months (2027-03-01 00:00:00 UTC). */
export const PRO_1GB_BANNER_ENDS_AT = Date.UTC(2027, 2, 1, 0, 0, 0);

/** True when an existing Pro account (granted before the 1 GB rollout) should see the free-upgrade banner. */
export function isPro1GbUpgradeBannerActive(proCreatedAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (nowMs >= PRO_1GB_BANNER_ENDS_AT) return false;
  if (!proCreatedAt) return false;
  const grantedMs = Date.parse(proCreatedAt);
  return Number.isFinite(grantedMs) && grantedMs < PRO_1GB_UPGRADE_CUTOFF;
}

/** Decimal SI storage bases (1 GB = 1,000,000,000 bytes). */
// Spec: docs/internal/pro-features.md (Free: 50 MB, Pro: 1 GB combined)
export const FREE_BASE_STORAGE_BYTES = 50_000_000;
export const PRO_BASE_STORAGE_GB = 1;
export const PRO_BASE_STORAGE_BYTES = PRO_BASE_STORAGE_GB * 1_000_000_000;

/** Live synced item count ceilings per tier (Trash included). */
// Spec: docs/internal/pro-features.md (Free: 10,000 items; Pro: 100,000 items)
export const FREE_MAX_NOTES = 10_000;
export const PRO_MAX_NOTES = 100_000;

/**
 * Storage add-on packages. Pro-only, recurring yearly, additive to the
 * 1 GB Pro base. Bigger packages carry a built-in volume discount.
 * Spec: docs/internal/plans/storage-pricing.md (2026-12-01)
 */
export type StoragePackage = { gb: number; pricePerYear: number };
export const STORAGE_PACKAGES: StoragePackage[] = [
  { gb: 10, pricePerYear: 18 },  // $1.80/GB
  { gb: 50, pricePerYear: 48 },  // $0.96/GB (~47% off)
  { gb: 100, pricePerYear: 84 }, // $0.84/GB (~53% off)
];

/**
 * The years the homepage price calculator sets the yearly fees of other apps
 * against the one-time Pro price.
 * Spec: docs/internal/design/patterns/151-160.md section 154
 */
export const COMPARE_YEARS = 5;

/**
 * The apps the homepage price calculator offers, by the pillar or feature
 * of ours each one stands in for: popular apps sold as a subscription only
 * (no one-time purchases, nothing under about $25 a year). `perYear` is the
 * USD price for one person on annual billing; `on` ticks it at the start, one
 * typical app per group at most (the calculator allows one per group). Read from each app's pricing page (or a
 * dated snapshot of it) on STACK_CHECKED; where sources disagree, the lower
 * regular price, never a first-year promo. Prices move, so re-check them
 * before a release that shows this list. Brand names, not translated.
 * Spec: docs/internal/design/patterns/151-160.md section 154
 */
export const STACK_CHECKED = '2026-12-01';
export type StackApp = { name: string; perYear: number; on: boolean };
export const STACK_GROUPS: readonly { key: string; apps: readonly StackApp[] }[] = [
  { key: 'notes', apps: [
    { name: 'Notion Plus', perYear: 120, on: true },
    { name: 'Evernote', perYear: 99, on: false },
    { name: 'Standard Notes', perYear: 90, on: false },
    { name: 'Obsidian Sync', perYear: 48, on: false },
    { name: 'Bear Pro', perYear: 39.99, on: false },
  ] },
  { key: 'tasks', apps: [
    { name: 'Todoist Pro', perYear: 60, on: true },
    { name: 'TickTick', perYear: 49.99, on: false },
  ] },
  { key: 'passwords', apps: [
    { name: '1Password', perYear: 47.88, on: true },
    { name: 'Dashlane', perYear: 64.99, on: false },
    { name: 'Keeper', perYear: 42.99, on: false },
  ] },
  { key: 'journal', apps: [
    { name: 'Day One', perYear: 49.99, on: true },
  ] },
  { key: 'mood', apps: [
    { name: 'Daylio', perYear: 35.99, on: true },
    { name: 'Bearable', perYear: 34.99, on: false },
  ] },
  { key: 'medication', apps: [
    { name: 'Medisafe', perYear: 39.99, on: false },
  ] },
  { key: 'files', apps: [
    { name: 'Dropbox Plus', perYear: 119.88, on: true },
    { name: 'Google One 2 TB', perYear: 99.99, on: false },
    { name: 'iCloud+ 200 GB', perYear: 35.88, on: false },
  ] },
  { key: 'calendar', apps: [
    { name: 'Fantastical', perYear: 56.99, on: true },
  ] },
  { key: 'bookmarks', apps: [
    { name: 'Readwise Reader', perYear: 119.88, on: false },
    { name: 'Instapaper', perYear: 59.99, on: false },
    { name: 'Raindrop.io Pro', perYear: 28, on: false },
  ] },
];

/** Pro full price in cents - used to detect early supporters (amount_cents < this). */
// Spec: docs/internal/design-decisions.md (Pro full price = $89 = 8900 cents)
export const PRO_PRICE_CENTS = PRO_PRICE * 100;
