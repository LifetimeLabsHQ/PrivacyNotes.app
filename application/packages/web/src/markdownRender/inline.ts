/**
 * One line of note text to HTML: renderInline and its two scanners. Text is
 * escaped first; a tag comes back only through a pass that rebuilds it from
 * values ./safeValues cleared.
 */
import { faviconUrl } from '../favicon';
import { attachmentLinks, unescapeMarkdownText } from '../fileNames';
import { RENDER_LINK, RENDER_PICTURE, markdownLinks, replaceMatches } from '../linkScan';
import { getFavicons } from '../theme';
import { noteLinkDisplayText } from '../noteLinks';
import { allowedImageSource } from '../markdownFolder/assetSource';
import { INLINE_ICON_RE, inlineIconId } from '../editorIconSyntax';
import { parseTaskReminderSpec, TASK_REMINDER_RE } from '../taskReminderSyntax';
import { parseTaskPriority, TASK_PRIORITY_RE } from '../taskPrioritySyntax';
import { parseTaskDoneSpec, TASK_DONE_RE } from '../taskDoneSyntax';
import { escapeHtml } from '../escapeHtml';
import { findInlineTagSpansInText } from '../inlineTags';
import { sanitizeColor, sanitizeFontSize, sanitizeFontFamily, sanitizeAlign, sanitizeLinkHref, sanitizeImageSrc, domainFromHref } from './safeValues';
import { katexRender, renderTex, inlineIconPaths } from './prepare';
import { PAPERCLIP_ICON_PATH, inlineSvg } from './icons';
import { taskPriorityPillHtml, taskReminderPillHtml, taskDonePillHtml } from './tasks';

/** Set by `renderMarkdownWithNoteLinks`: note-links render as links, not as plain text. */
let noteLinkAnchors = false;

/** The one way renderMarkdownWithNoteLinks (./wrappers) turns it on and off again. */
export function setNoteLinkAnchors(on: boolean): void { noteLinkAnchors = on; }

/**
 * Inline `$..$`, mirroring `inlineMathRule` in editorInlineSyntax.ts guard for
 * guard: no `$$`, no space just inside either delimiter, no newline, and no
 * digit after the closing `$` so "$5 and $10" stays prose. Written as a
 * scanner rather than a regex for one reason - the editor's version is a
 * scanner, and the two drifting apart is exactly how a price becomes a
 * formula in someone's PDF.
 *
 * Runs before the backslash-escape pass in renderInline, which would
 * otherwise eat the `\{`, `\}` and `\\` that LaTeX is made of.
 */
function extractInlineMath(raw: string, keep: (html: string, source: string) => string): string {
  if (!katexRender || !raw.includes('$')) return raw;
  let out = '';
  let i = 0;
  let tick = raw.indexOf('`');
  let close = -1;
  while (i < raw.length) {
    const open = raw.indexOf('$', i);
    if (open < 0) { out += raw.slice(i); break; }

    // A code span outranks a math delimiter, the same way markdown-it's own
    // code rule outranks the editor's math rule. Without this, `echo $HOME`
    // and `$var = 1` on one line pair their two dollars across the backticks
    // and render a formula inside the code - shell variables in inline code
    // being about the most ordinary thing a note can contain. Backtick runs
    // are matched the same single-backtick way the code-span pass below does,
    // so the two agree on what a code span is.
    if (tick >= 0 && tick < i) tick = raw.indexOf('`', i);
    if (tick >= 0 && tick < open) {
      const closeTick = raw.indexOf('`', tick + 1);
      if (closeTick > tick) {
        out += raw.slice(i, closeTick + 1);
        i = closeTick + 1;
        tick = raw.indexOf('`', i);
        continue;
      }
      tick = -1;
    }

    out += raw.slice(i, open);
    // An escaped `\$` is text: markdown-it's escape rule takes it before the
    // editor's math rule runs, and the editor saves a typed `$` that would
    // open a pair that way (#1274). `\\$` is an escaped backslash, then a `$`.
    let slashes = 0;
    while (raw[open - 1 - slashes] === '\\') slashes++;
    if (slashes % 2 === 1 || raw[open + 1] === '$' || /\s/.test(raw[open + 1] ?? '') || open + 1 >= raw.length) {
      out += '$';
      i = open + 1;
      continue;
    }
    // Closing delimiter, skipping any escaped \$. Whether a `$` is escaped
    // depends only on the character before it, so the scan pointer never
    // moves backward across failed openers.
    if (close <= open) {
      let search = open + 1;
      close = raw.length;
      while (search < raw.length) {
        const idx = raw.indexOf('$', search);
        if (idx < 0) break;
        if (raw[idx - 1] === '\\') { search = idx + 1; continue; }
        close = idx;
        break;
      }
    }
    if (close >= raw.length) {
      out += '$' + raw.slice(open + 1);
      break;
    }
    const tex = close > open + 1 ? raw.slice(open + 1, close) : '';
    const ok =
      close > open + 1 &&
      !/\s/.test(raw[close - 1] ?? '') &&
      !/\d/.test(raw[close + 1] ?? '') &&
      !tex.includes('\n');
    const html = ok ? renderTex(tex, false) : null;
    if (!html) {
      out += '$';
      i = open + 1;
      continue;
    }
    out += keep(html, raw.slice(open, close + 1));
    i = close + 1;
  }
  return out;
}

