/**
 * Central pricing constants; UI imports them from here. Server mirrors (manual migration or redeploy):
 *   - quota_limits_for_pubkey(): 50 MB / 10k items free, 1 GB / 100k items Pro (schema.sql)
 *   - admin_dashboard_overview(): early_supporters < threshold, remaining = limit - count
 *   - paddle-webhook/index.ts: ?? PRO_PRICE_CENTS fallback
 */

export const PRO_PRICE = 89;
export const EARLY_PRICE = 48;
export const EARLY_SUPPORTER_LIMIT = 480;
export const STORAGE_ADDON_PRICE = 18;     // starting yearly add-on price (+10 GB)

/** End of Early Adopter pricing (UTC midnight, 1 January 2027). Pro moves from $48 to $89. */
export const EARLY_PRICE_ENDS_AT = Date.UTC(2027, 0, 1, 0, 0, 0);

/** Whole days left before Early Adopter pricing ends, or null once passed. */
export function earlyPriceDaysLeft(nowMs = Date.now()): number | null {
  const diff = EARLY_PRICE_ENDS_AT - nowMs;
  if (diff <= 0) return null;
  return Math.ceil(diff / 86_400_000);
}

/** Accounts granted Pro strictly before this UTC instant bought under the 500 MB base and received the free upgrade to 1 GB. */
export const PRO_1GB_UPGRADE_CUTOFF = Date.UTC(2026, 11, 2, 0, 0, 0);
/** Auto-hide the one-time 500 MB -> 1 GB upgrade banner after 3 months. */
export const PRO_1GB_BANNER_ENDS_AT = Date.UTC(2027, 2, 1, 0, 0, 0);

/** True when an existing Pro account (granted before the 1 GB rollout) should see the free-upgrade banner. */
export function isPro1GbUpgradeBannerActive(proCreatedAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (nowMs >= PRO_1GB_BANNER_ENDS_AT) return false;
  if (!proCreatedAt) return false;
  const grantedMs = Date.parse(proCreatedAt);
  return Number.isFinite(grantedMs) && grantedMs < PRO_1GB_UPGRADE_CUTOFF;
}

/** Decimal SI storage bases (1 GB = 1,000,000,000 bytes). */
export const FREE_BASE_STORAGE_BYTES = 50_000_000;
export const PRO_BASE_STORAGE_GB = 1;
export const PRO_BASE_STORAGE_BYTES = PRO_BASE_STORAGE_GB * 1_000_000_000;

/** Live synced item count ceilings per tier (Trash included). */
export const FREE_MAX_NOTES = 10_000;
export const PRO_MAX_NOTES = 100_000;

/**
 * Storage add-on packages. Pro-only, recurring yearly, additive to the
 * 1 GB Pro base. Bigger packages carry a built-in volume discount.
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
 */
export const COMPARE_YEARS = 5;

/**
 * Subscription-only apps the homepage calculator offers, per group. `perYear` is
 * USD for one person billed annually; `on` ticks it at start (one per group).
 * Price: the vendor page on STACK_CHECKED; the lower regular price if sources differ.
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
export const PRO_PRICE_CENTS = PRO_PRICE * 100;
