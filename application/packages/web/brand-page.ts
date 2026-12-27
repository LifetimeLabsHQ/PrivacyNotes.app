import { alpinePage, breadcrumbJsonLd, metadata, originalSite, siteCopy, sitePath, siteRoutes, template } from './alpine/shell.ts';
import { type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEME_SCRIPT_TAG, THEME_TOGGLE_CSS, themeVarsCss, WASHI_DARK, WASHI_LIGHT } from './static-page-theme.ts';
import { brandMark, CHROME_CSS, OG_IMAGE_TAGS, ogLocaleTag, SITE_FOOTER, siteNav } from './static-page-chrome.ts';
import { formatBytes } from './src/formatBytes.ts';
import { DEMO_SCREENSHOTS } from './src/demoScreenshots.ts';

// Keep downloads under public/marketing/brand/ so pn-strip-marketing-assets
// excludes them from native builds.

// The icon is identical in both lockups. The two text colors follow the background.

const M = '/marketing';
const B = `${M}/brand`;
const CANONICAL = 'https://privacynotes.app/brand';
const DESC =
  'Official PrivacyNotes logos, icons, colors, and boilerplate. Download individual SVG and PNG assets and copy ready-made descriptions for articles and app round-ups.';

type Tile = 'light' | 'dark';
type Card = {
  file: string;
  title: string;
  tile: Tile;
  kind: 'lockup' | 'wordmark' | 'icon' | 'avatar';
  png: string;
  note?: string;
  /** Fills its own frame, so the tile must not claim a transparent background. */
  opaque?: true;
};

// There is deliberately NO monochrome variant. Knocking the mark down to one
// color loses the corner fold (the fold reads only as a lighter blue against
// the body), so the document collapses into a plain rectangle. For one-color
// or busy-background contexts the rule is a solid light or dark panel behind
// the color logo, not a flattened mark.
const LOCKUPS: Card[] = [
  { file: 'privacynotes-lockup-color-light', title: 'Color, light backgrounds', tile: 'light', kind: 'lockup', png: '2048 x 373' },
  { file: 'privacynotes-lockup-color-dark', title: 'Color, dark backgrounds', tile: 'dark', kind: 'lockup', png: '2048 x 373' },
];

// The avatar is the one asset that drops the document outline, and it is not a
// recolor of the icon. A profile site masks an avatar into a circle, and a
// near-square outline inside a circle leaves four empty lobes at the poles that
// no scale removes: the corner fold sits outside every crop large enough to
// cover the frame. So the page body becomes the whole frame, and the padlock,
// the check badge and the two blues carry the recognition. The file stays
// SQUARE with the fold in its top-right corner, because the circular mask cuts
// that corner into a folded circle, which is why one file serves both shapes.
const ICONS: Card[] = [
  { file: 'privacynotes-icon-color', title: 'Icon, light and dark', tile: 'light', kind: 'icon', png: '1024 x 1024' },
  {
    file: 'privacynotes-avatar',
    title: 'Avatar, social profiles',
    tile: 'light',
    kind: 'avatar',
    png: '1024 x 1024',
    note: 'Square file. Profile sites crop it to a circle.',
    opaque: true,
  },
];

const WORDMARKS: Card[] = [
  { file: 'privacynotes-wordmark-light', title: 'Wordmark, light', tile: 'light', kind: 'wordmark', png: '1600 x 247' },
  { file: 'privacynotes-wordmark-dark', title: 'Wordmark, dark', tile: 'dark', kind: 'wordmark', png: '1600 x 247' },
];

// The two product shots are the homepage's own files, referenced rather than
// re-exported: both surfaces read one pair, so a new capture lands on the
// homepage and here in the same step. They sit in public/marketing/ beside the
// brand assets, so the app build's pn-strip-marketing-assets gate keeps them
// out of native binaries without a second rule.
const SHOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'public/marketing');

// Dimensions and responsive paths are generated from the same originals.
// Reading the download also makes a missing capture fail the build.
const SHOTS = [
  { ...DEMO_SCREENSHOTS.light, title: 'App, cream', saveAs: 'privacynotes-app-cream.webp' },
  { ...DEMO_SCREENSHOTS.dark, title: 'App, dark', saveAs: 'privacynotes-app-dark.webp' },
];

