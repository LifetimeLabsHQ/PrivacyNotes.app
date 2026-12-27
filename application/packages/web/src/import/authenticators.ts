import { parseTotpScan } from '@notes/shared';
import i18n from '../i18n';
import { isRecord } from '../isRecord';
import { withBareLinks } from './bareLinks';
import { GoogleTransfer } from './googleAuthenticator';
import { str, stripBom } from './importHelpers';
import { ManagerItems, tagsOf } from './managerItems';
import { tokenUri } from './twoFas';
import type { ParsedImport } from './types';

// Plain exports from Proton's exporter.rs, Aegis docs/vault.md, Bitwarden
// ExportJsonData and Ente export_widget.dart. The same suffix can mask very
// different files, including a Bitwarden password vault.
type Source = 'aegis' | 'proton-authenticator' | 'bitwarden-authenticator' | 'ente-auth' | 'otpauth' | 'google-authenticator';
const msg = (key: string, count?: number): string => i18n.t(`importLog:authenticator.${key}`, { count });
const limit = 10_000;

function object(text: string) {
  try {
    const data: unknown = JSON.parse(text);
    if (isRecord(data)) return data;
  } catch {
    // JSON errors can include the setup key.
  }
  throw new Error(msg('invalid'));
}

function rows(data: unknown): unknown[] {
  if (!Array.isArray(data)) throw new Error(msg('invalid'));
  if (data.length > limit) throw new Error(msg('large'));
  return data;
}

function readLink(raw: string) {
  if (raw.length > 65536 || !/^otpauth:\/\/totp\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    const q = url.searchParams;
    const display = q.get('codeDisplay');
    q.delete('codeDisplay');
    for (const name of ['secret', 'period', 'digits', 'algorithm']) {
      if (q.getAll(name).length > 1 || q.get(name) === '') return null;
    }
    if (url.hash || q.has('counter') || !/^\d+$/.test(q.get('period') ?? '30') || !/^\d$/.test(q.get('digits') ?? '6')) return null;
    const scan = parseTotpScan(url.href);
    if (!scan.ok) return null;
    const meta = display ? object(display) : {};
    return { ...scan.value, meta };
  } catch {
    return null;
  }
}

export function authenticatorParser(source: Source) {
  return withBareLinks(async (file: File, progress?: (message: string) => void): Promise<ParsedImport> => {
    progress?.(i18n.t('importExport:status.readingFile'));
    if (file.size > 16 * 1024 * 1024) throw new Error(msg('large'));
    const text = stripBom(await file.text()).trim();
    const items = new ManagerItems();
    let skipped = 0;
    let steam = 0;
    let missingGroup = false;
    let groupReferences = 0;
    function add(raw: string, title = '', username?: string, note?: string, favorite?: boolean, tags?: string[]) {
      const link = readLink(raw);
      if (!link || link.meta.trashed === true) {
        skipped++;
        return;
      }
      const { issuer, account, meta, uri } = link;
      items.login({
        title: (source === 'proton-authenticator' && title === account ? '' : title.trim()) || issuer || account || i18n.t('notes:totpAttach.defaultTitle'),
        username: username ?? (source === 'bitwarden-authenticator' && issuer === account ? '' : account),
        password: '', url: '', totp: uri,
        notes: note ?? str(meta.note), starred: favorite ?? meta.pinned === true,
        tags: tags ?? (Array.isArray(meta.tags) ? tagsOf(meta.tags.map(str)) : []),
      });
    }

    if (source === 'ente-auth' || source === 'otpauth' || source === 'google-authenticator') {
      const lines = text.split(/\r?\n/, limit + 1);
      if (lines.length > limit) throw new Error(msg('large'));
      if (source === 'google-authenticator') {
        const batch = new GoogleTransfer();
        try {
          if (lines.length > 100) throw new RangeError();
          let result;
          for (const line of lines) {
            result = batch.add(line);
            if (!result) throw new RangeError();
          }
          if (!result?.complete) throw new RangeError();
          for (const part of result.complete) for (const token of part.tokens) add(token);
        } catch {
          throw new Error(msg('invalid'));
        }
      } else {
        if (text.startsWith('{')) throw new Error(msg('text'));
        for (const line of lines) if (line.trim()) add(line.trim());
      }
    } else {
      const data = object(text);
      if (source === 'proton-authenticator') {
        if ('salt' in data) throw new Error(msg('protected'));
        if (data.version !== 1) throw new Error(msg('invalid'));
        for (const entry of rows(data.entries)) {
          const content = isRecord(entry) && isRecord(entry.content) ? entry.content : null;
          if (content?.entry_type === 'Steam') steam++;
          else if (isRecord(entry) && content?.entry_type === 'Totp') {
            add(str(content.uri), str(content.name), undefined, str(entry.note));
          } else skipped++;
        }
      } else if (source === 'bitwarden-authenticator') {
        if (data.encrypted) throw new Error(msg('protected'));
        if ('folders' in data) throw new Error(msg('vault'));
        for (const item of rows(data.items)) {
          if (!isRecord(item) || item.type !== 1 || !isRecord(item.login)) throw new Error(msg('vault'));
          const login = item.login;
          if (login.password || login.uris || login.fido2Credentials || item.fields || item.attachments) throw new Error(msg('vault'));
          const raw = str(login.totp).trim();
          const link = /^[a-z2-7 =-]+$/i.test(raw)
            ? tokenUri(raw, { tokenType: 'TOTP', issuer: item.name, account: login.username })
            : raw;
          add(link ?? '', str(item.name), str(login.username) || undefined, str(item.notes), item.favorite === true);
        }
      } else {
        if (typeof data.db === 'string') throw new Error(msg('protected'));
        if (data.version !== 1 || !isRecord(data.db) || data.db.version !== 3) throw new Error(msg('invalid'));
        const groups = new Map<string, string>();
        for (const g of rows(data.db.groups ?? [])) if (isRecord(g) && str(g.uuid)) groups.set(str(g.uuid), str(g.name).slice(0, 256));
        for (const entry of rows(data.db.entries)) {
          if (!isRecord(entry) || entry.type !== 'totp' || !isRecord(entry.info)) {
            skipped++;
            continue;
          }
          const info = entry.info;
          if (!Number.isInteger(info.digits) || !Number.isInteger(info.period) || !str(info.algo)) {
            skipped++;
            continue;
          }
          const uri = tokenUri(str(info.secret), { tokenType: 'TOTP', algorithm: info.algo, period: info.period, digits: info.digits, issuer: entry.issuer, account: entry.name });
          const refs = rows(entry.groups ?? []);
          groupReferences += refs.length;
          if (groupReferences > 100_000) throw new Error(msg('large'));
          const names = refs.map(id => groups.get(str(id)) ?? '');
          if (names.includes('')) missingGroup = true;
          add(uri ?? '', str(entry.issuer), str(entry.name), str(entry.note), entry.favorite === true, tagsOf([...new Set(names)]));
        }
      }
    }
    if (steam) items.warnings.push(msg('steam', steam));
    if (skipped) items.warnings.push(msg('skipped', skipped));
    if (missingGroup) items.warnings.push(msg('group'));
    return items.result(source, items.warnings.join(' ') || msg('empty'), true);
  });
}
