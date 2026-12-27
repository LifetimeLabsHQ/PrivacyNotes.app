// Dev/demo pseudolocale post-processor for i18next. Stretches UI text by
// ~40-65% (matching our measured DE/FR/RU p90 expansion) with accented vowels
// and German-like word endings so layout breaks show up on English-only builds
// before translations exist. Loaded dynamically on demand; zero prod boot cost.
import type { PostProcessorModule } from 'i18next';

const VOWELS: Record<string, string> = {
  a: 'ä', e: 'ë', i: 'ï', o: 'ö', u: 'ü',
  A: 'Ä', E: 'Ë', I: 'Ï', O: 'Ö', U: 'Ü',
};

const SUFFIXES = ['ën', 'ëng', 'üng', 'ërt', 'ëss'];

// Tokens preserved verbatim so markup, interpolation, URLs and brand words stay valid.
const KEEP_TOKEN = /(<[^>]+>|\{\{[^}]+\}\}|https?:\/\/\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,})/g;
const PRESERVE_WORD = new Set([
  'PrivacyNotes', 'Pro', 'PIN', 'SSH', 'URL', 'PDF', 'OTP', 'CSV', 'JSON',
  'HTML', 'API', 'CLI', 'TLS', 'AES', 'QR', 'UI', 'OS', 'ID', 'iOS', 'macOS',
  'WebDAV', 'CalDAV', 'TOTP', 'PGP', 'VPN', 'HTTP', 'HTTPS', 'IMAP', 'SMTP',
]);

// Machine-parsed keyword catalogs must not be stretched.
const SKIP_KEY_RE = /(?:^|:)(?:quickAdd\.words\.|words\.)/;

function hashWord(word: string): number {
  let h = 0;
  for (let i = 0; i < word.length; i++) h = (h * 31 + word.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function accentWord(word: string): string {
  let out = '';
  for (let i = 0; i < word.length; i++) {
    const ch = word[i]!;
    out += VOWELS[ch] ?? ch;
  }
  return out;
}

/**
 * Deterministically expands one UI string to stress-test translated layouts.
 * Keeps tags (`<0>`), placeholders (`{{n}}`), URLs, numbers and shortcuts intact,
 * preserves word count (so single-line wrap detectors stay accurate), and extends
 * words in place to simulate long German/French/Russian compounds.
 */
export function pseudoText(value: string): string {
  if (!value || !/[A-Za-z]{2}/.test(value)) return value;
  const parts = value.split(KEEP_TOKEN);
  const plainLen = parts.reduce((n, p, i) => (i % 2 === 1 ? n : n + p.trim().length), 0);
  // Short controls expand most in real catalogs (DE/FR/RU p90 is ~1.75x);
  // longer sentences expand ~1.35-1.45x.
  const rate = plainLen <= 24 ? 0.55 : plainLen <= 60 ? 0.45 : 0.35;

  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      if (!/[A-Za-z]{2}/.test(part)) return part;
      return part.replace(/[A-Za-z]+/g, (word) => {
        if (word.length < 2 || PRESERVE_WORD.has(word) || /^[A-Z]{2,5}$/.test(word)) {
          return word;
        }
        const accented = accentWord(word);
        const extra = Math.max(word.length >= 4 ? 2 : 1, Math.round(word.length * rate));
        const suffix = SUFFIXES[hashWord(word) % SUFFIXES.length]!;
        let tail = '';
        while (tail.length < extra) tail += suffix;
        tail = tail.slice(0, extra);
        if (word === word.toUpperCase() && word.length > 1) tail = tail.toUpperCase();
        return accented + tail;
      });
    })
    .join('');
}

export const pseudoPostProcessor: PostProcessorModule = {
  type: 'postProcessor',
  name: 'pseudo',
  process(value: string, key: string | string[], options: Record<string, unknown>) {
    if (typeof value !== 'string') return value;
    const ns = typeof options?.ns === 'string' ? options.ns : Array.isArray(options?.ns) ? options.ns[0] : '';
    if (ns === 'quickAdd') return value;
    const keyStr = Array.isArray(key) ? key[0] ?? '' : String(key ?? '');
    if (SKIP_KEY_RE.test(keyStr)) return value;
    return pseudoText(value);
  },
};
