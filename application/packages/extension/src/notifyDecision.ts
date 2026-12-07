/**
 * Pure decision matrix for post-submit Add Login / Update Password / Unlock prompts.
 *
 * Enforces oracle defenses (zero unlocked cross-domain probing, exact host/same-site
 * matching for duplicate suppression, zero locked site-existence leakage),
 * passkey deferral, and label-boundary-safe `neverSaveDomains` exclusions.
 * Spec: docs/internal/specs/save-login-parity.md (section 1.4)
 */
import { isPrivateHost } from '@notes/clipper';
import type { LoginCopyEntry } from '@notes/shared/extension';
import { getDomain } from 'tldts';
import { isUuid } from '@web/uuid';
import { clippable } from './clipping';
import { isInsecureHttp } from './fill/choose';
import type { NotifyCapturedCredentials } from './inlineTypes';
import type { LastFill } from './lastFill';
import { displayHost } from './favicon';
import { keyLogins, loginMatchTier, sameSite, SAME_SITE_TIER } from './match';
import { isOurOrigin } from './passkeyWire';
import { sanitizeNeverDomain, type Prefs } from './prefs';
import { CAPTURE_TEXT_MAX, isObfuscatedMask } from './saveCapture';

export type SavePromptDecision =
  | { kind: 'none' }
  | { kind: 'unlock'; host: string; insecureHttp: boolean }
  | {
      kind: 'add';
      host: string;
      username: string;
      password: string;
      insecureHttp: boolean;
    }
  | {
      kind: 'update';
      host: string;
      username: string;
      password: string;
      candidates: LoginCopyEntry[];
      chosenItemId: string;
      insecureHttp: boolean;
    };

/**
 * Normalize a page URL or domain string into the canonical registrable domain (or exact IP/localhost)
 * suitable for `prefs.neverSaveDomains`.
 */
export function normalizeNeverDomain(rawUrlOrHost: string): string | null {
  let host = rawUrlOrHost.trim();
  try {
    if (host.includes('://')) host = new URL(host).hostname;
  } catch {
    return null;
  }
  const clean = sanitizeNeverDomain(host);
  if (!clean) return null;
  let isPrivate = false;
  try {
    isPrivate = isPrivateHost(new URL(`http://${clean}`));
  } catch {
    isPrivate = false;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(clean) || clean === 'localhost' || isPrivate) {
    return clean;
  }
  return getDomain(clean, { allowPrivateDomains: true }) || clean;
}

/** Label-boundary-safe check against `neverSaveDomains` (never matches `badexample.com` for `example.com`). */
export function isDomainExcluded(url: string, excludedDomains: readonly string[]): boolean {
  if (!excludedDomains.length) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  const norm = getDomain(host, { allowPrivateDomains: true }) || host;
  for (const entry of excludedDomains) {
    const e = sanitizeNeverDomain(entry);
    if (!e) continue;
    if (host === e || norm === e || host.endsWith(`.${e}`)) return true;
  }
  return false;
}

export interface DecideSavePromptInput {
  unlocked: boolean;
  logins: readonly LoginCopyEntry[];
  tabUrl: string;
  senderUrl: string;
  prefs: Pick<Prefs, 'askToSaveLogins' | 'askToUpdatePasswords' | 'neverSaveDomains'>;
  passkeyActive: boolean;
  lastFill: LastFill | null;
  generatedFilled: boolean;
  captured: NotifyCapturedCredentials;
}

export function decideSavePrompt(input: DecideSavePromptInput): SavePromptDecision {
  const {
    unlocked,
    logins,
    tabUrl,
    senderUrl,
    prefs,
    passkeyActive,
    lastFill,
    generatedFilled,
    captured,
  } = input;

  if (passkeyActive) return { kind: 'none' };
  if (!clippable(senderUrl) || !clippable(tabUrl)) return { kind: 'none' };
  if (isOurOrigin(senderUrl) || isOurOrigin(tabUrl)) return { kind: 'none' };
  if (!prefs.askToSaveLogins && !prefs.askToUpdatePasswords) return { kind: 'none' };
  if (isDomainExcluded(senderUrl, prefs.neverSaveDomains) || isDomainExcluded(tabUrl, prefs.neverSaveDomains)) {
    return { kind: 'none' };
  }

  const effectivePw = captured.newPassword || captured.password;
  const cleanUser = captured.username.trim();
  if (!effectivePw || effectivePw.length > CAPTURE_TEXT_MAX || isObfuscatedMask(effectivePw)) {
    return { kind: 'none' };
  }
  if (cleanUser.length > CAPTURE_TEXT_MAX) {
    return { kind: 'none' };
  }

  const host = displayHost(senderUrl);
  const insecureHttp = isInsecureHttp(senderUrl);

  if (!unlocked) {
    // Zero site-existence oracle while locked: unlock prompt only for explicit signup / change / generated fills.
    if (captured.isSignup || Boolean(captured.newPassword) || generatedFilled) {
      return { kind: 'unlock', host, insecureHttp };
    }
    return { kind: 'none' };
  }

  // Enforce exact tier >= SAME_SITE_TIER on senderUrl (never tier 1 equivalent domains for duplicate check).
  const strictSameSite = keyLogins(logins, senderUrl, lastFill ?? undefined);
  const uNorm = cleanUser.toLowerCase();

  // Rule 1: Oracle-hardened duplicate suppression.
  const exactDuplicate = strictSameSite.some(
    (l) =>
      l.password === effectivePw &&
      (uNorm !== '' ? l.username.trim().toLowerCase() === uNorm : loginMatchTier(l, senderUrl) === 3),
  );
  if (exactDuplicate) return { kind: 'none' };

  // Rule 2: Match existing logins BEFORE UUID filtering (gate unmerged pending:<uuid> correctly).
  const byUser = uNorm ? strictSameSite.filter((l) => l.username.trim().toLowerCase() === uNorm) : [];
  const byOldPw = captured.currentPassword
    ? strictSameSite.filter((l) => l.password === captured.currentPassword)
    : [];

  const matched =
    captured.formKind === 'change' || Boolean(captured.newPassword)
      ? byUser.length
        ? byUser
        : byOldPw.length
          ? byOldPw
          : uNorm || captured.formKind === 'signup'
            ? []
            : strictSameSite
      : byUser;

  if (matched.length > 0) {
    if (!prefs.askToUpdatePasswords) return { kind: 'none' };
    const uuidMatches = matched.filter((l) => isUuid(l.item));
    if (uuidMatches.length > 0) {
      return {
        kind: 'update',
        host,
        username: cleanUser,
        password: effectivePw,
        candidates: uuidMatches,
        chosenItemId: uuidMatches[0]!.item,
        insecureHttp,
      };
    }
    // Unmerged `pending:<uuid>` login only: offer Add rather than silent drop, gated strictly on askToUpdatePasswords.
    return {
      kind: 'add',
      host,
      username: cleanUser,
      password: effectivePw,
      insecureHttp,
    };
  }

  // Rule 3: New login.
  if (uNorm === '' && !captured.isSignup && !generatedFilled) {
    return { kind: 'none' };
  }
  if (!prefs.askToSaveLogins) return { kind: 'none' };
  return {
    kind: 'add',
    host,
    username: cleanUser,
    password: effectivePw,
    insecureHttp,
  };
}