// `download` names the saved file, because the source names are the homepage's
// and a press kit should hand over a branded filename.
function shotCard(s: (typeof SHOTS)[number]): string {
  const size = formatBytes(fs.statSync(path.join(SHOT_DIR, path.basename(s.src))).size);
  return `<div class="card">
<div class="shot"><img src="${s.src}" srcset="${s.srcSet}" sizes="(max-width: 600px) calc(100vw - 48px), 490px" alt="PrivacyNotes ${s.title.toLowerCase()}" width="${s.width}" height="${s.height}" loading="lazy"></div>
<div class="meta"><div><strong>${s.title}</strong><span class="dims">${size}, WebP ${s.width} x ${s.height}</span></div>
<div class="dl"><a class="pill" href="${s.src}" download="${s.saveAs}">WebP</a></div></div>
</div>`;
}

function card(c: Card): string {
  const note = c.note ? `<span class="note">${c.note}</span>` : '';
  return `<div class="card">
<div class="tile t-${c.tile} k-${c.kind}" data-bg="${c.opaque ? 'opaque' : 'transparent bg'}"><img src="${B}/${c.file}.svg" alt="PrivacyNotes ${c.title}" loading="lazy"></div>
<div class="meta"><div><strong>${c.title}</strong><span class="dims">SVG + PNG ${c.png}</span>${note}</div>
<div class="dl"><a class="pill" href="${B}/${c.file}.svg" download>SVG</a><a class="pill" href="${B}/${c.file}.png" download>PNG</a></div></div>
</div>`;
}

type CopyBlock = { id: string; label: string; text: string };

const COPY: CopyBlock[] = [
  {
    id: 'cp-oneliner',
    label: 'One-liner',
    text: 'One home for your notes, tasks, passwords, journal, files, calendar, contacts and bookmarks, with mood and medication tracking, encrypted on your device.',
  },
  {
    id: 'cp-short',
    label: 'Short',
    text: 'A workspace for notes, tasks, passwords, journal, files, calendar, contacts and bookmarks, with mood and medication tracking, encrypted on your device, plus a free Markdown editor for folders on your disk. Self-custody: a key only you hold. No trackers, no ads.',
  },
  {
    id: 'cp-meta',
    label: 'Meta description',
    text: 'A workspace for notes, tasks, passwords, journal, files, calendar, contacts and bookmarks, with mood and medication tracking, encrypted on your device. Open source, no trackers, no ads, free to start.',
  },
  {
    id: 'cp-boiler',
    label: 'Boilerplate, press',
    text: 'PrivacyNotes is an encrypted workspace for your notes, tasks, passwords, journal, files, calendar, contacts and bookmarks, with mood and medication tracking, and a free Markdown editor for the folders already on your disk. Everything you store is always encrypted, on your device and on the way to the server, under a key from a recovery phrase that, with self-custody, never leaves your hands, unless you add a sign-in passkey: then the server keeps a copy only that passkey opens. Lifetime Labs keeps your notes only as ciphertext and, with self-custody, holds nothing that opens them. There are no trackers, no ads and no analytics of what you write. PrivacyNotes runs on the web and as native apps, and its apps are open source: the clients, the encryption layer and the threat model are all published for review. The free tier is free forever; Pro is a one-time purchase.',
  },
];

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * The page's own sections, in document order. Single source for BOTH the
 * sidebar rail and the h2 that opens each section, so a rail row can never
 * point at a heading that moved or was renamed. Ids are the anchor targets;
 * /brand is a long page and every section is worth linking to directly.
 */
const SECTIONS: Array<{ id: string; label: string; title?: string }> = [
  { id: 'lockup', label: 'Lockup' },
  { id: 'icon', label: 'Icon' },
  { id: 'wordmark', label: 'Wordmark' },
  { id: 'clearspace', label: 'Clearspace', title: 'Clearspace &amp; minimum sizes' },
  { id: 'color', label: 'Color' },
  { id: 'typography', label: 'Typography' },
  { id: 'screenshots', label: 'Screenshots' },
  { id: 'descriptions', label: 'Descriptions', title: 'Name &amp; descriptions' },
  { id: 'facts', label: 'Fact sheet' },
  { id: 'usage', label: 'Usage' },
];

