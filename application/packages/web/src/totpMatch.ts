import { parseTotpInput, type ParsedTotpUri } from '@notes/shared';
import type { LocalNote } from './db';
import { domainFromUrlString } from './favicon';
import { parseLoginBody } from './loginBody';

export interface TotpLoginCandidate {
  id: string;
  title: string;
  username: string;
  url: string;
  domain: string;
  hasTotp: boolean;
  pinProtected: boolean;
  gated: boolean;
  score: number;
  updatedAt: string;
}

export interface TotpMatchResult {
  suggested: TotpLoginCandidate[];
  others: TotpLoginCandidate[];
  /** Auto-selected target only when a single strong match exists without an
   *  existing 2FA key or PIN gate. Never auto-overwrites an existing key. */
  defaultTargetId: string | null;
}

function registrableLabel(host: string): string {
  const clean = host.trim().toLowerCase().replace(/^www\./, '');
  if (!clean) return '';
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 1) return clean;
  // Handle common two-part ccTLD suffixes (e.g. co.uk, com.au) conservatively.
  const last = parts[parts.length - 1] ?? '';
  const secondLast = parts[parts.length - 2] ?? '';
  if (parts.length >= 3 && last.length === 2 && secondLast.length <= 3) {
    return parts[parts.length - 3] ?? '';
  }
  return secondLast;
}

function emailDomainOf(account: string): string {
  const at = account.lastIndexOf('@');
  if (at <= 0) return '';
  return account.slice(at + 1).trim().toLowerCase();
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase();
}

function matchesIssuer(issuerNorm: string, titleNorm: string, domainNorm: string): boolean {
  if (issuerNorm.length < 2) return false;
  if (titleNorm && (titleNorm === issuerNorm || titleNorm.includes(issuerNorm) || issuerNorm.includes(titleNorm))) {
    return true;
  }
  if (!domainNorm) return false;
  const label = registrableLabel(domainNorm);
  if (domainNorm === issuerNorm) return true;
  if (label && (label === issuerNorm || issuerNorm.includes(label) && label.length >= 3)) return true;
  const compactIssuer = issuerNorm.replace(/[^a-z0-9]/g, '');
  const compactLabel = label.replace(/[^a-z0-9]/g, '');
  return compactIssuer.length >= 3 && compactLabel.length >= 3 && (compactIssuer === compactLabel || compactIssuer.includes(compactLabel));
}

/**
 * Rank existing Vault logins as attach targets for a scanned `otpauth://totp/`
 * URI. Excludes deleted, trashed, read-only locked, and non-login notes.
 * Never reads the body of a PIN-gated login while locked.
 *
 * Spec: docs/internal/specs/totp-qr-scanning.md (section 4.4)
 */
export function rankLoginsForTotp(
  notes: readonly LocalNote[],
  parsed: ParsedTotpUri,
  isLocked: (note: LocalNote) => boolean = () => false,
): TotpMatchResult {
  const issuerNorm = normalizeToken(parsed.issuer);
  const accountNorm = normalizeToken(parsed.account);
  const accountDomain = emailDomainOf(accountNorm);

  const suggested: TotpLoginCandidate[] = [];
  const others: TotpLoginCandidate[] = [];

  for (const n of notes) {
    if (n.type !== 'login' || n.deleted === 1 || n.trashed === 1 || n.locked === 1) continue;
    const gated = isLocked(n);
    const data = gated ? null : parseLoginBody(n.body);
    const title = gated ? '' : n.title.trim();
    const username = data?.username.trim() ?? '';
    const url = data?.url.trim() ?? '';
    const domain = url ? domainFromUrlString(url).toLowerCase() : '';
    const hasTotp = data ? Boolean(parseTotpInput(data.totp)) : false;

    let score = 0;
    if (!gated) {
      const userNorm = normalizeToken(username);
      const titleNorm = normalizeToken(title);
      if (accountNorm && userNorm && userNorm === accountNorm) {
        score += 4;
      }
      if (issuerNorm && matchesIssuer(issuerNorm, titleNorm, domain)) {
        score += 3;
      }
      if (accountDomain && domain && (domain === accountDomain || domain.endsWith(`.${accountDomain}`))) {
        score += 2;
      }
    }

    const candidate: TotpLoginCandidate = {
      id: n.id,
      title: title || domain || username,
      username,
      url,
      domain,
      hasTotp,
      pinProtected: n.pinProtected === 1,
      gated,
      score,
      updatedAt: n.updatedAt,
    };

    if (score > 0) suggested.push(candidate);
    else others.push(candidate);
  }

  suggested.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.hasTotp !== b.hasTotp) return a.hasTotp ? 1 : -1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  others.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const top = suggested[0];
  const defaultTargetId =
    top && top.score >= 4 && !top.hasTotp && !top.pinProtected && !top.gated ? top.id : null;

  return { suggested, others, defaultTargetId };
}
