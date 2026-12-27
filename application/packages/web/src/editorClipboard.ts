import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';

/**
 * The note's markdown, rewritten for the clipboard.
 *
 * The plain-text flavour of a copy is the lossy one. The HTML flavour beside
 * it carries the exact document, so this is what a reader sees when they paste
 * into something that is not a markdown editor at all, and its job is to look
 * like the screen they copied from. Three things stand between the file and
 * that, and each is a spelling the file needs and the screen does not.
 *
 * A hard break is written `\` in the file and two trailing spaces here. Both
 * are the same CommonMark break. The file keeps the backslash because a
 * trailing space is the one character every "trim whitespace on save" tool
 * eats, and a note in a Markdown folder is opened by other editors; the
 * clipboard takes the invisible spelling because most paste targets simply
 * print the backslash at the end of every line.
 *
 * An empty paragraph is written `&nbsp;`, the only way a file can record one,
 * and it arrives in a plain editor as those six literal characters. Here it
 * becomes one empty line, and every empty paragraph keeps its own.
 *
 * A paragraph break is written as a blank line, but the text of a copy is the
 * lines the reader typed, on every Line spacing: the gap Relaxed draws
 * between paragraphs is the look of the screen, like a line height, and no
 * typed line (GitHub #345). So two adjacent paragraphs are joined with a
 * break, and the pasted text has the same line count as the note on Tight
 * and Default. The other blocks keep the blank line around them, which is
 * why this walks the blocks rather than the string: a blank line before a
 * list, a heading or a code fence means something else (`blockJoin`).
 *
 * The accepted cost: what this writes says "lines" where the note says
 * "paragraphs", so a markdown reader lays out the copy as one paragraph and a
 * spacer paragraph is gone. Nothing a person sees moves, the stored note is
 * untouched, and a target that understands a document reads the HTML flavour
 * instead.
 */
export function markdownForClipboard(
  content: Fragment,
  serializeFile: (fragment: Fragment) => string,
  format: 'markdown' | 'plain' = 'markdown',
  render?: (markdown: string) => string,
): string {
  // A selection with no formatting has no markdown to carry, and every escape
  // the file needs would only change the text: a command, a key or a path
  // copies as it shows.
  if (format === 'plain') return plainTextForClipboard(content);
  if (unformatted(content)) return linesForClipboard(content);
  const simplify = (md: string) => render ? dropNeedlessEscapes(md, render) : md;

  // A copy keeps every parent of the selection, so a command copied out of a
  // list item arrives as a list and pastes with a `- ` in front of it. A
  // selection inside one line of text copies that text and its inline marks,
  // never the block syntax around it, which the screen does not show either.
  // The line goes to the serializer as a paragraph, which writes its marks;
  // handed bare inline nodes it writes their text alone.
  const line = singleTextblock(content);
  if (line) {
    const paragraph = line.type.schema.nodes.paragraph!.create(null, line.content);
    const md = simplify(serializeFile(Fragment.from(paragraph)));
    return tidyClipboardLines(md === EMPTY_PARAGRAPH_MARKDOWN ? '' : md);
  }

  const blocks: { node: ProseMirrorNode; md: string; original: string }[] = [];
  let at = 0;
  content.forEach((node) => {
    let md = serializeFile(content.cut(at, at + node.nodeSize));
    // A task list is stored loose, a blank line between tasks, because
    // tiptap-markdown's tight-list attribute covers bullets and numbers only.
    // The screen shows no gap, so the copy closes it where every task is one
    // line. The stored note keeps its form.
    if (node.type.name === 'taskList' && everyItemIsOneLine(node)) {
      md = md.replace(/\n\n(?=[ \t]*[-*+] \[[ xX]\] )/g, '\n');
    }
    // An empty paragraph is a blank line here, never its file spelling.
    const original = md === EMPTY_PARAGRAPH_MARKDOWN ? '' : md;
    blocks.push({ node, original, md: simplify(original) });
    at += node.nodeSize;
  });

  const hardBreak = '  \n';
  let joined = '';
  for (let i = 0; i < blocks.length; ) {
    const first = i++;
    if (first) joined += blockJoin(blocks[first - 1]!.node, blocks[first]!.node, hardBreak);
    while (render && i < blocks.length && blockJoin(blocks[i - 1]!.node, blocks[i]!.node, hardBreak) === hardBreak) i++;
    if (!render || i === first + 1) {
      joined += blocks[first]!.md;
      continue;
    }
    // A literal tag can span a hard break. Keep the file spelling only
    // where an opener can reach a later line in this paragraph run.
    const run = blocks.slice(first, i);
    let text = run.map((b) => b.md).join(hardBreak);
    if (text.includes('<') && text.includes('>') && run.some((b) => b.md !== b.original && /&(?:lt|gt);/.test(b.original))) {
      const original = run.map((b) => b.original).join(hardBreak);
      // An indent becomes spaces on the clipboard and can complete a tag.
      const expected = render(tidyClipboardLines(original));
      if (render(tidyClipboardLines(text)) !== expected) {
        text = run.map((b, index) =>
          index + 1 < run.length && /<[a-z!?/]/i.test(b.md) && b.original.includes('&lt;') ? b.original : b.md,
        ).join(hardBreak);
        if (render(tidyClipboardLines(text)) !== expected) text = original;
      }
    }
    joined += text;
  }
  return tidyClipboardLines(joined);
}

