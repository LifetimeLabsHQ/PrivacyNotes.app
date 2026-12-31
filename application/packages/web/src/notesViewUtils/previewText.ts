import { BADGE_RE, readBadge } from '../badgeSyntax';
import i18n from '../i18n';
import { codeSpans } from '../markdownFence';
import { ANY_PICTURE, FILE_LINK, MEDIA_PICTURE, markdownLinks } from '../linkScan';
import { INLINE_ICON_RE } from '../editorIconSyntax';
import { parseTaskReminderSpec, TASK_REMINDER_RE } from '../taskReminderSyntax';
import { TASK_PRIORITY_RE } from '../taskPrioritySyntax';
import { parseTaskDoneSpec, TASK_DONE_RE } from '../taskDoneSyntax';
import { withoutDoodleData } from '../doodle/doodleFence';

/** Drop the HTML tags the editor writes (highlight, color, underline, a
 *  break in a table). A `<` that opens no tag is text, as markdown reads it. */
export function stripHtml(line: string): string {
  return line.replace(/<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/g, '');
}

const NAMED_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' };

/**
 * Decode the entity references a body holds. The editor saves a typed `<`,
 * `>` and an `&` that would read as an entity as references, and an empty
 * paragraph as `&nbsp;`; numeric references come in through imports. One
 * pass, so `&amp;lt;` reads `&lt;`, as on screen.
 */
function decodeEntities(line: string): string {
  return line.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]+);/gi, (ref, name: string) => {
    // `&constructor;` names an inherited member, so ask for an own key (rule S6).
    if (name[0] !== '#') return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name]! : ref;
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    const valid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
    return String.fromCodePoint(valid ? code : 0xfffd);
  });
}

/**
 * A character the markdown spells literally, by a backslash escape or inside
 * a code span, crosses the strip passes as a private-use stand-in so that no
 * pass reads it as syntax, and `unshield` puts it back at the end. Only ASCII
 * punctuation is shielded, because no pass touches anything else.
 */
