/**
 * iOS QuickType identities for phoneFillCopy.ts: site domains and usernames
 * only, never passwords or secrets. Pure.
 */
import { isAppBoundLogin, type LoginCopyEntry } from '@notes/shared/extension';
import { COLON_SCHEME_RE } from './favicon';

export interface QuickTypeIdentity {
  kind: 'password' | 'passkey' | 'totp';
  item: string;
  host: string;
  username: string;
  rpId?: string;
  userHandle?: string;
  credentialId?: string;
}

export function extractMatchableHost(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\t]/.test(trimmed)) return null;
  if (/^androidapp:\/\//i.test(trimmed) || /^android:apk-key-hash:/i.test(trimmed)) return null;
  if (COLON_SCHEME_RE.test(trimmed)) return null;
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(withScheme);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    const host = u.hostname.toLowerCase().replace(/\.+$/, '');
    if (u.protocol === 'http:' && host !== 'localhost' && host !== '127.0.0.1') return null;
    return host || null;
  } catch {
    return null;
  }
}

/** Builds iOS QuickType identities (site domains + usernames only; never passwords/secrets). */
export function buildQuickTypeIdentities(
  items: readonly LoginCopyEntry[],
  _isPro = true,
): QuickTypeIdentity[] {
  const out: QuickTypeIdentity[] = [];
  for (const entry of items) {
    if (entry.spaceId?.startsWith('shared:')) continue;
    const seenHosts = new Set<string>();
    for (const rawUrl of entry.urls) {
      const host = extractMatchableHost(rawUrl);
      if (!host || seenHosts.has(host)) continue;
      seenHosts.add(host);
      if (entry.password.length > 0) {
        out.push({
          kind: 'password',
          item: entry.item,
          host,
          username: entry.username,
        });
      }
      // Built-in 2FA codes are free on every tier.
      if (entry.totp.trim()) {
        out.push({
          kind: 'totp',
          item: entry.item,
          host,
          username: entry.username,
        });
      }
    }
    // A passkey an Android app made is that app's alone: iOS gets no identity for it.
    if (entry.passkeys?.length && !isAppBoundLogin(entry.urls)) {
      for (const pk of entry.passkeys) {
        out.push({
          kind: 'passkey',
          item: entry.item,
          host: pk.rpId,
          username: pk.userName || entry.username,
          rpId: pk.rpId,
          userHandle: pk.userHandle,
          credentialId: pk.credentialId,
        });
      }
    }
  }
  return out;
}
