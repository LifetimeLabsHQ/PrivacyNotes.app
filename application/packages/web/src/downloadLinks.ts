import { useEffect, useState } from 'react';
import { isDemoMode } from './demo';

/**
 * Single source of truth for PrivacyNotes native app download URLs, per-platform
 * release manifests, and OS / Linux architecture detection. Shared by the
 * marketing homepage (`LandingPage.tsx`) and Settings > Downloads > Apps
 * (`DownloadsPane.tsx`) so links never drift.
 */

/** Universal .dmg (Intel + Apple Silicon). Spec: docs/internal/macos-ios-setup.md */
export const MAC_DMG_URL = 'https://releases.privacynotes.app/latest/PrivacyNotes_universal.dmg';

/** NSIS Windows installer (x86_64). Spec: docs/internal/windows-release.md */
export const WINDOWS_SETUP_URL = 'https://releases.privacynotes.app/latest/PrivacyNotes_x64-setup.exe';

/** Direct Android APK (sideload channel). Spec: docs/internal/android-setup.md */
export const ANDROID_APK_URL = 'https://releases.privacynotes.app/latest/PrivacyNotes.apk';

/** All-platform release archive on the public GitHub repo, signed builds. */
export const GITHUB_RELEASES_URL = 'https://github.com/LifetimeLabsHQ/PrivacyNotes.app/releases';

/** Zapstore listing and homepage. Spec: docs/internal/android-setup.md */
export const ZAPSTORE_LISTING_URL = 'https://zapstore.dev/apps/app.privacynotes';
export const ZAPSTORE_SITE_URL = 'https://zapstore.dev';

/** Obtainium repo root, homepage, and one-tap deep link. Spec: docs/internal/packaging/obtainium/README.md */
export const OBTAINIUM_SOURCE_URL = 'https://github.com/LifetimeLabsHQ/PrivacyNotes.app';
export const OBTAINIUM_SITE_URL = 'https://obtainium.imranr.dev/';
export const OBTAINIUM_ADD_URL = `https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/${encodeURIComponent(
  JSON.stringify({ id: 'app.privacynotes', url: OBTAINIUM_SOURCE_URL, author: 'LifetimeLabsDev', name: 'PrivacyNotes' }),
)}`;

export const HOMEBREW_CMD = 'brew install privacynotes';
export const WINGET_CMD = 'winget install LifetimeLabs.PrivacyNotes';

/** Linux x86_64 and ARM64 builds. Spec: docs/internal/linux-release.md */
const LINUX_APPIMAGE_URL = 'https://releases.privacynotes.app/latest/PrivacyNotes_x86_64.AppImage';
const LINUX_DEB_URL = 'https://releases.privacynotes.app/latest/PrivacyNotes_amd64.deb';
const LINUX_APPIMAGE_ARM64_URL = 'https://releases.privacynotes.app/latest/PrivacyNotes_aarch64.AppImage';
const LINUX_DEB_ARM64_URL = 'https://releases.privacynotes.app/latest/PrivacyNotes_arm64.deb';

export type LinuxArch = 'x86_64' | 'aarch64';

export const LINUX_BUILDS: Record<LinuxArch, { appimage: string; deb: string; debFile: string; label: string; desc: string }> = {
  x86_64: {
    appimage: LINUX_APPIMAGE_URL,
    deb: LINUX_DEB_URL,
    debFile: 'PrivacyNotes_amd64.deb',
    label: 'downloads.linuxArchX86',
    desc: 'downloads.linuxArchX86Desc',
  },
  aarch64: {
    appimage: LINUX_APPIMAGE_ARM64_URL,
    deb: LINUX_DEB_ARM64_URL,
    debFile: 'PrivacyNotes_arm64.deb',
    label: 'downloads.linuxArchArm',
    desc: 'downloads.linuxArchArmDesc',
  },
};

/**
 * Per-platform "latest release" manifests. Platform versions drift on purpose,
 * so each tile reads its own manifest. Spec: docs/internal/macos-ios-setup.md,
 * docs/internal/linux-release.md, docs/internal/windows-release.md
 */
const VERSION_MANIFEST_URLS = {
  macOS: 'https://releases.privacynotes.app/u/darwin-aarch64/latest.json',
  Windows: 'https://releases.privacynotes.app/u/windows-x86_64/latest.json',
  Linux: 'https://releases.privacynotes.app/u/linux-x86_64/latest.json',
  iOS: 'https://releases.privacynotes.app/ios/latest.json',
  Android: 'https://releases.privacynotes.app/android/latest.json',
  Play: 'https://releases.privacynotes.app/play/latest.json',
} as const;

type VersionPlatform = keyof typeof VERSION_MANIFEST_URLS;
export type DownloadOs = 'macOS' | 'Windows' | 'Linux' | 'iOS' | 'Android';

/** Best-effort detection of the current OS so Settings > Downloads highlights it. */
export function detectCurrentOs(): DownloadOs | null {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iOS';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macOS';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Linux|X11/i.test(ua)) return 'Linux';
  return null;
}

/** Latest released version per platform, filled in as each manifest loads.
 *  Makes zero network requests in demo mode or when `enabled` is false. */
export function usePlatformVersions(enabled: boolean): Partial<Record<VersionPlatform, string>> {
  const [versions, setVersions] = useState<Partial<Record<VersionPlatform, string>>>({});
  useEffect(() => {
    if (!enabled || isDemoMode()) return;
    let cancelled = false;
    for (const [platform, url] of Object.entries(VERSION_MANIFEST_URLS) as [VersionPlatform, string][]) {
      fetch(url)
        .then((res) => (res.ok ? res.json() : null))
        .then((manifest: unknown) => {
          const version = (manifest as { version?: unknown } | null)?.version;
          if (cancelled || typeof version !== 'string') return;
          setVersions((prev) => ({ ...prev, [platform]: version.replace(/^v/, '') }));
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return versions;
}

/** Which Linux CPU architecture this machine runs, or null when unknown / not Linux. */
export function useLinuxArch(): LinuxArch | null {
  const [arch, setArch] = useState<LinuxArch | null>(null);
  useEffect(() => {
    const uaData = (navigator as unknown as {
      userAgentData?: {
        platform?: string;
        getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string; bitness?: string }>;
      };
    }).userAgentData;
    if (uaData) {
      if (uaData.platform !== 'Linux' || !uaData.getHighEntropyValues) return;
      uaData.getHighEntropyValues(['architecture', 'bitness']).then(
        (hints) => {
          if (hints.bitness !== '64') return;
          if (hints.architecture === 'arm') setArch('aarch64');
          else if (hints.architecture === 'x86') setArch('x86_64');
        },
        () => {},
      );
      return;
    }
    const ua = navigator.userAgent;
    if (!/Linux|X11/.test(ua) || /Android/.test(ua)) return;
    if (/aarch64|arm64/.test(ua)) setArch('aarch64');
    else if (/x86_64|amd64/.test(ua)) setArch('x86_64');
  }, []);
  return arch;
}
