import { Paragraph } from '@tiptap/extension-paragraph';
import { Heading } from '@tiptap/extension-heading';
import { HardBreak } from '@tiptap/extension-hard-break';
import { Text } from '@tiptap/extension-text';
import { Strike } from '@tiptap/extension-strike';
import Underline from '@tiptap/extension-underline';
import { OrderedList } from '@tiptap/extension-ordered-list';
import { getHTMLFromFragment, mergeAttributes } from '@tiptap/core';
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { KEY_OS } from './shortcutMatch';
import { needsQuotedFontBlock } from './editorTextStyle';
import { keepInnerRuns, serializeAlignedBlock } from './editorAlignment';
import { detectDeviceOs } from './deviceFingerprint';

function breaksOnly(node: ProseMirrorNode): boolean {
  let only = node.childCount > 0;
  node.forEach((child) => {
    if (child.type.name !== 'hardBreak') only = false;
  });
  return only;
}

/**
 * Markdown has no indent for a paragraph: markdown-it trims the spaces at the
 * start of a paragraph and after a line break, so a typed indent was lost on
 * the next load (GitHub #273). The run at the start of the paragraph is
 * written as `&nbsp;`, because markdown-it's trim also removes a literal
 * non-breaking space there. After a line break a literal one is enough, since
 * the break rule trims only plain spaces and tabs. Both load back as
 * non-breaking spaces, which this also matches, so the indent survives every
 * later save.
 *
 * A run of spaces inside a line is collapsed to one by the HTML step of the
 * load (GitHub #402). It is written as one plain space, which keeps a wrap
 * point, and literal non-breaking spaces for the rest, which HTML keeps.
 * Inline code is left alone: its text is copied out exactly as written.
 */
const LEADING_INDENT = /^[ \u00a0]+/;
function renderIndentedInline(state: any, node: ProseMirrorNode): void {
  let lead = 0;
  let lineStart = true;
  const children: ProseMirrorNode[] = [];
  node.forEach((child, _offset, index) => {
    if (child.isText) {
      const code = child.marks.some((mark) => mark.type.spec.code);
      const run = lineStart && !code ? LEADING_INDENT.exec(child.text!)?.[0].length ?? 0 : 0;
      if (run > 0) {
        if (index === 0) lead = run;
        else children.push(child.type.schema.text('\u00a0'.repeat(run), child.marks));
      }
      const rest = child.text!.slice(run);
      if (rest) children.push(keepInnerRuns(child, rest));
      lineStart = false;
      return;
    }
    lineStart = child.type.name === 'hardBreak';
    children.push(child);
  });
  // The write runs even when it adds nothing, so the pending block separator
  // and any quote prefix are out before the first mark opens. tiptap-markdown
  // records where a bold, italic, strike or highlight run starts before that
  // flush, and its whitespace trim would otherwise eat the `> ` prefix and
  // save a callout's first body line outside the callout.
  state.write('&nbsp;'.repeat(lead));
  renderInlineWithBadges(state, node.copy(Fragment.fromArray(children)));
}

/**
 * On a phone the editor draws a paragraph as `<pn-p>`, not `<p>` (GitHub
 * #345). A keyboard's own Select all and Copy keys (HeliBoard, WM Keyboard)
 * read the text from the web engine and skip the copy handler. Chromium puts
 * two line breaks after every `<p>`, and WebKit does so when its bottom margin
 * is large (Relaxed), so one empty line came out as three. Any other block
 * gives one break. Only the screen changes: saved notes, copy and export use
 * the schema's renderHTML, which still writes `<p>`.
 */
const PHONE_PARAGRAPH_TAG = 'pn-p';
const PHONE_OS = new Set(['Android', 'iPhone', 'iPad']);

