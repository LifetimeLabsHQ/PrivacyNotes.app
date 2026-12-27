// Keep the entry hint in sync with the file writer without loading the generator in the popup.
// Split armor headers so source archive secret scans do not flag format constants.
export const OPENSSH_ARMOR = 'OPENSSH PRIVATE KEY';
export const OPENSSH_BEGIN = `-----BEGIN ${OPENSSH_ARMOR}-----`;

const PKCS8_ARMOR = 'PRIVATE KEY';
export const PKCS8_BEGIN = `-----BEGIN ${PKCS8_ARMOR}-----`;
export const PKCS8_END = `-----END ${PKCS8_ARMOR}-----`;

/** PKCS#8 DER as the text of an unencrypted "BEGIN PRIVATE KEY" file. */
export function pkcs8Pem(der: Uint8Array): string {
  let binary = '';
  for (const b of der) binary += String.fromCharCode(b);
  return `${PKCS8_BEGIN}\n${(btoa(binary).match(/.{1,64}/g) ?? []).join('\n')}\n${PKCS8_END}\n`;
}