const SHIELD_BASE = 0xe000;
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
const shield = (c: string) => String.fromCharCode(SHIELD_BASE + c.charCodeAt(0));
const shieldAll = (s: string) => s.replace(/[!-/:-@[-`{-~]/g, shield);
const unshield = (s: string) =>
  s.replace(/[-]/g, (c) => String.fromCharCode(c.charCodeAt(0) - SHIELD_BASE));

/** Where the backtick run of exactly `n` that closes a code span starts, or -1. */
function closingBackticks(line: string, from: number, n: number): number {
  for (let j = line.indexOf('`', from); j !== -1; ) {
    let k = j;
    while (line[k] === '`') k++;
    if (k - j === n) return j;
    j = line.indexOf('`', k);
  }
  return -1;
}

/**
 * Read a line left to right as markdown does: `\` before ASCII punctuation is
 * that character, a code span is its text as typed (one space each side
 * trimmed when both are there), and a backtick run that closes nothing is
 * text too. Each of those leaves shielded.
 */
function shieldLiterals(line: string): string {
  let out = '';
  for (let i = 0; i < line.length; ) {
    const c = line[i]!;
    if (c === '\\' && i + 1 < line.length && ASCII_PUNCT.test(line[i + 1]!)) {
      out += shield(line[i + 1]!);
      i += 2;
    } else if (c === '`') {
      let n = 1;
      while (line[i + n] === '`') n++;
      const close = closingBackticks(line, i + n, n);
      if (close === -1) {
        out += shieldAll(line.slice(i, i + n));
        i += n;
        continue;
      }
      let code = line.slice(i + n, close);
      if (/^ [\s\S]* $/.test(code) && /\S/.test(code)) code = code.slice(1, -1);
      out += shieldAll(code);
      i = close + n;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Count file links in a note body. Not a picture placed from Files
 *  (`![...](pn:file/...)`), which shows a file rather than holding one. */
export function fileCount(body: string): number {
  return markdownLinks(body, FILE_LINK).length;
}

/** A picture that ships with the app, on a path of its own site: the starter
 *  notes show `/onboarding/welcome.webp`. Not `//host/...`, a web address. */
const APP_PICTURE_PATH = /^\/(?!\/)\S/;

/** Count the pictures of a note body: the stored ones (`pn:img/` or
 *  `pn:file/`), the inline ones `fileCount` leaves out, and the ones that ship
 *  with the app, which look the same in the note (issue #799). A picture from
 *  a web address is not stored with the note and does not count. Spec: issue
 *  #759. */
export function pictureCount(body: string): number {
  return markdownLinks(body, MEDIA_PICTURE).length +
    markdownLinks(body, ANY_PICTURE).filter((m) => APP_PICTURE_PATH.test(m.target)).length;
}

// Extract a human-friendly label from the first image in markdown body.
// Returns e.g. "IMG7461.jpeg|3.4 MB|image/jpeg" or just the alt text.
// Used as a last-resort excerpt when the body is image-only.
export function imageExcerpt(body: string): string {
  const text = markdownLinks(body, ANY_PICTURE)[0]?.text;
  if (!text) return '';
  const alt = text.trim();
  if (!alt) return i18n.t('shell:fileTypes.image');
  // Alt text often contains "filename|size|mime" - show just the filename
  const first = alt.split('|')[0];
  return (first ?? '').trim() || i18n.t('shell:fileTypes.image');
}

// Aligned blocks and HTML tables wrap the spoiler text in additional spans.
// Count those spans so a style ending inside the spoiler cannot end the mask.
function maskHtmlSpoilers(text: string, multilineOnly = false): string {
  if (!/data-spoiler/i.test(text)) return text;
  let out = '';
  let from = 0;
  let depth = 0;
  let open = 0;
  for (const { 0: tag, index } of text.matchAll(/<\/?span\b[^<>]*>/gi)) {
    if (depth) {
      depth += tag[1] === '/' ? -1 : 1;
      if (!depth && (!multilineOnly || text.slice(open, index).includes('\n'))) {
        out += text.slice(from, open) + '•••';
        from = index + tag.length;
      }
    } else if (tag[1] !== '/' && /\sdata-spoiler(?:\s|=|>)/i.test(tag)) {
      open = index;
      depth = 1;
    }
  }
  return depth && !multilineOnly ? out + text.slice(from, open) + '•••' : out + text.slice(from);
}

/** A spoiler can cross a hard break. Mask those runs before splitting, leaving
 * ordinary lines for the preview's code span and escape handling. */
export function previewLines(body: string): string[] {
  // Shield delimiters before the multiline pass. Backticks stay in place
  // for shieldLiterals, and fence lines still delimit the preview's code.
  if (body.includes('||') || /data-spoiler/i.test(body)) {
    let from = 0;
    let out = '';
    for (const { start, end } of codeSpans(body)) {
      out += body.slice(from, start) + body.slice(start, end).replace(/[<>|]/g, shield);
      from = end;
    }
    body = out + body.slice(from);
  }
  const text = body.includes('\n') ? maskHtmlSpoilers(body, true) : body;
  return (/\\\r?\n/.test(text) && text.includes('||') ? maskSpoilers(text, true) : text).split(/\r?\n/);
}

// An imported table can contain bare spoiler bars. Mask them before splitting
// cells and in the regular preview, with the same opener and closer guards.
export function maskSpoilers(line: string, multilineOnly = false): string {
  if (!multilineOnly) line = maskHtmlSpoilers(line);
  let lastBreak = -1;
  let out = '';
  let start = 0;
  let open = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\n') {
      lastBreak = i;
      if (line[i - (line[i - 1] === '\r' ? 2 : 1)] !== '\\') open = -1;
    }
    if (line[i] !== '|' || line[i + 1] !== '|') continue;
    if (open < 0) {
      if (line[i - 1] !== '|' && line[i - 1] !== '\\' && !/[\s|]/.test(line[i + 2] ?? ' ')) open = i;
    } else if (i > open + 2 && !/\s/.test(line[i - 1]!) && line[i + 2] !== '|') {
      if (!multilineOnly || lastBreak > open) {
        out += line.slice(start, open) + '•••';
        start = i + 2;
      }
      open = -1;
      i++;
    }
  }
  return out + line.slice(start);
}

// Strips cheap inline markdown (link syntax, inline formatting markers)
// out of a single line so the notes-list previews don't leak raw
// markdown like `[google.com](http://google.com)` at the user.
// Intentionally not a full parser - just the common cases that make
// previews look noisy.
function stripInlineMarkdown(line: string): string {
  const text = line
    // ![alt](url){width=N align=X} -> "" - strip image references entirely
    // (before links, otherwise the link regex eats the inner [alt](url)
    // and leaves `!`). The optional suffix carries size and alignment; it
    // must be matched generically or a preview shows a stray `{align=center}`.
    // The last branch of this, the file, the link and the note-link pattern
    // keeps a bracket that opens no link, with everything up to the next `]`:
    // a link opening at a later bracket before that `]` would fail the same
    // way, and without the skip a long run of `[` was rescanned from every
    // bracket (external report, 2026-10-24, bug report 23.1). Output is
    // unchanged.
    .replace(/!\[[^\]]*\]\((?:[^)\s]+(?:[ \t](?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'))?|[^)]*)\)(?:\{[^}\n]*\})?|(!\[[^\]]*)/g, '$1')
    // [name|size|mime](pn:file/...) -> friendly label based on mimetype. The
    // mime is what follows the last pipe; the two inner groups take no pipe,
    // so a run of pipes is not tried at every split.
    .replace(/\[[^\]]*\|[^\]|]*\|([^\]|]*)\]\(pn:file\/[^)]*\)|\[[^\]]*/g, (run, mime?: string) => {
      if (mime === undefined) return run;
      const mt = mime.trim().toLowerCase();
      if (mt.startsWith('audio/')) return i18n.t('shell:fileTypes.audioRecording');
      if (mt.startsWith('video/')) return i18n.t('shell:fileTypes.video');
      if (mt.startsWith('image/')) return i18n.t('shell:fileTypes.image');
      if (mt.includes('pdf')) return i18n.t('shell:fileTypes.pdfDocument');
      return i18n.t('shell:fileTypes.attachment');
    })
    // Footnote markers `[^1]` and inline notes `^[text]` -> ""; the
    // number they show is not in the stored text anyway.
    .replace(/\[\^[^\]\s]+\](?!:)/g, '')
    .replace(/\^\[[^\]]*\]/g, '');
  return maskSpoilers(text)
    // ==highlight== -> highlight, with the guards of the parse rule in
    // editorInlineSyntax.ts, so "a == b" stays as typed.
    .replace(/==(?![\s=])([^\n]*?)==/g, (run, inner: string) => (inner && !/\s$/.test(inner) ? inner : run))
    // :icon[name] and :logo[name] -> nothing: an icon in the text is a
    // picture, not words. Same for :remind[...], :p[1..3] and :done[...] task directives.
    .replace(BADGE_RE, (run) => {
      const badge = readBadge(run);
      return badge ? shieldAll(badge.label) : run;
    })
    .replace(INLINE_ICON_RE, '')
    .replace(TASK_REMINDER_RE, (run, inner: string) => (parseTaskReminderSpec(inner) ? '' : run))
    .replace(TASK_PRIORITY_RE, '')
    .replace(TASK_DONE_RE, (run, inner: string) => (parseTaskDoneSpec(inner) ? '' : run))
    // [text](url) -> text; an empty one ("[](url)", left when its text was a
    // picture, as a clipped page writes a linked image) -> "". The hover text
    // of [text](url "hover text") goes whole: a `"` inside it is escaped on
    // save, so the next `"` closes it, and a `)` before that is not the end.
    // A `"` that opens no hover text reads to the first `)`, as before.
    .replace(/\[([^\]]*)\]\([^)"]*(?:"[^"]*"\s*|"[^)]*)?\)|(\[[^\]]*)/g, '$1$2')
    // "](url)" with no "[" on this line: a link whose text began on the line
    // before, as a clipped heading writes one. A typed "]" is escaped on save.
    .replace(/\]\((?:https?:|mailto:|#|\/)[^)\s]*\)/g, '')
    // [[note link]] -> note link; [[note link|label]] -> label, as the
    // editor shows it (same groups and skip as NOTE_LINK_RE in noteLinks.ts).
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\](?:<!--suggested-->)?|\[\[[^\]|][^\]]*/g, (run, target?: string, label?: string) =>
      target === undefined ? run : label ?? target)
    // <http://...> autolink -> http://...
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, '$1')
    // Emphasis and strike delimiters. Every literal `*`, `~` and backtick is
    // escaped on save, so what is left is syntax, except a run with space on
    // both sides, a lone `~` (strike takes two) and an underscore inside a
    // word (snake_case), which markdown reads as text too.
    .replace(/[*_~]+/g, (run, at: number, s: string) => {
      const before = s[at - 1] ?? ' ';
      const after = s[at + run.length] ?? ' ';
      if (/\s/.test(before) && /\s/.test(after)) return run;
      if (run === '~') return run;
      if (/^_+$/.test(run) && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after)) return run;
      return '';
    })
    // trailing backslash (markdown hard line break)
    .replace(/\\$/g, '');
}