// Markdown collapses empty paragraphs into block separators. The &nbsp;
// placeholder survives until NbspParagraphCleaner removes it on load.
// TipTap returns fresh storage on each access, so the serializer belongs
// in addStorage() with StarterKit's paragraph disabled.
export const ParagraphWithMarkdown = Paragraph.extend({
  parseHTML() {
    return [...(this.parent?.() ?? []), { tag: PHONE_PARAGRAPH_TAG }];
  },

  addNodeView() {
    if (!PHONE_OS.has(detectDeviceOs())) return null;
    const own = this.options.HTMLAttributes;
    return ({ node, HTMLAttributes }) => {
      let current = node;
      const dom = document.createElement(PHONE_PARAGRAPH_TAG);
      dom.setAttribute('role', 'paragraph');
      for (const [name, value] of Object.entries(mergeAttributes(own, HTMLAttributes))) {
        if (value != null && value !== false) dom.setAttribute(name, String(value));
      }
      // A new alignment or indent draws the paragraph again; a text edit does not.
      return {
        dom,
        contentDOM: dom,
        update(next) {
          if (!next.sameMarkup(current)) return false;
          current = next;
          return true;
        },
      };
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any, parent: any, index: number) {
          if (serializeAlignedBlock(state, node, parent, index, needsTextBlockHtml(node, parent))) return;
          // The empty line kept in front of the footnote section is the
          // editor's, not the note's: it writes nothing.
          // `parent` is a Fragment when a copy serializes a selection.
          const next = parent && index + 1 < parent.childCount ? parent.child(index + 1) : null;
          if (node.content.size === 0 && next?.type.name === 'footnotes') return;
          if (node.content.size === 0) {
            state.write('&nbsp;');
          } else if (breaksOnly(node)) {
            // A hard break writes nothing unless text follows it, so a
            // paragraph of breaks alone saved as nothing and drew as N + 1
            // lines. It is written as that many empty paragraphs instead.
            for (let i = 0; i <= node.childCount; i++) {
              if (i > 0) state.closeBlock(node);
              state.write('&nbsp;');
            }
          } else {
            renderIndentedInline(state, node);
          }
          state.closeBlock(node);
        },
        parse: {
          // A tight list item's paragraph is written without its <p>, so its
          // text keeps markdown-it's newline when a nested list or other
          // block follows it. A load collapses that newline; a paste keeps
          // whitespace and would turn it into a line break at the end of the item.
          updateDOM(element: HTMLElement) {
            // ProseMirror collapses runs of spaces unless the DOM marks them as preformatted.
            element.querySelectorAll<HTMLElement>('code:not(pre code)').forEach((code) => { code.style.whiteSpace = 'pre'; });
            element.querySelectorAll('li').forEach((item) => {
              item.childNodes.forEach((child) => {
                const next = child.nextSibling;
                if (child.nodeType === Node.TEXT_NODE && next instanceof HTMLElement && NESTED_BLOCK_TAGS.has(next.tagName)) {
                  child.textContent = child.textContent!.replace(/\n$/, '');
                }
              });
            });
          },
        },
      },
    };
  },
});

const NESTED_BLOCK_TAGS = new Set(['UL', 'OL', 'P', 'PRE', 'BLOCKQUOTE', 'DIV', 'TABLE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR']);

/**
 * Hard break with tiptap-markdown's own spec, plus one write after the break:
 * it puts the next line's quote prefix out before that line's first mark
 * opens, for the same reason renderIndentedInline writes before rendering.
 * Without it, a Shift+Enter line inside a callout that opens with bold would
 * save outside the callout. A trailing break still writes nothing, and a break in a
 * table cell stays inline HTML, both as the library does it.
 */
const ONE_LINE_PARENTS = new Set(['heading', 'calloutTitle']);

export const HardBreakWithMarkdown = HardBreak.extend({
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any, parent: any, index: number) {
          for (let i = index + 1; i < parent.childCount; i++) {
            if (parent.child(i).type !== node.type) {
              // A table row, a heading and a callout title each live on one
              // markdown line, so a break inside them stays inline HTML.
              if (state.inTable || ONE_LINE_PARENTS.has(parent.type.name)) {
                state.write(getHTMLFromFragment(Fragment.from(node), node.type.schema));
              } else {
                state.write('\\\n');
                state.write('');
              }
              return;
            }
          }
        },
        parse: {
          // Keep default markdown-it break parsing.
        },
      },
    };
  },
});

