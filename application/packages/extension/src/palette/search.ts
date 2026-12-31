/**
 * Search over the local unlocked Vault copy for Extension Ninja: logins,
 * passkeys, cards, identities, SSH keys, custom items, and bookmarks.
 * Every row contains display metadata only; hidden fields and secrets never
 * leave the background.
 */
import { isSignInProvider, parseTotpInput } from '@notes/shared';
import type { CopyEntry, LoginCopyEntry } from '@notes/shared/extension';
import { vendorHost } from '@web/customBody';
import { customPresetBadgeKey } from '@web/customPresets';
import { SIGN_IN_NAMES } from '@web/loginExtras';
import { displayHost, faviconOf, letterOf } from '../favicon';
import { permitsLoginTransport } from '../fill/choose';
import { t } from '../i18n';
import { SAME_SITE_TIER, forSite, loginMatchTier, searchEntries } from '../match';
import type { PaletteRow, PaletteRowAction } from './types';

const PALETTE_ROWS_MAX = 40;
const TEXT_MAX = 200;

export interface PaletteSearchOptions {
  pageUrl: string;
  favicons: boolean;
}

const clip = (text: string): string => text.slice(0, TEXT_MAX);

function row(
  entry: CopyEntry,
  kind: PaletteRow['kind'],
  sub: string,
  url: string,
  actions: PaletteRowAction[],
  opts: PaletteSearchOptions,
): PaletteRow {
  const name = clip(entry.name || sub || displayHost(url));
  return {
    itemId: entry.item,
    kind,
    name,
    sub: clip(sub),
    faviconUrl: opts.favicons && url ? faviconOf(url) : null,
    letter: letterOf(name, url),
    actions,
  };
}

function loginRows(l: LoginCopyEntry, opts: PaletteSearchOptions): PaletteRow[] {
  const url = l.urls[0] ?? '';
  const sameSite = loginMatchTier(l, opts.pageUrl) >= SAME_SITE_TIER && permitsLoginTransport(l, opts.pageUrl);
  const actions: PaletteRowAction[] = [];
  if (sameSite && (l.username || l.password)) actions.push('fill');
  if (l.username) actions.push('copyUsername');
  if (l.password) actions.push('copyPassword');
  const hasTotp = Boolean(l.totp && parseTotpInput(l.totp));
  if (hasTotp) actions.push('copyCode');
  actions.push('open');
  const oauth = isSignInProvider(l.signIn) ? { signIn: l.signIn, signInName: SIGN_IN_NAMES[l.signIn] } : {};
  const rows: PaletteRow[] = [
    {
      ...row(l, 'login', l.username || displayHost(url), url, actions, opts),
      ...oauth,
      ...(hasTotp ? { hasTotp: true } : {}),
      ...(l.passkeys?.length ? { hasPasskey: true } : {}),
    },
  ];
  for (const pk of l.passkeys ?? []) {
    rows.push(row(l, 'passkey', pk.userName || pk.displayName || pk.rpId, url, ['open'], opts));
  }
  return rows;
}

function rowsOf(entry: CopyEntry, opts: PaletteSearchOptions): PaletteRow[] {
  switch (entry.kind) {
    case 'login':
      return loginRows(entry, opts);
    case 'card': {
      const last = entry.number.replace(/\D/g, '').slice(-4);
      const sub = [entry.network, last.length === 4 ? `•••• ${last}` : ''].filter(Boolean).join(' ');
      return [row(entry, 'card', sub, '', ['fill', 'copyNumber', 'open'], opts)];
    }
    case 'identity': {
      const person = [entry.firstName, entry.lastName].map((s) => s.trim()).filter(Boolean).join(' ');
      return [row(entry, 'identity', person || entry.email || entry.city, '', ['fill', 'open'], opts)];
    }
    case 'ssh':
      return [row(entry, 'ssh', entry.label || entry.host || entry.keyType, '', entry.publicKey ? ['copyPublicKey', 'open'] : ['open'], opts)];
    case 'custom': {
      const sub = [t(customPresetBadgeKey(entry.preset)), entry.website ? vendorHost(entry.website) : ''].filter(Boolean).join(' · ');
      return [row(entry, 'custom', sub, entry.website ?? '', ['open'], opts)];
    }
    case 'bookmark':
      return [row(entry, 'bookmark', displayHost(entry.url), entry.url, /^https?:\/\//i.test(entry.url) ? ['openSite'] : [], opts)];
  }
}

/** Return ranked display rows for `query` (or site matches when empty), capped at `PALETTE_ROWS_MAX`. */
export function paletteResults(entries: readonly CopyEntry[], query: string, opts: PaletteSearchOptions): PaletteRow[] {
  const q = query.trim().slice(0, TEXT_MAX);
  const found = q ? searchEntries(entries, q, PALETTE_ROWS_MAX, opts.pageUrl) : forSite(entries, opts.pageUrl).slice(0, PALETTE_ROWS_MAX);
  return found.flatMap((e) => rowsOf(e, opts)).slice(0, PALETTE_ROWS_MAX);
}
