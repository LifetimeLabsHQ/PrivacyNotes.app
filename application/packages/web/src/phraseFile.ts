import { BIP39_WORDS, isValidPhrase } from '@notes/shared';
import { extractPhraseFromScan } from './qrSignIn';

/**
 * Recovery-phrase `.txt` layout, smart paste extraction, and local QR / `.txt`
 * file reading. Saving stays with the callers: the file decrypts the whole
 * vault, so each one keeps it away from `navigator.share`.
 */

export const PHRASE_FILE_NAME = 'privacynotes-recovery-phrase.txt';
export const PHRASE_FILE_ACCEPT = 'image/*,.txt,text/plain';
export const MAX_PHRASE_FILE_BYTES = 16 * 1024;

const BIP39_SET: ReadonlySet<string> = new Set(BIP39_WORDS);
const ALPHA_WORD_RE = /^([A-Za-z]+)[.,;]?$/;
const JOINED_INDEX_RE = /^#?0?(\d{1,2})[.):\-\u2013\u2014]([A-Za-z]+)[.,;]?$/;
const INDEX_TOKEN_RE = /^\(?#?0?(\d{1,2})[.):\-\u2013\u2014]?$/;
const SEP_TOKEN_RE = /^[-\u2013\u2014:.|)]$/;
const BULLET_LINE_RE = /^\s*[-*\u2022\u2013\u2014]\s+([A-Za-z]+)[.,;]?\s*$/;

export interface ExtractedPhrase {
  /** Space-separated lowercase words (12 or 24). */
  phrase: string;
  /** True when the BIP-39 checksum passes. */
  valid: boolean;
}

export type PhraseFileResult =
  | { ok: true; phrase: string }
  | {
      ok: false;
      errorKey:
        | 'qrScanner.imageNotSignInCode'
        | 'qrScanner.imageUnreadable'
        | 'importPhrase.fileNoPhrase';
    };

/** One-line phrase comes first for quick copy-paste (including on older builds);
 *  the numbered list below is for copying onto paper. */
export function buildPhraseFile(
  phrase: string,
  strings: { title: string; oneLine: string; footer: string },
): string {
  return [
    strings.title,
    '',
    strings.oneLine,
    phrase,
    '',
    ...phrase.split(' ').map((w, i) => `${i + 1}. ${w}`),
    '',
    strings.footer,
    '',
  ].join('\n');
}

function isPhraseLength(count: number): boolean {
  return count === 12 || count === 24;
}

function looksLikeBip39(words: string[]): boolean {
  if (!isPhraseLength(words.length)) return false;
  let known = 0;
  for (const w of words) {
    if (BIP39_SET.has(w)) known++;
  }
  return known >= Math.ceil(words.length * 0.75);
}

function tokenizePlainWords(text: string): string[] | null {
  const parts = text
    .trim()
    .split(/[\s,;|/]+/)
    .filter(Boolean);
  if (!isPhraseLength(parts.length)) return null;
  const words: string[] = [];
  for (const part of parts) {
    const cleaned = part.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '');
    const m = ALPHA_WORD_RE.exec(cleaned);
    if (!m) return null;
    words.push(m[1]!.toLowerCase());
  }
  return words;
}

function splitStructuredTokens(text: string): string[] {
  const rawTokens = text
    .replace(/[\r\n\t]+/g, ' ')
    .split(/[\s,;|]+/)
    .filter(Boolean);
  const out: string[] = [];
  for (const raw of rawTokens) {
    const cleaned = raw.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '');
    if (!cleaned) continue;
    const joined = JOINED_INDEX_RE.exec(cleaned);
    if (joined) {
      out.push(`${joined[1]!}.`, joined[2]!);
    } else {
      out.push(cleaned);
    }
  }
  return out;
}

function matchesIndex(token: string, expected: number): boolean {
  const m = INDEX_TOKEN_RE.exec(token);
  return m !== null && Number(m[1]) === expected;
}

function findSequentialNumbered(text: string): string[][] {
  const tokens = splitStructuredTokens(text);
  const results: string[][] = [];
  for (let start = 0; start < tokens.length; start++) {
    if (!matchesIndex(tokens[start]!, 1)) continue;
    const words: string[] = [];
    let pos = start;
    let k = 1;
    while (pos < tokens.length && k <= 24) {
      if (!matchesIndex(tokens[pos]!, k)) break;
      pos++;
      if (pos < tokens.length && SEP_TOKEN_RE.test(tokens[pos]!)) pos++;
      if (pos >= tokens.length) break;
      const wordMatch = ALPHA_WORD_RE.exec(tokens[pos]!);
      if (!wordMatch) break;
      words.push(wordMatch[1]!.toLowerCase());
      pos++;
      k++;
    }
    if (isPhraseLength(words.length)) results.push(words);
  }
  return results;
}

