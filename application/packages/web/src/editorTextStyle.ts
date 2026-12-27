import { escapeHtml } from './escapeHtml';
import { notifyFontStack } from './noteFont';
import { getStyleProperty, isValidCSSStyleValue } from '@tiptap/core';
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style';

/**
 * Text color support.
 *
 * The Color extension stores the chosen color as the `color` attribute on
 * the TextStyle mark. tiptap-markdown ships no serializer for that mark,
 * so without this getMarkdown() would either drop the color silently or
 * throw ("no serializer for mark type textStyle"). We add one here.
 *
 * Color has no native markdown syntax, so we serialize it as an inline
 * HTML <span style="color:..."> - valid CommonMark and the only portable
 * representation. The span is emitted ONLY when a color is actually set,
 * so notes without color round-trip to byte-identical clean markdown.
 *
 * Re-import / paste round-trips automatically: Markdown({ html: true })
 * feeds the raw span to ProseMirror's DOMParser, which matches the
 * TextStyle/Color parseHTML rules and rebuilds the mark.
 *
 * The HTML export and burn-after-reading viewer render this span via
 * markdownRender.ts, which independently allowlists the `color` value
 * (sanitizeColor) so an untrusted note can't smuggle other styles.
 */
/**
 * Turn off tiptap-markdown's own delimiter trim for a mark whose `open` is a
 * function. Call it first thing in that `open`.
 *
 * `expelEnclosingWhitespace` drives two layers. prosemirror-markdown moves
 * whitespace out of the mark node by node, which is correct for any `open`.
 * tiptap-markdown (0.9.0) adds a second pass that stores `info.open` as a
 * string delimiter and splices it through the output by emphasis rules. Given
 * a function, it wrote the function's source into the note and cut
 * `fn.length` characters (#672). That pass only matters for `*` and `_`, so
 * an empty delimiter, which makes every one of its splices a no-op, is the
 * right value for an HTML tag or `==`. The entry was pushed just before
 * `open` runs, and close copies it, so clearing it here covers both ends.
 */
export function skipDelimiterTrim(state: unknown): void {
  const top = (state as { inlines?: { delimiter?: unknown; end?: number }[] }).inlines?.at(-1);
  if (top && typeof top.delimiter === 'function' && top.end === undefined) top.delimiter = '';
}

/**
 * Counterpart to `skipDelimiterTrim`, called from `close`.
 *
 * tiptap-markdown's `MarkdownSerializerState` only pops one finished entry per
 * `render()` call, so when two `expelEnclosingWhitespace` marks close
 * back-to-back inside an outer mark (for example `***both***` inside a
 * colored highlight or colored text span), the second close pops the already
 * finished inner entry and leaves the outer `**` entry orphaned on
 * `state.inlines`. When our `<mark>` or `<span>` later closes, `markString`
 * pops that orphaned `**` and attaches `end` to `</mark>`, causing
 * `trimInline` to shift `**` across `</mark>` (`You can** mark>`).
 *
 * ProseMirror closes marks in strict LIFO order, so anything sitting above our
 * own `delimiter === ''` entry when we close is guaranteed to be a leaked
 * orphan from inside this mark. Dropping down to and including our own entry
 * keeps any genuinely enclosing mark (such as `**<mark>x</mark> y**`) intact
 * while preventing `trimInline` from ever touching our closing tag.
 */
export function finishSkipDelimiterTrim(state: unknown): void {
  const inlines = (state as { inlines?: { delimiter?: unknown; end?: number }[] }).inlines;
  if (!Array.isArray(inlines) || inlines.length === 0) return;
  for (let i = inlines.length - 1; i >= 0; i--) {
    if (inlines[i]?.delimiter === '') {
      inlines.splice(i);
      return;
    }
  }
  // Fallback if an entry was cleared externally: neutralize the just-closed top
  // entry so `trimInline` is a no-op on our closing tag.
  const top = inlines.at(-1);
  if (top && top.end !== undefined) top.delimiter = '';
}

