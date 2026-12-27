/**
 * The scrub of a raw HTML block: DOMPurify with our lists first, then our own
 * walk, repeated until a pass changes nothing. sanitizeEditorHtml is the one
 * way in; the lists and the walk stay private to this module.
 */
import DOMPurify, { type Config, type DOMPurify as DOMPurifyInstance } from 'dompurify';
import { allowedImageSource } from '../markdownFolder/assetSource';
import { escapeHtml } from '../escapeHtml';
import { stripUrlControls, sanitizeLinkHref } from './safeValues';

/**
 * Neutralize an HTML block before it is passed through to the page.
 *
 * The editor writes real HTML for the things markdown cannot express -
 * tables it cannot draw as a pipe table, aligned blocks, an aligned task
 * list - and this renderer hands those straight to the burn viewer's
 * `dangerouslySetInnerHTML` and to the exported .html file. The block is
 * SENDER-supplied for a burn note (anyone can type raw HTML into the
 * markdown source view), so it is scrubbed on the way through.
 *
 * On the app origin the CSP does the heavy lifting already: `script-src`
 * carries no `unsafe-inline`, so an `onclick` never fires there. An exported
 * .html file carries its own policy (`export.ts`, `default-src 'none'`), so
 * the scrub is the second wall there, and the only one in a viewer that
 * ignores a meta policy. It is also the one defence against what no CSP
 * stops: a `position: fixed` overlay impersonating the app's own UI.
 *
 * Two lists run in turn. DOMPurify's allow-list runs first
 * (`PURIFY_CONFIG`): it keeps every `data-*` attribute, but a new attribute
 * that a TipTap upgrade starts to write and that is not `data-*` must go into
 * its `ADD_ATTR`, or the block loses it. It also drops what the editor never
 * writes: an element outside its HTML list (its text stays), a comment,
 * `contenteditable`, and a picture address with a scheme off its list
 * (`blob:`, `cid:`). The walk of cleanEditorHtml then removes what no editor
 * feature emits, a denylist, as before.
 */
// Properties that let inline content reposition or overlay other content,
// which is how a crafted note or a stranger's burn note would build a
// clickjacking overlay on the origin that holds the phrase. `inset` is the
// shorthand for top/right/bottom/left; `translate`/`rotate`/`scale` are the
// individual transform properties (CSS Transforms Level 2) that do what
// `transform` does; the `offset` family (CSS Motion Path) moves a static
// element along a path, which is a transform under another name. The test
// runs on the name as the CSS tokenizer reads it, with a vendor prefix
// stripped, because `-webkit-transform` is the same property. `margin` is
// deliberately NOT here: the renderer emits `margin` in its own favicon image
// styles, and a nudge is not an overlay; the positioning vectors above are
// the real risk.
const UNSAFE_CSS_PROPS =
  /^(position|z-index|top|right|bottom|left|inset|transform|translate|rotate|scale|offset|offset-path|offset-distance|offset-position|offset-anchor|offset-rotate|pointer-events)$/i;

// The CSS functions that take an address. `url()` is the usual one;
// `image-set()` and `image()` take a bare quoted string as an address as
// well, and `src()` is `url()` with a string. A declaration that holds any
// of them is dropped from a kept style, so a style never names something to
// load. The prefixed `-webkit-image-set(` ends in the same name.
const CSS_ADDRESS_FN = /(?:url|src|image(?:-set)?)\s*\(/i;

/**
 * A declaration as the CSS tokenizer reads it: a backslash escape (`\70`,
 * `\70 `, `\p`) is one character, so `pos\69 tion` reaches the engine as
 * `position`, and the name test has to see that form rather than the bytes
 * in the attribute. One pass, on purpose: an escape that decodes to a
 * backslash is a literal backslash to the engine and never a second escape,
 * so a second pass here would see `position` where the browser does not.
 */
function cssUnescape(text: string): string {
  return text.replace(
    /\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\n\r\f])?|([^\n\r\f]))/gi,
    (_m: string, hex: string | undefined, ch: string | undefined) => {
      if (hex === undefined) return ch ?? '';
      const cp = parseInt(hex, 16);
      return cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)
        ? '\uFFFD'
        : String.fromCodePoint(cp);
    },
  );
}

