import { useMediaRevision } from './mediaWipe';
import { useEffect, useRef, useState } from 'react';
import { cachedPdfCover, loadPdfCover } from './EncryptedAttachment';
import { loadPictureUrl } from './mediaUrls';
import { useNearScreen } from './useNearScreen';

/**
 * A picture that fills its tile and decrypts only once the tile scrolls near the
 * screen, so a grid of two hundred uploads does not read two hundred files for its
 * first row. Spans throughout: the tiles are buttons. `position` is CSS
 * `object-position`; `bare` drops the gray placeholder (a note's cover in a list row).
 */
export function LazyPicture({ src, position, bare = false }: { src: string; position?: string; bare?: boolean }) {
  const revision = useMediaRevision();
  const [url, setUrl] = useState<string | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const near = useNearScreen(ref);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    void loadPictureUrl(src).then((u) => {
      if (!cancelled) setUrl(u);
    });
    return () => { cancelled = true; };
  }, [near, src, revision]);

  return (
    <span ref={ref} className={`absolute inset-0 block${bare ? '' : ' bg-pn/10'}`}>
      {url && (
        <img src={url} alt="" className="absolute inset-0 w-full h-full object-cover" style={position ? { objectPosition: position } : undefined} draggable={false} />
      )}
    </span>
  );
}

/**
 * A PDF's first page filling its tile, from the top, where a document names
 * itself. Drawn the way a picture tile decrypts: once the tile comes near the
 * screen. A PDF that cannot be drawn leaves the tile blank under its name.
 */
export function LazyPdfCover({ uuid }: { uuid: string }) {
  const revision = useMediaRevision();
  const [url, setUrl] = useState<string | null>(() => cachedPdfCover(uuid)?.url ?? null);
  const ref = useRef<HTMLSpanElement>(null);
  const near = useNearScreen(ref, !url || cachedPdfCover(uuid)?.url !== url);

  useEffect(() => {
    if (!near || (url && cachedPdfCover(uuid)?.url === url)) return;
    let cancelled = false;
    loadPdfCover(uuid).then((cover) => { if (!cancelled) setUrl(cover.url); }, () => {});
    return () => { cancelled = true; };
  }, [near, url, uuid, revision]);

  return (
    <span ref={ref} className="absolute inset-0 block bg-pn/10">
      {url && (
        <img src={url} alt="" className="absolute inset-0 w-full h-full object-cover object-top bg-white" draggable={false} />
      )}
    </span>
  );
}