/** Opens a section: the h2 the rail's matching row scrolls to. */
function h2(id: string): string {
  const s = SECTIONS.find((x) => x.id === id);
  if (!s) throw new Error(`brand-page: unknown section "${id}"`);
  return `<h2 id="${s.id}">${s.title ?? s.label}</h2>`;
}

function sectionRail(): string {
  const rows = SECTIONS.map(
    (s) => `<a class="ritem bs" href="#${s.id}"><span class="rlbl">${s.label}</span></a>`
  ).join('\n');
  return `<div class="rail-col" id="brand-rail">
<nav class="rail" aria-label="On this page">
<p class="eyebrow">// On this page</p>
${rows}
</nav>
</div>`;
}

function copyBlock(c: CopyBlock): string {
  return `<div class="cp"><div class="cph"><strong>${c.label}</strong><span class="cnt">${c.text.length} chars</span><button class="pill cbtn" type="button" data-copy="${c.id}" hidden>Copy</button></div>
<p id="${c.id}">${esc(c.text)}</p></div>`;
}

const FACTS: Array<[string, string]> = [
  ['Product', `${brandMark()}, a personal workspace encrypted on your device`],
  ['Developer', '<a href="https://lifetimelabs.dev" target="_blank" rel="noopener noreferrer">Lifetime Labs LLC</a>'],
  ['Website', '<a href="https://privacynotes.app/en">PrivacyNotes.app</a>'],
  ['Model', 'Free forever tier + one-time lifetime Pro purchase; optional storage add-ons billed yearly'],
  // A platform list is a dated claim, and this row, the homepage downloads
  // availability line, the /help platforms answer and the JSON-LD in
  // marketing-shell.ts all carry their own copy of it. Change them together;
  ['Platforms', 'Web, macOS, Windows, Linux, iOS, Android'],
  ['Stack', 'React + TypeScript, local-first storage'],
  ['Source', 'Open source: <a href="https://github.com/LifetimeLabsHQ/PrivacyNotes.app" target="_blank" rel="noopener noreferrer">github.com/LifetimeLabsHQ/PrivacyNotes.app</a>'],
  ['Encryption', 'XChaCha20-Poly1305, BIP-39 recovery phrase, encrypted on the device'],
  ['Press contact', '<a href="https://lifetimelabs.dev/contact/" target="_blank" rel="noopener noreferrer">LifetimeLabs.Dev/contact</a>'],
  ['Established', 'App in development since early 2025. Lifetime Labs LLC est. April 2026.'],
];

const SWATCHES: Array<{ name: string; hex: string; rgb: string; cmyk: string; role: string; border?: boolean }> = [
  { name: 'Brand Blue', hex: '#1E40AF', rgb: '30 64 175', cmyk: '83 63 0 31', role: 'icon body' },
  { name: 'Fold Blue', hex: '#4F6BD5', rgb: '79 107 213', cmyk: '63 50 0 16', role: 'corner fold' },
  { name: 'Check Green', hex: '#10B981', rgb: '16 185 129', cmyk: '91 0 30 27', role: 'check badge only' },
  { name: 'Alpine Blue', hex: '#2858D9', rgb: '40 88 217', cmyk: '82 59 0 15', role: '"Privacy" on light' },
  { name: 'Alpine Night', hex: '#96B7FF', rgb: '150 183 255', cmyk: '41 28 0 0', role: '"Privacy" on dark' },
  { name: 'Ink', hex: '#0A0A0A', rgb: '10 10 10', cmyk: '0 0 0 96', role: '"Notes" on light' },
  { name: 'Snow', hex: '#F4F8FE', rgb: '244 248 254', cmyk: '4 2 0 0', role: 'website background', border: true },
  { name: 'Paper', hex: '#FFFFFF', rgb: '255 255 255', cmyk: '0 0 0 0', role: '"Notes" on dark, lock, check', border: true },
];

function swatches(): string {
  return SWATCHES.map(
    (s) => `<div class="sw"><div class="chip" style="background:${s.hex}${s.border ? ';border:1px solid var(--line)' : ''}"></div>
<strong>${s.name}</strong><code>${s.hex}</code><span>RGB ${s.rgb}</span><span>CMYK ${s.cmyk}</span><span class="role">${esc(s.role)}</span></div>`
  ).join('\n');
}

