import { sha256Hex } from './sha256Hex';

// Keep the preexisting backup ID derivation byte-for-byte. Each additional
// purpose includes a separate namespace before its canonical inputs.
export async function derivedUuid(input: string) {
  const hex = (await sha256Hex(new TextEncoder().encode(input))).slice(0, 32).split('');
  hex[12] = '4';
  hex[16] = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  const h = hex.join('');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
}
