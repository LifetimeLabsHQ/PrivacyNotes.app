/**
 * Fingerprint or face, where the browser offers WebAuthn with the PRF
 * extension. Chrome and Edge run the system sheet in the popup itself;
 * Firefox closes a popup when the sheet takes focus, so there it runs on the
 * extension's own page. The passkey's PRF output wraps the unlock
 * proof; unlocking unwraps it and sends it to the server like a typed PIN,
 * so the server still checks and counts, and Remove still ends it. No PRF,
 * no offer: there is no stored-key fallback.
 */
import { browser } from 'wxt/browser';
import { base64ToBytes, bytesToBase64, decryptBytesAad, encryptBytesAad } from '@notes/shared';
import { deriveProofWrapKey } from '@notes/shared/extension';
import { prfOutput, prfResultsOf } from '@web/webauthn';
import { readConnection } from './connection';
import { readPopupView, writePopupView } from './draft';
import { unlock, type UnlockResult } from './logins';

const KEY = 'biometric';
const PROOF_KEY = 'enrollProof';
const REDO_KEY = 'biometricRedo';
/** Session flag set when Firefox's floating biometric unlock window is
 *  canceled or closed without unlocking, so the next toolbar popup open lets
 *  the user enter their PIN or reach Settings instead of re-opening the
 *  biometric window in a loop. */
const AUTO_SKIP_KEY = 'biometricAutoSkip';
/** Firefox forbids `moz-extension://` as a WebAuthn RP ID (Bug 1693562),
 *  but Firefox 150+ allows a web domain covered by `host_permissions`
 *  (Bug 1956484), matched as text with no DNS lookup. It is a host name of
 *  ours that serves no page, never the apex: any page on the RP ID or under
 *  it could ask the passkey for its PRF output. An internal record keeps the
 *  host unserved, and a test ties this constant to it. Chrome and Edge keep
 *  their own extension origin. */
const FIREFOX_RP_ID = 'addon.privacynotes.app';
const FIREFOX_ORIGIN = `https://${FIREFOX_RP_ID}/*`;
/** RP IDs of earlier Firefox enrollments: the apex, from v0.923.0 until the
 *  move above. Such an enrollment is dropped, never asked. */
const RETIRED_RP_IDS = new Set(['privacynotes.app']);

interface Enrollment {
  credentialId: string;
  prfSalt: string;
  wrapped: string;
  /** Explicit RP ID used when enrolling on Firefox. */
  rpId?: string;
}

const aad = (tokenId: string) => `privacynotes-ext-proof-v1:${tokenId}`;

/** Check whether Firefox already holds the narrow WebAuthn RP permission (never prompts). */
export async function hasFirefoxRpPermission(): Promise<boolean> {
  if (!import.meta.env.FIREFOX || !browser.permissions?.contains) return true;
  try {
    return await browser.permissions.contains({ origins: [FIREFOX_ORIGIN] });
  } catch {
    return false;
  }
}

/** Request the narrow Firefox WebAuthn RP permission synchronously inside a
 *  click handler (before any `await` drops Firefox's user-input handler). */