/* Page CSS. NOTE: no backticks anywhere in here, including comments - this
   is a template literal and a stray backtick closes it silently. */
const PAGE_CSS = `h2{font-size:var(--fs-display);font-weight:750;letter-spacing:-.02em;margin:44px 0 4px;padding-top:22px;border-top:1px solid var(--line);scroll-margin-top:16px}
.col-body>h2:first-child{margin-top:26px}
.lead{color:var(--muted);font-size:var(--fs-body);margin:0 0 16px}
.lead strong{color:var(--fg)}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.grid.one{grid-template-columns:1fr}
.card{border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--card)}
.tile{display:flex;align-items:center;justify-content:center;padding:24px 16px;min-height:110px;border-bottom:1px solid var(--line);position:relative}
.tile::after{content:attr(data-bg);position:absolute;top:7px;right:9px;font-size:var(--fs-meta);letter-spacing:.08em;text-transform:uppercase;color:var(--faint);opacity:.75}
.tile img{max-width:100%;height:auto}
.t-light{background:#fff}.t-dark{background:#0a0d12}
.t-light::after{color:#8b94a3}.t-dark::after{color:rgba(255,255,255,.45)}
.k-lockup img{height:38px}.k-wordmark img{height:34px}.k-icon img,.k-avatar img{height:72px}
.shot{border-bottom:1px solid var(--line);background:var(--card)}
.shot img{display:block;width:100%;height:auto}
.meta{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;font-size:var(--fs-compact)}
.meta strong{display:block;font-weight:650}
.dims{color:var(--faint);font-size:var(--fs-small);display:block}
.note{color:var(--muted);font-size:var(--fs-small);display:block}
.dl{display:flex;gap:6px;flex-shrink:0}
.pill{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:3px 12px;font-size:var(--fs-small);font-weight:600;color:var(--accent);text-decoration:none;background:var(--bg);cursor:pointer}
.pill:hover{border-color:var(--accent);text-decoration:none}
.cbtn[hidden]{display:none}
.panel{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:24px;display:flex;justify-content:center}
.only-dark{display:none}
:root[data-theme=dark] .only-light{display:none}
:root[data-theme=dark] .only-dark{display:revert}
@media(prefers-color-scheme:dark){
:root:not([data-theme=light]) .only-light{display:none}
:root:not([data-theme=light]) .only-dark{display:revert}
}
.minstrip{display:flex;align-items:center;gap:30px;border:1px solid var(--line);border-radius:12px;background:var(--card);padding:18px 22px;flex-wrap:wrap;margin-top:14px}
.ms{display:flex;flex-direction:column;gap:8px;align-items:flex-start}
.minstrip span{font-size:var(--fs-small);color:var(--faint)}
.ms-note{max-width:210px;margin-left:auto}
.sws{display:grid;grid-template-columns:repeat(5,1fr);gap:12px}
.sw{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:10px;font-size:var(--fs-small);display:flex;flex-direction:column;gap:2px}
.sw .chip{height:48px;border-radius:8px;margin-bottom:6px}
.sw code{font-size:var(--fs-small);color:var(--fg)}
.sw span{color:var(--muted);font-size:var(--fs-meta)}
.sw .role{color:var(--faint)}
.cp{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:12px 16px;margin-bottom:12px}
.cph{display:flex;align-items:center;gap:10px;margin-bottom:2px}
.cph strong{font-size:var(--fs-body)}
.cnt{font-size:var(--fs-meta);color:var(--faint);border:1px solid var(--line);border-radius:99px;padding:1px 8px}
.cph .cbtn{margin-left:auto}
.cbtn.on{border-color:var(--accent)}
.cp p{margin:4px 0 2px;font-size:var(--fs-body)}
.facts{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:6px 18px;font-size:var(--fs-body)}
.facts>div{display:flex;gap:14px;padding:9px 0;border-bottom:1px solid var(--line)}
.facts>div:last-child{border-bottom:none}
.facts b{flex:0 0 118px;font-weight:650;color:var(--muted);font-size:var(--fs-small);text-transform:uppercase;letter-spacing:.05em;padding-top:2px}
/* The Source and Press contact rows carry bare URLs with no break
   opportunity, which pushed the whole page into a horizontal scroll on a
   phone. Let them break mid-token rather than widen the document. */
.facts>div>span{min-width:0;overflow-wrap:anywhere}
.dd{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.ddcol{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:14px 18px;font-size:var(--fs-body)}
.ddcol h3{margin:0 0 8px;font-size:var(--fs-compact);text-transform:uppercase;letter-spacing:.08em}
.ddcol.do h3{color:var(--ok)}
.ddcol.dont h3{color:var(--bad)}
.ddcol ul{margin:0;padding-left:18px}
.ddcol li{margin:5px 0}
.donts{display:grid;grid-template-columns:1fr 1fr 1fr;gap:14px;margin-top:14px}
.dont-tile{border:1px solid var(--line);border-radius:12px;background:#fff;padding:18px 10px;text-align:center;position:relative;overflow:hidden}
.dont-tile img{height:24px}
.dont-tile p{margin:10px 0 0;font-size:var(--fs-small);color:#5b6472}
.dont-tile::before{content:"\\2715";position:absolute;top:6px;left:10px;color:var(--bad);font-weight:800}
.rights{margin-top:40px;padding-top:16px;border-top:1px solid var(--line);color:var(--faint);font-size:var(--fs-compact)}
@media(max-width:600px){
.grid,.dd,.donts{grid-template-columns:1fr}
.sws{grid-template-columns:1fr 1fr}
.facts b{flex-basis:96px}
}`;

