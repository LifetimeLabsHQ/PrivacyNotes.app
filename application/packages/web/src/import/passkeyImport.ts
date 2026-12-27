import { base64urlToBytesStrict, bytesToBase64url, parseSitePasskey, SITE_PASSKEY_PRF_SECRET_BYTES, type SitePasskey } from '@notes/shared';

/**
 * The passkeys of one import file, read the same way for every source: P-256 or
 * left out, the key brought into the Vault's one PKCS#8 spelling first, so a key
 * without its public point comes in and one with a foreign point does not.
 */

/** The key checks, in their own chunk: they bring the curve code with them. */
export type PasskeyKeys = typeof import('@notes/shared/passkey-import');

export const loadPasskeyKeys = (): Promise<PasskeyKeys> => import('@notes/shared/passkey-import');

/** Standard or url-safe base64, padded or not, as unpadded base64url. */
export const asBase64url = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z0-9+/_-]+=*$/.test(v) ? v.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : null);

// 150 bytes of DER, the longest P-256 PKCS#8 spelling, are 200 characters.
const KEY_MAX_CHARS = 200;

/** The most passkeys one import checks. Each check is a P-256 point
 *  multiplication on the main thread, so a crafted file holding tens of
 *  thousands cannot stall the app for long; the rest are counted and named. */
export const MAX_PASSKEYS_PER_IMPORT = 10_000;

/** A COSE EC2 key's raw parts (RFC 9053, section 7.1.1): the scalar and,
 *  when the key carries them, its coordinates. */
export interface CoseKeyParts {
  d: Uint8Array;
  x: Uint8Array | null;
  y: Uint8Array | null;
}

const isCoseKey = (v: unknown): v is CoseKeyParts => typeof v === 'object' && v !== null && (v as CoseKeyParts).d instanceof Uint8Array;

/** One passkey as an importer read it; `add` checks every value. */
export interface PasskeyParts {
  /** Unpadded base64url, or null when the file's id did not decode. */
  credentialId: string | null;
  rpId: unknown;
  /** Base64 text in any spelling. */
  userHandle: unknown;
  userName: unknown;
  displayName: unknown;
  /** The private key: PKCS#8 bytes, base64 text of them in any spelling, or a COSE key's parts. */
  key: unknown;
  /** Every signature counter the file gives for it. One other than absent or
   *  0 leaves the passkey out: this app signs with the counter at zero, and the
   *  site would take the lower number for a clone. */
  counters?: readonly unknown[];
  /** Base64 text of the PRF secret; anything that is not 32 bytes is replaced. */
  prfSecret: unknown;
  /** ISO text or epoch milliseconds; anything else reads as now. */
  created: unknown;
}

function isoOrNow(v: unknown): string {
  const at = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN;
  return at > 0 && at < 253_402_300_800_000 ? new Date(at).toISOString() : new Date().toISOString();
}

export class FilePasskeys {
  private readonly seen = new Set<string>();
  /** Passkeys that came in. */
  kept = 0;
  /** Entries the Vault cannot hold: another curve, a key that does not check, a value out of range. */
  skipped = 0;
  /** Entries whose credential id an earlier entry of the file already brought in. */
  duplicates = 0;
  /** Entries past the cap, left out unchecked. */
  overLimit = 0;
  private checked = 0;

  /** `limit` is [MAX_PASSKEYS_PER_IMPORT]; the tests pass a small one. */
  constructor(private readonly keys: PasskeyKeys, private readonly limit = MAX_PASSKEYS_PER_IMPORT) {}

  /**
   * The site passkey of these parts, or null when it is left out. `from` may be
   * a reader that runs only under the cap, so an entry past it costs no decoding;
   * a reader that returns null counts as skipped.
   */
  add(from: PasskeyParts | (() => PasskeyParts | null)): SitePasskey | null {
    if (this.checked >= this.limit) {
      this.overLimit++;
      return null;
    }
    this.checked++;
    const parts = typeof from === 'function' ? from() : from;
    const passkey = parts && this.passkeyOf(parts);
    if (!passkey) {
      this.skipped++;
      return null;
    }
    if (this.seen.has(passkey.credentialId)) {
      this.duplicates++;
      return null;
    }
    this.seen.add(passkey.credentialId);
    this.kept++;
    return passkey;
  }