/** A paragraph with nothing in it: an empty line on screen. */
export function isEmptyParagraph(node: ProseMirrorNode): boolean {
  return node.type.name === 'paragraph' && node.content.size === 0;
}

/**
 * What stands between two top-level blocks of a copy. Two paragraphs are two
 * lines (`lineBreak`). An empty paragraph is one empty line and nothing more,
 * so a run of them copies as exactly as many empty lines, and next to a
 * heading or a list it is the blank line that block needs, never a second
 * one. Any other pair keeps one blank line.
 */
function blockJoin(prev: ProseMirrorNode, cur: ProseMirrorNode, lineBreak: string): string {
  if (isEmptyParagraph(prev) || isEmptyParagraph(cur)) return '\n';
  if (prev.type.name === 'paragraph' && cur.type.name === 'paragraph') return lineBreak;
  return '\n\n';
}

/** Select all ends on the empty paragraph the editor keeps below the last
 *  block, and a paste target prints empty lines at the end of a copy as
 *  blank lines under the text. */
function dropTrailingBlankLines(text: string): string {
  let end = text.length;
  for (let i = end - 1; i >= 0; i--) {
    if (text[i] === '\n') end = i;
    else if (text[i] !== ' ' && text[i] !== '\t') break;
  }
  return text.slice(0, end);
}

const UNESCAPED: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&' };

/**
 * The file escapes every character that could read as syntax, wherever it
 * stands: a typed `2>1 _ ~` is saved as `2&gt;1 \_ \~`, and a paste target
 * that is not a markdown editor prints exactly that (GitHub #512). Here each
 * escape goes when the block reads back the same without it, judged by the
 * editor's own markdown parser (`render`), so the copy still loads as the
 * note it came from; one the text needs, such as the `\*` around a literal
 * `*word*`, stays. A `\~` stays wherever the block holds a second tilde and
 * one of its tildes follows text, because GitHub reads `~word~` as a strike
 * and this parser does not.
 */
