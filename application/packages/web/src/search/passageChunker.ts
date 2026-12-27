import type { LocalNote } from '../db';
import { previewLines } from '../notesViewUtils/previewText';
import { plainLine } from '../plainLine';
import { isRelatedSource } from '../relatedLoader';
import { formNotesText } from '../vaultBody';

/**
 * Search by meaning reads a note in passages: the model reads only the first
 * 512 tokens of a text (`staticEmbed.ts`), so a long note splits at headings,
 * then into windows of about 200 tokens that end at a paragraph break when one
 * is in range and share 40. Lines go through `plainLine`: spoilers stay masked.
 */

/** Window sizes in tokens: a token is a word, or one character of a script written without spaces. */
export const PASSAGE_TOKENS = { min: 180, target: 200, max: 220, overlap: 40 } as const;
/** The longest preview a passage hit shows under its title. */
export const PREVIEW_CHARS = 160;

/** What a passage hit shows and where it jumps; no vector, no full text. */
export type PassageMeta = {
  noteId: string;
  chunkIndex: number;
  /** The heading the passage stands under, or null before the first one. */
  heading: string | null;
  /** A run of words the raw body holds, for the find bar; empty when none was found. */
  anchorText: string;
  previewText: string;
};

/** A passage with the text the model reads: the title, the heading, then the window. */
export type ChunkedPassage = PassageMeta & { text: string };

const HEADING = /^#{1,6}\s+(.+?)(?:\s+#+)?\s*$/;
const FENCE = /^\s*(?:```|~~~)/;
const UNSPACED = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}`;
const UNIT = new RegExp(`[${UNSPACED}]|[^\\s${UNSPACED}]+`, 'gu');

type Span = { s: number; e: number };

function unitsOf(text: string): Span[] {
  return [...text.matchAll(UNIT)].map((m) => ({ s: m.index, e: m.index + m[0].length }));
}

/** How many tokens a text holds, as the windows count them. */
export function passageTokens(text: string): number {
  return unitsOf(text).length;
}

/** Whether search by meaning may read a note: live Markdown or a bookmark with notes, never gated, PIN-protected, trashed, a template or a vault item. */
export function isPassageSource(n: LocalNote, isGated: (n: LocalNote) => boolean): boolean {
  if (n.deleted !== 0 || n.trashed !== 0 || n.pinProtected === 1 || isGated(n)) return false;
  if (isRelatedSource(n)) return true;
  return n.type === 'link' && formNotesText(n).trim().length > 0;
}

type Section = { heading: string | null; paragraphs: string[] };

function sectionsOf(body: string): Section[] {
  const out: Section[] = [];
  let section: Section = { heading: null, paragraphs: [] };
  let paragraph: string[] = [];
  let fenced = false;
  const endParagraph = () => {
    if (paragraph.length) section.paragraphs.push(paragraph.join(' '));
    paragraph = [];
  };
  for (const raw of previewLines(body)) {
    if (FENCE.test(raw)) {
      fenced = !fenced;
      endParagraph();
      continue;
    }
    const heading = fenced ? null : HEADING.exec(raw.trim());
    if (heading) {
      endParagraph();
      out.push(section);
      section = { heading: plainLine(heading[1]!) || null, paragraphs: [] };
      continue;
    }
    const line = plainLine(raw);
    if (line) paragraph.push(line);
    else endParagraph();
  }
  endParagraph();
  out.push(section);
  return out.filter((s) => s.paragraphs.length > 0);
}

/** Token ranges [start, end) of the windows over `count` tokens; `breaks` are the tokens that start a paragraph. */
function windowsOf(count: number, breaks: ReadonlySet<number>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = 0;
  while (start < count) {
    let end = start + PASSAGE_TOKENS.target;
    if (count - start <= PASSAGE_TOKENS.max) end = count;
    else {
      for (let b = start + PASSAGE_TOKENS.max; b >= start + PASSAGE_TOKENS.min; b--) {
        if (breaks.has(b)) {
          end = b;
          break;
        }
      }
    }
    out.push([start, end]);
    if (end >= count) break;
    start = end - PASSAGE_TOKENS.overlap;
  }
  return out;
}

/** The first short run of a window's words that the raw body holds as typed, for the find bar. */
function anchorOf(text: string, units: readonly Span[], start: number, end: number, body: string): string {
  const last = Math.min(end, start + 8);
  for (let i = start; i < last; i++) {
    for (let len = Math.min(6, end - i); len >= 2; len--) {
      const run = text.slice(units[i]!.s, units[i + len - 1]!.e);
      if (body.includes(run)) return run;
    }
  }
  for (let i = start; i < last; i++) {
    const word = text.slice(units[i]!.s, units[i]!.e);
    if ([...word].length >= 3 && body.includes(word)) return word;
  }
  return '';
}

function previewOf(text: string): string {
  const chars = [...text];
  return chars.length <= PREVIEW_CHARS ? text : `${chars.slice(0, PREVIEW_CHARS).join('').trimEnd()}…`;
}

/** The passages of one note, in order. A note with no body text is read by its title alone. */
export function chunkNote(n: LocalNote): ChunkedPassage[] {
  const title = n.title.trim();
  const body = n.type === 'link' ? formNotesText(n) : n.body;
  const out: ChunkedPassage[] = [];
  for (const { heading, paragraphs } of sectionsOf(body)) {
    const text = paragraphs.join(' ');
    const units = unitsOf(text);
    const breaks = new Set<number>();
    let at = 0;
    let first = 0;
    for (const p of paragraphs.slice(0, -1)) {
      at += p.length + 1;
      while (first < units.length && units[first]!.s < at) first++;
      if (first > 0 && first < units.length) breaks.add(first);
    }
    for (const [start, end] of windowsOf(units.length, breaks)) {
      const window = text.slice(units[start]!.s, units[end - 1]!.e);
      out.push({
        noteId: n.id,
        chunkIndex: out.length,
        heading,
        anchorText: anchorOf(text, units, start, end, body),
        previewText: previewOf(window),
        text: [title, heading, window].filter(Boolean).join('\n'),
      });
    }
  }
  if (out.length === 0 && title) out.push({ noteId: n.id, chunkIndex: 0, heading: null, anchorText: '', previewText: '', text: title });
  return out;
}

/** Symmetric int8: one scale, the largest magnitude over 127, and each value rounded to its step. */
export function quantizeVector(v: Float32Array): { q: Int8Array; scale: number } {
  let max = 0;
  for (const x of v) max = Math.max(max, Math.abs(x));
  const scale = max > 0 ? max / 127 : 1;
  return { q: Int8Array.from(v, (x) => Math.round(x / scale)), scale };
}

/** The vectors of a note's passages in one int8 buffer, one scale each: a quarter of their float32 size. */
export function packPassageVectors(vecs: readonly Float32Array[]): { data: Int8Array; scales: Float32Array } {
  const dims = vecs[0]?.length ?? 0;
  const data = new Int8Array(vecs.length * dims);
  const scales = new Float32Array(vecs.length);
  vecs.forEach((v, i) => {
    const { q, scale } = quantizeVector(v);
    data.set(q, i * dims);
    scales[i] = scale;
  });
  return { data, scales };
}