export function requestFirefoxRpPermission(): Promise<boolean> {
  if (!import.meta.env.FIREFOX || !browser.permissions?.request) return Promise.resolve(true);
  try {
    return browser.permissions.request({ origins: [FIREFOX_ORIGIN] }).catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

async function ensureFirefoxRpPermission(): Promise<boolean> {
  if (!import.meta.env.FIREFOX || !browser.permissions) return true;
  try {
    if (await browser.permissions.contains({ origins: [FIREFOX_ORIGIN] })) return true;
    return await browser.permissions.request({ origins: [FIREFOX_ORIGIN] });
  } catch {
    return false;
  }
}

/** Whether this browser can make a passkey with a platform authenticator. */
export async function biometricPossible(): Promise<boolean> {
  try {
    return typeof PublicKeyCredential !== 'undefined' && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

/** Drop an enrollment made under a retired RP ID and leave a flag for one
 *  notice. True when the caller's copy must not be used. */
async function dropRetired(enrollment: Enrollment | undefined): Promise<boolean> {
  if (!enrollment?.rpId || !RETIRED_RP_IDS.has(enrollment.rpId)) return false;
  // Read again: another reader may have dropped it already (and raised the
  // flag), or a new set-up may have replaced it. Either way the caller's copy
  // is stale and is refused, and nothing else is touched.
  const now = (await browser.storage.local.get(KEY))[KEY] as Enrollment | undefined;
  if (now?.credentialId !== enrollment.credentialId) return true;
  await browser.storage.local.set({ [REDO_KEY]: true });
  await browser.storage.local.remove(KEY);
  return true;
}

export async function biometricReady(): Promise<boolean> {
  const enrollment = (await browser.storage.local.get(KEY))[KEY] as Enrollment | undefined;
  if (await dropRetired(enrollment)) return false;
  return !!enrollment;
}

/** Whether a retired enrollment was dropped since the last call, clearing the flag. */
export async function takeBiometricRedo(): Promise<boolean> {
  const redo = !!(await browser.storage.local.get(REDO_KEY))[REDO_KEY];
  if (redo) await browser.storage.local.remove(REDO_KEY);
  return redo;
}

/** Forget the passkey's wrapped proof: after a new PIN or passcode it wraps
 *  a proof the server no longer accepts. */
export async function forgetBiometric(): Promise<void> {
  await browser.storage.local.remove(KEY);
}

// The proof waits for the enrollment page this long, and a lock clears it.
const STASH_MS = 2 * 60 * 1000;

/** Keep the proof for the enrollment page, in session storage only. */
async function stashProofForEnrollment(proof: Uint8Array): Promise<void> {
  await browser.storage.session.set({ [PROOF_KEY]: { proof: bytesToBase64(proof), at: Date.now() } });
}

/** Clear any stashed enrollment proof (after enrollment succeeds or window closes). */
export async function clearEnrollmentProof(): Promise<void> {
  await browser.storage.session.remove(PROOF_KEY).catch(() => undefined);
}

/** Skip the next Firefox auto-prompt once so canceling the biometric window never traps the user. */
export async function markBiometricAutoSkip(): Promise<void> {
  await browser.storage.session.set({ [AUTO_SKIP_KEY]: true }).catch(() => undefined);
}

/** Clear any pending Firefox auto-prompt skip flag (e.g. after unlocking). */
export async function clearBiometricAutoSkip(): Promise<void> {
  await browser.storage.session.remove(AUTO_SKIP_KEY).catch(() => undefined);
}

/** Read and clear the one-shot Firefox auto-prompt skip flag. */
export async function consumeBiometricAutoSkip(): Promise<boolean> {
  try {
    const skip = !!(await browser.storage.session.get(AUTO_SKIP_KEY))[AUTO_SKIP_KEY];
    if (skip) await browser.storage.session.remove(AUTO_SKIP_KEY);
    return skip;
  } catch {
    return false;
  }
}

/** Run on the dedicated biometric popup window: make the passkey, wrap the stashed proof.
 *  Keeps the stashed proof across retries inside `STASH_MS` until enrollment succeeds
 *  or the window closes. */
export async function enroll(): Promise<boolean> {
  const held = (await browser.storage.session.get(PROOF_KEY))[PROOF_KEY] as { proof: string; at: number } | undefined;
  if (!held || Date.now() - held.at >= STASH_MS) {
    await clearEnrollmentProof();
    return false;
  }
  const ok = await enrollWith(base64ToBytes(held.proof));
  if (ok) {
    await clearEnrollmentProof();
    if ((await readPopupView())?.kind === 'biometric') await writePopupView({ kind: 'settings' });
  }
  return ok;
}

/** Make the passkey and wrap the proof under its PRF output. */
async function enrollWith(proof: Uint8Array): Promise<boolean> {
  const connection = await readConnection();
  if (!connection?.logins) return false;
  const rpId = import.meta.env.FIREFOX ? FIREFOX_RP_ID : undefined;
  if (rpId && !(await ensureFirefoxRpPermission())) return false;
  const prfSalt = crypto.getRandomValues(new Uint8Array(32));
  try {
    const publicKey: PublicKeyCredentialCreationOptions = {
      rp: rpId ? { name: 'PrivacyNotes', id: rpId } : { name: 'PrivacyNotes' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'PrivacyNotes', displayName: 'PrivacyNotes' },
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
    };
    (publicKey as PublicKeyCredentialCreationOptions & { hints?: string[] }).hints = ['client-device'];
    const created = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
    if (!created) return false;
    const createPrf = prfResultsOf(created);
    let prf = prfOutput(createPrf?.results?.first);
    // Some authenticators enable PRF at creation and evaluate it only on an assertion.
    if (!prf && createPrf?.enabled !== false) {
      const getPublicKey: PublicKeyCredentialRequestOptions = {
        ...(rpId ? { rpId } : {}),
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: created.rawId }],
        userVerification: 'required',
        extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
      };
      (getPublicKey as PublicKeyCredentialRequestOptions & { hints?: string[] }).hints = ['client-device'];
      const got = (await navigator.credentials.get({ publicKey: getPublicKey })) as PublicKeyCredential | null;
      prf = got ? prfOutput(prfResultsOf(got)?.results?.first) : null;
    }
    if (!prf) return false;
    const { ciphertext, nonce } = encryptBytesAad(proof, deriveProofWrapKey(prf), aad(connection.tokenId));
    const wrapped = new Uint8Array(nonce.length + ciphertext.length);
    wrapped.set(nonce);
    wrapped.set(ciphertext, nonce.length);
    const enrollment: Enrollment = {
      credentialId: bytesToBase64(new Uint8Array(created.rawId)),
      prfSalt: bytesToBase64(prfSalt),
      wrapped: bytesToBase64(wrapped),
      ...(rpId ? { rpId } : {}),
    };
    await browser.storage.local.set({ [KEY]: enrollment });
    return true;
  } catch {
    return false;
  }
}

/** Run in the popup (Chrome/Edge) or biometric popup window (Firefox): unwrap the proof, unlock on server. */
export async function unlockWithBiometricHere(): Promise<UnlockResult> {
  const connection = await readConnection();
  const enrollment = (await browser.storage.local.get(KEY))[KEY] as Enrollment | undefined;
  if (!connection || !enrollment) return { kind: 'failed' };
  if (await dropRetired(enrollment)) return { kind: 'failed' };
  if (enrollment.rpId && !(await ensureFirefoxRpPermission())) return { kind: 'failed' };
  try {
    const publicKey: PublicKeyCredentialRequestOptions = {
      ...(enrollment.rpId ? { rpId: enrollment.rpId } : {}),
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [{ type: 'public-key', id: base64ToBytes(enrollment.credentialId) as BufferSource }],
      userVerification: 'required',
      extensions: { prf: { eval: { first: base64ToBytes(enrollment.prfSalt) as BufferSource } } } as AuthenticationExtensionsClientInputs,
    };
    (publicKey as PublicKeyCredentialRequestOptions & { hints?: string[] }).hints = ['client-device'];
    const got = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
    if (!got) return { kind: 'canceled' };
    const prf = prfOutput(prfResultsOf(got)?.results?.first);
    if (!prf) return { kind: 'failed' };
    const raw = base64ToBytes(enrollment.wrapped);
    const proof = decryptBytesAad(raw.subarray(24), raw.subarray(0, 24), deriveProofWrapKey(prf), aad(connection.tokenId));
    return await unlock({ proof });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'AbortError') return { kind: 'canceled' };
    return { kind: 'failed' };
  }
}

/** Open the biometric ceremony in a small floating popup window anchored near
 *  the toolbar button instead of a browser tab (Firefox closes toolbar popups
 *  when an OS biometric sheet takes focus, Bug 2026687). */
async function openBiometricWindow(mode: 'enroll' | 'unlock'): Promise<void> {
  const width = 380;
  const height = 240;
  const url = browser.runtime.getURL(`/biometric.html#${mode}` as '/');
  const win = await browser.windows.getLastFocused().catch(() => null);
  const left = win?.left != null && win.width != null ? Math.round(win.left + win.width - width - 16) : undefined;
  const top = win?.top != null ? Math.round(win.top + 72) : undefined;
  try {
    await browser.windows.create({ url, type: 'popup', width, height, left, top, focused: true });
  } catch {
    try {
      await browser.windows.create({ url, type: 'popup', width, height, focused: true });
    } catch {
      await browser.tabs.create({ url });
    }
  }
}

/** From the popup: Chrome/Edge and standalone popup windows (`?window=1`, such
 *  as Firefox passkey prompts) run in place; a Firefox toolbar popup hands off
 *  to the compact floating biometric window so OS focus shift cannot close it. */
export async function unlockWithBiometric(): Promise<UnlockResult> {
  const isStandaloneWindow = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('window') === '1';
  if (!import.meta.env.FIREFOX || isStandaloneWindow) return unlockWithBiometricHere();
  await openBiometricWindow('unlock');
  window.close();
  return { kind: 'canceled' };
}

/** From the popup, after the PIN was set at Connect or Settings: true once the
 *  passkey holds the proof. Firefox stashes the proof and opens the compact
 *  biometric popup window, which answers there and closes itself. */
export async function startEnrollment(proof: Uint8Array): Promise<boolean> {
  if (!import.meta.env.FIREFOX) return enrollWith(proof);
  await stashProofForEnrollment(proof);
  await openBiometricWindow('enroll');
  return false;
}