function clearspaceDiagram(variant: 'light' | 'dark'): string {
  const img = variant === 'light' ? 'privacynotes-lockup-color-light' : 'privacynotes-lockup-color-dark';
  return `<div class="panel only-${variant}">
<svg viewBox="-34 -34 486 144" width="100%" style="max-width:620px" role="img" aria-label="Clearspace diagram: keep one fold width free on every side">
<rect x="-24" y="-24" width="465.5" height="124" fill="none" stroke="#e05252" stroke-width="1.2" stroke-dasharray="5 4"/>
<rect x="-24" y="-24" width="24" height="24" fill="#e05252" opacity=".14"/>
<rect x="417.5" y="76" width="24" height="24" fill="#e05252" opacity=".14"/>
<text x="-12" y="-8" font-size="10" fill="#e05252" text-anchor="middle" font-family="monospace">X</text>
<text x="429.5" y="92" font-size="10" fill="#e05252" text-anchor="middle" font-family="monospace">X</text>
<image href="${B}/${img}.svg" x="0" y="0" width="417.5" height="76"/>
</svg>
</div>`;
}

export function renderHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Brand assets &amp; press kit - PrivacyNotes</title>
<meta name="description" content="${DESC}">
<link rel="canonical" href="${CANONICAL}">
<meta property="og:title" content="Brand assets &amp; press kit - PrivacyNotes">
<meta property="og:description" content="${DESC}">
<meta property="og:type" content="website">
<meta property="og:url" content="${CANONICAL}">
<meta property="og:site_name" content="PrivacyNotes">
${ogLocaleTag()}
${OG_IMAGE_TAGS}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
${THEME_SCRIPT_TAG}
<style>
${themeVarsCss(
  `${WASHI_LIGHT};--accent:#1E40AF;--mark-fg:#1E40AF;--on-accent:#fff;--ok:#3b6d11;--bad:#b3261e`,
  `${WASHI_DARK};--accent:#4A90D9;--mark-fg:#7FB0E4;--on-accent:#03203E;--ok:#a7cf6f;--bad:#e0655e`
)}
${THEME_TOGGLE_CSS}
${CHROME_CSS}
${PAGE_CSS}
</style>
</head>
<body data-static-page="brand">
<div class="wrap">
${siteNav()}
<div class="pcols">
${sectionRail()}
<div class="col-head">
<h1>Brand assets</h1>
<p class="sub">Logos, colors, and copy for writing about ${brandMark()}.</p>
</div>
<div class="col-body">
<p class="lead" style="margin-top:14px">Use anything on this page to reference ${brandMark()} in articles, videos, directories, and app round-ups. Every file downloads individually, SVG for scale, PNG for convenience, all on transparent backgrounds.</p>