// The only classes a rendered surface styles inside passed-through HTML: a
// spoiler the editor wrote into a table cell or an aligned block. Every other
// class goes, because the burn viewer runs on the app origin with the app's
// stylesheet loaded, and its utilities (`fixed`, `inset-0`, `z-50`) build the
// same overlay the style denylist refuses.
const KEPT_CLASSES = new Set(['pn-spoiler', 'pn-spoiler-text']);

// Attributes that open an element in the browser's top layer, above every
// container, so `contain: paint` on the burn card does not hold them: a
// stranger's note covered the whole page after one click. The editor writes
// none of them.
const TOP_LAYER_ATTRS = new Set(['popover', 'popovertarget', 'popovertargetaction', 'command', 'commandfor', 'interestfor']);

// The elements a raw HTML block loses with their content (the reasons are at
// the walk in cleanEditorHtml); `input type="image"` goes there too.
const REMOVED_ELEMENTS = [
  'script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form', 'noscript', 'template', 'dialog',
  'svg', 'math', 'xmp', 'noembed', 'noframes', 'plaintext', 'textarea', 'title', 'map', 'area',
];

// The attributes a raw HTML block always loses, besides every `on` handler
// and the `id` and `name` of the walk. `action` and `formaction` name the
// address a button or a field sends to, and the editor writes neither.
const REMOVED_ATTRS = new Set(['usemap', 'action', 'formaction', 'data-pn-ninja-help', ...TOP_LAYER_ATTRS]);

/**
 * DOMPurify's settings for a raw HTML block: HTML only, our lists of removed
 * elements and attributes, and the schemes of our own pictures (`pn:img/`, an
 * asset address the walk then checks). `target` and the editor's `colwidth`
 * stay, as before. The walk in
 * cleanEditorHtml applies the rest of our allow-list after it: KEPT_CLASSES,
 * the style filter, sanitizeLinkHref and allowedImageSource.
 */
const PURIFY_CONFIG: Config = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: REMOVED_ELEMENTS,
  ADD_FORBID_CONTENTS: REMOVED_ELEMENTS,
  FORBID_ATTR: ['id', 'name', ...REMOVED_ATTRS],
  ADD_ATTR: ['target', 'colwidth'],
  // DOMPurify's own rule with fewer schemes, plus ours.
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|pn|asset):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
};

// An instance of our own: mermaid adds hooks to the default one, and they
// must not change what a note block keeps. Its document is an inert one,
// never the page's, so its work touches nothing that is drawn.
let purifier: DOMPurifyInstance | null = null;

/** A parsed raw HTML block through DOMPurify. Where it cannot run, it throws, and the block shows as text. */
function purifyInPlace(root: HTMLElement): void {
  purifier ??= DOMPurify({
    document: new DOMParser().parseFromString('', 'text/html'),
    DocumentFragment, HTMLTemplateElement, Node, Element, NodeFilter, NamedNodeMap, HTMLFormElement, DOMParser,
    trustedTypes: undefined,
  });
  if (!purifier.isSupported) throw new Error('DOMPurify cannot run here');
  purifier.sanitize(root, { ...PURIFY_CONFIG, IN_PLACE: true });
}

/**
 * The attributes that load an address with no click: a picture, its
 * candidates, a video poster, a table background. Each goes by the rule of a
 * Markdown picture (`allowedImageSource`, beta issue 86): text never chooses
 * a desktop asset address.
 */
const LOADING_ATTRS = new Set(['src', 'srcset', 'poster', 'background']);

/** The addresses a loading attribute names: one, or the candidates of a `srcset`. */
function loadingSources(name: string, value: string): string[] {
  if (name !== 'srcset') return [value];
  // Both readings: the standard's, where an address is a run with no white
  // space and may hold a comma (`http://a,b@asset.localhost/x 1x` is one
  // address, beta #216 item 4), and a cut at every comma, so an engine that
  // reads it either way is asked about.
  const cut = value.split(',').map((candidate) => candidate.trim().split(/\s+/)[0] ?? '');
  return [...srcsetAddresses(value), ...cut].filter(Boolean);
}

