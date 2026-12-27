import { isDemoMode } from '../demo.ts';
import { usesOfficialServer } from '../hosts.ts';

/**
 * Per-platform "latest release" manifests. Platform versions drift on purpose,
 * so each surface reads its own manifest.
 */
const VERSION_MANIFEST_URLS = {
  macOS: 'https://releases.privacynotes.app/u/darwin-aarch64/latest.json',
  Windows: 'https://releases.privacynotes.app/u/windows-x86_64/latest.json',
  Linux: 'https://releases.privacynotes.app/u/linux-x86_64/latest.json',
  LinuxArm: 'https://releases.privacynotes.app/u/linux-aarch64/latest.json',
  iOS: 'https://releases.privacynotes.app/ios/latest.json',
  Android: 'https://releases.privacynotes.app/android/latest.json',
  Play: 'https://releases.privacynotes.app/play/latest.json',
  ChromeExt: 'https://releases.privacynotes.app/ext-chrome/latest.json',
  FirefoxExt: 'https://releases.privacynotes.app/ext-firefox/latest.json',
  EdgeExt: 'https://releases.privacynotes.app/ext-edge/latest.json',
} as const;

export type VersionPlatform = keyof typeof VERSION_MANIFEST_URLS;

export const APP_VERSION_PLATFORMS: readonly VersionPlatform[] = [
  'macOS',
  'Windows',
  'Linux',
  'iOS',
  'Android',
  'Play',
];

/**
 * Fetch latest released versions for the requested platforms.
 * Only official builds outside demo mode read these manifests.
 */
export function fetchPlatformVersions(
  platforms: Iterable<string>,
  onVersion: (platform: VersionPlatform, version: string) => void,
): () => void {
  if (isDemoMode() || !usesOfficialServer()) return () => {};
  let cancelled = false;
  for (const rawPlatform of new Set(platforms)) {
    if (!Object.hasOwn(VERSION_MANIFEST_URLS, rawPlatform)) continue;
    const platform = rawPlatform as VersionPlatform;
    fetch(VERSION_MANIFEST_URLS[platform])
      .then((res) => (res.ok ? res.json() : null))
      .then((manifest: unknown) => {
        const raw = (manifest as { version?: unknown } | null)?.version;
        const version = typeof raw === 'string' ? raw.trim().replace(/^v/, '') : '';
        if (cancelled || !version) return;
        onVersion(platform, version);
      })
      .catch(() => {});
  }
  return () => {
    cancelled = true;
  };
}
