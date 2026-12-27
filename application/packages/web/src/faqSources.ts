/**
 * Source documents a help answer links to: file name plus exact heading, both
 * quoted from the document, so nothing is translated. A `heading` must match
 * character for character (`pnpm check:docs`). Import-free: `help-page.ts` runs it in Node.
 */

/** Repository root. Every document below is published from it. */
const REPO_URL = 'https://github.com/LifetimeLabsHQ/PrivacyNotes.app';

/** The published files a source row may point at, keyed to their paths. */
export const SOURCE_FILES = {
  security: 'SECURITY.md',
  threatModel: 'THREAT_MODEL.md',
  verify: 'VERIFY.md',
  crypto: 'crypto/crypto.ts',
} as const;

type SourceDoc = keyof typeof SOURCE_FILES;

/** One row: a file, and the heading inside it that answers this question. */
export type FaqSource = {
  doc: SourceDoc;
  /** Exact heading text, minus the leading hashes. Omit to link the file. */
  heading?: string;
};

/**
 * GitHub's heading anchor: lower case, punctuation dropped, every space a
 * hyphen. Runs of spaces are NOT collapsed, as on GitHub: "Lock / PIN-protect
 * notes" becomes `lock--pin-protect-notes`. `check:docs` re-derives every anchor.
 */
function headingAnchor(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\w\- ]+/g, '')
    .replace(/ /g, '-');
}

/** The URL one row links to. */
export function sourceUrl(src: FaqSource): string {
  const file = `${REPO_URL}/blob/main/${SOURCE_FILES[src.doc]}`;
  return src.heading ? `${file}#${headingAnchor(src.heading)}` : file;
}

/**
 * Entry id to source rows. Two rows is the ceiling: a third competes
 * with the answer above it, and an answer that genuinely needs three
 * documents is usually two answers.
 */
