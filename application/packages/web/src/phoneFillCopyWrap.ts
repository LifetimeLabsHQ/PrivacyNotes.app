/**
 * The `app.wrap` seal and open for phoneFillCopy.ts, and its Tauri IPC call.
 * Raw `localDataKey` and `fillAppSubkey` never cross IPC: only `D_app` comes
 * back from `fill_device_derive`. Holds no state. Never imported from `pin.ts`.
 */
import { bytesToBase64, base64ToBytes } from '@notes/shared';
import type { AppWrapEnvelope } from '@notes/shared/phone-fill';
import { isDemoMode } from './demo';
import { holdsEpoch, openWithRingAt } from './keyRing';

export async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (isDemoMode()) throw new Error('demo_mode');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export function randomBytes(len: number): Uint8Array {
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  return buf;
}

export function peekAppWrapEpoch(appWrapJson: string): number | null {
  try {
    const parsed = JSON.parse(appWrapJson) as { keyEpoch?: unknown };
    return typeof parsed.keyEpoch === 'number' && Number.isInteger(parsed.keyEpoch) ? parsed.keyEpoch : null;
  } catch {
    return null;
  }
}

export async function buildAppWrapInJs(
  account: string,
  fillKey: Uint8Array,
  localDataKey: Uint8Array,
  keyEpoch: number,
  createDeviceKeyIfMissing: boolean,
): Promise<string> {
  const phoneFill = await import('@notes/shared/phone-fill');
  const hkdfSalt = randomBytes(32);
  const derived = await tauriInvoke<{ secretB64: string; peerPubB64?: string | null }>('fill_device_derive', {
    account,
    context: 'app',
    wrapSaltB64: bytesToBase64(hkdfSalt),
    createIfMissing: createDeviceKeyIfMissing,
  });
  const dApp = base64ToBytes(derived.secretB64);
  const subkey = phoneFill.deriveFillAppSubkey(localDataKey);
  try {
    const env = phoneFill.sealAppWrap(fillKey, {
      fillAppSubkey: subkey,
      deviceDApp: dApp,
      account,
      keyEpoch,
      hkdfSalt,
      ...(derived.peerPubB64 ? { peerPub: derived.peerPubB64 } : {}),
    });
    return JSON.stringify(env);
  } finally {
    dApp.fill(0);
    subkey.fill(0);
  }
}

/**
 * Unwraps the Fill Key `F` in JS via `app.wrap` and hardware `D_app`, trying
 * the key ring across phrase-change epochs via `openWithRingAt('local', ...)`.
 */
export async function unwrapPhoneFillKeyFromWrap(
  account: string,
  appWrapJson: string,
  localDataKey: Uint8Array,
): Promise<{ fillKey: Uint8Array; epoch: number }> {
  const phoneFill = await import('@notes/shared/phone-fill');
  const env = JSON.parse(appWrapJson) as AppWrapEnvelope;
  if (env.v !== 1 || env.account !== account) {
    throw new Error('app.wrap account mismatch');
  }
  if (!Number.isSafeInteger(env.keyEpoch) || env.keyEpoch < 1 || !holdsEpoch(env.keyEpoch)) {
    throw new Error('app.wrap epoch unavailable');
  }
  const derived = await tauriInvoke<{ secretB64: string; peerPubB64?: string | null }>('fill_device_derive', {
    account,
    context: 'app',
    peerPubB64: env.peerPub ?? null,
    wrapSaltB64: env.hkdfSalt,
    createIfMissing: false,
  });
  const dApp = base64ToBytes(derived.secretB64);
  try {
    const opened = openWithRingAt(
      'local',
      localDataKey,
      (ringLocalKey) => {
        const subkey = phoneFill.deriveFillAppSubkey(ringLocalKey);
        try {
          return phoneFill.openAppWrap(env, {
            account,
            fillAppSubkey: subkey,
            deviceDApp: dApp,
          });
        } finally {
          subkey.fill(0);
        }
      },
      env.keyEpoch,
    );
    return { fillKey: opened.value, epoch: opened.epoch };
  } finally {
    dApp.fill(0);
  }
}
