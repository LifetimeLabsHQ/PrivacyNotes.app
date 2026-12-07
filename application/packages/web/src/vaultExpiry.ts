/**
 * Vault item expiration dates and reminder alerts.
 *
 * Cards derive their expiration day from the existing `expMonth`/`expYear`
 * fields in the card body (last calendar day of that month). Logins and SSH
 * keys store an optional ISO day (`YYYY-MM-DD`) in `trackers.vaultExpiry`,
 * and any vault item may override or mute its reminder alerts in
 * `trackers.vaultExpiryAlerts` (absent = inherit Settings › Calendar default;
 * empty array `[]` = explicitly muted for this item).
 *
 * Pure leaf module: no React, DOM, or i18n so `notesViewUtils.ts`,
 * `useReminders.tsx`, `NoteRow.tsx`, `VaultItem.tsx`, and importers can share
 * one source of truth.
 */

import { cardExpiryYear, parseCardBody } from './cardBody';
import { dayNumber, isTime, MAX_ALERTS } from './schedule';

export type VaultItemType = 'login' | 'card' | 'ssh-key' | 'identity' | 'wifi' | 'persona';

export const VAULT_EXPIRY_KEY = 'vaultExpiry';
export const VAULT_EXPIRY_ALERTS_KEY = 'vaultExpiryAlerts';

/** Lead-time presets (days before expiration) offered in Settings and forms. */
export const VAULT_EXPIRY_ALERT_DAYS = [0, 1, 7, 14, 30] as const;

/** Within this many days of expiration an item shows an expiring-soon badge. */
const EXPIRING_SOON_DAYS = 30;

/** Max days before expiration allowed in stored/synced vault alerts. */
const MAX_VAULT_ALERT_DAYS = 365;

export type VaultDayAlert = { days: number; at: string };

export type VaultExpiryStatus = {
  state: 'expired' | 'today' | 'soon' | 'future';
  /** Positive = days left, 0 = today, negative = days past expiration. */
  daysDiff: number;
};

export function isVaultItemType(type: string): type is VaultItemType {
  return type === 'login' || type === 'card' || type === 'ssh-key' || type === 'identity' || type === 'wifi' || type === 'persona';
}

/** Validate a calendar ISO day `YYYY-MM-DD` (rejects impossible dates like Feb 30). */
export function isValidExpiryDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const y = Number(v.slice(0, 4));
  const m = Number(v.slice(5, 7));
  const d = Number(v.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= last;
}

/** Last calendar day (`YYYY-MM-DD`) of a card's `expMonth`/`expYear`, or null. */
export function cardExpiryDayFromParts(expMonth: string, expYear: string): string | null {
  const month = Number(expMonth.trim());
  const year = cardExpiryYear(expYear);
  if (!Number.isInteger(month) || month < 1 || month > 12 || year === null) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

/** Last calendar day (`YYYY-MM-DD`) of a card note's stored expiry, or null. */
export function cardExpiryDay(body: string): string | null {
  if (!body) return null;
  const { expMonth, expYear } = parseCardBody(body);
  return cardExpiryDayFromParts(expMonth, expYear);
}

/** Stored expiration day for a login or SSH key (`trackers.vaultExpiry`), or null. */
export function storedVaultExpiryDay(trackers: Record<string, unknown> | undefined): string | null {
  const raw = trackers?.[VAULT_EXPIRY_KEY];
  return isValidExpiryDay(raw) ? raw : null;
}

/** Effective expiration day (`YYYY-MM-DD`) of any vault item, or null. */
export function vaultExpiryDay(note: {
  type: string;
  body: string;
  trackers?: Record<string, unknown>;
}): string | null {
  if (note.type === 'card') return cardExpiryDay(note.body);
  if (note.type === 'login' || note.type === 'ssh-key' || note.type === 'identity' || note.type === 'wifi' || note.type === 'persona') return storedVaultExpiryDay(note.trackers);
  return null;
}

/** Compare an expiration day against `today` (`YYYY-MM-DD`). */
export function vaultExpiryStatus(day: string, today: string): VaultExpiryStatus {
  const daysDiff = dayNumber(day) - dayNumber(today);
  if (daysDiff < 0) return { state: 'expired', daysDiff };
  if (daysDiff === 0) return { state: 'today', daysDiff: 0 };
  if (daysDiff <= EXPIRING_SOON_DAYS) return { state: 'soon', daysDiff };
  return { state: 'future', daysDiff };
}

/** Validate a single vault day-alert `{ days, at }`. */
export function isValidVaultAlert(v: unknown): v is VaultDayAlert {
  if (!v || typeof v !== 'object') return false;
  const a = v as { days?: unknown; at?: unknown };
  return (
    typeof a.days === 'number'
    && Number.isInteger(a.days)
    && a.days >= 0
    && a.days <= MAX_VAULT_ALERT_DAYS
    && isTime(a.at)
  );
}

/**
 * Per-item expiry alert override from `trackers.vaultExpiryAlerts`:
 * - `undefined`: inherit Settings › Calendar default (`alertVaultExpiry`)
 * - `[]`: explicitly muted for this item
 * - `[...]`: custom alert lead time(s) for this item
 */
export function vaultExpiryAlertsOf(trackers: Record<string, unknown> | undefined): VaultDayAlert[] | undefined {
  if (!trackers || !(VAULT_EXPIRY_ALERTS_KEY in trackers)) return undefined;
  const raw = trackers[VAULT_EXPIRY_ALERTS_KEY];
  if (!Array.isArray(raw)) return undefined;
  return raw.filter(isValidVaultAlert).slice(0, MAX_ALERTS);
}

/** Alerts that will actually fire for a vault item given the account default. */
export function effectiveVaultAlerts(
  note: { trackers?: Record<string, unknown> },
  defaultAlert: VaultDayAlert | null,
): VaultDayAlert[] {
  const own = vaultExpiryAlertsOf(note.trackers);
  if (own !== undefined) return own;
  return defaultAlert ? [defaultAlert] : [];
}

/**
 * Return a copy of `trackers` with `vaultExpiry` and/or `vaultExpiryAlerts`
 * updated, preserving every other tracker key untouched.
 *
 * - `day: null` clears `vaultExpiry` (and clears any per-item alert override
 *   unless `alerts` is explicitly supplied).
 * - `alerts: undefined` leaves `vaultExpiryAlerts` as-is.
 * - `alerts: null` removes the override so the item inherits Settings default.
 * - `alerts: []` stores an explicit mute.
 */
export function withVaultExpiry(
  trackers: Record<string, unknown> | undefined,
  patch: {
    day?: string | null;
    alerts?: VaultDayAlert[] | null;
  },
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(trackers ?? {}) };
  if ('day' in patch) {
    if (patch.day && isValidExpiryDay(patch.day)) {
      next[VAULT_EXPIRY_KEY] = patch.day;
    } else {
      delete next[VAULT_EXPIRY_KEY];
      if (!('alerts' in patch)) delete next[VAULT_EXPIRY_ALERTS_KEY];
    }
  }
  if ('alerts' in patch) {
    if (patch.alerts === null || patch.alerts === undefined) {
      delete next[VAULT_EXPIRY_ALERTS_KEY];
    } else {
      next[VAULT_EXPIRY_ALERTS_KEY] = patch.alerts.filter(isValidVaultAlert).slice(0, MAX_ALERTS);
    }
  }
  return next;
}
