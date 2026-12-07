/**
 * Pure, zero-dependency Lorem ipsum generator and query parser shared by
 * Ninja (`QuickSwitcher.tsx`) and the note editor `/` slash menu
 * (`SlashSuggestion.tsx`).
 *
 * Accepts queries like:
 * - `lorem`, `lorem ipsum`, `ipsum` (default: 1 paragraph, `explicit: false`)
 * - `lorem 3`, `lorem 3p`, `lorem 3 paragraphs`, `lorem p3`
 * - `lorem 50w`, `lorem 50 words`, `lorem w50`
 * - `lorem 4s`, `lorem 4 sentences`, `lorem s4`
 * - unit-only (`lorem sentence`, `lorem sentences`, `lorem words`, `lorem paragraphs`)
 *
 * Any unambiguous prefix of `paragraphs`, `sentences`, or `words` is accepted
 * so typing `/lorem 3 paragraphs` in the slash menu stays open on every keystroke.
 */

export type LoremUnit = 'paragraphs' | 'sentences' | 'words';

export interface LoremSpec {
  unit: LoremUnit;
  count: number;
  /** True when the user asked for a specific count or unit; false for bare `lorem` / `lorem ipsum`. */
  explicit: boolean;
}

export const LOREM_LIMITS: Record<LoremUnit, number> = {
  paragraphs: 50,
  sentences: 100,
  words: 1000,
};

/** Default quick picks shown when the user types bare `lorem` / `lorem ipsum`. */
export const LOREM_PRESETS: readonly Pick<LoremSpec, 'unit' | 'count'>[] = [
  { unit: 'paragraphs', count: 1 },
  { unit: 'paragraphs', count: 3 },
  { unit: 'sentences', count: 1 },
  { unit: 'words', count: 50 },
];

/** Table-cell presets for `/` where multi-paragraph blocks cannot sit inside a pipe-table cell. */
export const LOREM_CELL_PRESETS: readonly Pick<LoremSpec, 'unit' | 'count'>[] = [
  { unit: 'sentences', count: 1 },
  { unit: 'words', count: 15 },
  { unit: 'words', count: 50 },
];

/** Extra keywords for partial `/` slash-menu filtering (e.g. `/lor`, `/dummy`, `/placeholder`). */
export const LOREM_SLASH_KEYWORDS = 'lorem ipsum placeholder dummy filler text';

const SENTENCES_PER_PARAGRAPH = 4;

/**
 * Classic Lorem ipsum sentences adapted from Cicero's De Finibus Bonorum et Malorum.
 * Always begins with the canonical opening sentence.
 */
const LOREM_SENTENCES: readonly string[] = [
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.',
  'Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.',
  'Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.',
  'Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.',
  'Sed ut perspiciatis unde omnis iste natus error sit voluptatem accusantium doloremque laudantium, totam rem aperiam.',
  'Eaque ipsa quae ab illo inventore veritatis et quasi architecto beatae vitae dicta sunt explicabo.',
  'Nemo enim ipsam voluptatem quia voluptas sit aspernatur aut odit aut fugit, sed quia consequuntur magni dolores eos.',
  'Neque porro quisquam est, qui dolorem ipsum quia dolor sit amet, consectetur, adipisci velit.',
  'Ut enim ad minima veniam, quis nostrum exercitationem ullam corporis suscipit laboriosam, nisi ut aliquid ex ea commodi consequatur.',
  'Quis autem vel eum iure reprehenderit qui in ea voluptate velit esse quam nihil molestiae consequatur.',
  'At vero eos et accusamus et iusto odio dignissimos ducimus qui blanditiis praesentium voluptatum deleniti atque corrupti.',
  'Quos dolores et quas molestias excepturi sint occaecati cupiditate non provident, similique sunt in culpa qui officia deserunt mollitia animi.',
  'Et harum quidem rerum facilis est et expedita distinctio, nam libero tempore cum soluta nobis est eligendi optio.',
  'Temporibus autem quibusdam et aut officiis debitis aut rerum necessitatibus saepe eveniet ut et voluptates repudiandae sint.',
  'Itaque earum rerum hic tenetur a sapiente delectus, ut aut reiciendis voluptatibus maiores alias consequatur aut perferendis doloribus asperiores repellat.',
  'Curabitur pretium tincidunt lacus, nulla gravida orci a odio, nullam varius turpis et commodo pharetra.',
  'Vestibulum ante ipsum primis in faucibus orci luctus et ultrices posuere cubilia curae, donec velit neque auctor sit amet aliquam vel.',
  'Praesent sapien massa, convallis a pellentesque nec, egestas non nisi, proin eget tortor risus.',
  'Vivamus magna justo, lacinia eget consectetur sed, convallis at tellus, cras ultricies ligula sed magna dictum porta.',
  'Mauris blandit aliquet elit, eget tincidunt nibh pulvinar a, pellentesque in ipsum id orci porta dapibus.',
];

const LOREM_WORDS: readonly string[] = LOREM_SENTENCES.join(' ').split(/\s+/);

function matchUnit(token: string): LoremUnit | null {
  if (!token) return null;
  if ('paragraphs'.startsWith(token) || token === 'paras') return 'paragraphs';
  if ('sentences'.startsWith(token) || token === 'sents') return 'sentences';
  if ('words'.startsWith(token)) return 'words';
  return null;
}

function defaultCountForUnit(token: string, unit: LoremUnit): number {
  if (unit === 'paragraphs') return token === 'paragraphs' || token === 'paras' ? 3 : 1;
  if (unit === 'sentences') return token === 'sentences' || token === 'sents' ? 3 : 1;
  return token === 'word' ? 1 : 50;
}