export const FAQ_SOURCES: Readonly<Record<string, readonly FaqSource[]>> = {
  // Security & privacy
  'what-can-you-see': [
    { doc: 'security', heading: 'What the server sees' },
    { doc: 'verify', heading: 'Tier 1: one minute, no tools' },
  ],
  'us-company': [
    { doc: 'security', heading: 'What the server sees' },
    { doc: 'verify', heading: 'Tier 1: one minute, no tools' },
  ],
  'app-privacy-label': [{ doc: 'security', heading: 'What we measure' }],
  'phrase-vs-password': [{ doc: 'threatModel', heading: 'Key derivation' }],
  // The download path of a subscribed calendar, and its residual.
  'calendar-subscribe': [{ doc: 'threatModel', heading: 'System overview' }],
  'threat-model-levels': [
    { doc: 'threatModel', heading: 'OAuth users' },
    { doc: 'security', heading: 'OAuth and custodial mode' },
  ],
  'stored-phrase': [
    { doc: 'security', heading: 'OAuth and custodial mode' },
    { doc: 'threatModel', heading: 'Custodial (keep it simple)' },
  ],
  'twelve-word-phrase': [{ doc: 'threatModel', heading: 'Key derivation' }],
  'guess-phrase': [
    { doc: 'threatModel', heading: 'Key derivation' },
    { doc: 'threatModel', heading: 'Out-of-scope threats' },
  ],
  'enable-2fa': [{ doc: 'threatModel', heading: 'Two-factor sign-in' }],
  'bip39-wordlist': [{ doc: 'crypto' }],
  'post-quantum': [
    { doc: 'threatModel', heading: 'Cryptographic design' },
    { doc: 'threatModel', heading: 'Out-of-scope threats' },
  ],
  'no-ai': [
    { doc: 'threatModel', heading: 'Plugins' },
    { doc: 'verify', heading: 'Tier 1: one minute, no tools' },
  ],
  'burn-notes': [{ doc: 'threatModel', heading: 'Burn notes (one-time shares)' }],
  'share-with-someone': [{ doc: 'threatModel', heading: 'Burn notes (one-time shares)' }],
  'app-lock': [
    { doc: 'threatModel', heading: 'PIN protection' },
    { doc: 'threatModel', heading: 'Local phrase-at-rest: biometric and PIN wrapping' },
  ],
  'locked-vs-protected': [{ doc: 'threatModel', heading: 'Lock / PIN-protect notes' }],
  'protect-section': [{ doc: 'threatModel', heading: 'PIN protection' }],
  'duress-pin': [{ doc: 'threatModel', heading: 'PIN protection' }],
  'lock-reload': [{ doc: 'threatModel', heading: 'Local storage at rest' }],
  'biometric-unlock': [
    { doc: 'threatModel', heading: 'Local phrase-at-rest: biometric and PIN wrapping' },
  ],
  'passkey-unlock': [
    { doc: 'threatModel', heading: 'Local phrase-at-rest: biometric and PIN wrapping' },
  ],
  // Held entry. Points at the heading the new "Passkey sign-in" section follows,
  // because check:docs fails on a heading that does not exist yet; it moves to
  // "Passkey sign-in" in the change that turns the switch on (passkeys.md, 9).
  'passkey-sign-in': [{ doc: 'threatModel', heading: 'Passkey sign-in' }],
  // The extension paragraph of the overview: what the copy holds.
  'vault-passkeys': [{ doc: 'threatModel', heading: 'System overview' }],
  'open-source': [{ doc: 'verify' }, { doc: 'crypto' }],
  'report-vulnerability': [{ doc: 'security', heading: 'Reporting a vulnerability' }],
  'browser-extension-security': [{ doc: 'threatModel', heading: 'Browser extension' }],
  'extension-warnings': [{ doc: 'threatModel', heading: 'Browser extension' }],
  'cli-security': [{ doc: 'threatModel', heading: 'Command line and quick notes' }],

  // Account & recovery
  'oauth-recovery': [{ doc: 'threatModel', heading: 'OAuth users' }],
  'lost-device': [{ doc: 'threatModel', heading: 'Devices and fingerprint hashes' }],
  'forgot-pin': [{ doc: 'threatModel', heading: 'PIN protection' }],
  'pin-lockout': [{ doc: 'threatModel', heading: 'PIN protection' }],
  'phrase-compromised': [{ doc: 'threatModel', heading: 'Phrase change' }],

  // Getting started
  'signup-options': [{ doc: 'threatModel', heading: 'OAuth users' }],

  // Writing
  'ocr': [{ doc: 'threatModel', heading: 'Plugins' }],
  'voice-notes': [{ doc: 'threatModel', heading: 'Plugins' }],
  'remove-noise': [{ doc: 'threatModel', heading: 'Plugins' }],

  // Vault & bookmarks
  'phone-autofill': [{ doc: 'threatModel', heading: 'Phone autofill' }],

  // Sync & devices
  'add-second-device': [{ doc: 'threatModel', heading: 'QR sign-in and phrase handoff' }],
  'what-syncs': [{ doc: 'security', heading: 'What the server sees' }],
  'local-only': [{ doc: 'threatModel', heading: 'Local storage at rest' }],
  'sync-conflicts': [{ doc: 'threatModel', heading: 'Sync, conflicts, and deletion' }],
  'remove-device': [{ doc: 'threatModel', heading: 'Devices and fingerprint hashes' }],
  'over-quota': [{ doc: 'security', heading: 'Quotas' }],
  'attachment-limits': [{ doc: 'threatModel', heading: 'Encrypted attachments' }],
  'own-storage': [{ doc: 'threatModel', heading: 'Own storage' }],
  'own-storage-what-moves': [{ doc: 'threatModel', heading: 'Own storage' }],

  // Your data
  'data-location': [
    { doc: 'security', heading: 'What the server sees' },
    { doc: 'threatModel', heading: 'Local storage at rest' },
  ],
  'data-on-disk': [
    { doc: 'threatModel', heading: 'Local storage at rest' },
    { doc: 'verify', heading: 'What step 6 showed you, and what it does not buy' },
  ],
  'clear-browser-data': [{ doc: 'threatModel', heading: 'Local storage at rest' }],
  'phrase-not-saved': [{ doc: 'threatModel', heading: 'Local storage at rest' }],
  'data-rights': [{ doc: 'security', heading: 'What we measure' }],

  // Apps & platforms
  'verify-download': [{ doc: 'verify', heading: 'Tier 3: a weekend, building it' }],

  // Plugins
  plugins: [{ doc: 'threatModel', heading: 'Plugins' }],
  'smart-connections': [{ doc: 'threatModel', heading: 'Plugins' }],
  'translate-notes': [{ doc: 'threatModel', heading: 'Plugins' }],
};