/**
 * Drop the block-level markdown markers a preview line can start with.
 *
 * The markers nest, so one fixed-order pass is not enough: a blockquote
 * holding a heading (`> # Sunday`) had its heading rule run first, matched
 * nothing, and the line reached the notes list as "# Sunday". Containers
 * are peeled in a loop, then the leaf marker once.
 */
function stripBlockMarkers(line: string): string {
  let out = line;
  // Containers nest in either order - a quote can hold a list, a list item
  // can hold a quote - so peel one marker per pass until a pass is a no-op.
  for (;;) {
    const next = out
      .replace(/^>(?:\s+|$)/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+\.\s+/, '');
    if (next === out) break;
    out = next;
  }
  // Leaf markers, once only. A heading holds inline content, so no block
  // marker can follow one, and looping here would eat the real "1." out of
  // "# 1. Introduction".
  return out
    .replace(/^#{1,6}\s+/, '')
    // Callout marker: `[!warning]-` / `[!info]+ Title` / `[!column|blue]+ To do`
    // -> drop the marker so
    // previews show the title (or fall through to the body).
    .replace(/^\[![\w-]+(?:\|[\w-]+)?\][+-]?\s*/, '')
    // Footnote definition: `[^1]: text` -> "text".
    .replace(/^\[\^[^\]\s]+\]:\s*/, '');
}