${h2('lockup')}
<p class="lead">The default way to show the brand. Pick by background: the icon never changes, only the wordmark adapts. There is no one-color version, because flattening the mark loses the corner fold; on a photo or a colored background, put the logo on a solid light or dark panel instead.</p>
<div class="grid">
${LOCKUPS.map(card).join('\n')}
</div>

${h2('icon')}
<p class="lead">The icon is for favicons, app tiles, and anywhere below minimum lockup size. It holds up on light and dark alike. The avatar is a separate file for social profiles, where the site masks whatever you upload into a circle: it fills the frame in Brand Blue and carries the fold in its top-right corner, so the same square file reads as a folded page in a square slot and a folded circle in a round one.</p>
<div class="grid">
${ICONS.map(card).join('\n')}
</div>

${h2('wordmark')}
<p class="lead"><strong>The two-tone rule:</strong> "Privacy" uses Alpine Blue on light and Alpine Night on dark. "Notes" is always ink, near-black on light and white on dark. One word, never inverted, never two-toned in running text.</p>
<div class="grid">
${WORDMARKS.map(card).join('\n')}
</div>

${h2('clearspace')}
<p class="lead">X is the corner fold, about one third of the icon's height. Keep at least 1X clear on every side. For the wordmark alone, X is one third of its height.</p>
${clearspaceDiagram('light')}
${clearspaceDiagram('dark')}
<div class="minstrip">
<div class="ms"><img src="${B}/privacynotes-icon-color.svg" style="height:16px;width:auto" alt=""><span>icon minimum, 16 px</span></div>
<div class="ms"><img class="only-light" src="${B}/privacynotes-lockup-color-light.svg" style="height:22px;width:auto" alt=""><img class="only-dark" src="${B}/privacynotes-lockup-color-dark.svg" style="height:22px;width:auto" alt=""><span>lockup minimum, 22 px tall / 120 px wide</span></div>
<span class="ms-note">below lockup minimum, switch to the icon alone</span>
</div>

${h2('color')}
<p class="lead">CMYK values are uncalibrated reference conversions.</p>
<div class="sws">
${swatches()}
</div>

${h2('typography')}
<p class="lead"><strong>Wordmark:</strong> Inter Bold (700), tracking -2%, shipped as outlines, so you never need the font installed to use the files. <strong>Product and site:</strong> the native system font stack. For collateral, Inter 400-800 (free, SIL Open Font License).</p>

${h2('screenshots')}
<p class="lead">The app itself, one capture per theme, both of the same screen. Pick whichever matches the page you are placing it on. Crop as you need to, but do not recolor: the two themes are the reason there are two files.</p>
<div class="grid">
${SHOTS.map(shotCard).join('\n')}
</div>

${h2('descriptions')}
<p class="lead">Always ${brandMark()}: one word, capital P, capital N, with the blue chosen for the background. The domain is written the same way, ${brandMark('.app')}, everywhere except inside an actual URL. Never "Privacy Notes", "Privacynotes", or "PN".</p>
${COPY.map(copyBlock).join('\n')}

${h2('facts')}
<div class="facts">
${FACTS.map(([k, v]) => `<div><b>${k}</b><span>${v}</span></div>`).join('\n')}
</div>

${h2('usage')}
<div class="dd">
<div class="ddcol do"><h3>Do</h3><ul>
<li>Use the files exactly as provided; prefer SVG</li>
<li>On photos or colored backgrounds, put the logo on a solid light or dark panel</li>
<li>Icon alone when space is below lockup minimums</li>
<li>Keep 1X (the fold) clearspace on all sides</li>
</ul></div>
<div class="ddcol dont"><h3>Don't</h3><ul>
<li>Recolor, stretch, rotate, or add effects and shadows</li>
<li>Re-set the wordmark in another font, or two-tone running text</li>
<li>Flatten the mark to one color, or drop it straight onto a busy image</li>
<li>Add a beta pill or any extra container; imply endorsement or partnership</li>
</ul></div>
</div>
<div class="donts">
<div class="dont-tile"><img src="${B}/privacynotes-lockup-color-light.svg" style="transform:scaleX(1.45)" alt=""><p>don't stretch</p></div>
<div class="dont-tile"><img src="${B}/privacynotes-lockup-color-light.svg" style="filter:hue-rotate(140deg)" alt=""><p>don't recolor</p></div>
<div class="dont-tile"><img src="${B}/dont-invert.svg" alt=""><p>don't invert the two-tone split</p></div>
</div>

