/**
 * The origins a site's `/.well-known/webauthn` file lets use its passkeys
 * (WebAuthn Level 3, Related Origin Requests). Shared by the passkey door and
 * `scripts/shared-logins.mjs`; Node loads the address helper directly.
 */
import { parse } from 'tldts';
import { isPrivateHost } from '../../clipper/src/address.ts';

export function publicDomain(host: string): string | null {
  if (!/^[a-z0-9.-]+$/i.test(host) || host.endsWith('.')) return null;
  const parsed = parse(host, { allowPrivateDomains: true });
  if (!parsed.domain || (!parsed.isIcann && !parsed.isPrivate)) return null;
  return isPrivateHost(new URL(`https://${host}`)) ? null : parsed.domain;
}

/** Max distinct registrable-domain labels honored from one file. */
const WELL_KNOWN_MAX_LABELS = 5;

/**
 * Parse a W3C WebAuthn Level 3 `/.well-known/webauthn` JSON payload into the
 * set of authorized HTTPS origins, honoring the spec's 5 distinct registrable-
 * domain labels cap (same limit as Chrome and Firefox).
 */
export function parseWellKnownOrigins(raw: unknown): Set<string> {
  const allowed = new Set<string>();
  if (!raw || typeof raw !== 'object') return allowed;
  const list = (raw as { origins?: unknown }).origins;
  if (!Array.isArray(list) || !list.every((item) => typeof item === 'string')) return allowed;
  const labels = new Set<string>();
  for (const item of list) {
    let u: URL;
    try {
      u = new URL(item);
    } catch {
      continue;
    }
    if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash) continue;
    const host = u.hostname.toLowerCase();
    const domain = publicDomain(host);
    if (!domain) continue;
    const label = domain.split('.')[0] ?? domain;
    if (!labels.has(label)) {
      if (labels.size >= WELL_KNOWN_MAX_LABELS) continue;
      labels.add(label);
    }
    allowed.add(u.origin);
  }
  return allowed;
}