// Strip the markdown task checkbox (`[ ]` / `[x]`) when it appears at
// the very start of a line, after the list marker has already been
// removed by firstBodyLine(). Keeps note-list previews from leaking
// raw checkbox syntax like "[ ] buy milk" at the user.
function stripTaskMarker(line: string): string {
  return line.replace(/^\[([ xX])\]\s?/, '');
}

/**
 * Reduce one line of a note body to the plain text a preview may show.
 *
 * Every preview in the app goes through here, and that is the point. The
 * passes only work as a set: the literal characters are shielded first, so
 * no later pass mistakes a typed `\*` or `#` for syntax; then block markers
 * (they sit at the front of the line), the task checkbox they were hiding,
 * inline markdown, HTML, and the entity references last, so a typed `&lt;b&gt;`
 * is never read as a tag. Call one pass on its own and the preview leaks
 * whatever the others own - the Tasks list used `stripInlineMarkdown` alone
 * and printed a raw `<mark style="...">` at the user, because the editor
 * writes a highlight as HTML, not markdown. Whatever the editor saves, a line
 * of text comes back here as the text typed: a test
 * holds that for every ASCII character.
 */
export function stripToPlainText(line: string): string {
  return unshield(
    decodeEntities(
      stripHtml(stripInlineMarkdown(stripTaskMarker(stripBlockMarkers(shieldLiterals(line))))),
    ),
  ).trim();
}

/** The line that opens or closes a code block, with its language: syntax,
 *  never text, because the editor escapes a typed run of backticks. */
export const FENCE_LINE = /^(?:`{3,}[^`]*|~{3,}.*)$/;

// First non-empty line of the body, stripped of the cheapest markdown
// syntax (#, *, _, backtick, list markers, link syntax). Used as the
// auto-title fallback, as the excerpt seed, and by any other preview
// that has a body string but no note to hand it to.
export function firstBodyLine(body: string): string {
  if (!body) return '';
  const lines = previewLines(withoutDoodleData(body));
  for (const line of lines) {
    const t = line.trim();
    if (!t || FENCE_LINE.test(t)) continue;
    const cleaned = stripToPlainText(t);
    if (cleaned) return cleaned;
  }
  return '';
}
