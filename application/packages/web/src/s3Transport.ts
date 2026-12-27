/**
 * The S3 module's transport: one request to the
 * account's folder, signed and sent by the native command (`nativeS3Transport`) in the apps, or
 * by s3SignedTransport.ts in the web dev build and tests. A leaf: it loads without the storage adapter.
 */
import type { StorageAnswer, StorageOp, StorageTarget } from './ownStorageNative';

export interface S3Transport {
  send(op: StorageOp, body?: Uint8Array, beforeSend?: () => void): Promise<StorageAnswer>;
}

/** A transport's own failure (no answer from the storage), as a short code. */
export class S3TransportError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'S3TransportError';
  }
}

/** The native command of PR 4, for the storage being set up or the one in use. */
export function nativeS3Transport(account: string, which: StorageTarget, pinGeneration?: number | null): S3Transport {
  return {
    async send(op, body, beforeSend) {
      const native = await import('./ownStorageNative');
      beforeSend?.();
      try {
        if (pinGeneration != null) return await native.storageRequest(which, account, op, body, beforeSend, pinGeneration);
        if (!beforeSend) return await native.storageRequest(which, account, op, body);
        return await native.storageRequest(which, account, op, body, beforeSend);
      } catch (err) {
        beforeSend?.();
        throw new S3TransportError(err instanceof native.StorageCommandError ? err.code : 'failed');
      }
    },
  };
}