/** The candidate addresses of a `srcset`, as the HTML standard parses one. */
function srcsetAddresses(value: string): string[] {
  const out: string[] = [];
  const space = /[\t\n\f\r ]/;
  let i = 0;
  while (i < value.length) {
    while (i < value.length && (space.test(value[i]!) || value[i] === ',')) i++;
    const start = i;
    while (i < value.length && !space.test(value[i]!)) i++;
    const address = value.slice(start, i);
    if (!address) break;
    // An address that ends in commas ends its candidate there.
    if (address.endsWith(',')) {
      out.push(address.replace(/,+$/, ''));
      continue;
    }
    out.push(address);
    // The descriptors run to the next comma outside parentheses.
    let depth = 0;
    for (; i < value.length; i++) {
      const c = value[i];
      if (c === '(') depth++;
      else if (c === ')') depth = Math.max(0, depth - 1);
      else if (c === ',' && depth === 0) { i++; break; }
    }
  }
  return out;
}

// How often a block is cleaned before it is given up on. An editor block is
// stable after the first pass, so the second one only confirms it.
const CLEAN_PASSES = 8;

/**
 * The page parses the returned string again, so a block is cleaned until a
 * pass changes nothing: the tree that is drawn is then the tree that was
 * cleaned. A block that does not settle is shown as text, and so is one that
 * DOMPurify refuses with a throw: in place it cannot remove the root, and it
 * removes an element with no element child whose markup and text both look
 * like a tag (an escaped `&lt;b` beside a comment), the root included.
 */
export function sanitizeEditorHtml(html: string): string {
  let current = html;
  try {
    for (let pass = 0; pass < CLEAN_PASSES; pass++) {
      const next = cleanEditorHtml(current);
      if (next === current) return next;
      current = next;
    }
  } catch (err) {
    // Text, as for a block that does not settle; the cause goes to the console.
    console.warn('[render] raw HTML block shown as text:', err);
  }
  return escapeHtml(html);
}

/**
 * The body of a parsed document, read so that no element of the parsed text
 * can stand in for it. A named element is a member of its document and
 * answers before the document's own: in a block that holds
 * `<img name="body">`, `doc.body` is that picture (beta #208).
 */
export function parsedBody(doc: Document): HTMLElement {
  return Document.prototype.querySelector.call(doc, 'body') as HTMLElement;
}

let preBreakAdded: boolean | null = null;

/** Whether this engine's serializer still writes the line break back after
 *  `<pre>`, as the standard once said: then nothing needs adding. */
function serializerAddsPreBreak(doc: Document): boolean {
  if (preBreakAdded === null) {
    const pre = doc.createElement('pre');
    pre.textContent = '\nx';
    preBreakAdded = pre.outerHTML === '<pre>\n\nx</pre>';
  }
  return preBreakAdded;
}

function cleanEditorHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const root = parsedBody(doc);
  // DOMPurify cleans the parsed tree first, in place, with our own lists; the
  // walk below then applies our rules to what it kept, so each rule is checked
  // twice. In place, because a parse of its own would drop one more line
  // break after each `<pre>` (see the end of the walk).
  purifyInPlace(root);
  // `noscript` is here for a reason the others are not: this parser runs with
  // scripting disabled, so it reads the element's content as markup and an
  // attribute inside it as an attribute, while the browser that renders the
  // serialized output reads the same bytes as text. Anything left inside one
  // therefore re-parses differently on the other side, handlers included.
  //
  // `template` too: its content is a separate fragment the walk below never
  // enters, and a file opened from disk activates a declarative shadow root,
  // so a form or a handler inside one came back whole in an HTML export.
  // `dialog` opens in the top layer like a popover.
  //
  // The second line holds what the editor never writes in a block: foreign
  // content (`svg`, `math`), the elements whose content is read as text
  // (`xmp`, `noembed`, `noframes`, `plaintext`, `textarea`, `title`), and an
  // image map, whose `area` is a link that is not an `a`.
  root.querySelectorAll(`${REMOVED_ELEMENTS.join(',')},input[type="image"]`).forEach((el) => el.remove());
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || REMOVED_ATTRS.has(name)) {
        el.removeAttribute(attr.name);
      } else if (name === 'id' || name === 'name') {
        // A named element is a member of the page it is drawn in, and a
        // named member answers before the page's own: with
        // `<img name="createElement">` on screen, `document.createElement`
        // is that picture, the next render throws and the app is blank. An
        // `id` does the same to a name the app looks for on `window`. The
        // editor writes neither in a block; the footnote ids are made by the
        // renderer itself, after this walk.
        el.removeAttribute(attr.name);
      } else if (LOADING_ATTRS.has(name) && !loadingSources(name, attr.value).every(allowedImageSource)) {
        el.removeAttribute(attr.name);
      } else if (name === 'href' || name === 'xlink:href') {
        const href = sanitizeLinkHref(attr.value);
        if (href === null) el.removeAttribute(attr.name);
        else if (href !== attr.value) el.setAttribute(attr.name, href);
      } else if (
        name === 'src' &&
        // Test the parser-normalized form, never the raw attribute. See
        // stripUrlControls above for why the raw string cannot be trusted:
        // both an embedded tab and a leading control character defeat a
        // scheme test that the browser's own parser would see straight
        // through. The C1 controls go too, because the sanitizer corpus judge
        // removes them before its own scheme test.
        /^(?:javascript|vbscript|data:text)/i.test(
          stripUrlControls(attr.value).replace(/[\s\u0080-\u009F]/g, ''),
        )
      ) {
        el.removeAttribute(attr.name);
      } else if (name === 'style') {
        // Comments come out first, from the whole attribute, because the
        // engine drops them wherever they sit: `/**/position` is `position`,
        // and a `;` inside one is no separator, so a comment left in place
        // would be joined back around a declaration the filter never saw.
        // Each surviving declaration is emitted as written; only the
        // decision reads the unescaped form.
        const kept = attr.value
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .split(';')
          .filter((decl) => {
            const seen = cssUnescape(decl);
            // Only a plain declaration is kept. The engine drops an at-rule
            // or a block it does not know and reads what follows as a
            // declaration of its own, so `@x{} position:fixed` is
            // `position:fixed` to it, while the name test below would see
            // `@x{} position`, which is on no list.
            if (/[{}]/.test(seen) || (seen.split(':')[0] ?? '').includes('@')) return false;
            const prop = (seen.split(':')[0] ?? '').trim().toLowerCase().replace(/^-[a-z]+-/, '');
            return prop !== '' && !UNSAFE_CSS_PROPS.test(prop) && !CSS_ADDRESS_FN.test(seen);
          })
          .join(';');
        if (kept.trim()) el.setAttribute('style', kept);
        else el.removeAttribute('style');
      } else if (name === 'class') {
        const kept = attr.value.split(/\s+/).filter((c) => KEPT_CLASSES.has(c));
        if (kept.length) el.setAttribute('class', kept.join(' '));
        else el.removeAttribute('class');
      }
    }
    // Inline code inside aligned HTML bypasses the Markdown code renderer.
    if (el.tagName === 'CODE' && !el.closest('pre') && /[ \t]{2}/.test(el.textContent ?? '')) {
      (el as HTMLElement).style.whiteSpace = 'break-spaces';
    }
    // `rel="opener"` hands the page a link opens a handle on this tab, which
    // it can send to a copy of the sign-in. Every link gets the rel the
    // renderer writes on its own.
    if (el.tagName === 'A') el.setAttribute('rel', 'noopener noreferrer');
    // The parser drops one line break right after `<pre>` or `<listing>`,
    // and today's serializer writes none back, so each pass lost a blank line
    // and a block with enough of them never settled. One more line break
    // gives the next parse back what this one took (beta #216 item 5).
    const first = el.firstChild;
    if ((el.tagName === 'PRE' || el.tagName === 'LISTING') && first?.nodeType === Node.TEXT_NODE && (first as Text).data.startsWith('\n') && !serializerAddsPreBreak(doc)) {
      (first as Text).data = '\n' + (first as Text).data;
    }
  });
  // Character references can decode to internal delimiters during parsing.
  // Strip them before the next pass or any block restoration (markdownRenderValues.test.ts).
  return root.innerHTML.replaceAll('\x01', '').replaceAll('\x02', '');
}
