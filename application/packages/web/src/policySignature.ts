import { POLICY_PUBLIC_KEY } from './policyKey';

/**
 * A floor counts only if the file names this build's channel (signed in, so
 * channels cannot swap), carries `issued` (versionFloor.ts refuses older
 * replays) and `<file>.minisig` verifies against policyKey.ts.
 */
export type PolicyChannel = 'linux' | 'macos' | 'windows' | 'android' | 'ios' | 'play';

const POLICY_TIMEOUT_MS = 30_000;

function policyAbortSignal(): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
    ? AbortSignal.timeout(POLICY_TIMEOUT_MS)
    : undefined;
}

export type FetchedPolicy =
  | { policy: Record<string, unknown>; signed: false }
  | { policy: Record<string, unknown>; signed: true; issued: number };

/** The policy at `url`, or null when it is missing or not a JSON object.
 *  Throws when the host cannot be reached, as `fetch` does. */
export async function fetchPolicy(url: string, channel: PolicyChannel): Promise<FetchedPolicy | null> {
  const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store', signal: policyAbortSignal() });
  if (!res.ok) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  let policy: unknown;
  try {
    policy = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (typeof policy !== 'object' || policy === null || Array.isArray(policy)) return null;
  const fields = policy as Record<string, unknown>;
  const { issued } = fields;
  if (fields.channel !== channel || typeof issued !== 'number' || !Number.isSafeInteger(issued) || issued < 0) {
    return { policy: fields, signed: false };
  }
  return (await hasSignature(url, bytes)) ? { policy: fields, signed: true, issued } : { policy: fields, signed: false };
}

async function hasSignature(url: string, bytes: Uint8Array): Promise<boolean> {
  try {
    const res = await fetch(`${url}.minisig?t=${Date.now()}`, { cache: 'no-store', signal: policyAbortSignal() });
    if (!res.ok) return false;
    const signature = await res.text();
    // Loaded here, not at the top: the check and its hash stay off the boot path.
    const { verifyMinisign } = await import('@notes/shared/minisign');
    return await verifyMinisign(bytes, signature, POLICY_PUBLIC_KEY);
  } catch {
    return false;
  }
}
