/** SHA-256 of the bytes as lowercase hex, through WebCrypto: the one helper
 *  for a content hash, which lives in packages/shared/src/digest.ts so the
 *  files Worker and the S3 signer share it (own-storage.md, 7.4). The app's
 *  modules import it from here as before. */
export { sha256Hex } from '@notes/shared';
