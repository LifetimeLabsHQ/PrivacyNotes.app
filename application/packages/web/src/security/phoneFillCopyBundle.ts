import type { CardCopyEntry, CopyEntry, IdentityCopyEntry, LoginCopyEntry } from '@notes/shared/extension';
import type { PhoneFillAliasConfig, PhoneFillCopyPayload } from '@notes/shared/phone-fill';
import { bytesToBase64 } from '@notes/shared';

export interface FillCopyBundle {
  spaces?: PhoneFillCopyPayload['spaces'];
  items: LoginCopyEntry[];
  cards: CardCopyEntry[];
  identities: IdentityCopyEntry[];
  aliasConfig?: PhoneFillAliasConfig;
}

export async function computeFillSnapshotHash(
  bundle: FillCopyBundle,
  isPro: boolean,
  quickTypeEnabled: boolean,
  inboxPublicB64: string,
  systemEnabled: boolean,
): Promise<string> {
  const payload = JSON.stringify({
    spaces: bundle.spaces,
    items: bundle.items,
    cards: bundle.cards,
    identities: bundle.identities,
    aliasConfig: bundle.aliasConfig ?? null,
    isPro,
    quickTypeEnabled,
    inboxPublicB64,
    systemEnabled,
  });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return bytesToBase64(new Uint8Array(digest));
}

export async function collectPhoneAliasConfig(): Promise<PhoneFillAliasConfig | undefined> {
  try {
    const { loadLocalSettings } = await import('../userSettings');
    const pg = loadLocalSettings().pwGen;
    const email = pg.aliasEmail.trim().slice(0, 254);
    const domain = pg.aliasDomain.trim().slice(0, 254);
    if (!email && !domain) return undefined;
    return {
      style: pg.aliasStyle === 'catchall' ? 'catchall' : 'plus',
      email,
      domain,
      useSite: pg.aliasUseSite !== false,
      random: Boolean(pg.aliasRandom),
    };
  } catch {
    return undefined;
  }
}

export function extractFillCardsAndIdentities(entries: readonly CopyEntry[]): {
  cards: CardCopyEntry[];
  identities: IdentityCopyEntry[];
} {
  const cards: CardCopyEntry[] = [];
  const identities: IdentityCopyEntry[] = [];
  for (const e of entries) {
    if (e.kind === 'card') cards.push(e);
    else if (e.kind === 'identity') identities.push(e);
  }
  return { cards, identities };
}

export function sealPhoneFillBundle(
  sealFillCopy: (p: PhoneFillCopyPayload, k: Uint8Array, a: string, kind?: 'copy' | 'pending') => Uint8Array,
  account: string,
  updatedAt: number,
  bundle: FillCopyBundle,
  fillKey: Uint8Array,
): Uint8Array {
  const full: PhoneFillCopyPayload = {
    v: 1,
    account,
    updatedAt,
    spaces: bundle.spaces,
    items: bundle.items,
    ...(bundle.cards.length ? { cards: bundle.cards } : {}),
    ...(bundle.identities.length ? { identities: bundle.identities } : {}),
    ...(bundle.aliasConfig ? { aliasConfig: bundle.aliasConfig } : {}),
  };
  try {
    return sealFillCopy(full, fillKey, account, 'copy');
  } catch {
    // Huge vaults fall back to logins only so the 8 MiB / 5,000-item cap never blocks login sync.
    const slim: PhoneFillCopyPayload = {
      v: 1,
      account,
      updatedAt,
      spaces: bundle.spaces,
      items: bundle.items,
      ...(bundle.aliasConfig ? { aliasConfig: bundle.aliasConfig } : {}),
    };
    return sealFillCopy(slim, fillKey, account, 'copy');
  }
}
