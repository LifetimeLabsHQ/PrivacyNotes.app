import { RELEASES_ORIGIN } from '../hosts';
import { fetchPolicy } from '../policySignature';
import { VERSION } from '../version';
import { compareSemver } from '../versionCheck';

export type DesktopPolicyChannel = 'linux' | 'macos' | 'windows';

// Survives an App Lock page reload (`window.location.reload()`) on writable
// macOS/Linux once `downloadAndInstall()` has already replaced the bundle on
// disk, so locking after staging avoids redundant re-downloads or re-installs.
const STAGED_VERSION_KEY = 'privacynotes.stagedUpdate';

/** Resolve the signed floor channel for a desktop build (never shared across OSes). */
export function desktopPolicyChannel(
  updaterTarget: string | null,
  isMac: boolean,
  isWindows: boolean,
): DesktopPolicyChannel {
  if (updaterTarget?.startsWith('darwin-') || (!updaterTarget && isMac)) return 'macos';
  if (updaterTarget?.startsWith('windows-') || (!updaterTarget && isWindows)) return 'windows';
  return 'linux';
}

export function readPersistedStagedVersion(holdForRestart: boolean): string | null {
  if (holdForRestart) return null;
  try {
    const v = sessionStorage.getItem(STAGED_VERSION_KEY);
    if (!v) return null;
    if (compareSemver(v, VERSION) <= 0) {
      sessionStorage.removeItem(STAGED_VERSION_KEY);
      return null;
    }
    return v;
  } catch {
    return null;
  }
}

export function writePersistedStagedVersion(holdForRestart: boolean, version: string | null): void {
  if (holdForRestart) return;
  try {
    if (version) sessionStorage.setItem(STAGED_VERSION_KEY, version);
    else sessionStorage.removeItem(STAGED_VERSION_KEY);
  } catch {
    /* Storage refused: best effort. */
  }
}

async function fetchManifestVersion(
  url: string,
  timeoutMs: number,
): Promise<{ status: number; version: string | null }> {
  try {
    const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
    const res = await fetch(url, { cache: 'no-store', signal });
    if (!res.ok) return { status: res.status, version: null };
    const data = (await res.json()) as { version?: unknown };
    return {
      status: res.status,
      version: typeof data?.version === 'string' ? data.version.replace(/^v/, '') : null,
    };
  } catch {
    return { status: 0, version: null };
  }
}

/**
 * Read-only manifest probe through the WebView's own network stack when Rust's
 * `check()` fails: behind PAC/WPAD scripts, per-protocol proxy strings or
 * NTLM/Kerberos proxy auth, `reqwest` cannot traverse the proxy while WebView2
 * can. Installs nothing; it feeds the Downloads badge and Download fallback.
 */
export async function probeManifestViaWebview(
  updaterTarget: string | null,
  isWindows: boolean,
  isMac: boolean,
  isArm64: boolean,
  timeoutMs: number,
): Promise<string | null> {
  const target = updaterTarget ?? (
    isWindows
      ? 'windows-x86_64'
      : isMac
        ? 'darwin-aarch64'
        : isArm64
          ? 'linux-aarch64'
          : 'linux-x86_64'
  );
  const ts = Date.now();
  if (target.startsWith('windows-')) {
    const u2 = await fetchManifestVersion(`${RELEASES_ORIGIN}/u2/${target}/latest.json?t=${ts}`, timeoutMs);
    if (u2.version) return u2.version;
    if (u2.status !== 404) return null;
  }
  const legacy = await fetchManifestVersion(`${RELEASES_ORIGIN}/u/${target}/latest.json?t=${ts}`, timeoutMs);
  return legacy.version;
}

/**
 * Fetch and verify the signed release floor for a desktop OS channel.
 */
export async function fetchDesktopMinVersion(
  channel: DesktopPolicyChannel,
): Promise<{ minVersion: string; issued: number } | undefined> {
  try {
    const fetched = await fetchPolicy(`${RELEASES_ORIGIN}/${channel}/update-policy.json`, channel);
    if (!fetched?.signed) return undefined;
    const { minVersion } = fetched.policy;
    return typeof minVersion === 'string' ? { minVersion, issued: fetched.issued } : undefined;
  } catch {
    return undefined;
  }
}

export function isSignatureOrVerifyError(err: unknown): boolean {
  return /signature|minisign|verify|signed|pubkey|version/i.test(String(err));
}

export async function copyScoopSwitchCommand(command: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(command);
  } catch (e) {
    // Denied or unavailable. The toast still named the new version, and the
    // desktop-updates FAQ entry spells the command out, so this is a lost
    // convenience rather than a dead end.
    console.warn('[updater] clipboard write failed', e);
  }
}