/**
 * Replace `&lt;tag style=&quot;...&quot;&gt;...&lt;/tag&gt;` (ASCII
 * case-insensitive) in one forward pass. Because `style` stops at the first
 * `&` and the body stops at the first closing tag, each failed or matched
 * scan advances past the region it read; when no closing tag remains, no
 * later opener can close either.
 */
function replaceEscapedStyledTag(
  text: string,
  tag: 'span' | 'mark',
  render: (style: string, inner: string) => string,
): string {
  if (!text.includes('&lt;')) return text;
  const lower = /[A-Z]/.test(text)
    // eslint-disable-next-line no-control-regex -- ASCII range check for case folding
    ? (/[^\x00-\x7f]/.test(text)
        ? text.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) | 32))
        : text.toLowerCase())
    : text;
  const openPrefix = `&lt;${tag} style=&quot;`;
  const openEnd = '&quot;&gt;';
  const closeTag = `&lt;/${tag}&gt;`;
  let out = '';
  let lastEmit = 0;
  let pos = 0;
  while (pos < lower.length) {
    const openIdx = lower.indexOf(openPrefix, pos);
    if (openIdx < 0) break;
    const styleStart = openIdx + openPrefix.length;
    const ampIdx = lower.indexOf('&', styleStart);
    if (ampIdx < 0) break;
    if (!lower.startsWith(openEnd, ampIdx)) {
      pos = ampIdx;
      continue;
    }
    const innerStart = ampIdx + openEnd.length;
    const closeIdx = lower.indexOf(closeTag, innerStart);
    if (closeIdx < 0) break;
    out += text.slice(lastEmit, openIdx) + render(text.slice(styleStart, ampIdx), text.slice(innerStart, closeIdx));
    pos = closeIdx + closeTag.length;
    lastEmit = pos;
  }
  return lastEmit === 0 ? text : out + text.slice(lastEmit);
}

