/**
 * A blob that arrived but does not open (wrong key, damaged bytes, bad auth
 * tag). Both stores throw it instead of the cipher's error, so a reader can tell
 * it from an absent blob or failed request, which can succeed later; this only
 * after a person retries. Nothing is deleted for it.
 */
export class BlobDamagedError extends Error {
  constructor(uuid: string) {
    super(`Blob ${uuid} does not open`);
    this.name = 'BlobDamagedError';
  }
}

export function isBlobDamaged(err: unknown): err is BlobDamagedError {
  return err instanceof BlobDamagedError;
}