<p class="rights">The assets on this page may be used to reference ${brandMark()}; they may not be used to imply endorsement.</p>
</div>
</div>
</div>
${SITE_FOOTER}
<script src="/static-pages.js" defer></script>
</body>
</html>`;
}

function alpineAsset({ file, kind, tile, png }: Card, copy: ReturnType<typeof siteCopy>) {
  const src = `${B}/${file}`;
  const [width, height] = png.split(' x ').map(Number);
  const size = { icon: 96, avatar: 110, lockup: 260, wordmark: 240 }[kind];
  const paired = kind === 'lockup' || kind === 'wordmark';
  const ground = paired ? tile : 'check';
  const asset = copy.t(paired ? `alpineMedia.${kind}_${tile}` : `alpineMedia.${kind}`);
  const alt = copy.t('alpineMedia.assetAlt', { asset, interpolation: { escapeValue: false } });
  const links = ['SVG', 'PNG'].map(format => {
    const label = copy.t('alpineMedia.download', { asset, format, interpolation: { escapeValue: false } });
    return `<a href="${src}.${format.toLowerCase()}" download aria-label="${esc(label)}">${format}</a>`;
  }).join('');
  return `<figure class="asset"><div class="show ${ground}"><img src="${src}.svg" alt="${esc(alt)}" width="${size}" height="${Math.round(size * height! / width!)}"></div>
    <figcaption class="info"><b>${esc(asset)}</b><span>${links}</span></figcaption></figure>`;
}

function alpineBrand(locale: string) {
  const copy = siteCopy(locale);
  const title = copy.t('shell:logoMenu.brandKit');
  const assets = [ICONS[0]!, ...LOCKUPS, ...WORDMARKS, ICONS[1]!].map(card => alpineAsset(card, copy)).join('\n');
  const swatches = SWATCHES.map(({ name, hex }) => {
    const label = copy.t('shell:vaultItem.copyField', { label: `${name} ${hex}` });
    return `<div class="swatch"><i style="background:${hex}"></i><b>${esc(name)}</b><button type="button" class="copybtn" data-copy="${hex}" aria-label="${esc(label)}" hidden><span aria-live="polite" dir="ltr">${hex}</span></button><noscript><code dir="ltr">${hex}</code></noscript></div>`;
  }).join('\n');
  const day = 'Alps Day';
  const night = 'Alps Night';
  const head = metadata('/brand', `${title} - PrivacyNotes`, copy.t('alpineMedia.brandMeta'), locale)
    + breadcrumbJsonLd(title, '/brand', locale);
  const body = template('brand', {
    assets, swatches, themes: sitePath(locale, '/themes'),
    spelling: esc(copy.t('alpineMedia.spelling', { blue: 'Alpine Blue', night: 'Alpine Night' })).replace('&lt;brand/&gt;', brandMark()),
    colorRule: esc(copy.t('alpineMedia.colorRule', { notes: 'Notes' })),
    dayAlt: esc(copy.t('alpineMedia.themeAlt', { name: day })),
    nightAlt: esc(copy.t('alpineMedia.themeAlt', { name: night })),
    downloadDay: esc(copy.t('alpineMedia.download', { asset: day, format: 'PNG' })),
    downloadNight: esc(copy.t('alpineMedia.download', { asset: night, format: 'PNG' })),
    preview: esc(copy.t('alpineMedia.preview', { day, night })),
  }, copy);
  return alpinePage('/brand', 'product', head, body, '', copy);
}

export function brandPagePlugin(): Plugin {
  const routes = new Map(siteRoutes('/brand'));
  return {
    name: 'emit-brand-page',
    generateBundle() {
      for (const [route, locale] of routes) {
        this.emitFile({ type: 'asset', fileName: `${route.slice(1)}/index.html`, source: alpineBrand(locale) });
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const locale = routes.get((req.url ?? '').split('?')[0]!);
        if (!locale) return next();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(originalSite(req) ? renderHtml() : alpineBrand(locale));
      });
    },
  };
}
