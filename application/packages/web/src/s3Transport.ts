/**
 * The S3 module's transport (docs/contrib/own-storage.md, 7.2 and PR 4): one
 * request to the account's folder, signed and sent by whoever implements it.
 * In the apps that is the native command (`nativeS3Transport`); in the web dev
 * build and the module's own tests, s3SignedTransport.ts. A leaf, so the
 * setting and its test round trip use it without the storage adapter.
 */
import type { StorageAnswer, StorageOp, StorageTarget } from './ownStorageNative';

export interface S3Transport {
  send(op: StorageOp, body?: Uint8Array): Promise<StorageAnswer>;
}

/** A transport's own failure (no answer from the storage), as a short code. */
export class S3TransportError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'S3TransportError';
  }
}

/** The native command of PR 4, for the storage being set up or the one in use. */
export function nativeS3Transport(account: string, which: StorageTarget): S3Transport {
  return {
    async send(op, body) {
      const native = await import('./ownStorageNative');
      try {
        return await native.storageRequest(which, account, op, body);
      } catch (err) {
        throw new S3TransportError(err instanceof native.StorageCommandError ? err.code : 'failed');
      }
    },
  };
}
