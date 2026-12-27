import { isPrivateHost } from '../../clipper/src/address.ts';

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const PRIVATE_ICON_SUFFIX = /\.(?:onion|i2p|private|ts\.net)$/;

/** Both the client and proxy exclude hosts whose names should stay local. */
export function faviconLookupHost(raw: string): string {
  const host = raw.trim().toLowerCase().replace(/\.$/, '');
  if (host.length > 253 || !host.split('.').every((label) => DNS_LABEL.test(label))) return '';
  try {
    return PRIVATE_ICON_SUFFIX.test(host) || isPrivateHost(new URL(`https://${host}`)) ? '' : host;
  } catch {
    return '';
  }
}
