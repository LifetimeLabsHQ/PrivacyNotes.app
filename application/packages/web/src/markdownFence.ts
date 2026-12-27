/** An open code fence: its character and how many of it opened the block. */
export type Fence = { char: string; len: number };

/** A line that opens or closes a top-level fence; group 1 is its run. */
export const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * The fence state after one line, and whether it is a fence line. CommonMark:
 * 3+ backticks or tildes open (no backtick in a backtick fence's info); only a
 * run of the same character, at least as long, with nothing after, closes.
 * `maxIndent` is 3 at the top level, any depth without list tracking.
 */
export function nextFence(open: Fence | null, line: string, maxIndent = 3): { fence: Fence | null; isFence: boolean } {
  const m = /^([ \t]*)(`{3,}|~{3,})(.*)$/.exec(line);
  if (!m || m[1]!.length > maxIndent) return { fence: open, isFence: false };
  const char = m[2]![0]!;
  const len = m[2]!.length;
  if (open === null) {
    if (char === '`' && m[3]!.includes('`')) return { fence: null, isFence: false };
    return { fence: { char, len }, isFence: true };
  }
  if (char === open.char && len >= open.len && m[3]!.trim() === '') return { fence: null, isFence: true };
  return { fence: open, isFence: false };
}

/** A heading has its own inline text. A divider ends the paragraph even
 *  when its first character also looks like a list marker. */
export function paragraphBoundary(line: string): 'heading' | 'divider' | null {
  const match = /^ {0,3}(?:(#{1,6})(?=[ \t]|$)|([-_*])(?:[ \t]*\2){2,}[ \t]*$)/.exec(line);
  return match ? (match[1] ? 'heading' : 'divider') : null;
}

export const INDENTED_CODE = /^(?: {4}| {0,3}\t)/;
export const QUOTE_MARKER = /^ {0,3}>[ \t]?/;
// More than four spaces after a marker leave the excess in the content.
export const LIST_MARKER = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]{1,4}(?![ \t])|[ \t])/;

export function continueContainers(line: string, containers: readonly ('quote' | number)[]) {
  let content = line.replace(/\r$/, '');
  // Each list marker establishes a new content column. Quotes, unlike
  // list items, require a marker even on an empty line inside a fence.
  let depth = 0;
  for (const container of containers) {
    if (container === 'quote') {
      const quote = QUOTE_MARKER.exec(content);
      if (!quote) break;
      content = content.slice(quote[0].length);
    } else {
      const indent = content.slice(0, container);
      if (/\S/.test(indent)) break;
      content = content.slice(container);
    }
    depth++;
  }
  return { depth, text: content };
}

type Span = { start: number; end: number };

// An unmatched run is prose. Index closers by length so it never costs
// another pass through the rest of the paragraph.
export function inlineSpans(text: string, offset: number, out: Span[]): void {
  if (!text.includes('`')) return;
  const runs = [...text.matchAll(/`+/g)];
  const next = new Map<number, number>();
  const end = new Map<number, number>();
  for (let i = runs.length - 1; i >= 0; i--) {
    const { index, 0: ticks } = runs[i]!;
    let start = index;
    while (start > 0 && text[start - 1] === '\\') start--;
    const escaped = (index - start) % 2;
    const close = next.get(ticks.length - escaped);
    if (close !== undefined) end.set(index + escaped, close);
    next.set(ticks.length, index + ticks.length);
  }
  let cursor = 0;
  for (const { index } of runs) {
    if (index < cursor) continue;
    const start = end.has(index) ? index : index + 1;
    const close = end.get(start);
    if (close === undefined) continue;
    out.push({ start: offset + start, end: offset + close });
    cursor = close;
  }
}

/** Literal Markdown for tag and note-link edits, in original UTF-16 offsets. */
export function codeSpans(body: string): Span[] {
  return scanMarkdown(body);
}

/** A checklist marker belongs to a list item, even in a nested list. */
export function taskItemStarts(body: string): Set<number> {
  const starts = new Set<number>();
  scanMarkdown(body, starts);
  return starts;
}

function scanMarkdown(body: string, tasks?: Set<number>): Span[] {
  let inPre = false;
  const out: Span[] = [];
  let fence: Fence | null = null;
  let paragraph = -1;
  const containers: ('quote' | number)[] = [];
  let offset = 0;
  for (const line of body.split('\n')) {
    const start = offset;
    offset += line.length + 1;
    const { depth, text } = continueContainers(line, containers);
    if (depth < containers.length) {
      fence = null;
      inPre = false;
    }
    let content = text;
    let level = depth;
    // A thematic break wins over a list marker. Use markdown-it's default
    // maxNesting to bound the work for repeated markers.
    let boundary = paragraphBoundary(content);
    while (!fence && !inPre && level < 100 && !boundary) {
      const marker = QUOTE_MARKER.exec(content) ?? LIST_MARKER.exec(content);
      if (!marker) break;
      containers[level++] = marker[0].includes('>') ? 'quote' : marker[0].length;
      content = content.slice(marker[0].length);
      boundary = paragraphBoundary(content);
    }
    // A preformatted example can contain fences and list markers of its
    // own. Read its opening tag after stripping the parent list or quote.
    if (tasks && !fence && (inPre || /^ {0,3}<pre(?=[\s>]|$)/i.test(content))) {
      inPre = !/<\/pre>/i.test(content);
      paragraph = -1;
      containers.length = level;
      continue;
    }
    if (tasks && level > depth && containers[level - 1] !== 'quote' && /^\[[ xX]\]/.test(content)) tasks.add(start);
    const opened = level > depth;
    const blank = !content.trim() || boundary === 'divider';
    const heading = boundary === 'heading';
    const indented: boolean = !fence && (paragraph < 0 || opened) && INDENTED_CODE.test(content);
    const mark: ReturnType<typeof nextFence> | null = indented ? null : nextFence(fence, content);
    const code = indented || fence !== null || mark?.isFence;
    fence = mark?.fence ?? null;
    // A soft continuation may omit one or more quote markers. Keep the
    // paragraph and its containers until a block actually interrupts it.
    if (paragraph < 0 || opened || blank || code || heading) {
      containers.length = level;
      if (paragraph >= 0) inlineSpans(body.slice(paragraph, start), paragraph, out);
      paragraph = -1;
    }
    if (code) out.push({ start, end: offset - 1 });
    else if (heading) inlineSpans(line, start, out);
    else if (!blank && paragraph < 0) paragraph = start;
  }
  if (paragraph >= 0) inlineSpans(body.slice(paragraph), paragraph, out);
  return out;
}
