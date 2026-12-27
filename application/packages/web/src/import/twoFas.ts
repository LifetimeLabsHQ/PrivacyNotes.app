import { parseTotpScan } from '@notes/shared';
import i18n from '../i18n';
import { isRecord } from '../isRecord';
import { withBareLinks } from './bareLinks';
import { num, str, stripBom } from './importHelpers';
import { ManagerItems, tagsOf } from './managerItems';
import { isoFromStamp } from './passwordCsv';
import type { ParsedImport } from './types';

// 2FAS Auth .2fas (iOS ExchangeData2.swift, Android BackupService.kt).
// The QR link can be redacted. Only the separate secret and OTP settings
// describe the token reliably.
const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:twoFas.${key}`, options);
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_ENTRIES = 10_000;

export function tokenUri(secret: string, otp: Record<string, unknown>): string | null {
  if (otp.tokenType !== 'TOTP' || !secret || secret.length > 1024) return null;
  const digits = otp.digits ?? 6;
  const period = otp.period ?? 30;
  const algorithm = str(otp.algorithm ?? 'SHA1').toUpperCase();
  // The scanner reads URI strings with parseInt. A fractional or malformed
  // JSON value must never silently become another token's settings.
  if (!Number.isSafeInteger(digits) || !Number.isSafeInteger(period) || !algorithm) return null;
  const query = new URLSearchParams({ secret, digits: String(digits), period: String(period), algorithm });
  const issuer = str(otp.issuer).trim();
  if (issuer) query.set('issuer', issuer);
  const account = str(otp.account).trim();
  try {
    const scan = parseTotpScan(`otpauth://totp/:${encodeURIComponent(account)}?${query}`);
    return scan.ok ? scan.value.uri : null;
  } catch {
    // An unpaired surrogate in a JSON label cannot be URI encoded.
    return null;
  }
}

export const parseTwoFas = withBareLinks(async (file: File, onProgress?: (message: string) => void): Promise<ParsedImport> => {
  onProgress?.(i18n.t('importExport:status.readingFile'));
  if (file.size > MAX_BYTES) throw new Error(msg('tooLarge'));
  let data: unknown;
  try {
    data = JSON.parse(stripBom(await file.text()));
  } catch {
    // JSON errors can quote the key in the import window.
    throw new Error(msg('invalid'));
  }
  if (!isRecord(data)) throw new Error(msg('invalid'));
  if (data.servicesEncrypted || data.reference) throw new Error(msg('encrypted'));
  if (data.schemaVersion !== 4 || !Array.isArray(data.services)) throw new Error(msg('invalid'));
  const groups = Array.isArray(data.groups) ? data.groups : [];
  if (groups.length > MAX_ENTRIES || data.services.length > MAX_ENTRIES) throw new Error(msg('tooLarge'));
  const groupTags = new Map<string, string[]>();
  for (const group of groups) {
    if (isRecord(group) && str(group.id)) groupTags.set(str(group.id), tagsOf([str(group.name)]));
  }

  const items = new ManagerItems();
  let skipped = 0;
  let hasLayout = false;
  let missingGroup = false;
  for (const service of data.services) {
    const otp = isRecord(service) && isRecord(service.otp) ? service.otp : null;
    const totp = otp && tokenUri(str(service.secret), otp);
    if (!totp) {
      skipped++;
      continue;
    }
    const groupId = str(service.groupId);
    const tags = groupTags.get(groupId) ?? [];
    if (groupId && !tags.length) missingGroup = true;
    if (service.icon || service.badge || service.order) hasLayout = true;
    items.login({
      title: str(service.name).trim() || str(otp.issuer),
      username: str(otp.account),
      password: '',
      url: '',
      totp,
      tags,
      changed: isoFromStamp(String(num(service.updatedAt) ?? '')),
    });
  }
  if (skipped) items.warnings.push(msg('skipped', { count: skipped }));
  if (missingGroup) items.warnings.push(msg('missingGroup'));
  if (hasLayout) items.warnings.push(msg('layout'));
  return items.result('2fas', skipped ? msg('skipped', { count: skipped }) : msg('empty'), true);
});