// The references the editor writes for a typed `&`, `<` or `>`, plus the two
// quotes. Only these: each names a character that can never spell a URL
// scheme, a markdown mark or one of the renderer's control-byte sentinels.
const SAVED_REF = /&amp;(amp|lt|gt|quot|apos);/g;
const SAVED_CHAR: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function renderInline(raw: string, opts?: { inlineTags?: boolean }): string {
  // Inline math comes out FIRST: its LaTeX is made of the very characters
  // the backslash-escape pass below consumes, and its rendered MathML is
  // made of the tags escapeHtml would turn into visible text. Held behind a
  // sentinel until every pass has run, then restored raw.
  const mathHtml: string[] = [];
  const mathSource: string[] = [];
  raw = extractInlineMath(raw, (html: string, source: string) => {
    const idx = mathHtml.length;
    mathHtml.push(html);
    mathSource.push(source);
    return `\x01M${idx}\x01`;
  });

  // Inline code and backslash escapes in one pass over the source, left to
  // right: a code span is taken whole, so a backslash inside it stays
  // literal (`\d+\.txt` lost its `\.` while the escapes ran first), and an
  // escaped backtick is an escape, not the start of a span. Both go behind
  // sentinels that survive every pass below; the code is HTML-escaped as it
  // is taken, the escapes when they come back.
  const codeSpans: string[] = [];
  const bsEscapes: string[] = [];
  const preprocessed = raw.replace(/`([^`]+)`|\\([\\`*_{}[\]()#+\-.!|~<>$=])/g, (_m: string, code: string | undefined, c: string | undefined) => {
    if (code !== undefined) {
      const idx = codeSpans.length;
      codeSpans.push(escapeHtml(code));
      return `\x01C${idx}\x01`;
    }
    const idx = bsEscapes.length;
    bsEscapes.push(c ?? '');
    return `\x01E${idx}\x01`;
  });

  let t = escapeHtml(preprocessed);

  // The editor serializes empty paragraphs as the literal entity &nbsp;
  // (see EmptyParagraphSerializer). Running after code spans are stashed
  // keeps `&nbsp;` inside inline code literal while turning prose &nbsp;
  // into a real non-breaking space. Spec: GitHub #103.
  t = t.replace(/&amp;nbsp;/g, '\u00A0');

  // An attribute value holds text, never markup. Math or a code span inside
  // an image's alt, a link's target or a link's title goes back as its own
  // source there, because the MathML or <code> restored at the end would
  // close the attribute early (GitHub #659).
  const attrText = (s: string): string => s
    // eslint-disable-next-line no-control-regex -- restore math placeholder sentinel
    .replace(/\x01M(\d+)\x01/g, (_m: string, i: string) => escapeHtml(mathSource[Number(i)] ?? ''))
    // eslint-disable-next-line no-control-regex -- restore code-span placeholder sentinel
    .replace(/\x01C(\d+)\x01/g, (_m: string, i: string) => `\`${codeSpans[Number(i)] ?? ''}\``);

  // The editor saves a typed `&`, `<` or `>` as an entity reference, which a
  // markdown reader decodes outside code. Escaped once above, a reference
  // reads `&amp;lt;` here. Its character joins the backslash escapes: held
  // behind a sentinel, it is literal text to every pass below and comes back
  // escaped at the end, so it can never become markup or syntax.
  t = t.replace(SAVED_REF, (_m: string, ref: string) => {
    const idx = bsEscapes.length;
    bsEscapes.push(SAVED_CHAR[ref]!);
    return `\x01E${idx}\x01`;
  });

  // Emitted <a>/<img> tags contain `_blank` and other characters that
  // the emphasis passes below would chew through. Stash completed
  // tags behind a sentinel and splice them back in at the end.
  const tagBuf: string[] = [];
  const stash = (html: string): string => {
    const idx = tagBuf.length;
    tagBuf.push(html);
    return `\x01T${idx}\x01`;
  };

  // Extract CommonMark quoted titles on pictures and links (`![alt](src "caption")`
  // and `[text](url "hover text")`, GitHub #702, #969) before RENDER_PICTURE and
  // RENDER_LINK run: both shapes read the target to the first space, so the title
  // moves out into a sentinel that each pass reads back. Values arrive HTML-escaped.
  // Escaped quotes (`\&quot;`) stay inside the match so titles containing `")` work.
  const linkTitles: string[] = [];
  t = t.replace(/\]\(([^\s)\]]+) (?:&quot;((?:\\&quot;|(?!&quot;\))[^\n]){0,2000})&quot;|'((?:\\'|(?<!\\)(?!'\))[^\n]){0,2000})')\)/g,
    (_m: string, href: string, dq: string | undefined, sq: string | undefined) => {
      linkTitles.push((dq ?? sq ?? '').replace(/\\(&quot;|')/g, '$1'));
      return `](${href}\x01L${linkTitles.length - 1}\x01)`;
    });

  // Remember stashed image descriptors so a linked image (`[![alt](src)](href){width=50}`, #970)
  // can attach its outer `{width=N align=X caption-align=Y}` suffix and wrap the `<img>` in `<a>` without a favicon.
  type CaptionAlign = 'left' | 'center' | 'right';
  const parseCaptionAlign = (attrs: string | undefined): CaptionAlign | null => {
    const m = attrs?.match(/(?:^|\s)caption-align=["']?(left|center|right)["']?/i)?.[1]?.toLowerCase();
    return m === 'left' || m === 'center' || m === 'right' ? m : null;
  };
  type PictureDesc = { clean: string; alt: string; caption: string; width?: string; align: string | null; captionAlign: CaptionAlign };
  const pictureTags = new Map<number, PictureDesc>();
  const buildPictureHtml = (pic: PictureDesc, link?: { href: string; titleAttr: string }): string => {
    const w = pic.width;
    const wPct = w ? (w.endsWith('%') ? w : `${w}%`) : null;
    const widthStyle = wPct ? `width:${wPct};` : '';
    const alignStyle =
      pic.align === 'center' ? 'display:block;margin-left:auto;margin-right:auto;'
      : pic.align === 'right' ? 'display:block;margin-left:auto;margin-right:0;'
      : '';
    if (pic.caption) {
      const figAlign =
        pic.align === 'center' ? 'margin-left:auto;margin-right:auto;'
        : pic.align === 'right' ? 'margin-left:auto;margin-right:0;'
        : '';
      const imgAlign =
        pic.align === 'center' ? 'margin:0 auto;'
        : pic.align === 'right' ? 'margin:0 0 0 auto;'
        : 'margin:0;';
      const imgTag = `<img src="${pic.clean}" alt="${pic.alt}" style="display:block;max-width:100%;${widthStyle}border-radius:8px;${imgAlign}" />`;
      const media = link
        ? `<a href="${link.href}"${link.titleAttr} target="_blank" rel="noopener noreferrer">${imgTag}</a>`
        : imgTag;
      const capWidth = wPct ? `width:max(${wPct},min(360px,100%));` : '';
      return `<figure style="margin:0.5em 0 0.75em;max-width:100%;">${media}<figcaption dir="auto" style="margin-top:0.35em;font-size:0.85em;line-height:1.45;opacity:0.72;text-align:${pic.captionAlign};max-width:100%;${capWidth}${figAlign}">${pic.caption}</figcaption></figure>`;
    }
    const imgTag = `<img src="${pic.clean}" alt="${pic.alt}" style="max-width:100%;border-radius:8px;${widthStyle}${alignStyle}" />`;
    return link
      ? `<a href="${link.href}"${link.titleAttr} target="_blank" rel="noopener noreferrer">${imgTag}</a>`
      : imgTag;
  };

  // Images ![alt](src) or ![alt](src "caption"){width=N} - must come before link
  // handling since the syntax is similar. Optional {width=N} suffix from
  // tiptap-markdown is captured and applied as an inline style.
  t = replaceMatches(t, markdownLinks(t, RENDER_PICTURE),
    ({ text: rawAlt, target: rawTarget, suffix: attrs }) => {
      // eslint-disable-next-line no-control-regex -- match stashed link-title sentinel
      const titled = /\x01L(\d+)\x01$/.exec(rawTarget);
      const src = titled ? rawTarget.slice(0, titled.index) : rawTarget;
      const caption = titled ? attrText(linkTitles[Number(titled[1])] ?? '').trim() : '';
      const alt = attrText(rawAlt);
      const clean = sanitizeImageSrc(attrText(src));
      if (clean === null) return null; // leave raw - safer than emitting a broken <img>
      // The escapes come back after this pass, so `\\\\asset.localhost\\x.png`
      // reaches the page as `\\asset.localhost\x.png`, which the web view reads
      // as `//asset.localhost/x.png`. Ask again of what the page will get.
      // eslint-disable-next-line no-control-regex -- restore backslash-escape sentinel
      if (!allowedImageSource(clean.replace(/\x01E(\d+)\x01/g, (_m: string, i: string) => bsEscapes[Number(i)] ?? ''))) return null;
      // Parse width from {width=N} attribute block if present. The editor
      // stores image width as a percentage of the container (any whole
      // percent from 10 to 100, imageWidth.ts) and serializes it as a bare
      // number, e.g. {width=50}.
      // A unit-less value is therefore a percentage, not pixels - emitting
      // px here made XS/S/M collapse to 25/50/75px (near-identical thumbs)
      // in HTML/PDF export. Spec: GitHub #103.
      const widthMatch = attrs?.match(/width=["']?(\d+%?)["']?/);
      const width = widthMatch?.[1];
      const align = sanitizeAlign(attrs?.match(/(?:^|\s)align=["']?([a-z]+)["']?/)?.[1] ?? '');
      const captionAlign = parseCaptionAlign(attrs) ?? 'left';
      const desc: PictureDesc = { clean, alt, caption, ...(width ? { width } : {}), align, captionAlign };
      const idx = tagBuf.length;
      pictureTags.set(idx, desc);
      return stash(buildPictureHtml(desc));
    },
  );

  // Encrypted file attachments [name|size|mime](pn:file/<uuid>) - render
  // as a descriptive label since the encrypted blob can't be resolved
  // outside the app. Includes a tooltip explaining why.
  t = replaceMatches(t, attachmentLinks(t, { acrossLines: true }),
    ({ name: rawName, size }) => {
      // Raw body text, so the name arrives markdown-escaped.
      const name = unescapeMarkdownText(rawName);
      const clip = inlineSvg([PAPERCLIP_ICON_PATH], '0.95em');
      return stash(`<span class="pn-attachment-chip" title="This attachment is encrypted and only accessible within PrivacyNotes. Use the full backup (zip) export to include file attachments." style="display:inline-flex;align-items:center;gap:0.35em;padding:0.15em 0.55em;background:rgba(128,128,128,0.12);border:1px solid rgba(128,128,128,0.22);border-radius:6px;font-size:0.9em;cursor:help">${clip}<span>${name} (${size})</span></span>`);
    },
  );

  // :icon[name] and :logo[name] - the icon in the text's color, at the
  // text's size, when prepareRender loaded it; an unknown one drops out, as
  // in a list preview. display:inline-block overrides Tailwind Preflight's
  // `svg { display: block }` in the Burn viewer so inline icons stay on the
  // line with surrounding text.
  t = t.replace(INLINE_ICON_RE, (_run: string, kind: string, name: string) => {
    const paths = inlineIconPaths.get(inlineIconId(kind, name));
    if (!paths) return '';
    const d = paths.map((p) => `<path d="${escapeHtml(p)}"/>`).join('');
    return stash(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="1.1em" height="1.1em" fill="currentColor" style="display:inline-block;vertical-align:-0.18em" aria-hidden="true">${d}</svg>`);
  });

  // :remind[YYYY-MM-DD HH:MM ...] - compact inline reminder pill for exports and burn shares.
  t = t.replace(TASK_REMINDER_RE, (run: string, inner: string) => {
    const parsed = parseTaskReminderSpec(inner);
    if (!parsed) return run;
    return stash(taskReminderPillHtml(parsed));
  });

  // :p[1..3] - compact inline priority pill for exports and burn shares.
  t = t.replace(TASK_PRIORITY_RE, (run: string, inner: string) => {
    const level = parseTaskPriority(inner);
    if (!level) return run;
    return stash(taskPriorityPillHtml(level));
  });

  // :done[YYYY-MM-DD HH:MM] - when a task was ticked off, a quiet gray pill.
  t = t.replace(TASK_DONE_RE, (run: string, inner: string) => {
    const parsed = parseTaskDoneSpec(inner);
    return parsed ? stash(taskDonePillHtml(parsed)) : run;
  });

  // Note-links [[target]] or [[target|label]] - styled to match the editor's
  // underlined accent note-links (distinct from plain web links) even where
  // note-to-note navigation cannot work outside the app.
  // The second branch of each keeps a `[[` that opens none, up to where one
  // opening inside it would fail the same way, so a run of `[` is not read
  // again from every bracket (external report, 2026-10-24).
  // In the app (`renderMarkdownWithNoteLinks`) each one is a link the caller
  // follows by its `data-note-link` target, which arrives HTML-escaped.
  const noteLink = (target: string, label: string) => (noteLinkAnchors
    ? stash(`<a href="#" data-note-link="${target}">`) + label + stash('</a>')
    : stash('<span class="pn-note-link">') + label + stash('</span>'));
  t = t.replace(/\[\[([^\]|]+)\|([^\]]+)\]\](?:&lt;!--suggested--&gt;)?|\[\[[^\]|]*/g, (run: string, target?: string, label?: string) =>
    label === undefined ? run : noteLink(target!, label));
  t = t.replace(/\[\[([^\]]+)\]\](?:&lt;!--suggested--&gt;)?|\[\[[^\]]*/g, (run: string, target?: string) =>
    target === undefined ? run : noteLink(target, noteLinkDisplayText(target)));

  // Links [text](url). URL itself is already HTML-escaped by the
  // initial pass, which is fine for href attribute safety.
  // Includes a favicon image when the href is an http(s) URL.
  //
  // Only the open and close tags are stashed. The label stays in the
  // stream, the way the textStyle span and the mark below also hold their
  // inner text there, so a label the editor wrote as `**bold**`, `==lit==`
  // or `<u>x</u>` reaches the passes that turn those into real tags. A
  // label stashed whole reaches none of them and shows its markers as
  // literal text. The label arrives HTML-escaped and stays that way: the
  // only passes that let a tag back through rebuild it from a fixed list
  // and validate every value, so a burn note cannot smuggle markup in
  // through a link label. Spec: GitHub #328.
  // Linked images `[![alt](src "caption")](href "title"){width=N align=X}` (#970):
  // handled before general links so `{width=N align=X}` attaches to the photo/figure
  // and no inline 14px favicon is prepended beside a full-size picture.
  if (pictureTags.size > 0) {
    // eslint-disable-next-line no-control-regex -- match stashed picture-tag sentinel
    t = t.replace(/\[\x01T(\d+)\x01\]\(([^\s)]+)\)(?:\{([^}]*)\})?/g, (whole: string, picId: string, rawTarget: string, attrs?: string) => {
      const pic = pictureTags.get(Number(picId));
      if (!pic) return whole;
      // eslint-disable-next-line no-control-regex -- match stashed link-title sentinel
      const titled = /\x01L(\d+)\x01$/.exec(rawTarget);
      const rawHref = titled ? rawTarget.slice(0, titled.index) : rawTarget;
      const titleAttr = titled ? ` title="${attrText(linkTitles[Number(titled[1])] ?? '')}"` : '';
      // eslint-disable-next-line no-control-regex -- restore backslash-escape sentinel
      const href = attrText(rawHref).replace(/\x01E(\d+)\x01/g, (_m: string, i: string) => escapeHtml(bsEscapes[Number(i)] ?? ''));
      const safe = sanitizeLinkHref(href);
      const widthMatch = attrs?.match(/width=["']?(\d+%?)["']?/);
      const width = widthMatch?.[1] ?? pic.width;
      const align = sanitizeAlign(attrs?.match(/(?:^|\s)align=["']?([a-z]+)["']?/)?.[1] ?? '') || pic.align;
      const captionAlign = parseCaptionAlign(attrs) ?? pic.captionAlign;
      const nextPic: PictureDesc = { ...pic, ...(width ? { width } : {}), align, captionAlign };
      if (safe === null) return stash(buildPictureHtml(nextPic));
      return stash(buildPictureHtml(nextPic, { href: safe, titleAttr }));
    });
  }

  // Links [text](url) with optional title already extracted into `linkTitles` above.
  t = replaceMatches(t, markdownLinks(t, RENDER_LINK),
    ({ text: label, target: rawTarget }) => {
      // eslint-disable-next-line no-control-regex -- match stashed link-title sentinel
      const titled = /\x01L(\d+)\x01$/.exec(rawTarget);
      const rawHref = titled ? rawTarget.slice(0, titled.index) : rawTarget;
      const titleAttr = titled ? ` title="${attrText(linkTitles[Number(titled[1])] ?? '')}"` : '';
      // The escapes go back into the address first: `sanitizeLinkHref` drops
      // control characters, which would leave a marker's letters in it
      // (`Mercury_\(planet\)` became `Mercury_E0planetE1`, beta #216 item 3).
      // eslint-disable-next-line no-control-regex -- restore backslash-escape sentinel
      const href = attrText(rawHref).replace(/\x01E(\d+)\x01/g, (_m: string, i: string) => escapeHtml(bsEscapes[Number(i)] ?? ''));
      const domain = domainFromHref(href);
      const fav = domain && getFavicons() ? faviconUrl(domain) : '';
      const favicon = fav
        ? `<img class="pn-favicon" src="${fav}" width="14" height="14" style="display:inline-block;vertical-align:middle;margin-inline:0 3px;border-radius:2px;max-width:none" onerror="this.style.display='none'" />`
        : '';
      const safe = sanitizeLinkHref(href);
      if (safe === null) return label;
      return (
        stash(`<a href="${safe}"${titleAttr} target="_blank" rel="noopener noreferrer">${favicon}`) +
        label +
        stash('</a>')
      );
    }
  );
  // A titled target the link pass did not take (no link text) drops its title.
  // eslint-disable-next-line no-control-regex -- strip unused link-title sentinel
  if (linkTitles.length) t = t.replace(/\x01L\d+\x01/g, '');

  // Autolinks <http://…>. They come in HTML-escaped as &lt;http…&gt;, which
  // means every `&` inside the URL reads `&amp;` here - so the character
  // class must let `&amp;` through or the match dies at the first query
  // parameter, the URL stays literal text, and its `utm_source`-style
  // underscores get chewed into <em> by the emphasis passes below.
  t = t.replace(
    /&lt;(https?:\/\/(?:[^&\s]|&amp;)+)&gt;/g,
    (_m: string, url: string) => {
      const href = attrText(url);
      const domain = domainFromHref(href);
      const fav = domain && getFavicons() ? faviconUrl(domain) : '';
      const favicon = fav
        ? `<img class="pn-favicon" src="${fav}" width="14" height="14" style="display:inline-block;vertical-align:middle;margin-inline:0 3px;border-radius:2px;max-width:none" onerror="this.style.display='none'" />`
        : '';
      // The icon is a box of its own, and CSS offers a line break right
      // after one. The text here is a whole URL, which is a single word, so
      // a column too narrow to hold it takes that break and strands the icon
      // on the line above. The first character carries the icon inside one
      // unbreakable span instead, which is safe on this branch alone: the
      // pattern guarantees the URL opens with `h`, never with a markdown
      // marker that a split would tear in half. Spec: GitHub #328.
      const text = favicon
        ? `<span style="white-space:nowrap">${favicon}${href.slice(0, 1)}</span>${href.slice(1)}`
        : href;
      return stash(`<a href="${sanitizeLinkHref(href) ?? '#'}" target="_blank" rel="noopener noreferrer">${text}</a>`);
    }
  );

  // Email autolinks <user@host>. CommonMark implies the mailto:, and the
  // serializer strips it back off (the autolink form is written whenever the
  // link text equals the href minus its scheme), so this is exactly the
  // shape a linkified email address is stored as. The character classes
  // admit nothing that needs escaping inside an href attribute.
  t = t.replace(
    /&lt;([A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,})&gt;/g,
    (_m: string, addr: string) => stash(`<a href="mailto:${addr}">${addr}</a>`),
  );

  // Inline style spans from the editor's Font popover: color, size and
  // family all hang off the one textStyle mark, so a span can carry any
  // combination of the three (`<span style="color: X; font-size: Y">`).
  // escapeHtml() above already turned the literal tags into their
  // &lt;/&quot;/&gt; forms, so we match the escaped form. Each declaration
  // is re-emitted only if its own sanitizer clears it and everything else
  // in the style is dropped, so this can't inject arbitrary HTML/CSS even
  // for untrusted burn-after-reading content. The inner text stays in the
  // stream so nested emphasis/links still render; the open/close tags are
  // stashed so the passes below leave them alone.
  //
  // Matching the whole style at once matters: the previous pattern ended
  // at the closing quote right after the color, so a run that was BOTH
  // colored and resized rendered as visible escaped tags, and font size
  // and family never rendered in an export at all.
  t = replaceEscapedStyledTag(t, 'span', (style: string, inner: string) => {
    const decls: string[] = [];
    for (const part of style.split(';')) {
      const [rawProp, ...rest] = part.split(':');
      const prop = (rawProp ?? '').trim().toLowerCase();
      const value = rest.join(':');
      if (!prop || !value) continue;
      const safe =
        prop === 'color' ? sanitizeColor(value)
        : prop === 'font-size' ? sanitizeFontSize(value)
        : prop === 'font-family' ? sanitizeFontFamily(value)
        : null;
      if (safe) decls.push(`${prop}:${safe}`);
    }
    if (decls.length === 0) return inner;
    return stash(`<span style="${decls.join(';')}">`) + inner + stash('</span>');
  });

  // Marks the editor writes as bare inline HTML: underline, superscript
  // and subscript. No attributes to sanitize - the tag name IS the whole
  // meaning - so they are simply let back through the escaper. Without
  // this an underlined word exported as the literal text `<u>word</u>`.
  t = t.replace(/&lt;(\/?)(u|sup|sub)&gt;/gi, (_m: string, slash: string, tag: string) =>
    stash(`<${slash}${tag.toLowerCase()}>`),
  );
  // A line break inside a table cell, a heading or a callout title: the
  // editor writes it as a bare <br>, which came out as the text `<br>`.
  t = t.replace(/&lt;br\s*\/?&gt;/gi, () => stash('<br>'));

  // Colored highlights. `==text==` cannot carry a color, so the editor
  // writes those runs as inline <mark style="background-color: ...">
  // (HighlightWithMarkdown). Same escaped-form matching and the same
  // single-declaration rebuild as the textStyle span above: the value is
  // re-validated through sanitizeColor and everything else in the style
  // is dropped, so an untrusted burn note cannot smuggle CSS through the
  // tag we let past the escaper. Runs before the `==` pass below, which
  // would otherwise never see these, and before the emphasis passes.
  t = replaceEscapedStyledTag(t, 'mark', (style: string, inner: string) => {
    const [rawProp, ...rest] = style.split(':');
    const prop = (rawProp ?? '').trim().toLowerCase();
    const safe = prop === 'background-color' ? sanitizeColor(rest.join(':')) : null;
    if (!safe) return stash('<mark>') + inner + stash('</mark>');
    return stash(`<mark style="background-color:${safe}">`) + inner + stash('</mark>');
  });

  // ==highlight== (Obsidian syntax, HighlightWithMarkdown). Runs before
  // the emphasis passes so the doubled `=` can never be chewed up.
  t = t.replace(/==([^=]+)==/g, (_m: string, inner: string) =>
    stash('<mark>') + inner + stash('</mark>'),
  );

  // ||spoiler|| (editorSpoiler.ts, same guard). Focusable, so a click or a
  // tab shows it with no script: the CSS reveals a focused spoiler.
  t = t.replace(
    /(^|[^|\\])\|\|(?![\s|])([^\n]*?\S)\|\|(?!\|)/g,
    (_m: string, pre: string, inner: string) =>
      pre +
      stash('<span class="pn-spoiler" tabindex="0"><span class="pn-spoiler-text">') +
      inner +
      stash('</span></span>'),
  );

  // Strong+em (three asterisks), strong, em, strike. Underscores follow
  // CommonMark's intraword rule - a `_` flanked by word characters opens
  // nothing, so `utm_source=a&utm_medium=b` and `snake_case_names` stay
  // literal the way markdown-it keeps them in the editor. Asterisks are
  // deliberately NOT restricted the same way: intraword `**bold**` is
  // valid CommonMark and the editor renders it.
  t = t.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>');
  t = t.replace(/(^|\W)__([^_]+)__(?!\w)/g, '$1<strong>$2</strong>');
  t = t.replace(/(^|\W)_([^_\s][^_]*?)_(?!\w)/g, '$1<em>$2</em>');
  t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  // Inline `#tags` outside headings, code spans, links and note-links
  // (inlineTags.ts). Mask text between stashed `<a ...>` and `</a>` tokens so
  // `#tag` inside link labels stays plain link text, matching editorInlineTags.ts.
  // Inline formatting wrappers (`<strong>`, `<em>`, `<del>`, stashed
  // `<mark>`/`<u>`/`<span>`) right before `#` are transparent when a tag
  // boundary precedes them.
  if (opts?.inlineTags !== false && t.includes('#')) {
    let tagScan = t;
    if (tagBuf.some((s) => s === '</a>')) {
      let depth = 0;
      let masked = '';
      let pos = 0;
      // eslint-disable-next-line no-control-regex -- scan stashed tag placeholder sentinels
      const tokRe = /\x01T(\d+)\x01/g;
      let tok: RegExpExecArray | null;
      while ((tok = tokRe.exec(t)) !== null) {
        const chunk = t.slice(pos, tok.index);
        masked += depth > 0 ? '\0'.repeat(chunk.length) : chunk;
        const html = tagBuf[Number(tok[1])] ?? '';
        if (html.startsWith('<a ') && !html.endsWith('</a>')) depth++;
        else if (html === '</a>' && depth > 0) depth--;
        masked += tok[0];
        pos = tok.index + tok[0].length;
      }
      const tail = t.slice(pos);
      masked += depth > 0 ? '\0'.repeat(tail.length) : tail;
      tagScan = masked;
    }
    const fmtTagRe = /^(?:<\/?(?:strong|em|del|u|s|mark|span|sup|sub)(?:\s[^>\n]*)?>)+$/i;
    let scanChars: string[] | null = null;
    let hashIdx = t.indexOf('#');
    while (hashIdx !== -1) {
      let p = hashIdx;
      while (p > 0) {
        if (t[p - 1] === '>') {
          let lt = p - 2;
          const floor = Math.max(0, p - 200);
          while (lt >= floor && t[lt] !== '<' && t[lt] !== '>' && t[lt] !== '\n') lt--;
          if (lt >= floor && t[lt] === '<' && fmtTagRe.test(t.slice(lt, p))) {
            p = lt;
            continue;
          }
        } else if (t[p - 1] === '\x01') {
          let open = p - 2;
          const floor = Math.max(0, p - 16);
          while (open >= floor && t[open] !== '\x01') open--;
          if (open >= floor && t[open] === '\x01' && t[open + 1] === 'T') {
            const idxStr = t.slice(open + 2, p - 1);
            if (/^\d+$/.test(idxStr) && fmtTagRe.test(tagBuf[Number(idxStr)] ?? '')) {
              p = open;
              continue;
            }
          }
        }
        break;
      }
      if (p < hashIdx && (p === 0 || /[\s([]/.test(t[p - 1]!))) {
        if (!scanChars) scanChars = tagScan.split('');
        for (let k = p; k < hashIdx; k++) scanChars[k] = ' ';
      }
      hashIdx = t.indexOf('#', hashIdx + 1);
    }
    const spans = findInlineTagSpansInText(scanChars ? scanChars.join('') : tagScan);
    if (spans.length > 0) {
      let tagged = '';
      let cursor = 0;
      for (const span of spans) {
        tagged += t.slice(cursor, span.from);
        tagged += stash('<span class="pn-inline-tag">') + t.slice(span.from, span.to) + stash('</span>');
        cursor = span.to;
      }
      t = tagged + t.slice(cursor);
    }
  }

  // Restore stashed tags.
  // eslint-disable-next-line no-control-regex -- restore stashed tag placeholder sentinel
  t = t.replace(/\x01T(\d+)\x01/g, (_m: string, i: string) => tagBuf[Number(i)] ?? '');

  // Restore inline code last so its contents stay literal.
  // eslint-disable-next-line no-control-regex -- restore inline-code placeholder sentinel
  t = t.replace(/\x01C(\d+)\x01/g, (_m: string, i: string) => {
    const span = codeSpans[Number(i)] ?? '';
    // Content was escaped when the span was taken from the source.
    return `<code>${span}</code>`;
  });

  // Restore backslash-escaped characters very last - they're literal
  // text that should not be interpreted by any pass above.
  // eslint-disable-next-line no-control-regex -- restore backslash-escape sentinel
  t = t.replace(/\x01E(\d+)\x01/g, (_m: string, i: string) => escapeHtml(bsEscapes[Number(i)] ?? ''));

  // Math last of all: the MathML carries the original LaTeX in its
  // <annotation> element, so restoring it any earlier would hand the
  // emphasis passes a string full of underscores and asterisks.
  // eslint-disable-next-line no-control-regex -- restore math placeholder sentinel
  t = t.replace(/\x01M(\d+)\x01/g, (_m: string, i: string) => mathHtml[Number(i)] ?? '');

  return t;
}