function clampCount(unit: LoremUnit, raw: number): number | null {
  if (!Number.isFinite(raw) || raw < 1) return null;
  return Math.min(Math.floor(raw), LOREM_LIMITS[unit]);
}

/**
 * Parse a Lorem ipsum generator query.
 * Returns `null` when the query is not asking for Lorem ipsum so normal notes
 * and searches (like "Lorem project notes") are never hijacked.
 */
export function parseLoremQuery(query: string): LoremSpec | null {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;

  let rest: string[];
  if (tokens[0] === 'lorem') {
    if (tokens.length === 1) return { unit: 'paragraphs', count: 1, explicit: false };
    // Accept typing `lorem i` .. `lorem ipsum` smoothly without closing the menu.
    if (tokens[1] && 'ipsum'.startsWith(tokens[1])) {
      rest = tokens.slice(2);
      if (rest.length === 0) return { unit: 'paragraphs', count: 1, explicit: false };
    } else {
      rest = tokens.slice(1);
    }
  } else if (tokens[0] === 'ipsum') {
    rest = tokens.slice(1);
    if (rest.length === 0) return { unit: 'paragraphs', count: 1, explicit: false };
  } else {
    return null;
  }

  if (rest.length === 1) {
    const t = rest[0]!;
    // Pure number: `lorem 3` -> 3 paragraphs
    if (/^\d+$/.test(t)) {
      const count = clampCount('paragraphs', Number(t));
      return count ? { unit: 'paragraphs', count, explicit: true } : null;
    }
    // Count + unit suffix: `lorem 3p`, `lorem 50w`, `lorem 4s`, `lorem 3para`
    const numFirst = /^(\d+)([a-z]+)$/.exec(t);
    if (numFirst) {
      const unit = matchUnit(numFirst[2]!);
      if (!unit) return null;
      const count = clampCount(unit, Number(numFirst[1]!));
      return count ? { unit, count, explicit: true } : null;
    }
    // Unit + count shorthand: `lorem p3`, `lorem w50`, `lorem s4`
    const unitFirst = /^([a-z]+)(\d+)$/.exec(t);
    if (unitFirst) {
      const unit = matchUnit(unitFirst[1]!);
      if (!unit) return null;
      const count = clampCount(unit, Number(unitFirst[2]!));
      return count ? { unit, count, explicit: true } : null;
    }
    // Unit word alone: `lorem sentence`, `lorem words`, `lorem paragraphs`
    const unit = matchUnit(t);
    if (unit) {
      return { unit, count: defaultCountForUnit(t, unit), explicit: true };
    }
    return null;
  }

  if (rest.length === 2) {
    const [a, b] = rest as [string, string];
    // `lorem 3 paragraphs`, `lorem 50 words`, `lorem 4 sentences`
    if (/^\d+$/.test(a)) {
      const unit = matchUnit(b);
      if (!unit) return null;
      const count = clampCount(unit, Number(a));
      return count ? { unit, count, explicit: true } : null;
    }
    // `lorem paragraphs 3`, `lorem words 50`
    if (/^\d+$/.test(b)) {
      const unit = matchUnit(a);
      if (!unit) return null;
      const count = clampCount(unit, Number(b));
      return count ? { unit, count, explicit: true } : null;
    }
  }

  return null;
}

/** Generate `count` paragraphs as separate strings. */
export function generateLoremParagraphs(count: number): string[] {
  const n = clampCount('paragraphs', count) ?? 1;
  const paragraphs: string[] = [];
  for (let p = 0; p < n; p++) {
    const sentences: string[] = [];
    for (let s = 0; s < SENTENCES_PER_PARAGRAPH; s++) {
      const idx = (p * SENTENCES_PER_PARAGRAPH + s) % LOREM_SENTENCES.length;
      sentences.push(LOREM_SENTENCES[idx]!);
    }
    paragraphs.push(sentences.join(' '));
  }
  return paragraphs;
}

/** Generate Lorem ipsum text for the given unit and count. */
export function generateLorem(spec: Pick<LoremSpec, 'unit' | 'count'>): string {
  const count = clampCount(spec.unit, spec.count) ?? 1;
  if (spec.unit === 'paragraphs') {
    return generateLoremParagraphs(count).join('\n\n');
  }
  if (spec.unit === 'sentences') {
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      out.push(LOREM_SENTENCES[i % LOREM_SENTENCES.length]!);
    }
    return out.join(' ');
  }
  // Words: exact word count, starting with "Lorem ipsum…", ending cleanly with a period.
  const picked: string[] = [];
  for (let i = 0; i < count; i++) {
    picked.push(LOREM_WORDS[i % LOREM_WORDS.length]!);
  }
  const last = picked[picked.length - 1]!.replace(/[,;:]+$/, '');
  picked[picked.length - 1] = /[.!?]$/.test(last) ? last : `${last}.`;
  return picked.join(' ');
}

/** Compact shorthand badge for a Lorem ipsum spec (`1p`, `3p`, `1s`, `50w`). */
export function loremShorthand(spec: Pick<LoremSpec, 'unit' | 'count'>): string {
  const letter = spec.unit === 'paragraphs' ? 'p' : spec.unit === 'sentences' ? 's' : 'w';
  return `${spec.count}${letter}`;
}

/** Single-line preview snippet of the generated text. */
export function loremPreview(spec: Pick<LoremSpec, 'unit' | 'count'>, maxChars = 90): string {
  const flat = generateLorem(spec).replace(/\s+/g, ' ');
  return flat.length <= maxChars ? flat : `${flat.slice(0, maxChars - 1).trimEnd()}…`;
}
