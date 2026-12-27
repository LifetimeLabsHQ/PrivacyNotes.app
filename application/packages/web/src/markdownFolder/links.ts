/**
 * Which file in the open folder a link in a local file points at. Lookup runs
 * against the folder's scan, never the disk, and link text is never rewritten.
 */
import { SUPPORTED_EXTENSIONS } from './adapter';

const HAS_SUPPORTED_EXT = new RegExp(`\\.(${SUPPORTED_EXTENSIONS.join('|')})$`, 'i');

/** A scheme (`https:`, `mailto:`), a protocol-relative `//host`, or a bare
 *  `#anchor`: none of these name a file in the folder. */
export function isLocalHref(href: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('//') && !href.startsWith('#');
}

/** Resolve `.` and `..` segments. Null when the path climbs above the top. */
function normalize(path: string): string | null {
  const out: string[] = [];
  for (const seg of path.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else {
      out.push(seg);
    }
  }
  return out.length > 0 ? out.join('/') : null;
}

/**
 * The path as the filesystem knows it. Percent-escapes are how a vault writes a
 * filename with a space, so the lookup decodes; the map key stays verbatim. A
 * malformed escape falls back to the raw text: `100%.png` is a real name, and
 * `decodeURI` throws on it, which neither the resolver nor `resolveQuietly` can afford.
 */
export function decodePath(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

// One index for all titles in a scan. Only explicit paths override the scan order.
const scans = new WeakMap<readonly string[], { exact: Set<string>; folded: Map<string, string> }>();

function findIn(relPaths: readonly string[], candidates: string[]): string | null {
  let scan = scans.get(relPaths);
  if (!scan) {
    const folded = new Map<string, string>();
    for (const path of relPaths) {
      const key = path.toLowerCase();
      if (!folded.has(key)) folded.set(key, path);
    }
    scan = { exact: new Set(relPaths), folded };
    scans.set(relPaths, scan);
  }
  if (candidates.length === 1 && scan.exact.has(candidates[0]!)) return candidates[0]!;
  for (const c of candidates) {
    const hit = scan.folded.get(c.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

/** Every path a bare name can mean, in the order the extensions are listed. */
function withExtensions(path: string): string[] {
  return HAS_SUPPORTED_EXT.test(path) ? [path] : SUPPORTED_EXTENSIONS.map((ext) => `${path}.${ext}`);
}

/**
 * The file a `[[path/name]]` opens, named from the TOP of the folder, extension
 * optional. A bare `[[name]]` with no file at the top opens the ONE file of that
 * name anywhere (how an Obsidian vault writes links); two such files, neither.
 * A `#heading` or `#^block` part is dropped: the file opens at its top.
 */
export function resolveNoteLinkPath(relPaths: readonly string[], target: string): string | null {
  const path = normalize(target.split('#')[0]!.trim());
  if (!path) return null;
  const top = findIn(relPaths, withExtensions(path));
  if (top || path.includes('/')) return top;
  const names = new Set(withExtensions(path).map((n) => n.toLowerCase()));
  const anywhere = relPaths.filter((p) => names.has(p.slice(p.lastIndexOf('/') + 1).toLowerCase()));
  return anywhere.length === 1 ? anywhere[0]! : null;
}

/**
 * The file a relative `[text](href)` opens, read from the folder of
 * `fromRelPath`, as every Markdown renderer does. Null for a web address, an
 * anchor, or a path with nowhere to go (a `../` out of the folder finds nothing).
 */
export function resolveRelativeLinkPath(
  relPaths: readonly string[],
  fromRelPath: string,
  href: string,
): string | null {
  if (!isLocalHref(href)) return null;
  const bare = decodePath(href.split(/[?#]/)[0]!.trim());
  if (!bare) return null;
  const fromDir = fromRelPath.includes('/') ? fromRelPath.slice(0, fromRelPath.lastIndexOf('/') + 1) : '';
  const path = normalize(bare.startsWith('/') ? bare : `${fromDir}${bare}`);
  return path ? findIn(relPaths, withExtensions(path)) : null;
}

/** The `[[` menu entry for a file: its full path from the top, so the link
 *  always resolves, extension dropped for markdown the way Obsidian writes it. */
export function noteLinkPathFor(relPath: string, paths: readonly string[] = [relPath]): string {
  const short = relPath.replace(/\.(md|markdown|mdown|mkd)$/i, '');
  if (short === relPath || HAS_SUPPORTED_EXT.test(short)) return relPath;
  return findIn(paths, withExtensions(short)) === relPath ? short : relPath;
}
