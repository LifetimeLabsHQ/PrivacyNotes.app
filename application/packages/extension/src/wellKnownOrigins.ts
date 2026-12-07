/**
 * The origins a site's `/.well-known/webauthn` file lets use its passkeys
 * (W3C WebAuthn Level 3, Related Origin Requests). One parser for the passkey
 * door, which honors the file at sign-in, and for the shared-login list
 * update (`scripts/shared-logins.mjs`), which reads the same files to learn
 * which sites share one account. It has no relative import, so Node loads
 * this file as it is, with its types stripped.
 * Spec: docs/contrib/passkeys.md (section 5.4)
 */
import { getDomain, parse } from 'tldts';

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
  if (!Array.isArray(list)) return allowed;
  const labels = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    let u: URL;
    try {
      u = new URL(item);
    } catch {
      continue;
    }
    if (u.protocol !== 'https:' || u.origin !== item) continue;
    const host = u.hostname.toLowerCase();
    if (parse(host).isIp || /^\[.*\]$/.test(host)) continue;
    const domain = getDomain(host, { allowPrivateDomains: true });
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
