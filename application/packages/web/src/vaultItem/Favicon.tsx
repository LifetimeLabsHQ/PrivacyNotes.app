import { useEffect, useRef, useState } from 'react';
import { faviconUrl } from '../favicon';
import { prefetchFavicon } from '../faviconQueue';
import { Globe } from '../icons';
import { useFavicons } from '../theme';

/* Loads only once visible; prefetchFavicon serves the IndexedDB copy first
 * and caps network fetches, so a long list does not flood the network.
 */
export function Favicon({ domain, size = 20, onMissing }: { domain: string; size?: number; onMissing?: (missing: boolean) => void }) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const favicons = useFavicons();
  const url = domain && favicons ? faviconUrl(domain) : '';

  useEffect(() => {
    setSrc('');
    setFailed(false);
    if (!url) return;

    const el = containerRef.current;
    if (!el) return;

    let cancelled = false;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry?.isIntersecting || cancelled) return;
        observer.disconnect();
        prefetchFavicon(url).then(blobUrl => {
          if (cancelled) return;
          if (blobUrl) setSrc(blobUrl);
          else setFailed(true);
        });
      },
      { rootMargin: '200px' },
    );

    observer.observe(el);
    return () => { cancelled = true; observer.disconnect(); };
  }, [url]);

  // Tell a wrapping chip when there is no icon (no domain, favicons off, a failed fetch,
  // the demo offline), so it draws its own themed placeholder, not a grey globe.
  const missing = !url || failed;
  useEffect(() => {
    onMissing?.(missing);
  }, [missing, onMissing]);

  // One observed box in every state (icon, loading, globe), so the ref never
  // detaches. If the <img> replaced the span, React would null the ref and a
  // domain change would start no fetch, leaving the old icon on screen.
  return (
    <span
      ref={containerRef}
      // theme-ok: a light tile keeps dark favicons readable in every theme
      className="inline-flex items-center justify-center rounded bg-[#f0efec] text-neutral-500 overflow-hidden"
      style={{ width: size, height: size }}
    >
      {src ? (
        <img
          src={src}
          alt=""
          width={size}
          height={size}
          style={{ width: size, height: size }}
          onError={() => setFailed(true)}
        />
      ) : !url || failed ? (
        <Globe size={size} />
      ) : null}
    </span>
  );
}