/**
 * prosemirror-markdown's `esc`, byte for byte, except where its output read
 * back as something else:
 * - An underscore run stays raw only between two letters or digits. The
 *   library judged each underscore by its neighbours and counted `_` as a word
 *   character, so `__init__` saved as `\__init_\_` and reloaded as an italic.
 * - `1) ` opens an ordered list just as `1. ` does, so it is escaped at a line
 *   start too. So does a line that is only `+`, `1.` or `1)`: an empty item.
 * - A literal entity such as `&amp;` keeps its ampersand, which markdown would
 *   otherwise decode.
 * - A `==` that could open a highlight is escaped (`x\==1`), so `x==1 or y==2`
 *   does not read back highlighted. `a == b` stays raw: a run may not open on
 *   a space. A line of only `=` is escaped at a line start, where it would
 *   turn the line above into a heading.
 * - The text after a hard break starts a line too (see TextWithMarkdown).
 * - A `$` or a `||` that would open a formula or a spoiler is escaped (see
 *   escapeSyntaxPairs), and so is a `$$` at a line start, which opens a
 *   formula block whose closing line may come much later (beta #240 item 10).
 */
const ENTITY = /&(?=#\d+;|#x[0-9a-f]+;|[a-z][a-z0-9]*;)/gi;
const ALNUM = /[A-Za-z0-9]/;

// Escaping a delimiter can expose another pair to its left. Keep pending
// openers until a closer consumes them or a literal delimiter blocks them.
// A table cell escapes its own pipes later in escapeCellPipes.
function escapeSyntaxPairs(s: string, spoilers: boolean): string {
  if (!s.includes('$') && !(spoilers && s.includes('||'))) return s;
  const math: number[] = [];
  const pipes: number[] = [];
  const escape = new Set<number>();
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\') {
      i++;
    } else if (s[i] === '$') {
      if (i > 0 && !/[\s\\]/.test(s[i - 1]!) && !/\d/.test(s[i + 1] ?? '')) {
        // Adjacent dollars cannot pair until the second one is escaped.
        // A dollar following a backslash can open, but earlier openers skip it.
        const skipped = math[math.length - 1] === i - 1 && s[i - 2] === '\\';
        if (skipped) math.pop();
        while (math.length && math[math.length - 1]! < i - 1) escape.add(math.pop()!);
        if (skipped) math.push(i - 1);
      }
      if (!/\s/.test(s[i + 1] ?? ' ')) math.push(i);
      else if (s[i - 1] !== '\\') math.length = 0;
    } else if (spoilers && s[i] === '|' && s[i + 1] === '|') {
      if (i > 0 && !/[\s\\]/.test(s[i - 1]!) && s[i + 2] !== '|') {
        while (pipes.length) {
          const at = pipes.pop()!;
          escape.add(at);
          escape.add(at + 1);
        }
      }
      if (!/[|\\]/.test(s[i - 1] ?? '') && !/[\s|]/.test(s[i + 2] ?? ' ')) pipes.push(i);
      else pipes.length = 0;
      i++;
    }
  }
  if (!escape.size) return s;
  return s.replace(/[$|]/g, (char, at: number) => escape.has(at) ? '\\' + char : char);
}

