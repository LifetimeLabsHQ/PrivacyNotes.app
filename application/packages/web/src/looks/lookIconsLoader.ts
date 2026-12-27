/**
 * Loads the look icon catalog and the logos on first need, each part once.
 * Small and eager on purpose: the glyph components import it, so the
 * catalogs themselves stay out of every boot path, and a folder that wears an
 * icon never loads a logo. The logos come in parts: the curated set the Logo
 * tab opens on, the names of all the others for its search, and their paths
 * in shards of slug order, so one glyph loads one small file. A
 * failed load (a dropped connection on the web) clears the promise, so the
 * next glyph or the picker tries again; until then every glyph draws its
 * default.
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { IconContext } from '../icons';
import { embeddedIconUrl } from '../editorIconSyntax';
import { customIconDataUrl, isCustomIconId, type CustomIcons } from '../customIcons';
import { LOGO_SHARD_STARTS } from './logos/shards.gen';

type LookIconsModule = typeof import('./lookIcons');
type LookLogosModule = typeof import('./lookLogos.gen');
type LookEmojisModule = typeof import('./lookEmojis.gen');
type LogoPaths = Readonly<Record<string, readonly string[]>>;
type LookIconWeight = 'thin' | 'light' | 'regular' | 'bold';

function normalizeLookWeight(weight?: string): LookIconWeight {
  if (weight === 'thin' || weight === 'light' || weight === 'regular' || weight === 'bold') return weight;
  return 'regular';
}

function catalogPaths(catalog: LogoPaths | null | undefined, id: string): readonly string[] | undefined {
  if (!catalog || !Object.hasOwn(catalog, id)) return undefined;
  const paths = catalog[id];
  return Array.isArray(paths) ? paths : undefined;
}

/** Either the SVG paths of an icon/logo, a Unicode emoji string, or a validated
 *  custom icon image data URL. */
export type LookArt = readonly string[] | string | { img: string };
/** The name of every logo outside the curated set, for the search. */
export interface LogoIndex {
  logos: readonly (readonly [id: string, name: string])[];
}

function lazyModule<T>(load: () => Promise<T>) {
  const box: { loaded: T | null; loading: Promise<T> | null; load: () => Promise<T> } = {
    loaded: null,
    loading: null,
    load: () => {
      if (box.loaded) return Promise.resolve(box.loaded);
      box.loading ??= load().then(
        (mod) => (box.loaded = mod),
        (err: unknown) => {
          box.loading = null;
          throw err;
        },
      );
      return box.loading;
    },
  };
  return box;
}

const icons = lazyModule(() => import('./lookIcons'));
const iconPathsByWeight: Record<LookIconWeight, ReturnType<typeof lazyModule<LogoPaths>>> = {
  thin: lazyModule(() => import('./lookIconPaths.thin.gen').then((m) => m.LOOK_ICON_PATHS)),
  light: lazyModule(() => import('./lookIconPaths.light.gen').then((m) => m.LOOK_ICON_PATHS)),
  regular: lazyModule(() => import('./lookIconPaths.regular.gen').then((m) => m.LOOK_ICON_PATHS)),
  bold: lazyModule(() => import('./lookIconPaths.bold.gen').then((m) => m.LOOK_ICON_PATHS)),
};
const logos = lazyModule(() => import('./lookLogos.gen'));
const emojis = lazyModule(() => import('./lookEmojis.gen'));
const logoIndex = lazyModule<LogoIndex>(() =>
  import('./logos/index.gen.json').then((m) => m.default as unknown as LogoIndex),
);

/** The shard of a slug: the last one that starts at or before it, by code
 *  unit, the order tools/gen-look-logos.mjs sorts in. */
export function logoShard(slug: string): number {
  let n = 0;
  while (n + 1 < LOGO_SHARD_STARTS.length && LOGO_SHARD_STARTS[n + 1]! <= slug) n++;
  return n;
}

const shardFiles = import.meta.glob<{ default: LogoPaths }>('./logos/shard-*.gen.json');
const shards = new Map<number, ReturnType<typeof lazyModule<LogoPaths>>>();
const shardNumber = (id: string) => logoShard(id.slice('logo:'.length));
function shardBox(n: number) {
  let box = shards.get(n);
  if (!box) {
    const file = shardFiles[`./logos/shard-${String(n).padStart(2, '0')}.gen.json`];
    box = lazyModule<LogoPaths>(() => (file ? file().then((m) => m.default) : Promise.resolve({})));
    shards.set(n, box);
  }
  return box;
}