  /** The PKCS#8 the Vault stores, from any spelling `PasskeyParts.key` names. */
  private keyOf(key: unknown): Uint8Array | null {
    if (isCoseKey(key)) return this.keys.canonicalP256Pkcs8FromCose(key.d, key.x ?? undefined, key.y ?? undefined);
    const der = key instanceof Uint8Array ? key : base64urlToBytesStrict(asBase64url(key), KEY_MAX_CHARS);
    return der ? this.keys.canonicalizeP256Pkcs8(der) : null;
  }

  /**
   * A file without a 32-byte PRF secret gets a new one, so a site that uses
   * the PRF extension sees other outputs.
   */
  private passkeyOf(parts: PasskeyParts): SitePasskey | null {
    if (parts.counters?.some((c) => c !== undefined && c !== null && c !== 0)) return null;
    const canonical = this.keyOf(parts.key);
    if (!canonical) return null;
    // A secret of another length is replaced too, so the passkey is kept.
    const given = asBase64url(parts.prfSecret);
    const prfSecret = given && base64urlToBytesStrict(given, 43)?.length === SITE_PASSKEY_PRF_SECRET_BYTES
      ? given
      : bytesToBase64url(crypto.getRandomValues(new Uint8Array(SITE_PASSKEY_PRF_SECRET_BYTES)));
    return parseSitePasskey({
      v: 1,
      credentialId: parts.credentialId,
      rpId: typeof parts.rpId === 'string' ? parts.rpId.toLowerCase() : null,
      userHandle: asBase64url(parts.userHandle),
      userName: typeof parts.userName === 'string' ? parts.userName : '',
      displayName: typeof parts.displayName === 'string' ? parts.displayName : '',
      key: bytesToBase64url(canonical),
      prfSecret,
      created: isoOrNow(parts.created),
    });
  }
}

/**
 * A login's `fido2Credentials` as site passkeys: ours and Bitwarden's, P-256
 * only; any other entry is left out. A credential id is a GUID (16 bytes) or
 * `b64.` and base64url, as Bitwarden writes it.
 */
export function sitePasskeysOf(list: unknown, file: FilePasskeys): SitePasskey[] {
  if (!Array.isArray(list)) return [];
  const out: SitePasskey[] = [];
  for (const raw of list) {
    const c = raw as Record<string, unknown> | null;
    if (!c || typeof c !== 'object' || c.keyType !== 'public-key' || c.keyAlgorithm !== 'ECDSA' || c.keyCurve !== 'P-256') {
      file.skipped++;
      continue;
    }
    const credentialId = typeof c.credentialId !== 'string' ? null
      : c.credentialId.startsWith('b64.') ? asBase64url(c.credentialId.slice(4))
        : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c.credentialId)
          ? bytesToBase64url(Uint8Array.from(c.credentialId.replace(/-/g, '').match(/../g)!, (h) => parseInt(h, 16)))
          : null;
    const passkey = file.add({
      credentialId,
      rpId: c.rpId,
      userHandle: c.userHandle,
      userName: c.userName,
      displayName: c.userDisplayName,
      key: c.keyValue,
      prfSecret: c.prfSecret,
      created: c.creationDate,
    });
    if (passkey) out.push(passkey);
  }
  return out;
}

/**
 * The RP IDs of these passkeys that are neither the host of one of the
 * login's web addresses nor a parent of it. A login with no web address
 * (none, or only an `androidapp://` one) names no site to compare with.
 */
export function otherSites(passkeys: SitePasskey[], uris: string[]): string[] {
  const hosts = uris.flatMap((u) => {
    try {
      const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`);
      return url.protocol === 'https:' || url.protocol === 'http:' ? [url.hostname] : [];
    } catch {
      return [];
    }
  });
  if (hosts.length === 0) return [];
  return [...new Set(passkeys.map((p) => p.rpId))].filter((rp) => !hosts.some((h) => h === rp || h.endsWith(`.${rp}`)));
}

/**
 * True for a login that held passkeys, kept none of them and holds nothing
 * else: an item of it would be an empty row, so the importer leaves it out
 * and its passkeys count as left out. `fields` counts its custom fields and
 * any files attached to it.
 */
export function isEmptyPasskeyShell(
  login: { username: string; password: string; totp: string; notes: string },
  offered: number,
  kept: number,
  fields: number,
): boolean {
  return offered > 0 && kept === 0 && fields === 0 && !login.username && !login.password && !login.totp && !login.notes.trim();
}