function escapeMarkdownText(str: string, startOfLine: boolean, inTable = false): string {
  str = str.replace(ENTITY, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  str = str.replace(/[`*\\~[\]]/g, '\\$&');
  str = str.replace(/=(?==(?![\s=]))/g, '\\=');
  str = str.replace(/_+/g, (run, i: number) =>
    ALNUM.test(str[i - 1] ?? '') && ALNUM.test(str[i + run.length] ?? '') ? run : run.replace(/_/g, '\\_'),
  );
  if (startOfLine) {
    str = str
      .replace(/^(\+(?=[ ]|$)|[-*>])/, '\\$&')
      .replace(/^(\s*)(#{1,6})(\s|$)/, '$1\\$2$3')
      .replace(/^(\s*\d+)([.)])\s/, '$1\\$2 ')
      .replace(/^(\s*\d+)([.)])$/, '$1\\$2')
      .replace(/^(\s*)(=+\s*)$/, '$1\\$2')
      .replace(/^(\s*)\$\$/, '$1\\$$$$');
  }
  return escapeSyntaxPairs(str, !inTable);
}

export const TextWithMarkdown = Text.extend({
  addStorage() {
    return {
      markdown: {
        // MarkdownSerializerState.text with the escape above in place of `esc`.
        // Text right after a hard break starts a markdown line, though not a
        // block: without the line-start escapes, `1. `, `- ` or `---` typed
        // after Shift+Enter reads back as a list or a heading.
        serialize(state: any, node: ProseMirrorNode, parent: ProseMirrorNode, index: number) {
          if (state.inAutolink) {
            state.text(node.text!, false);
            return;
          }
          const afterBreak = index > 0 && parent.child(index - 1).type.name === 'hardBreak';
          const lines = node.text!.split('\n');
          for (let i = 0; i < lines.length; i++) {
            state.write();
            state.out += escapeMarkdownText(lines[i]!, state.atBlockStart || (afterBreak && i === 0), !!state.inTable);
            if (i !== lines.length - 1) state.out += '\n';
          }
        },
        parse: {
          // Handled by markdown-it.
        },
      },
    };
  },
});

const HTML_TEXT_CONTAINERS = new Set(['doc', 'blockquote', 'callout', 'columnsCol']);
const HTML_TEXT_MARKS = new Set(['bold', 'italic', 'strike', 'underline', 'subscript', 'superscript', 'textStyle', 'code']);
const START_PUNCTUATION = /^[\p{P}\p{S}]/u;
const END_PUNCTUATION = /[\p{P}\p{S}]$/u;
const START_WORD = /^[^\s\p{P}\p{S}]/u;
const END_WORD = /[^\s\p{P}\p{S}]$/u;

// Next to a word, Markdown moves an emphasis delimiter past the colon
// or bracket of a badge. Use paired tags for that mark in this block so
// the badge token and the surrounding word both survive the next load.
export function renderInlineWithBadges(state: {
  marks: Record<string, unknown>;
  renderInline(node: ProseMirrorNode): void;
}, node: ProseMirrorNode): void {
  const marks = state.marks;
  for (let i = 0; i < node.childCount; i++) {
    const badge = node.child(i);
    if (badge.type.name !== 'inlineBadge') continue;
    const before = node.maybeChild(i - 1);
    const after = node.maybeChild(i + 1);
    for (const mark of badge.marks) {
      const name = mark.type.name;
      const tag = name === 'italic' ? 'em' : name === 'bold' ? 'strong' : name === 'strike' ? 's' : null;
      if (!tag) continue;
      if ((before && !mark.isInSet(before.marks) && END_WORD.test(before.text ?? '')) ||
          (after && !mark.isInSet(after.marks) && START_WORD.test(after.text ?? ''))) {
        if (state.marks === marks) state.marks = { ...marks };
        state.marks[name] = { open: `<${tag}>`, close: `</${tag}>`, mixable: true };
      }
    }
  }
  try { state.renderInline(node); } finally { state.marks = marks; }
}

function needsTextBlockHtml(node: ProseMirrorNode, parent?: ProseMirrorNode): boolean {
  // The standalone list reader only recognizes HTML paragraphs with alignment.
  if (!parent?.type || !HTML_TEXT_CONTAINERS.has(parent.type.name)) return false;
  let needsHtml = false;
  for (let i = 0; i < node.childCount; i++) {
    const run = node.child(i);
    if (!run.isText || run.marks.some((mark) => !HTML_TEXT_MARKS.has(mark.type.name))) return false;
    if (run.marks.some((mark) => mark.type.name === 'textStyle' && needsQuotedFontBlock(mark.attrs.fontFamily))) {
      needsHtml = true;
    }
    const bold = run.marks.find((mark) => mark.type.name === 'bold');
    if (!bold) continue;
    const before = node.maybeChild(i - 1);
    const after = node.maybeChild(i + 1);
    // A Markdown delimiter cannot flank punctuation on the word side.
    if (before && !bold.isInSet(before.marks) && END_WORD.test(before.text ?? '')
      && START_PUNCTUATION.test(run.text!.trimStart())) needsHtml = true;
    if (after && !bold.isInSet(after.marks) && START_WORD.test(after.text ?? '')
      && END_PUNCTUATION.test(run.text!.trimEnd())) needsHtml = true;
  }
  return needsHtml;
}

/**
 * Heading with the same alignment-aware markdown spec as the paragraph above.
 *
 * Registered standalone (StarterKit gets `heading: false`) purely so it can
 * carry that spec. Without it, `setTextAlign` on a heading would appear to
 * work and then be silently dropped on the next save - alignment that only
 * survives until reload is worse than no alignment at all, because nothing
 * tells the user it was lost.
 */
export const HeadingWithMarkdown = Heading.extend({
  // TipTap's own Mod-Alt-1 to 6 stays; off Apple, Ctrl+Shift+1 to 6 is the
  // key that works where AltGr+digit types a character.
  addKeyboardShortcuts() {
    const keys = { ...this.parent?.() };
    if (KEY_OS === 'pc') {
      for (const level of this.options.levels) {
        keys[`Mod-Shift-${level}`] = () => this.editor.commands.toggleHeading({ level });
      }
    }
    return keys;
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any, parent: any, index: number) {
          if (serializeAlignedBlock(state, node, parent, index, needsTextBlockHtml(node, parent))) return;
          state.write(state.repeat('#', node.attrs.level) + ' ');
          const contentStart = state.out.length;
          renderInlineWithBadges(state, node);
          // CommonMark treats a trailing `#` run after space or tab (or
          // filling the line after the opening `## `) as an optional closing
          // sequence and drops it. Escaping the first `#` keeps it literal.
          const content = state.out.slice(contentStart);
          if (/(?:^|[ \t])#+[ \t]*$/.test(content)) {
            state.out = state.out.slice(0, contentStart) + content.replace(/(^|[ \t])(#+[ \t]*)$/, '$1\\$2');
          }
          state.closeBlock(node);
        },
        parse: {
          // Keep default markdown-it heading parsing.
        },
      },
    };
  },
});

