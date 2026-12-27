import { encodeBase32 } from '@notes/shared';

// Google transfer v1, as documented in proton-authenticator/proto/google_authenticator.proto.
// Only the envelope and OTP messages are allowed. Never recurse through arbitrary fields.
function fields(bytes: Uint8Array, envelope: boolean) {
  let at = 0;
  const numbers = new Map<number, number>();
  const strings = new Map<number, Uint8Array>();
  const entries: Uint8Array[] = [];
  function integer(signed = false) {
    let value = 0n;
    for (let shift = 0n; shift < 64n; shift += 7n) {
      const byte = bytes[at++];
      if (byte === undefined) break;
      value |= BigInt(byte & 127) << shift;
      if (byte < 128) {
        if (signed && value < 1n << 64n) value = BigInt.asIntN(64, value);
        if (value < -2147483648n || value > 2147483647n) break;
        return Number(value);
      }
    }
    throw new RangeError();
  }
  while (at < bytes.length) {
    const key = integer();
    const field = key >>> 3;
    if (!field || field > (envelope ? 5 : 7) || numbers.has(field) || strings.has(field)) throw new RangeError();
    if (field <= (envelope ? 1 : 3)) {
      if ((key & 7) !== 2) throw new RangeError();
      const size = integer();
      if (at + size > bytes.length) throw new RangeError();
      const data = bytes.subarray(at, at + size);
      at += size;
      if (envelope) entries.push(data);
      else strings.set(field, data);
    } else {
      if ((key & 7) !== 0) throw new RangeError();
      numbers.set(field, integer(envelope && field === 5));
    }
  }
  return { numbers, strings, entries };
}

function token(bytes: Uint8Array): string {
  const { numbers, strings } = fields(bytes, false);
  const secret = strings.get(1);
  const algorithm = new Map([[1, 'SHA1'], [2, 'SHA256'], [3, 'SHA512']]).get(numbers.get(4) ?? 0);
  const digits = numbers.get(5);
  if (!secret || !algorithm || (digits !== 1 && digits !== 2) || numbers.get(6) !== 2) return '';
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  const label = utf8.decode(strings.get(2));
  const issuer = utf8.decode(strings.get(3));
  const query = new URLSearchParams({ secret: encodeBase32(secret), issuer, algorithm, digits: digits === 1 ? '6' : '8' });
  return 'otpauth://totp/' + encodeURIComponent(label) + '?' + query;
}

export class GoogleTransfer {
  private readonly parts = new Map<number, { raw: string; tokens: string[] }>();
  private batch?: number;
  private total = 0;

  add(raw: string) {
    if (raw.length > 4096 || !raw.startsWith('otpauth-migration://offline?data=')) throw new RangeError();
    const url = new URL(raw);
    if (url.hash || url.searchParams.getAll('data').length !== 1) throw new RangeError();
    const payload = url.searchParams.get('data') ?? '';
    const { numbers, entries } = fields(Uint8Array.from(atob(payload.replaceAll(' ', '+')), c => c.charCodeAt(0)), true);
    const total = numbers.get(3) ?? 1;
    const index = numbers.get(4) ?? 0;
    const batch = numbers.get(5) ?? 0;
    if ((total > 1 && !numbers.has(5)) || numbers.get(2) !== 1 || !entries.length || entries.length > 100 || total < 1 || total > 100 || index >= total) throw new RangeError();
    const previous = this.parts.get(index);
    if ((this.total && (total !== this.total || batch !== this.batch)) || (previous && previous.raw !== raw)) return null;
    if (!previous) this.parts.set(index, { raw, tokens: entries.map(token) });
    this.total = total;
    this.batch = batch;
    const count = this.parts.size;
    const complete = count === total ? Array.from({ length: total }, (_, i) => this.parts.get(i)!) : null;
    return { count, total, complete };
  }
}
