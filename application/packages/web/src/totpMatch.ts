import { getDomain } from 'tldts';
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

function site(host: string): string {
  return getDomain(host, { allowPrivateDomains: true, extractHostname: false }) ?? '';
}

function emailDomainOf(account: string): string {
  const at = account.lastIndexOf('@');
  if (at <= 0) return '';
  const host = account.slice(at + 1).trim().toLowerCase();
  return site(host) ? host : '';
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase();
}

function matchesIssuer(issuerNorm: string, titleNorm: string, domainNorm: string): boolean {
  if (issuerNorm.length < 3) return false;
  if (titleNorm === issuerNorm) return true;
  const domain = site(domainNorm);
  if (!domain) return false;
  return issuerNorm === domainNorm || issuerNorm === domain || issuerNorm === domain.split('.')[0];
}

/**
 * Rank existing Vault logins as attach targets for a scanned `otpauth://totp/`
 * URI. Excludes deleted, trashed, read-only locked, and non-login notes.
 * Never reads the body of a PIN-gated login while locked.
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
    top && top.score >= 7 && (suggested[1]?.score ?? 0) < 7 &&
    !top.hasTotp && !top.pinProtected && !top.gated &&
    !notes.some((n) => n.id === top.id && n.archived === 1) ? top.id : null;

  return { suggested, others, defaultTargetId };
}