/**
 * Strike with `mixable: true` on its markdown serializer.
 *
 * tiptap-markdown omits `mixable: true` on strike, so prosemirror-markdown
 * closes `~~` before any nested mark (bold, italic, link, highlight) and
 * reopens it inside. When a space sits at that boundary the closing `~~`
 * lands after the space, where GFM will not close a strike run, so the
 * delimiters read back as literal text.
 */
export const StrikeWithMarkdown = Strike.extend({
  addStorage() {
    return {
      markdown: {
        serialize: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
        parse: {
          // Handled by markdown-it.
        },
      },
    };
  },
});

/**
 * Underline with `mixable: true` on its markdown serializer.
 *
 * tiptap-markdown's generic HTML mark fallback omits `mixable: true`, so
 * prosemirror-markdown splits an outer highlight or color span around
 * `<u>underline</u>` and expels the preceding space out of `<mark>`, leaving
 * an unhighlighted gap in the rendered sentence.
 */
export const UnderlineWithMarkdown = Underline.extend({
  addStorage() {
    return {
      markdown: {
        serialize: { open: '<u>', close: '</u>', mixable: true },
        parse: {
          // Handled by markdown-it (html: true).
        },
      },
    };
  },
});

/**
 * Ordered list serializer that keeps a start of `0`.
 *
 * tiptap-markdown uses `node.attrs.start || 1`, which coerces `0` to `1`
 * and silently renumbers zero-based lists on reopen. Everything else mirrors
 * its serializer, including alternating `. ` and `) ` between adjacent lists.
 */
export const OrderedListWithMarkdown = OrderedList.extend({
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: ProseMirrorNode, parent: ProseMirrorNode, index: number) {
          const start = typeof node.attrs['start'] === 'number' ? node.attrs['start'] : 1;
          const maxW = String(start + node.childCount - 1).length;
          const space = state.repeat(' ', maxW + 2);
          let adjacent = 0;
          while (index - adjacent > 0 && parent.child(index - adjacent - 1).type.name === node.type.name) {
            adjacent++;
          }
          const separator = adjacent % 2 ? ') ' : '. ';
          state.renderList(node, space, (i: number) => {
            const nStr = String(start + i);
            return state.repeat(' ', maxW - nStr.length) + nStr + separator;
          });
        },
        parse: {
          // Handled by markdown-it.
        },
      },
    };
  },
});
