export const HTML_EXT = /\.html?$/i;
export const MD_EXT = /\.md$/i;

/**
 * Resolve a relative href against the linking note's directory and
 * normalize `.` / `..` away, so `./../Sub3-Note.html` seen from
 * `A/B/C/note.html` comes back as `A/B/Sub3-Note.html`. Returns null for
 * anything absolute or external.
 */
export function resolveRelative(baseDir: string, href: string): string | null {
  if (!href) return null;
  // Anything with a scheme, a protocol-relative prefix, or a root anchor
  // is not a link into the export.
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//') || href.startsWith('/')) {
    return null;
  }
  let clean = href.split('#')[0]!.split('?')[0]!;
  if (!clean) return null;
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Malformed percent-escapes: fall through with the raw string.
  }
  const segs = [...baseDir.split('/').filter(Boolean), ...clean.split('/')];
  const out: string[] = [];
  for (const seg of segs) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { out.pop(); continue; }
    out.push(seg);
  }
  return out.join('/');
}

/** Strip Notesnook's `<xxh64hash>-` filename prefix off an attachment. */
export function attachmentName(rel: string): string {
  const base = rel.split('/').pop() ?? rel;
  return base.replace(/^[0-9a-f]{8,32}-/i, '') || base;
}

/* ------------------------------------------------------------------ */
/* Conversion context                                                 */
/* ------------------------------------------------------------------ */

/** Formatting we noticed while converting, surfaced as transforms. */
export interface ConvFlags {
  underline: number;
  highlights: number;
  checklists: number;
  tables: number;
  codeBlocks: number;
  aligned: number;
  colors: number;
  droppedColors: number;
  fontSizes: number;
  droppedStyling: number;
  droppedAlign: number;
  noteLinks: number;
  math: number;
  callouts: number;
  /** Bare URLs and emails this converter made into links. */
  bareLinks: number;
}

export interface ConvCtx {
  entryLink?: (href: string, text: string) => string | null;
  /** Directory of the note being converted (for relative link resolution). */
  baseDir: string;
  /** Normalized attachment path -> blob placeholder token. */
  attachmentTokens: Map<string, string>;
  /** Normalized note path -> that note's real title. */
  pathToTitle: Map<string, string>;
  flags: ConvFlags;
}

/** Resolve an href to a note-link target title, or null if it is not one. */
export function noteLinkTarget(ctx: ConvCtx, href: string): string | null {
  const resolved = resolveRelative(ctx.baseDir, href);
  if (!resolved) return null;
  if (!HTML_EXT.test(resolved) && !MD_EXT.test(resolved)) return null;
  return ctx.pathToTitle.get(resolved.toLowerCase()) ?? null;
}

/** Resolve an href to an attachment placeholder, or null. */
export function attachmentToken(ctx: ConvCtx, href: string): string | null {
  const resolved = resolveRelative(ctx.baseDir, href);
  if (!resolved) return null;
  return ctx.attachmentTokens.get(resolved.toLowerCase()) ?? null;
}