function dropNeedlessEscapes(markdown: string, render: (markdown: string) => string): string {
  // A trial parses the entire block. File escapes already preserve the text.
  if (markdown.length > 16_384) return markdown;
  const spots = [...markdown.matchAll(/\\[!-/:-@[-`{-~]|&(?:lt|gt|amp);/g)];
  if (spots.length === 0 || spots.length > 64) return markdown;
  const expected = render(markdown);
  // A strike needs a tilde that can close it, and a closer stands right after
  // text. Two `~/` home paths after a space cannot strike anything, so their
  // escapes go (a pasted shell command broke on `\~`).
  const plain = markdown.replace(/\\~/g, '~');
  const tildes = /\S~/.test(plain) ? (plain.match(/~/g) ?? []).length : 0;
  let out = markdown;
  // Right to left, so a removal never moves a spot still to be tried.
  for (const spot of spots.reverse()) {
    const escape = spot[0];
    if (escape === '\\~' && tildes > 1) continue;
    const at = spot.index;
    // A backslash at the end of a line is a hard break to the step after
    // this one (`tidyClipboardLines`), so an escaped one there stays escaped.
    if (escape === '\\\\' && /^\\*(?:\n|$)/.test(out.slice(at + 2))) continue;
    const tryOut = out.slice(0, at) + (UNESCAPED[escape] ?? escape[1]!) + out.slice(at + escape.length);
    if (render(tryOut) === expected) out = tryOut;
  }
  return out;
}

/**
 * The renderer `dropNeedlessEscapes` judges by: tiptap-markdown's own
 * markdown-it, which holds the editor's syntax (note-links, math, footnotes)
 * only once a parse has run its setup hooks. A note opened from the document
 * cache never parsed, so the first copy runs one. Rendering through
 * `parse()` every time is not an option: each call adds the hooks' rules
 * again.
 */
const primedParsers = new WeakSet<object>();
export function clipboardRenderer(parser: {
  parse(markdown: string): unknown;
  md: { render(markdown: string): string };
}): (markdown: string) => string {
  if (!primedParsers.has(parser)) {
    parser.parse('');
    primedParsers.add(parser);
  }
  return (markdown) => parser.md.render(markdown);
}

function everyItemIsOneLine(list: ProseMirrorNode): boolean {
  let ok = true;
  list.forEach((item) => {
    if (item.childCount !== 1 || !item.firstChild!.isTextblock) ok = false;
  });
  return ok;
}

/**
 * The plain-text part of a copy with the "Copied text: Plain text" setting:
 * the words of each block, one block per line, and no formatting character
 * at all. No heading, quote, bullet or task marker and no emphasis, which a
 * form field or a work tool prints as it is. A numbered list keeps its
 * numbers, because they carry the order. Blank lines follow the Markdown
 * copy (`blockJoin`): one line per paragraph, one empty line per empty
 * paragraph, and a blank line around the other blocks.
 */
function plainTextForClipboard(content: Fragment): string {
  const line = singleTextblock(content, true);
  if (line) return plainInline(line);

  let out = '';
  let prev: ProseMirrorNode | null = null;
  let tableEnd = 0;
  content.forEach((node) => {
    const block = plainBlock(node, '');
    if (!block) return;
    if (prev) out += blockJoin(prev, node, '\n');
    if (block.tableEnd !== undefined) tableEnd = out.length + block.tableEnd;
    out += block.text;
    prev = node;
  });
  // The last row's tabs are fields, even inside a list or a quote.
  return out.slice(0, tableEnd) + out.slice(tableEnd).trimEnd();
}

/** The words of an inline run: a note-link writes its label, a formula its
 *  source, a hard break a new line. Text marks have no characters here. */
export function inlineText(block: ProseMirrorNode): string {
  return block.textBetween(0, block.content.size, '\n', (leaf) => {
    if (leaf.type.name === 'hardBreak') return '\n';
    const attrs = leaf.attrs as { label?: string | null; target?: string; latex?: string };
    return attrs.label || attrs.target || attrs.latex || '';
  });
}

function plainInline(block: ProseMirrorNode): string {
  return inlineText(block).replace(/\u00a0/g, ' ');
}

interface PlainBlock { text: string; tableEnd?: number }

function joinBlocks(parts: PlainBlock[]): PlainBlock {
  let text = '';
  let tableEnd: number | undefined;
  parts.forEach((part, i) => {
    if (i) text += '\n';
    if (part.tableEnd !== undefined) tableEnd = text.length + part.tableEnd;
    text += part.text;
  });
  return { text, tableEnd };
}

/** Null skips a picture, file or rule without adding an extra line. */
function plainBlock(node: ProseMirrorNode, indent: string): PlainBlock | null {
  const name = node.type.name;
  if (name === 'codeBlock') return { text: node.textContent };
  if (name === 'blockMath') return { text: (node.attrs as { latex?: string }).latex ?? '' };
  if (name === 'abcMusic') return { text: (node.attrs as { code?: string }).code ?? '' };
  if (node.isTextblock) return { text: indent + plainInline(node) };
  if (name === 'bulletList' || name === 'taskList' || name === 'orderedList') {
    const start = Number((node.attrs as { start?: number }).start ?? 1);
    const items: PlainBlock[] = [];
    node.forEach((item, _offset, i) => {
      const prefix = name === 'orderedList' ? `${start + i}. ` : '';
      const parts: PlainBlock[] = [];
      item.forEach((child, _o, j) => {
        const part = plainBlock(child, j === 0 ? indent : `${indent}  `);
        if (!part) return;
        if (j === 0 && prefix) {
          part.text = part.text.replace(indent, indent + prefix);
          if (part.tableEnd !== undefined) part.tableEnd += prefix.length;
        }
        parts.push(part);
      });
      items.push(joinBlocks(parts));
    });
    return joinBlocks(items);
  }
  if (name === 'table') {
    const rows: string[] = [];
    node.forEach((row) => {
      const cells: string[] = [];
      row.forEach((cell) => cells.push(plainInline(cell).replace(/\s+/g, ' ').trim()));
      rows.push(indent + cells.join('\t'));
    });
    const text = rows.join('\n');
    return { text, tableEnd: text.length };
  }
  if (node.isLeaf || node.isAtom) return null;
  const parts: PlainBlock[] = [];
  node.forEach((child) => {
    const part = plainBlock(child, indent);
    if (part) parts.push(part);
  });
  return joinBlocks(parts);
}

/** The text of unformatted lines as they were typed, on every Line spacing: a
 *  hard break and a paragraph break are one newline, and every empty
 *  paragraph keeps its line. */
function linesForClipboard(content: Fragment): string {
  const line = singleTextblock(content);
  if (line) return plainInline(line);
  const lines: string[] = [];
  content.forEach((node) => lines.push(plainInline(node)));
  return dropTrailingBlankLines(lines.join('\n'));
}

/** Plain paragraphs, or one line of any block, holding only unmarked text and
 *  line breaks. */
function unformatted(content: Fragment): boolean {
  const bare = (block: ProseMirrorNode) => {
    let plain = true;
    block.forEach((child) => {
      if (child.type.name === 'hardBreak') return;
      if (!child.isText || child.marks.length > 0) plain = false;
    });
    return plain;
  };
  const line = singleTextblock(content);
  if (line) return line.type.name !== 'codeBlock' && bare(line);
  let plain = content.childCount > 0;
  content.forEach((node) => {
    if (node.type.name !== 'paragraph' || !bare(node)) plain = false;
  });
  return plain;
}

/** The one textblock a fragment reduces to when every level above it holds a
 *  single child, or null when the fragment spans more than one block. */
function singleTextblock(content: Fragment, skipTables = false): ProseMirrorNode | null {
  let node = content.childCount === 1 ? content.firstChild : null;
  while (node && !node.isTextblock) {
    if (skipTables && node.type.name === 'table') return null;
    node = node.childCount === 1 ? node.firstChild : null;
  }
  return node;
}

/** How ParagraphWithMarkdown writes a paragraph with nothing in it. */
const EMPTY_PARAGRAPH_MARKDOWN = '&nbsp;';

/**
 * The per-line half of the rewrite above: backslash breaks, stray `&nbsp;`
 * from a paragraph nested inside a list item or a callout, and trailing blank
 * lines.
 *
 * Fenced code is left alone throughout, because a shell line continuation
 * ends in exactly the same two characters as a hard break and is the author's
 * own text. Outside a fence, the parity of a trailing backslash run is what
 * separates a break from an escape, since the serializer writes `\\` for a
 * backslash the reader typed. A backslash on the final line ends no line and
 * is therefore not a break either.
 */
function tidyClipboardLines(markdown: string): string {
  const lines = markdown.split('\n');
  const out: string[] = [];
  let fence = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = '';
      out.push(line);
      continue;
    }
    if (fence) {
      out.push(line);
      continue;
    }
    const raw = line === EMPTY_PARAGRAPH_MARKDOWN ? '' : line;
    if (raw === '') {
      out.push('');
      continue;
    }
    // A paragraph indent is written as `&nbsp;` runs; a paste target wants spaces.
    const text = raw.replace(/^(?:&nbsp;)+/, (run) => ' '.repeat(run.length / 6));
    const trail = i === lines.length - 1 ? undefined : /\\+$/.exec(text)?.[0];
    out.push(trail && trail.length % 2 === 1 ? `${text.slice(0, -1)}  ` : text);
  }
  // Select all ends on the empty paragraph the editor keeps below the last
  // block. A paste target prints it as blank lines under the text, and its
  // tight join leaves two spaces on the last line, a break before nothing.
  if (!fence) {
    while (out.length > 0 && !/\S/.test(out[out.length - 1]!)) out.pop();
    if (out.length > 0) out[out.length - 1] = out[out.length - 1]!.replace(/ +$/, '');
  }
  return out.join('\n');
}
