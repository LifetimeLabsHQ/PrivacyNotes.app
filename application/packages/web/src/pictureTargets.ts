import { escapeHtml } from './escapeHtml';
import { escapeMarkdownText, unescapeMarkdownText } from './fileNames';
import { mapOutsideCode } from './import/codeSegments';
import { createLineIndex, scanAngleTokenEnd } from './import/linkify';
import { markdownLinks, SRC_PICTURE } from './linkScan';
import { PICTURE_PLACEHOLDER } from './mediaRefs';
import { isEscaped } from './noteLinks';

type Target = (ref: string, kind: 'markdown' | 'html' | 'json', src?: string) => string | null;

/** Visit the same targets for collection, ZIP, restore and inline export.
 * Keep original source offsets so labels, captions and code stay literal. */
export function mapPictures(body: string, target: Target): string {
  if (/^\s*\{/.test(body) && /"(?:src|photo)"\s*:/.test(body)) {
    // Drawings, canvases and contacts carry pictures in JSON fields.
    let structured = false;
    try { JSON.parse(body); structured = true; } catch { /* Markdown can start with a brace too. */ }
    if (structured) {
      return body.replace(/("(?:src|photo)"\s*:\s*")((?:pn:img|images)\/[^"]+)"/g, (whole, prefix: string, ref: string) => {
        const next = target(ref, 'json');
        return next ? prefix + next + '"' : whole;
      });
    }
  }
  if (!body.includes('![') && !/<img\s/i.test(body)) return body;
  let code = 0;
  return mapOutsideCode(body, (text) => {
    const pictures = markdownLinks(text, { ...SRC_PICTURE, balancedLabel: true, angleTarget: true });
    const idx = createLineIndex(0, text.length);
    let out = '';
    let last = 0;
    let i = 0;
    for (let pos = 0; pos < text.length;) {
      while (pictures[i] && pictures[i]!.index < pos) i++;
      const pic = pictures[i];
      if (pic?.index === pos) {
        const next = !code && !isEscaped(text, pos) && target(pic.target, 'markdown');
        if (next) {
          const alt = next.startsWith('data:') && pic.text.includes(']') ? escapeMarkdownText(unescapeMarkdownText(pic.text)) : pic.text;
          out += text.slice(last, pos) + '![' + alt + '](' + next + (pic.rawTitle ?? '') + ')';
          last = pic.end;
        }
        pos = pic.end;
        continue;
      }
      const end = text[pos] === '<' && !isEscaped(text, pos) ? scanAngleTokenEnd(text, pos, idx) : -1;
      if (end <= pos) { pos++; continue; }
      const tag = text.slice(pos, end);
      if (/^<(?:pre|code)\b/i.test(tag)) code++;
      if (/^<\/(?:pre|code)>/i.test(tag) && code) code--;
      if (!code && /^<img\s/i.test(tag)) {
        const next = mapImage(tag, target);
        if (next !== tag) {
          out += text.slice(last, pos) + next;
          last = end;
        }
      }
      pos = end;
    }
    return out + text.slice(last);
  }, 'links');
}

/** The editor stores a placeholder in src and the real target in data-pn-src. */
function mapImage(tag: string, target: Target): string {
  // Consume whole attributes so a caption can itself contain src-like text.
  // Keep the original spacing, quotes and order when replacing a value.
  const attrs = /\s([^\s"'=<>/]+)\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+)/g;
  let src: RegExpExecArray | undefined;
  let stored: RegExpExecArray | undefined;
  for (const attr of tag.matchAll(attrs)) {
    const name = attr[1]!.toLowerCase();
    if (name === 'data-pn-src') stored ??= attr;
    if (name === 'src') src ??= attr;
  }
  if (!src) return tag;
  const value = (attr: RegExpExecArray) => {
    const raw = attr[2]!;
    return (/^['"]/.test(raw) ? raw.slice(1, -1) : raw).replace(/&#39;|&apos;/g, "'");
  };
  const ref = stored && value(stored);
  const current = value(src);
  // Older table exports put the ZIP path only in data-pn-src.
  const next = target(ref || current, 'html', ref && current !== PICTURE_PLACEHOLDER ? current : undefined);
  if (!next) return tag;
  const restore = !!ref && next.startsWith('pn:');
  return tag.replace(attrs, (whole: string, _name: string, raw: string, offset: number) => {
    const image = offset === src.index;
    if (!image && offset !== stored?.index) return whole;
    if (!image && next.startsWith('data:')) return '';
    if (!image && !restore) return whole;
    const text = escapeHtml(image && restore ? PICTURE_PLACEHOLDER : next);
    const quote = raw[0] === "'" ? "'" : '"';
    return whole.slice(0, -raw.length) + quote + (quote === "'" ? text.replace(/'/g, '&#39;') : text) + quote;
  });
}

export function pictureIds(body: string) {
  const images = new Set<string>();
  const files = new Set<string>();
  if (body.includes('pn:')) mapPictures(body, (ref) => {
    const match = /^pn:(img|file)\/([0-9a-f-]{36})$/.exec(ref);
    if (match) (match[1] === 'img' ? images : files).add(match[2]!);
    return null;
  });
  return { images, files };
}