/** Attributes FontSize, FontFamily and Color all hang off the one textStyle mark. */
type TextStyleAttrs = {
  color?: string | null;
  fontSize?: string | null;
  fontFamily?: string | null;
};

/** Names with an apostrophe need their original double quotes in CSS. */
function normalizeFontQuotes(value: string): string {
  return value.replace(/(^|,\s*)"([a-zA-Z0-9 -]+)"(?=\s*(?:,|$))/g, "$1'$2'");
}

export function needsQuotedFontBlock(value: unknown): boolean {
  return typeof value === 'string' && safeTextStyleValue(value) && normalizeFontQuotes(value).includes('"');
}

/**
 * Build the inline `style` value for a textStyle mark.
 *
 * ALL THREE attributes have to be listed here. They share a single mark, and
 * this serializer is the only thing that puts any of them into stored markdown
 * - an attribute missing from this function round-trips as nothing and is
 * silently dropped on the next save, which is exactly how font size and family
 * would have behaved had they been registered without touching this.
 *
 * Returns '' when the mark carries nothing, which is the signal for open/close
 * to emit no span at all. Double quotes are escaped because the value lands
 * inside a double-quoted HTML attribute (font stacks are the realistic source
 * of one, e.g. a family containing "Times New Roman").
 */
function textStyleCss(attrs: TextStyleAttrs): string {
  const parts: string[] = [];
  for (const [prop, value] of [
    ['color', attrs.color],
    ['font-size', attrs.fontSize],
    ['font-family', attrs.fontFamily],
  ]) {
    if (!value || !safeTextStyleValue(value)) continue;
    // Matching quotes around an ordinary name can use the portable spelling.
    const css = prop === 'font-family' ? normalizeFontQuotes(value) : value;
    parts.push(`${prop}: ${css}`);
  }
  return escapeHtml(parts.join('; '));
}

/** A single value must fit on one Markdown line and in one CSS declaration. */
function safeTextStyleValue(value: string): boolean {
  return isValidCSSStyleValue(value) && !/[<>\p{Cc}]|url\s*\(/iu.test(value);
}

function styleAttribute(key: keyof TextStyleAttrs, property: string) {
  return {
    default: null,
    parseHTML(element: HTMLElement) {
      const css = element.style.getPropertyValue(property);
      if (!safeTextStyleValue(css)) return null;
      const raw = getStyleProperty(element, property);
      return raw && safeTextStyleValue(raw) ? raw : css;
    },
    renderHTML(attrs: TextStyleAttrs) {
      const value = attrs[key];
      if (!value || !safeTextStyleValue(value)) return {};
      if (key === 'fontFamily') notifyFontStack(value);
      return { style: `${property}: ${value}` };
    },
  };
}

export const TextStyleColor = Color.extend({
  addGlobalAttributes() {
    return [{ types: this.options.types, attributes: { color: styleAttribute('color', 'color') } }];
  },
});

export const TextStyleFontSize = FontSize.extend({
  addGlobalAttributes() {
    return [{ types: this.options.types, attributes: { fontSize: styleAttribute('fontSize', 'font-size') } }];
  },
});

export const TextStyleFontFamily = FontFamily.extend({
  addGlobalAttributes() {
    return [{ types: this.options.types, attributes: { fontFamily: styleAttribute('fontFamily', 'font-family') } }];
  },
});

export const TextStyleMarkdown = TextStyle.extend({
  addStorage() {
    return {
      markdown: {
        serialize: {
          open(state: unknown, mark: { attrs: TextStyleAttrs }) {
            skipDelimiterTrim(state);
            const css = textStyleCss(mark.attrs);
            return css ? `<span style="${css}">` : '';
          },
          close(state: unknown, mark: { attrs: TextStyleAttrs }) {
            finishSkipDelimiterTrim(state);
            // Must mirror open() exactly: emitting a closing tag for a span
            // that was never opened corrupts the document.
            return textStyleCss(mark.attrs) ? '</span>' : '';
          },
          mixable: true,
          expelEnclosingWhitespace: true,
        },
        parse: {
          // Handled by markdown-it (html: true) -> ProseMirror DOMParser.
        },
      },
    };
  },
});