function findBulletedLists(lines: string[]): string[][] {
  const results: string[][] = [];
  let run: string[] = [];
  for (const line of lines) {
    const m = BULLET_LINE_RE.exec(line);
    if (m) {
      run.push(m[1]!.toLowerCase());
    } else {
      if (isPhraseLength(run.length)) results.push(run);
      run = [];
    }
  }
  if (isPhraseLength(run.length)) results.push(run);
  return results;
}

/**
 * Extracts a 12- or 24-word phrase from pasted text or a `.txt` file (`PNQR1-`,
 * PrivacyNotes `.txt` in any language, numbered/bulleted lists, or delimited
 * words). On checksum failure, mostly-BIP-39 structured candidates return with
 * `valid: false` so `PhraseInput` can highlight the exact typo or bad order.
 */
export function extractPhraseFromText(raw: string): ExtractedPhrase | null {
  if (!raw || raw.length > MAX_PHRASE_FILE_BYTES) return null;
  const text = raw.replace(/^\uFEFF/, '').trim();
  if (!text) return null;

  if (text.startsWith('PNQR1-')) {
    const scanned = extractPhraseFromScan(text);
    if (scanned) return { phrase: scanned, valid: true };
  }

  const lines = text.split(/\r?\n/);
  const wholePlain = tokenizePlainWords(text);
  const linePlains: string[][] = [];
  for (const line of lines) {
    const tokens = tokenizePlainWords(line);
    if (tokens) linePlains.push(tokens);
  }
  const numberedLists = findSequentialNumbered(text);
  const bulletedLists = findBulletedLists(lines);

  const candidates: string[][] = [
    ...(wholePlain ? [wholePlain] : []),
    ...linePlains,
    ...numberedLists,
    ...bulletedLists,
  ];

  // Pass 1: checksum-valid BIP-39 phrase wins immediately.
  for (const words of candidates) {
    const phrase = words.join(' ');
    if (isValidPhrase(phrase)) return { phrase, valid: true };
  }

  // Pass 2: structured phrase with a typo or wrong order (>= 75% BIP-39 words)
  // loads clean words into PhraseInput so chips/badge pinpoint the mistake.
  for (const words of [...linePlains, ...numberedLists, ...bulletedLists, ...(wholePlain ? [wholePlain] : [])]) {
    if (looksLikeBip39(words)) return { phrase: words.join(' '), valid: false };
  }

  return null;
}

function isPlainTextFile(file: File): boolean {
  return file.type === 'text/plain' || /\.txt$/i.test(file.name);
}

/**
 * Reads a locally chosen recovery file (either a `.txt` backup or a sign-in QR
 * image) strictly in memory and returns the extracted words for review in
 * `PhraseInput` without auto-submitting.
 */
export async function readPhraseFile(file: File): Promise<PhraseFileResult> {
  if (isPlainTextFile(file)) {
    if (file.size > MAX_PHRASE_FILE_BYTES) {
      return { ok: false, errorKey: 'importPhrase.fileNoPhrase' };
    }
    try {
      const text = await file.text();
      const extracted = extractPhraseFromText(text);
      if (!extracted) return { ok: false, errorKey: 'importPhrase.fileNoPhrase' };
      return { ok: true, phrase: extracted.phrase };
    } catch {
      return { ok: false, errorKey: 'importPhrase.fileNoPhrase' };
    }
  }

  try {
    const mod = await import('qr-scanner');
    const QrScanner = (mod as unknown as {
      default?: { scanImage: (f: File) => Promise<string> };
      scanImage?: (f: File) => Promise<string>;
    }).default ?? (mod as unknown as { scanImage: (f: File) => Promise<string> });
    const decoded = await QrScanner.scanImage(file);
    const phrase = extractPhraseFromScan(decoded);
    if (!phrase) return { ok: false, errorKey: 'qrScanner.imageNotSignInCode' };
    return { ok: true, phrase };
  } catch {
    return { ok: false, errorKey: 'qrScanner.imageUnreadable' };
  }
}