function useLazyModule<T>(box: ReturnType<typeof lazyModule<T>>, wanted: boolean): T | null {
  const [state, setState] = useState<{ box: typeof box; mod: T | null }>(() => ({ box, mod: box.loaded }));
  const current = state.box === box ? (state.mod ?? box.loaded) : box.loaded;
  useEffect(() => {
    if (current || !wanted) return;
    let live = true;
    box.load().then(
      (m) => {
        if (live) setState({ box, mod: m });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [box, current, wanted]);
  // A part another component loaded counts too: the picker's grid asks for
  // the paths of the recent logos alone, and with none it never loads the
  // curated set itself, yet must draw it once the Logo tab has.
  return current;
}

/** The look-icon SVG paths for the active Icon weight (Settings > Design),
 *  lazy-loaded per weight so each device downloads only the weight it uses.
 *  Keeps the previously loaded table visible while switching weights so glyphs
 *  never flash blank. */
export function useLookIconPaths(wanted = true, weightOverride?: string): LogoPaths | null {
  const ctxWeight = useContext(IconContext).weight;
  const weight = normalizeLookWeight(weightOverride ?? ctxWeight);
  const loaded = useLazyModule(iconPathsByWeight[weight], wanted);
  const lastRef = useRef<LogoPaths | null>(loaded);
  if (loaded) lastRef.current = loaded;
  return loaded ?? (wanted ? lastRef.current : null);
}

/** The icon catalog once it is here, else null. `wanted` false never loads
 *  it: a folder without an icon costs nothing. */
export function useLookIcons(wanted = true): LookIconsModule | null {
  return useLazyModule(icons, wanted);
}

/** The logo catalog, the same way. */
export function useLookLogos(wanted = true): LookLogosModule | null {
  return useLazyModule(logos, wanted);
}

/** Starts the logo catalog early, on a sign that the Logo tab comes next
 *  (a pointer on the tab), so the tab draws at once on a cold start. */
export function preloadLookLogos(): void {
  logos.load().catch(() => {});
}

/** The emoji catalog, loaded only when the Emoji tab opens. */
export function useLookEmojis(wanted = true): LookEmojisModule | null {
  return useLazyModule(emojis, wanted);
}

/** Starts the emoji catalog early, on a pointer or focus on the Emoji tab. */
export function preloadLookEmojis(): void {
  emojis.load().catch(() => {});
}

/** A logo's id; every other id is a look icon or an emoji. */
export function isLogoId(id: string | null | undefined): boolean {
  return !!id && id.startsWith('logo:');
}

/** An emoji's stored look id (`emoji:<char>`). */
export function isEmojiId(id: string | null | undefined): boolean {
  return !!id && id.startsWith('emoji:') && id.length > 'emoji:'.length;
}

/** The Unicode emoji character(s) of an emoji look id, else null. */
export function emojiChar(id: string | null | undefined): string | null {
  return isEmojiId(id) ? id!.slice('emoji:'.length) : null;
}

/** The names of the logos outside the curated set, once here, else null. */
export function useLogoIndex(wanted = true): LogoIndex | null {
  return useLazyModule(logoIndex, wanted);
}

/**
 * The paths of these logos: from the curated chunk, else from the shard each
 * one lives in, which loads here. The returned lookup gives undefined while a
 * part loads, and for an id no part knows.
 */
export function useLogoPaths(ids: readonly (string | null | undefined)[]): (id: string) => readonly string[] | undefined {
  const wanted = ids.filter((id): id is string => isLogoId(id));
  const curated = useLookLogos(wanted.length > 0);
  const [, setLoaded] = useState(0);
  const pending = curated
    ? [...new Set(wanted.filter((id) => !catalogPaths(curated.LOOK_LOGO_PATHS, id)).map(shardNumber))].filter((n) => !shardBox(n).loaded)
    : [];
  const pendingKey = pending.join(',');
  useEffect(() => {
    if (!pendingKey) return;
    let live = true;
    Promise.all(pendingKey.split(',').map((n) => shardBox(Number(n)).load())).then(
      () => live && setLoaded((n) => n + 1),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [pendingKey]);
  return (id) => catalogPaths(curated?.LOOK_LOGO_PATHS, id) ?? (isLogoId(id) ? catalogPaths(shardBox(shardNumber(id)).loaded, id) : undefined);
}

/** The artwork of a picked icon, logo, emoji or custom icon: SVG paths from
 *  the catalog it lives in, the emoji string or custom image data URL
 *  (synchronous, no chunk load), or undefined while a catalog loads or for an
 *  id this build does not know. */
export function useLookPaths(id: string | null | undefined, customIcons?: CustomIcons, weightOverride?: string): LookArt | undefined {
  const custom = embeddedIconUrl(id) ?? customIconDataUrl(customIcons, id);
  const customId = !!custom || isCustomIconId(id);
  const emoji = !customId ? emojiChar(id) : null;
  const logo = !customId && !emoji && isLogoId(id);
  const iconPaths = useLookIconPaths(!!id && !customId && !logo && !emoji, weightOverride);
  const logoPaths = useLogoPaths(logo ? [id] : []);
  if (!id) return undefined;
  if (customId) return custom ? { img: custom } : undefined;
  if (emoji) return emoji;
  return logo ? logoPaths(id) : catalogPaths(iconPaths, id);
}

/** The paths of these icons and logos, for a reader outside React (the
 *  HTML and PDF export). An id no part knows is left out. */
export async function loadLookPaths(ids: readonly string[], weight?: string): Promise<Map<string, readonly string[]>> {
  const out = new Map<string, readonly string[]>();
  const logoIds = ids.filter(isLogoId);
  const iconIds = ids.filter((id) => !isLogoId(id) && !isEmojiId(id) && !isCustomIconId(id));
  const [iconPaths, curated] = await Promise.all([
    iconIds.length ? iconPathsByWeight[normalizeLookWeight(weight)].load() : null,
    logoIds.length ? logos.load() : null,
  ]);
  for (const id of iconIds) {
    const paths = catalogPaths(iconPaths, id);
    if (paths) out.set(id, paths);
  }
  const rest = logoIds.filter((id) => !catalogPaths(curated?.LOOK_LOGO_PATHS, id));
  const shardData = await Promise.all([...new Set(rest.map(shardNumber))].map((n) => shardBox(n).load()));
  for (const id of logoIds) {
    const paths = catalogPaths(curated?.LOOK_LOGO_PATHS, id) ?? catalogPaths(shardData.find((s) => Object.hasOwn(s, id)), id);
    if (paths) out.set(id, paths);
  }
  return out;
}
