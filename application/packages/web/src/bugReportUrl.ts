import { VERSION } from './version';
import { detectPlatform } from './devices';
import { detectDeviceOs } from './deviceFingerprint';

/** Builds the GitHub "new bug report" URL with version and platform filled in
 * (the form's version field has no placeholder on purpose: a prefilled
 * example gets accepted unread). The query keys must match the field `id`s
 * in docs/public/github/ISSUE_TEMPLATE/bug_report.yml; change one, change both.
 */

const REPO = 'https://github.com/LifetimeLabsHQ/PrivacyNotes.app';

/** Verbatim from bug_report.yml's `Where?` dropdown: GitHub silently ignores a value that matches no option. */
const WHERE_OPTIONS = {
  web: 'In a browser',
  mac: 'Mac app',
  windows: 'Windows app',
  linux: 'Linux app',
  ios: 'iPhone or iPad app',
  androidDirect: 'Android app (downloaded from our site)',
  androidPlay: 'Android app (from Google Play)',
} as const;

function detectWhere(): string | null {
  const platform = detectPlatform();
  if (platform === 'web') return WHERE_OPTIONS.web;
  if (platform === 'ios') return WHERE_OPTIONS.ios;
  if (platform === 'android') {
    // VITE_ANDROID_DIST=direct is baked in at build time by the direct-APK build, the same
    // flag that drives the update toast and the keystore choice, so it is a reliable tell.
    return import.meta.env.VITE_ANDROID_DIST === 'direct'
      ? WHERE_OPTIONS.androidDirect
      : WHERE_OPTIONS.androidPlay;
  }
  // Desktop: split by OS. Anything unrecognized returns null and leaves the dropdown for the
  // reporter rather than guessing wrong.
  const os = detectDeviceOs();
  if (os === 'macOS') return WHERE_OPTIONS.mac;
  if (os === 'Windows') return WHERE_OPTIONS.windows;
  if (os === 'Linux') return WHERE_OPTIONS.linux;
  return null;
}

export function bugReportUrl(): string {
  const params = new URLSearchParams({ template: 'bug_report.yml', version: VERSION });
  const where = detectWhere();
  if (where) params.set('where', where);
  return `${REPO}/issues/new?${params.toString()}`;
}

/** One-line version and platform string for the About screen's copy button. */
export function versionCopyText(): string {
  const platform = detectPlatform();
  const os = detectDeviceOs();
  let detail: string;
  if (platform === 'web') {
    detail = os && os !== 'unknown' ? `Web, ${os}` : 'Web';
  } else if (platform === 'ios') {
    detail = os === 'iPad' ? 'iPad app' : 'iPhone app';
  } else if (platform === 'android') {
    detail = import.meta.env.VITE_ANDROID_DIST === 'direct' ? 'Android app, direct' : 'Android app, Play';
  } else if (os === 'macOS' || os === 'Windows' || os === 'Linux') {
    detail = `${os} app`;
  } else {
    detail = 'Desktop app';
  }
  return `v${VERSION} (${detail})`;
}
