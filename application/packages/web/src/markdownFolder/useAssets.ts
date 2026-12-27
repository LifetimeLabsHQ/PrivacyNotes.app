/**
 * Swaps a note's relative image references (`![](x.png)`, Obsidian's `![[x.png]]`)
 * for loadable URLs on the way in and back on save. The file must keep saying what
 * it said: a blob URL on disk is a dead link, and an unresolved reference stays as is.
 */
import { useEffect, useMemo, useState } from 'react';
import { markdownLinks, nextStop, replaceMatches } from '../linkScan';
import type { OpenedDirectoryRef } from './fileAccess';
import { decodePath } from './links';

/** `![alt](path)` where the path is relative - not a URL, not one of our own
 *  `pn:img/` refs, which belong to the encrypted store and never appear here. */
const MD_IMAGE = { picture: true, target: 'space' } as const;

function embeds(body: string) {
  const matches = [];
  const close = nextStop(body, /\]/);
  for (let index = body.indexOf('![['); index >= 0;) {
    const at = close(index + 2);
    if (at > index + 3 && body[at + 1] === ']') {
      matches.push({ index, end: at + 2, target: body.slice(index + 3, at) });
    }
    index = body.indexOf('![[', at + 1);
  }
  return matches;
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

function isRelative(path: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(path) && !path.startsWith('//') && !path.startsWith('/');
}

/** Every distinct relative image path a note references, spelled exactly as the
 *  file spells it - percent-escapes included. Decoding here would make the
 *  decoded form the thing `restoreAssets` writes back, and
 *  `![](my%20image.png)` would save as `![](my image.png)`, which no longer
 *  matches `MD_IMAGE` and is a dead link in Obsidian and on GitHub too. */
function imageRefs(markdown: string): string[] {
  const found = new Set<string>();
  for (const { target: path } of markdownLinks(markdown, MD_IMAGE)) {
    if (path && isRelative(path) && IMAGE_EXT.test(path)) found.add(path);
  }
  for (const { target } of embeds(markdown)) {
    if (target && IMAGE_EXT.test(target)) found.add(target);
  }
  return [...found];
}

/**
 * Swap resolved references for their URLs. Obsidian embeds become ordinary
 * markdown images, the only form our editor renders; `restoreAssets` turns them
 * back, so the file keeps its `![[…]]` syntax.
 */
export function applyAssets(markdown: string, urls: Map<string, string>): string {
  if (urls.size === 0) return markdown;
  const out = replaceMatches(markdown, markdownLinks(markdown, MD_IMAGE), ({ text: alt, target: path }) => {
    const url = urls.get(path);
    return url ? `![${alt}](${url})` : null;
  });
  return replaceMatches(out, embeds(out), ({ target }) => {
    const url = urls.get(target);
    return url ? `![${target}](${url})` : null;
  });
}

/** Put every swapped URL back to the exact text it replaced. */
export function restoreAssets(markdown: string, urls: Map<string, string>): string {
  if (urls.size === 0) return markdown;
  const originals = new Map<string, string>();
  for (const [ref, url] of urls) if (!originals.has(url)) originals.set(url, ref);
  return replaceMatches(markdown, markdownLinks(markdown, MD_IMAGE), ({ text: alt, target: path }) => {
    const original = originals.get(path);
    if (original === undefined) return null;
    // An Obsidian embed round-trips back to an embed. The alt we synthesised
    // was the path itself, so a user who did not touch it gets their exact
    // line back; one who edited the alt keeps the edit as markdown syntax,
    // which is the only shape that can carry it.
    return alt === original ? `![[${original}]]` : `![${alt}](${original})`;
  });
}

/** The part of the rich editor's key that follows the resolved pictures. The
 *  editor takes no new `value` once it is mounted, so the key has to change
 *  whenever the map does: a count missed the next file's one picture after
 *  this file's one picture, and the editor kept showing the raw path. */
export function assetsKey(urls: Map<string, string>): string {
  return [...urls].map(([ref, url]) => `${ref}\u0001${url}`).join('\0');
}

/** What a file gets until its own pictures resolve. Never written to. */
const NONE = new Map<string, string>();

/**
 * Resolve a note's images against the folder, relative to the note's own
 * directory first and the vault root second - which is how Obsidian resolves
 * them, and how anyone moving a note between the two apps expects it to work.
 */
export function useAssets(
  markdown: string,
  dir: Pick<OpenedDirectoryRef, 'resolveAsset'> | null,
  noteDir: string,
): Map<string, string> {
  // Reference text -> loadable URL. The key is the reference EXACTLY as the
  // file spells it, because `restoreAssets` writes it straight back on save;
  // only the lookup below sees a decoded path. Stamped with its folder: the same
  // reference names another file elsewhere, so a map is handed on only while the
  // folder is the same, where shared references resolve to the same picture.
  const [state, setState] = useState<{ dir: Pick<OpenedDirectoryRef, 'resolveAsset'> | null; noteDir: string; urls: Map<string, string> }>(
    () => ({ dir, noteDir, urls: new Map() }),
  );
  const identity = useMemo(() => JSON.stringify(imageRefs(markdown)), [markdown]);

  useEffect(() => {
    const setUrls = (urls: Map<string, string>) => setState({ dir, noteDir, urls });
    if (!dir) { setUrls(new Map()); return; }
    const refs: string[] = JSON.parse(identity);
    if (refs.length === 0) { setUrls(new Map()); return; }

    let cancelled = false;
    const created: string[] = [];

    void (async () => {
      const resolved = new Map<string, string>();
      const taken = new Set<string>();
      for (const ref of refs) {
        const rel = decodePath(ref);
        let url = await resolveQuietly(dir, `${noteDir}${rel}`);
        if (!url && !cancelled) url = await resolveQuietly(dir, rel);
        if (cancelled) {
          if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
          return;
        }
        if (!url) continue;
        if (url.startsWith('blob:')) created.push(url);
        // `restoreAssets` finds a reference's original text by searching for
        // its URL, so two spellings of one path must never share a URL - the
        // second would restore as the first. Blobs are unique per call, but the
        // desktop's asset: URLs are derived from the decoded path and do
        // collide. The loser stays unresolved: it renders as plain text, and
        // its spelling survives the save, which is the half that matters.
        if (taken.has(url)) continue;
        taken.add(url);
        resolved.set(ref, url);
      }
      setUrls(resolved);
    })();

    return () => {
      cancelled = true;
      // Blob URLs pin the file in memory until revoked. Only ours are revoked;
      // the desktop's asset: URLs are not objects and must be left alone.
      for (const url of created) URL.revokeObjectURL(url);
    };
  }, [dir, noteDir, identity]);

  return state.dir === dir && state.noteDir === noteDir ? state.urls : NONE;
}

/**
 * Resolution never throws: `applyAssets` runs during render and no error
 * boundary exists, so a throw on one broken reference blanks the whole window.
 * Null leaves the reference as the file wrote it. Adapters return null for a
 * missing file themselves, so anything caught here is a real fault.
 */
async function resolveQuietly(dir: Pick<OpenedDirectoryRef, 'resolveAsset'>, relPath: string): Promise<string | null> {
  try {
    return await dir.resolveAsset(relPath);
  } catch (e) {
    console.warn('[assets] resolve failed', relPath, e);
    return null;
  }
}
