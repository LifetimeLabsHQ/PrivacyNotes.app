import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { changelogPagePlugin } from './changelog-page.ts';
import { PUBLIC_CHANGELOG } from './src/publicChangelog.ts';
import { helpPagePlugin } from './help-page.ts';
import { roadmapPagePlugin } from './roadmap-page.ts';
import { licensesPagePlugin, licensesWorkerModules } from './licenses-page.ts';
import { themesPagePlugin } from './themes-page.ts';
import { searchCoreScriptPlugin } from './search-core-script.ts';
import { footerLinesScriptPlugin } from './footer-lines-script.ts';
import { brandPagePlugin } from './brand-page.ts';
import { marketingShellPlugin } from './marketing-shell.ts';
import { landingPagesPlugin } from './landing-pages.ts';
import { authCallbackPagePlugin, authConnectPagePlugin, authDesktopPagePlugin } from './auth-desktop-page.ts';
import { FAQ_STRUCTURE } from './src/faq.ts';
import { hiddenFaqIds } from './src/cryptoRelease.ts';
import { buildHelpLocaleBundle, type FaqCatalogLike } from './src/helpIndexData.ts';
// @ts-expect-error - plain .mjs tool script, no types; this file is not type-checked
import { syncHelpChips } from '../../tools/sync-help-chips.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Tauri sets TAURI_DEV_HOST to the Mac's LAN IP when building for a
// physical iOS device so the iPhone can reach the Vite dev server over
// Wi-Fi. When that env var is set, bind Vite to 0.0.0.0 and expose HMR
// over the LAN too. For browser/macOS dev, leave the defaults alone.
const host = process.env.TAURI_DEV_HOST;

// The native apps embed the WHOLE dist directory (tauri.conf.json ->
// build.frontendDist), so every file the web build emits for search
// engines rides along in every DMG, AppImage, NSIS installer, APK and IPA.
// The static help + marketing site is 912 files / 46 MB of that, and the
// apps never open it: siteHref() sends every in-app Help, changelog and
// roadmap link to https://privacynotes.app in the system browser.
//
// TAURI_ENV_PLATFORM is exported by the Tauri CLI for beforeDevCommand and
// beforeBuildCommand, so it flags an app build on every platform without a
// shell prefix in tauri.conf.json (Windows CI runs that command through
// cmd, where `FOO=1 pnpm ...` is a syntax error). PN_APP_BUILD=1 forces
// the same path by hand; PN_WEB_BUILD=1 forces the site back in.
// Spec: docs/contrib/bundle-size.md (static site out of the app payload)
const isAppBuild =
  process.env.PN_WEB_BUILD !== '1' &&
  (process.env.PN_APP_BUILD === '1' || !!process.env.TAURI_ENV_PLATFORM);

/**
 * Keeps the help chip's questions in step with the FAQ by itself.
 *
 * The chip renders a real /help question, and those get reworded for search.
 * `tools/sync-help-chips.mjs` copies them into the `helpQuestions` catalogs;
 * running it here means nobody has to remember to. `check:help-chips` still
 * guards CI, because the committed files are what ship.
 *
 * Runs for EVERY target, app builds included: the chip is in the app, and
 * unlike the marketing plugins below it is not web-only.
 *
 * Spec: docs/contrib/help-center.md (section 9 - the in-app help chip)
 */
function syncHelpQuestions(): Plugin {
  return {
    name: 'sync-help-questions',
    buildStart() {
      syncHelpChips();
    },
    configureServer(server) {
      // Reword a question with the dev server up and the chip follows: the
      // rewritten catalog is itself watched, so HMR carries it the rest of
      // the way.
      server.watcher.on('change', (file) => {
        if (!file.endsWith('faq.json')) return;
        try {
          syncHelpChips();
        } catch (err) {
          server.config.logger.error(`sync-help-questions: ${(err as Error).message}`);
        }
      });
    },
  };
}

/**
 * Builds each locale's full-text Help index on the fly from
 * `src/locales/<lng>/faq.json` when imported with `?help-index`
 * (`src/helpSearch.ts`). Runs for every target (dev, web and native app
 * builds) so Ninja Help works offline and can never drift from the Help
 * center catalogs.
 */
function ninjaHelpIndex(): Plugin {
  const LOCALES_DIR = path.resolve(__dirname, 'src/locales');
  const MATCH = /\/src\/locales\/([^/]+)\/faq\.json\?help-index$/;
  const readCatalog = (locale: string): FaqCatalogLike => {
    const file = path.join(LOCALES_DIR, locale, 'faq.json');
    return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as FaqCatalogLike) : {};
  };
  return {
    name: 'pn-ninja-help-index',
    enforce: 'pre',
    load(id) {
      const m = normalizePath(id).match(MATCH);
      if (!m) return null;
      const locale = m[1]!;
      const en = readCatalog('en');
      const catalog = locale === 'en' ? en : readCatalog(locale);
      const bundle = buildHelpLocaleBundle(FAQ_STRUCTURE, new Set(hiddenFaqIds()), catalog, en);
      // Vite 8 treats `.json?<custom-query>` as JS (bypassing `vite:json`), so
      // emit a JSON.parse module directly for fast parsing and minimal chunk size.
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(bundle))});`;
    },
    configureServer(server) {
      server.watcher.on('change', (file) => {
        const norm = normalizePath(file);
        if (!norm.endsWith('/faq.json') && !norm.endsWith('/src/faq.ts')) return;
        for (const [id, mod] of server.moduleGraph.idToModuleMap) {
          if (normalizePath(id).endsWith('/faq.json?help-index')) {
            server.moduleGraph.invalidateModule(mod);
          }
        }
      });
    },
  };
}

function readVersion(caller: string): string {
  const src = fs.readFileSync(path.resolve(__dirname, 'src/version.ts'), 'utf8');
  const m = src.match(/VERSION\s*=\s*['"]([^'"]+)['"]/);
  if (!m) throw new Error(`${caller}: could not parse VERSION from src/version.ts`);
  return m[1];
}

// Emit /version.json into the build output. The client polls this file
// to detect when a newer version has been deployed and prompts the user
// to refresh. Source of truth is `src/version.ts`.
function emitVersionJson(): Plugin {
  return {
    name: 'emit-version-json',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version: readVersion('emit-version-json') }),
      });
    },
  };
}

// Emit /demo.html as an exact copy of index.html in web builds so Cloudflare
// Pages (beta.privacynotes.app, which has no worker.ts and ships 404.html)
// serves https://beta.privacynotes.app/demo with HTTP 200 and no trailing slash.
// Production hosts (privacynotes.app, use.privacynotes.app, try.privacynotes.app)
// intercept /demo in worker.ts and 301 to https://try.privacynotes.app.
function emitDemoHtml(): Plugin {
  let shell = '';
  let outDir = 'dist';
  return {
    name: 'pn-emit-demo-html',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        shell = html;
        return html;
      },
    },
    writeBundle() {
      if (!shell) return;
      fs.writeFileSync(path.resolve(process.cwd(), outDir, 'demo.html'), shell);
    },
  };
}

// Say out loud which of the two builds this is. The app build silently
// producing a web dist would put ~10 MB of static site back into every
// binary, and nothing else in the output would show it, so the one line in
// the CI log is the check.
function announceBuildTarget(): Plugin {
  return {
    name: 'pn-announce-build-target',
    apply: 'build',
    buildStart() {
      this.info(
        isAppBuild
          ? 'building for the native apps: skipping the static help + marketing site'
          : 'building for the web: including the static help + marketing site'
      );
    },
  };
}

// KaTeX declares every font three times in one @font-face src: woff2,
// then woff, then ttf. A browser only ever fetches the first format it
// understands, so the woff and ttf copies (798 KB) are downloaded by
// nobody and embedded in every native app. Our floor is macOS 11 / iOS 15
// and evergreen browsers, all of which read woff2. Drop the legacy pair
// before Vite resolves the url() references, so the files are never
// emitted in the first place.
// Spec: docs/contrib/bundle-size.md (KaTeX fonts)
function katexWoff2Only(): Plugin {
  const LEGACY = /,url\(fonts\/[^)]+\.woff\) format\("woff"\),url\(fonts\/[^)]+\.ttf\) format\("truetype"\)/g;
  return {
    name: 'pn-katex-woff2-only',
    enforce: 'pre',
    apply: 'build',
    transform(code, id) {
      if (!id.includes('/katex/dist/katex.min.css')) return null;
      const out = code.replace(LEGACY, '');
      if (out.includes('truetype')) {
        throw new Error(
          'pn-katex-woff2-only: katex.min.css still declares a truetype source after the rewrite. ' +
            'KaTeX changed its @font-face shape - re-check this plugin before shipping.'
        );
      }
      return out === code ? null : out;
    },
  };
}

// Phosphor ships all six icon weights inside every icon's defs module and
// offers no import path that selects one. Settings > Design lets the user
// pick any stroke weight (`thin`, `light`, `regular`, `bold`), while active
// states use `fill` and empty states use `duotone`, so every weight stays in
// the build. Keep `PHOSPHOR_DROP_WEIGHTS` and `PHOSPHOR_KEEP_WEIGHTS` wired
// for `tools/lint-house-rules.mjs` in case weights are ever trimmed again.
// Spec: docs/contrib/bundle-size.md (Phosphor icon weights)
const PHOSPHOR_WEIGHTS = ['thin', 'light', 'regular', 'bold', 'fill', 'duotone'] as const;
const PHOSPHOR_DROP_WEIGHTS: readonly string[] = [];
const PHOSPHOR_KEEP_WEIGHTS: Record<string, readonly string[]> = {};

function phosphorTrimWeights(): Plugin {
  let sawAnyDef = false;
  const seenKept = new Set<string>();
  return {
    name: 'pn-phosphor-trim-weights',
    enforce: 'pre',
    apply: 'build',
    transform(code, id) {
      if (!id.includes('@phosphor-icons/react') || !id.includes('/dist/defs/')) return null;
      sawAnyDef = true;
      const fail = (why: string) => {
        throw new Error(
          `pn-phosphor-trim-weights: ${why} in ${id}. ` +
            'Phosphor changed its defs format - re-check this plugin before shipping.'
        );
      };
      const shape = code.match(/^([\s\S]*?new Map\(\[\n)([\s\S]*)(\n\]\);[\s\S]*)$/);
      if (!shape) fail('no weights Map found');
      const [, head, body, tail] = shape!;
      const entries = body.split('\n  ],\n  [\n');
      const first = entries[0];
      const last = entries[entries.length - 1];
      if (!first?.startsWith('  [\n') || !last?.endsWith('\n  ]')) fail('unexpected Map entry framing');
      entries[0] = first!.slice('  [\n'.length);
      entries[entries.length - 1] = last!.slice(0, -'\n  ]'.length);
      const weights = entries.map((entry) => entry.split('"')[1] ?? '');
      const missing = PHOSPHOR_WEIGHTS.filter((w) => !weights.includes(w));
      if (missing.length || weights.length !== PHOSPHOR_WEIGHTS.length) {
        fail(`expected the six Phosphor weights, found [${weights.join(', ')}]`);
      }
      const iconName = path.basename(id.split('?')[0]!, '.es.js');
      const keptForIcon = PHOSPHOR_KEEP_WEIGHTS[iconName];
      if (keptForIcon) seenKept.add(iconName);
      const kept = entries.filter(
        (_, i) => !PHOSPHOR_DROP_WEIGHTS.includes(weights[i]!) || keptForIcon?.includes(weights[i]!)
      );
      return head + kept.map((entry) => `  [\n${entry}\n  ]`).join(',\n') + tail;
    },
    buildEnd(error) {
      if (error || !sawAnyDef) return;
      const missing = Object.keys(PHOSPHOR_KEEP_WEIGHTS).filter((name) => !seenKept.has(name));
      if (missing.length > 0) {
        throw new Error(
          `pn-phosphor-trim-weights: PHOSPHOR_KEEP_WEIGHTS names [${missing.join(', ')}] which never entered the build. ` +
            'Check the spelling against @phosphor-icons/react/dist/defs/*.es.js or remove unused entries.'
        );
      }
    },
  };
}

// The files under public/marketing/ (the homepage's live-demo screenshot),
// og-image.png (the social-share preview crawlers fetch from the
// canonical URL in index.html), the Apple Pay domain association file
// (fetched once by Apple's servers to verify the deployed hosts for
// Paddle checkout) and the screenshots under public/help/img/ (the
// export walkthroughs on the static /help site, named only from
// guides.json, which i18n.ts keeps out of both globs because
// help-page.ts reads it off disk at build time) exist for the deployed
// site only. The native apps boot straight into the auth card and never
// render the marketing page, serve social previews, answer .well-known
// requests or show a guide, so the files would be dead weight in every
// binary. public/help/icons/ stays: BrowserPane.tsx and LandingPage.tsx
// name those by path at run time. Vite copies publicDir into dist/
// after the bundle is written, so the app build removes them again in
// closeBundle.
// Spec: docs/contrib/bundle-size.md (static site out of the app payload)
function stripMarketingAssets(): Plugin {
  return {
    name: 'pn-strip-marketing-assets',
    apply: 'build',
    closeBundle() {
      if (!isAppBuild) return;
      fs.rmSync(path.resolve(__dirname, 'dist/marketing'), { recursive: true, force: true });
      fs.rmSync(path.resolve(__dirname, 'dist/og-image.png'), { force: true });
      fs.rmSync(path.resolve(__dirname, 'dist/.well-known/apple-developer-merchantid-domain-association'), {
        force: true,
      });
      fs.rmSync(path.resolve(__dirname, 'dist/help/img'), { recursive: true, force: true });
      fs.rmSync(path.resolve(__dirname, 'dist/help/table-formulas-examples.md'), { force: true });
    },
  };
}

// pdf.js decodes the JBIG2 and JPEG 2000 images that scanned PDFs are made of
// with WebAssembly, which our content security policy does not allow, so it
// falls back to two plain modules it imports by fixed name from its `wasmUrl`
// directory. Fixed names cannot go through the hashed asset pipeline: this
// copies them to pdfjs/<version>/ in the build and serves them there in dev.
// The version in the path keeps a new pdf.js from meeting a cached old decoder.
// Spec: packages/web/src/PdfPages.tsx (header)
const PDFJS_DECODERS = ['openjpeg_nowasm_fallback.js', 'jbig2_nowasm_fallback.js'];

// Where the drawing canvas finds its fonts (see excalidrawFonts below).
const EXCALIDRAW_VERSION = (JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'node_modules/@excalidraw/excalidraw/package.json'), 'utf8'),
) as { version: string }).version;
const EXCALIDRAW_ASSET_DIR = `excalidraw/${EXCALIDRAW_VERSION}/`;

function pdfjsDecoders(): Plugin {
  const pkgFile = path.resolve(__dirname, 'node_modules/pdfjs-dist/package.json');
  const sourceDir = path.join(path.dirname(fs.realpathSync(pkgFile)), 'wasm');
  const version = (JSON.parse(fs.readFileSync(pkgFile, 'utf8')) as { version: string }).version;
  const urlDir = `pdfjs/${version}/`;
  return {
    name: 'pn-pdfjs-decoders',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0]!;
        const name = pathname.startsWith(`/${urlDir}`) ? pathname.slice(urlDir.length + 1) : '';
        if (!PDFJS_DECODERS.includes(name)) return next();
        res.setHeader('Content-Type', 'text/javascript');
        res.end(fs.readFileSync(path.join(sourceDir, name)));
      });
    },
    generateBundle() {
      for (const name of PDFJS_DECODERS) {
        this.emitFile({
          type: 'asset',
          fileName: `${urlDir}${name}`,
          source: fs.readFileSync(path.join(sourceDir, name)),
        });
      }
    },
  };
}

// Excalidraw (the drawing canvas) loads its fonts from a CDN unless
// `window.EXCALIDRAW_ASSET_PATH` names our own copy. This copies them to
// excalidraw/<version>/fonts/ in the build and serves them there in dev,
// every family but Xiaolai: its 209 files (12.5 MB) draw Chinese and
// Japanese in the hand-drawn style, and `dist/` is in every app download,
// so such text uses the system font instead. The version in the path keeps
// a new Excalidraw from meeting a cached old font. Assistant, the interface
// font, stays out too: the app draws that interface in its own font
// (excalidrawWithoutAssistant below).
// Spec: docs/internal/specs/drawing.md (section 7, Fonts)
const EXCALIDRAW_FONTS_LEFT_OUT = ['Xiaolai', 'Assistant'];

function excalidrawFonts(): Plugin {
  const pkgFile = path.resolve(__dirname, 'node_modules/@excalidraw/excalidraw/package.json');
  const fontsDir = path.join(path.dirname(fs.realpathSync(pkgFile)), 'dist/prod/fonts');
  const urlDir = `${EXCALIDRAW_ASSET_DIR}fonts/`;
  const files = fs.readdirSync(fontsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !EXCALIDRAW_FONTS_LEFT_OUT.includes(d.name))
    .flatMap((d) => fs.readdirSync(path.join(fontsDir, d.name)).map((f) => `${d.name}/${f}`));
  return {
    name: 'pn-excalidraw-fonts',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0]!;
        const name = pathname.startsWith(`/${urlDir}`) ? pathname.slice(urlDir.length + 1) : '';
        if (!files.includes(name)) return next();
        res.setHeader('Content-Type', 'font/woff2');
        res.end(fs.readFileSync(path.join(fontsDir, name)));
      });
    },
    generateBundle() {
      for (const name of files) {
        this.emitFile({ type: 'asset', fileName: `${urlDir}${name}`, source: fs.readFileSync(path.join(fontsDir, name)) });
      }
    },
  };
}

// The other half of leaving Xiaolai out: Excalidraw registers the family at
// start and adds its faces back to the page before every font load, so the
// browser would still ask for the files the build does not ship whenever
// Chinese or Japanese text appears. This drops the one registration call
// (the family name constant, then `register(<that constant>, ...faces)`),
// so Excalidraw never builds those faces and such text falls back to the
// system font. It rewrites a third-party module, so it throws when the
// shape is not exactly that: an Excalidraw bump must re-check it. Build only,
// like the other rewrites: the dev server pre-bundles dependencies, and there
// the request still happens and fails on this origin.
// Spec: docs/internal/specs/drawing.md (section 7, Fonts)
function excalidrawWithoutXiaolai(): Plugin {
  return {
    name: 'pn-excalidraw-no-xiaolai',
    enforce: 'pre',
    apply: 'build',
    transform(code, id) {
      if (!id.includes('/@excalidraw/excalidraw/dist/') || !code.includes('"Xiaolai"')) return null;
      const name = /\b([\w$]+)\s*=\s*"Xiaolai"/.exec(code)?.[1];
      const call = name ? new RegExp(`\\b[\\w$.]+\\(${name.replace(/\$/g, '\\$')},\\s*\\.\\.\\.[\\w$]+\\)[,;]`, 'g') : null;
      const found = call ? code.match(call) ?? [] : [];
      if (found.length !== 1) {
        throw new Error(
          `pn-excalidraw-no-xiaolai: expected one Xiaolai registration in ${id}, found ${found.length}. ` +
            'Excalidraw changed how it registers its fonts - re-check this plugin before shipping.'
        );
      }
      return code.replace(call!, '');
    },
  };
}

// Assistant is Excalidraw's interface font; the app draws that interface in
// its own font (`--ui-font` in drawing.css). Excalidraw also names Assistant
// directly in a few rules (the search field, the export dialog, a frame's
// name box), so this points each of them at `--ui-font` and drops the four
// `@font-face` rules, and the build emits no Assistant file. It rewrites a
// third-party module, so it throws when a mention of Assistant survives: an
// Excalidraw bump must re-check it. Build only: the dev server still loads
// Assistant for those few parts.
// Spec: docs/internal/specs/drawing.md (section 7, Fonts)
function excalidrawWithoutAssistant(): Plugin {
  const FACE = /@font-face\{font-family:Assistant;src:url\("\.\/fonts\/Assistant\/Assistant-\w+\.woff2"\) format\("woff2"\);[^}]*\}/g;
  return {
    name: 'pn-excalidraw-no-assistant',
    enforce: 'pre',
    apply: 'build',
    transform(code, id) {
      if (!id.includes('/@excalidraw/excalidraw/dist/') || !code.includes('Assistant')) return null;
      const faces = code.match(FACE)?.length ?? 0;
      const out = code
        .replace(FACE, '')
        .replace(/font-family:Assistant([;}])/g, 'font-family:var(--ui-font)$1')
        .replace(/--ui-font: Assistant, /g, '--ui-font: ')
        .replace(/fontFamily:"Assistant"/g, 'fontFamily:"var(--ui-font)"');
      if (out.includes('Assistant') || (id.split('?')[0]!.endsWith('.css') && faces !== 4)) {
        throw new Error(
          `pn-excalidraw-no-assistant: ${id} still names Assistant after the rewrite, or does not declare its four faces. ` +
            'Excalidraw changed how it uses its interface font - re-check this plugin before shipping.'
        );
      }
      return out;
    },
  };
}

// Two parts of Excalidraw replaced at build time, each in chunks of their
// own: the font subsetter (about 600 KB brotli, WebAssembly inside JS;
// replaced by `stubs/excalidraw-subset.js` which base64-encodes our fetched
// self-hosted woff2 slices directly for SVG export without WASM) and every
// UI translation but English (54 chunks, about 360 KB; replaced by
// `stubs/excalidraw-unused-chunk.js` so Excalidraw falls back to English).
// It throws when the set of matching imports changes: an Excalidraw bump
// must re-check it. Build only.
// Spec: docs/internal/specs/drawing.md (section 7, Bundle)
const EXCALIDRAW_SUBSET_CHUNK = /^\.\/subset-(worker|shared)\.chunk\.js$/;
const EXCALIDRAW_UNUSED_LOCALE = /^\.\/locales\/(?!en-)[\w-]+\.js$/;
const EXCALIDRAW_UNUSED_CHUNKS = 56;

function excalidrawWithoutUnusedChunks(): Plugin {
  const subsetStub = path.resolve(__dirname, 'stubs/excalidraw-subset.js');
  const unusedStub = path.resolve(__dirname, 'stubs/excalidraw-unused-chunk.js');
  const stubbed = new Set<string>();
  let reached = false;
  return {
    name: 'pn-excalidraw-no-unused-chunks',
    enforce: 'pre',
    apply: 'build',
    resolveId(source, importer) {
      if (!importer?.includes('/@excalidraw/excalidraw/dist/')) return null;
      reached = true;
      if (EXCALIDRAW_SUBSET_CHUNK.test(source)) {
        stubbed.add(source);
        return subsetStub;
      }
      if (EXCALIDRAW_UNUSED_LOCALE.test(source)) {
        stubbed.add(source);
        return unusedStub;
      }
      return null;
    },
    buildEnd(error) {
      if (error || !reached || stubbed.size === EXCALIDRAW_UNUSED_CHUNKS) return;
      throw new Error(
        `pn-excalidraw-no-unused-chunks: expected ${EXCALIDRAW_UNUSED_CHUNKS} subset and translation imports in Excalidraw, found ${stubbed.size}. ` +
          'Excalidraw changed how it loads them - re-check this plugin before shipping.'
      );
    },
  };
}

// The marketing homepage and the auth card live in the lazily imported
// Onboarding chunk: a signed-out visitor's first paint waits on the entry
// graph, and only then discovers and fetches that chunk, one extra
// network round trip on the mobile critical path (measured as most of the
// gap between a 3.6s and a faster first paint on throttled 4G). This
// injects <link rel="modulepreload"> tags for the Onboarding chunk and
// its direct imports into index.html, so the fetch starts with the
// document. Signed-in boots waste the preload (a few KiB, cache-hot on
// repeat visits); signed-out first visits, the ones that can convert,
// save a serial hop. Runs in app builds too, where preloading local
// files costs nothing. Placed BEFORE the static-site plugins in the
// array so the per-locale marketing shells capture the links as well.
function preloadOnboarding(): Plugin {
  return {
    name: 'pn-preload-onboarding',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return html;
        const files = new Set<string>();
        for (const [file, chunk] of Object.entries(bundle)) {
          if (chunk.type === 'chunk' && chunk.facadeModuleId?.endsWith('src/Onboarding.tsx')) {
            files.add(file);
            for (const imp of chunk.imports) files.add(imp);
          }
        }
        if (!files.size) return html;
        const links = [...files]
          .map((f) => `<link rel="modulepreload" crossorigin href="/${f}">`)
          .join('');
        return html.replace('</head>', `${links}</head>`);
      },
    },
  };
}

// Vite's own chunk-size warning is a fixed 500 kB against RAW minified bytes.
// It knows nothing about gzip or the critical path, and it printed the same
// words at 2,872 kB and at 247 kB, so it was scrolled past while ~2.6 MB of
// eager locale JSON sat in the entry chunk for months. It is switched off
// (chunkSizeWarningLimit below) and replaced by pn-chunk-budgets.
//
// What pn-chunk-budgets defends is the boot path: the gzipped static-import
// closure of the entry chunk plus NotesView, which a first-time visitor
// downloads before the app renders. One check fails the build, and nothing
// else does:
//
// 1. A STEP: the boot path grew more than BOOT_PATH_STEP_KB since
//    bundle-baseline.json. That is the accident worth stopping, a heavy module
//    pulled onto the boot path by one static import.
// 2. A REVIEW LINE: the boot path crossed BOOT_PATH_REVIEW_KB. That only warns,
//    here and in `pnpm health`. It was a failing ceiling until 2026-11-13, but
//    preflight measures the shared tree, so it failed one session for the
//    uncommitted bytes of others, and every failure ended in a raise.
//
// Ordinary growth passes. `pnpm preflight` rewrites the baseline after a
// passing build, so the committed file moves with every release and the slow
// creep is visible in its diff and in `pnpm health`, instead of stopping a
// build every few commits. A per-chunk ratchet just above today's size was
// tried first; it never stopped a byte and cost a round trip on most features.
//
// gzip level 9 is a fixed yardstick for comparing builds, not a prediction of
// what the CDN serves.
// Spec: docs/contrib/bundle-size.md (section 6)
const BOOT_PATH_STEP_KB = 5;
const BOOT_PATH_REVIEW_KB = 1410;

// Lazy chunks heavy enough to be worth naming in the baseline, so their drift
// is visible in review. They load on demand and do not count toward the boot
// path. Rolldown names a chunk after one of its modules, so if a name flips,
// the entry here has to follow it.
const TRACKED_LAZY_CHUNKS = ['heic-to', 'PdfPages', 'katex', 'EncryptedAttachment', 'NoteLocationMap'];

// The deploy and the release builds only warn: they run after review, on the
// one build nobody can iterate on. WORKERS_CI and CF_PAGES are Cloudflare's;
// PN_BUDGETS_WARN=1 forces the same path by hand.
const isDeployBuild = Boolean(
  process.env.WORKERS_CI || process.env.CF_PAGES || process.env.PN_BUDGETS_WARN
);

// The baseline is stated in build-smoke's units: ubuntu, with the synthetic
// values from tools/ci-vite-env.mjs. Other builds measure lower, so the plugin
// adds the spread back before it compares and prints both numbers.
//
// 1.5 for the VITE_ values: emptying all of them moves 1.48 kB, because of what
// gzip does with a bundle full of identical empty strings.
const ENV_SPREAD_KB = 1.5;
// Per platform: macOS measures low and the gap grows with the bundle (3.76 at
// commit 5ac8b15e), so take the newest measurement and round up. Windows sits
// at ubuntu parity. A platform nobody has measured corrects by zero, because a
// guess that runs high fails builds for bytes that do not exist.
// Spec: docs/contrib/bundle-size.md (section 6)
const PLATFORM_SPREAD_KB: Record<string, number> = {
  darwin: 3.8,
  win32: 0,
};

// PN_BUNDLE_RECORD=1 (set by `pnpm preflight`): check, then rewrite the
// baseline when the checks pass. PN_BUNDLE_BASELINE=1 (`pnpm bundle:baseline`):
// rewrite without checking, which is how a deliberate step is accepted.
const BASELINE_FILE = path.resolve(__dirname, 'bundle-baseline.json');
// Movers under this are not worth a line: the platform spread lands unevenly
// across chunks, so small deltas are environment, not code.
const BASELINE_NOISE_KB = 0.1;

type BundleBaseline = {
  version: string;
  measuredOn: { platform: string; envInlined: boolean };
  bootPathKb: number;
  bootPathCiKb: number;
  bootPathChunks: number;
  chunks: Record<string, number>;
};

function readBaseline(): BundleBaseline | null {
  try {
    return JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')) as BundleBaseline;
  } catch {
    return null;
  }
}

/** `+0.41` / `-1.20`, so a list of movers reads without a legend. */
const signed = (kb: number) => `${kb >= 0 ? '+' : ''}${kb.toFixed(2)}`;

function chunkBudgets(): Plugin {
  // A build without the VITE_ values measures low, so it labels its number.
  let envInlined = true;
  return {
    name: 'pn-chunk-budgets',
    apply: 'build',
    configResolved(config) {
      envInlined = Boolean(config.env.VITE_SUPABASE_ANON_KEY && config.env.VITE_PADDLE_CLIENT_TOKEN);
    },
    // Measure in writeBundle, not generateBundle: Vite's built-in
    // vite:build-import-analysis runs its generateBundle after user plugins to
    // strip temporary __VITE_PRELOAD__<hash> placeholders and inject the real
    // __vite__mapDeps tables, so writeBundle sees the exact bytes written to disk.
    writeBundle(_options, bundle) {
      const gzByFile = new Map<string, number>();
      const chunkByFile = new Map<
        string,
        { key: string; name: string; isEntry: boolean; imports: string[] }
      >();
      for (const [file, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue;
        // The entry is keyed on the flag, not the name, so a lazy chunk called
        // "index" is never mistaken for it.
        const key = chunk.isEntry
          ? '(entry)'
          : chunk.name || file.replace(/^assets\//, '').replace(/-[\w-]+\.js$/, '');
        gzByFile.set(file, zlib.gzipSync(chunk.code, { level: 9 }).length / 1000);
        chunkByFile.set(file, { key, name: chunk.name, isEntry: chunk.isEntry, imports: chunk.imports });
      }
      const stack = [...chunkByFile.entries()]
        .filter(([, chunk]) => chunk.isEntry || chunk.name === 'NotesView')
        .map(([file]) => file);
      const boot = new Set<string>();
      while (stack.length) {
        const file = stack.pop()!;
        if (boot.has(file) || !chunkByFile.has(file)) continue;
        boot.add(file);
        stack.push(...chunkByFile.get(file)!.imports);
      }
      let bootPathKb = 0;
      for (const file of boot) bootPathKb += gzByFile.get(file) ?? 0;

      const spread: string[] = [];
      let spreadKb = 0;
      if (!envInlined) {
        spreadKb += ENV_SPREAD_KB;
        spread.push('no VITE_ values inlined');
      }
      const platformSpreadKb = PLATFORM_SPREAD_KB[process.platform] ?? 0;
      if (platformSpreadKb > 0) {
        spreadKb += platformSpreadKb;
        spread.push(process.platform);
      }
      const gatedKb = bootPathKb + spreadKb;

      const current: Record<string, number> = {};
      for (const [file, chunk] of chunkByFile) {
        if (!boot.has(file) && !TRACKED_LAZY_CHUNKS.includes(chunk.key)) continue;
        current[chunk.key] = Number(((current[chunk.key] ?? 0) + (gzByFile.get(file) ?? 0)).toFixed(2));
      }

      const writeBaseline = () => {
        const written: BundleBaseline = {
          version: readVersion('pn-chunk-budgets'),
          measuredOn: { platform: process.platform, envInlined },
          bootPathKb: Number(bootPathKb.toFixed(2)),
          bootPathCiKb: Number(gatedKb.toFixed(2)),
          bootPathChunks: boot.size,
          chunks: Object.fromEntries(Object.entries(current).sort(([a], [b]) => a.localeCompare(b))),
        };
        fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(written, null, 2)}\n`);
        this.info(`bundle-baseline.json rewritten at v${written.version}, boot path ${written.bootPathCiKb} kB.`);
      };

      const baseline = readBaseline();
      const step = baseline ? gatedKb - baseline.bootPathCiKb : 0;
      this.info(
        `boot path (static closure of entry + NotesView, ${boot.size} chunks): ` +
          `${bootPathKb.toFixed(2)} kB gzipped` +
          (spreadKb > 0
            ? `, ${gatedKb.toFixed(2)} as build-smoke measures it (+${spreadKb.toFixed(2)}: ${spread.join(', ')})`
            : '') +
          (baseline ? `, ${signed(step)} since baseline v${baseline.version} (step limit ${BOOT_PATH_STEP_KB})` : '') +
          `, review line ${BOOT_PATH_REVIEW_KB}`
      );

      if (process.env.PN_BUNDLE_BASELINE) {
        writeBaseline();
        return;
      }

      let movers: string[] = [];
      if (!baseline) {
        this.warn(
          'pn-chunk-budgets: no bundle-baseline.json, so this build cannot measure a step. Run `pnpm bundle:baseline` to write one.'
        );
      } else {
        const moved = [...new Set([...Object.keys(current), ...Object.keys(baseline.chunks)])]
          .map((key) => ({ key, delta: (current[key] ?? 0) - (baseline.chunks[key] ?? 0) }))
          .filter((m) => Math.abs(m.delta) >= BASELINE_NOISE_KB)
          .sort((a, b) => b.delta - a.delta);
        movers = moved.slice(0, 6).map((m) => `${m.key} ${signed(m.delta)}`);
        if (moved.length > movers.length) movers.push(`${moved.length - movers.length} more`);
        if (movers.length > 0) this.info(`moved since baseline: ${movers.join(', ')}`);
      }

      const over: string[] = [];
      if (step > BOOT_PATH_STEP_KB) {
        over.push(
          `boot path grew ${step.toFixed(2)} kB in one step (limit ${BOOT_PATH_STEP_KB}). ` +
            `What moved: ${movers.join(', ') || 'see the list above'}. ` +
            'If a module landed on the boot path by accident, make its import dynamic. ' +
            'If the growth is wanted, accept it with `pnpm bundle:baseline` and say so in the commit message.'
        );
      }
      if (gatedKb > BOOT_PATH_REVIEW_KB) {
        this.warn(
          `pn-chunk-budgets: boot path ${gatedKb.toFixed(2)} kB is over the review line of ${BOOT_PATH_REVIEW_KB} kB. ` +
            'Not failing: this is for the owner to review. To help, move code off the boot path ' +
            '(docs/contrib/bundle-size.md section 9).'
        );
      }

      if (over.length === 0) {
        if (process.env.PN_BUNDLE_RECORD) writeBaseline();
        return;
      }
      const report = `pn-chunk-budgets:\n${over.map((l) => `  ${l}`).join('\n')}`;
      if (isDeployBuild) {
        this.warn(`${report}\n\nNOT failing the deploy: build-smoke owns this gate.`);
        return;
      }
      throw new Error(report);
    },
  };
}

// pn-module-roots: fail ANY build that bundles a module from outside this
// checkout. pnpm resolves an import through node_modules/.pnpm/node_modules
// (the hoisted links), and on 2026-11-13 an install left 576 of those links
// pointing into a copy of the repo in another agent's scratchpad. The bundler
// saw that copy of prosemirror-model, -state and -transform as packages of
// their own and shipped both: the Editor chunk grew 16 kB with no code change,
// and two copies of ProseMirror break its own type checks across them. When
// the scratchpad is deleted, every build fails. The allowed roots are the
// repo and the checkout that holds the real folder behind its node_modules,
// so a git archive copy with a symlinked node_modules still builds. No deploy carve-out, the same
// as pn-chunk-cycles. The fix is a relink, never a change to this list.
// Spec: docs/contrib/bundle-size.md (section 10)
const REPO_ROOT = path.resolve(__dirname, '../..');

function moduleRoots(): Plugin {
  const realOrSelf = (p: string) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return p;
    }
  };
  const roots = [REPO_ROOT, realOrSelf(REPO_ROOT), path.dirname(realOrSelf(path.join(REPO_ROOT, 'node_modules')))].map(
    // Module ids use forward slashes on every OS, the roots use backslashes on Windows.
    (r) => normalizePath(r) + '/'
  );
  return {
    name: 'pn-module-roots',
    apply: 'build',
    generateBundle(_options, bundle) {
      const outside = new Set<string>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of Object.keys(chunk.modules)) {
          if (id.startsWith('\0') || !path.isAbsolute(id)) continue;
          const file = normalizePath(id.split('?')[0]!);
          if (!roots.some((root) => file.startsWith(root))) outside.add(file);
        }
      }
      if (outside.size === 0) return;
      const list = [...outside].slice(0, 5).map((f) => `  ${f}`).join('\n');
      throw new Error(
        `pn-module-roots: ${outside.size} bundled module(s) come from outside ${REPO_ROOT}:\n${list}\n` +
          'A node_modules link points into another folder, usually a repo copy where someone ran pnpm install. ' +
          'Relink: move node_modules/.pnpm/node_modules aside, then run `pnpm install --offline` in the repo root ' +
          '(docs/contrib/bundle-size.md section 10).'
      );
    },
  };
}

// pn-chunk-cycles: fail ANY build that emits a static import cycle between
// chunks - the deploy included. Rolldown groups a module by which entries
// reach it, so an unrelated commit can sever one module from its package and
// land it in a chunk that imports back into the one it left. A cycle between
// chunks is legal ESM, so the bundler emits it without a word and every other
// gate stays green - but module evaluation enters the cycle, one side runs
// against the other side's uninitialised bindings, and any top-level read
// across the boundary throws before first render. 2026-08-20: totp.ts was
// severed from the shared package, noble's SHA1 evaluated `class extends
// HashMD` against an import the cycle had not initialised, and the site
// shipped a white page for six hours across eight deploys. The advancedChunks
// pin in `build` below removed all 45 cycles then in the graph; the baseline
// is ZERO and this plugin keeps it there.
//
// Unlike pn-chunk-budgets above, there is NO deploy carve-out, deliberately:
// a budget is a review gate (size drift can be argued about), a cycle is an
// outage (the page does not boot). Failing the deploy build leaves the
// previous deployment live, which is exactly the wanted outcome. Do not
// harmonize the two. A red here means: fix the graph, usually by keeping the
// severed module with its package via advancedChunks - never silence the
// check. Spec: docs/contrib/bundle-size.md (section 10, chunk cycle gate)
function chunkCycles(): Plugin {
  return {
    name: 'pn-chunk-cycles',
    apply: 'build',
    generateBundle(_options, bundle) {
      const imports = new Map<string, string[]>();
      const ownModules = new Map<string, string[]>();
      for (const [file, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue;
        imports.set(file, chunk.imports);
        // First-party modules name the feature that landed in the chunk;
        // vendor files are noise. moduleIds is guarded because it is not in
        // rolldown's typings contract, only in its rollup-compat surface.
        ownModules.set(
          file,
          (chunk.moduleIds ?? [])
            .filter((id) => !id.includes('node_modules'))
            .map((id) => path.basename(id))
        );
      }
      // Three-color depth-first walk over static imports only: dynamic
      // imports evaluate after the current graph settles, so they cannot
      // form an evaluation-time cycle.
      const color = new Map<string, 'gray' | 'black'>();
      const stack: string[] = [];
      const seen = new Set<string>();
      const cycles: string[][] = [];
      const visit = (file: string) => {
        color.set(file, 'gray');
        stack.push(file);
        for (const dep of imports.get(file) ?? []) {
          if (!imports.has(dep)) continue; // asset or external, not a chunk
          const c = color.get(dep);
          if (c === 'gray') {
            const cycle = stack.slice(stack.indexOf(dep));
            const key = [...cycle].sort().join('|');
            if (!seen.has(key)) {
              seen.add(key);
              cycles.push([...cycle, dep]);
            }
          } else if (c === undefined) {
            visit(dep);
          }
        }
        stack.pop();
        color.set(file, 'black');
      };
      for (const file of imports.keys()) if (!color.has(file)) visit(file);
      if (cycles.length === 0) return;
      const shown = cycles.slice(0, 8).map((cycle) => {
        const route = cycle.join('\n      -> ');
        const members = [...new Set(cycle)]
          .map((f) => {
            const own = ownModules.get(f) ?? [];
            if (own.length === 0) return null;
            const head = own.slice(0, 4).join(', ');
            return `    ${f} holds ${head}${own.length > 4 ? ` +${own.length - 4} more` : ''}`;
          })
          .filter(Boolean)
          .join('\n');
        return `  ${route}${members ? `\n${members}` : ''}`;
      });
      throw new Error(
        `pn-chunk-cycles: ${cycles.length} static import cycle(s) between chunks\n` +
          `${shown.join('\n')}\n` +
          (cycles.length > 8 ? `  ...and ${cycles.length - 8} more\n` : '') +
          '\nA cycle between chunks evaluates one side against the other side\'s ' +
          'uninitialised bindings and throws before first render (2026-08-20: a ' +
          'six-hour white page). Fix the graph - usually keep the severed module ' +
          'with its package via build.rollupOptions.output.advancedChunks - and ' +
          'never silence this check. Recipe: docs/contrib/bundle-size.md section 10.'
      );
    },
  };
}

/**
 * The CPU build of onnxruntime for every importer (`ppu-paddle-ocr` imports
 * the bare name): the default entry is the WebGPU build, which loads a
 * 29.5 MB `.wasm` we do not host.
 * Spec: docs/internal/specs/plugins-files.md (section 0, item 1)
 */
function ortCpuBuild(): Plugin {
  return {
    name: 'pn-ort-cpu-build',
    enforce: 'pre',
    resolveId(id, importer) {
      return id === 'onnxruntime-web' ? this.resolve('onnxruntime-web/wasm', importer, { skipSelf: true }) : null;
    },
  };
}

/**
 * Drops the onnxruntime `.wasm` that its glue names with `new URL(...)`: the
 * plugin worker gets that file's bytes from the plugin host, after their
 * SHA-256 check (`env.wasm.wasmBinary`), so the glue never fetches it, and a
 * copy in `dist` would be a second, unchecked source.
 * tests/pluginWorkerHeaders.test.ts holds it.
 * Spec: docs/internal/plans/plugins.md (section 4)
 */
function noOrtWasm(): Plugin {
  return {
    name: 'pn-no-ort-wasm',
    generateBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) if (/(^|\/)ort-wasm[\w.-]*\.wasm$/.test(name)) delete bundle[name];
    },
  };
}

/**
 * The Bergamot glue is Firefox's file, kept byte for byte (its hash is pinned
 * in tests/bergamotGlue.test.ts). It is a classic script: one function,
 * `loadBergamot`, and no export, and it writes the engine's functions onto
 * `this`, which a module leaves undefined. The build gives the module worker
 * an export and `globalThis` in place of that one `this`.
 * Spec: docs/internal/specs/plugins-files.md (section 1.3)
 */
function bergamotGlue(): Plugin {
  return {
    name: 'pn-bergamot-glue',
    transform(code, id) {
      if (!id.endsWith('/plugins/bergamot/bergamot-translator.js')) return null;
      const parts = code.split('var global_object = this;');
      if (parts.length !== 2) throw new Error('pn-bergamot-glue: the glue changed; check it before you build');
      return { code: `${parts.join('var global_object = globalThis;')}\nexport default loadBergamot;\n`, map: null };
    },
  };
}

export default defineConfig({
  // The platform the app is being BUILT for, straight from Tauri's own build
  // environment, so the client never has to infer it from a user-agent
  // string. Empty for the web build. This exists because guessing was wrong:
  // an iPad's webview reports a Mac user agent, so detectPlatform() answered
  // 'desktop' there and the iPad got the desktop code paths - the system
  // browser for sign-in and the web checkout for Pro. App Review rejected
  // 0.491.2 on both counts (guideline 4 and 3.1.1, 2026-09-01) after passing
  // on iPhone, because only the iPad hit it.
  // Spec: docs/contrib/gotchas.md (an iPad reports a Mac user agent)
  define: {
    __PN_BUILD_PLATFORM__: JSON.stringify(process.env.TAURI_ENV_PLATFORM ?? ''),
    __PN_ENABLE_PHONE_AUTOFILL__: JSON.stringify(process.env.PN_ENABLE_PHONE_AUTOFILL === '1'),
    __PN_ENABLE_HEALTH_SYNC__: JSON.stringify(process.env.PN_ENABLE_HEALTH_SYNC === '1'),
    // The About tab shows only the newest release and links to /changelog
    // for the rest, so the app bundle carries one entry, not the history.
    __PN_LATEST_RELEASE__: JSON.stringify((({ version, date, title }) => ({ version, date, title }))(PUBLIC_CHANGELOG[0])),
    // The drawing canvas reads its fonts from here (excalidrawFonts below).
    __PN_EXCALIDRAW_ASSET_PATH__: JSON.stringify(`/${EXCALIDRAW_ASSET_DIR}`),
  },
  plugins: [
    react(),
    ortCpuBuild(),
    noOrtWasm(),
    bergamotGlue(),
    syncHelpQuestions(),
    ninjaHelpIndex(),
    emitVersionJson(),
    katexWoff2Only(),
    phosphorTrimWeights(),
    pdfjsDecoders(),
    excalidrawFonts(),
    excalidrawWithoutXiaolai(),
    excalidrawWithoutAssistant(),
    excalidrawWithoutUnusedChunks(),
    // See isAppBuild above: the native apps embed dist/ wholesale, and the
    // static site is web-only.
    announceBuildTarget(),
    stripMarketingAssets(),
    preloadOnboarding(),
    ...(isAppBuild
      ? []
      : [changelogPagePlugin(), helpPagePlugin(), roadmapPagePlugin(), licensesPagePlugin(), themesPagePlugin(), brandPagePlugin(), marketingShellPlugin(), emitDemoHtml(), landingPagesPlugin(), authDesktopPagePlugin(), authConnectPagePlugin(), authCallbackPagePlugin(), searchCoreScriptPlugin(), footerLinesScriptPlugin()]),
    chunkBudgets(),
    chunkCycles(),
    moduleRoots(),
  ],
  resolve: {
    alias: {
      // @supabase/supabase-js instantiates a RealtimeClient in its own
      // constructor, so realtime (plus its @supabase/phoenix dependency)
      // would ship in the entry chunk even though nothing here calls
      // supabase.channel(). The stub keeps the constructor happy and
      // throws loudly the moment anything actually reaches for it.
      //
      // Do NOT re-add a storage-js stub. blobStore.ts, the adapter every
      // picture and file goes through, calls supabase.storage.from(...)
      // (no app file imports @supabase/storage-js by name -
      // supabase-js re-exports it, which is how it looked "unused").
      // 0.264.0 stubbed it and every attachment upload/download threw
      // until 0.267.2 (#202).
      // Spec: docs/contrib/bundle-size.md (section 5)
      '@supabase/realtime-js': path.resolve(__dirname, 'stubs/realtime-js.js'),
      // The drawing canvas's Mermaid import, and Mermaid with it. See the stub.
      // Spec: docs/internal/specs/drawing.md (section 7, Bundle)
      '@excalidraw/mermaid-to-excalidraw': path.resolve(__dirname, 'stubs/mermaid-to-excalidraw.js'),
    },
  },
  // Module workers that split their code: the plugin worker imports each
  // engine on its first use, which the default `iife` format cannot do.
  // Spec: docs/internal/plans/plugins.md (section 4)
  // licensesWorkerModules: the /licenses page lists what ships only in a worker.
  worker: { format: 'es', plugins: () => [ortCpuBuild(), noOrtWasm(), bergamotGlue(), ...(isAppBuild ? [] : [licensesWorkerModules()])] },
  // The dev prebundle resolves imports without pn-ort-cpu-build, so it gave
  // `ppu-paddle-ocr` the WebGPU build of onnxruntime: a second runtime that
  // fetched its `.wasm` from a CDN and grew past 7 GB in WebKitGTK. Served
  // as plain modules, its `onnxruntime-web` import goes through the plugin
  // and reaches the same module as the worker's own import.
  // Spec: docs/internal/plans/plugins.md (section 4)
  optimizeDeps: { exclude: ['ppu-paddle-ocr', 'onnxruntime-web'] },
  build: {
    // Vite 8 raised the default transpile target to Baseline Widely Available
    // 2026 (chrome111/safari16.4). Pin vite 7's effective default instead so
    // the bundler swap ships equivalent syntax; moving the floor itself
    // (macOS 11 / iOS 15 WKWebViews, bundle-size.md section 8) is a product
    // decision to take separately, not a side effect of a migration.
    target: ['chrome107', 'edge107', 'firefox104', 'safari16'],
    // Disable the module-preload polyfill - it's an inline script that
    // CSP blocks (script-src has no 'unsafe-inline'). All browsers we
    // support handle <link rel="modulepreload"> natively.
    modulePreload: { polyfill: false },
    // Retire Vite's generic 500 kB raw-bytes warning; pn-chunk-budgets above
    // replaces it with per-chunk gzip budgets that actually fail the build.
    chunkSizeWarningLimit: Infinity,
    rollupOptions: {
      output: {
        // Keep the shared package whole in one chunk. Rolldown groups a module
        // by which entries reach it, so a shared module reached from only one
        // pillar gets severed from the rest of the package - and shared's
        // barrel re-exports it, which puts an import edge BACK from the chunk
        // holding the barrel. That is a cycle between two chunks, and a cycle
        // is fatal the moment anything in it runs at module-evaluation time.
        // It shipped a white page: totp.ts landed alone in the Markdown pillar
        // chunk, dragging noble's legacy.js (sha1) with it while _md.js
        // (HashMD, its base class) stayed with crypto.ts, so `class SHA1
        // extends HashMD` evaluated against a binding the cycle had not
        // initialised yet - "Class extends value undefined is not a
        // constructor or null", thrown before first render.
        //
        // One group fixes both halves: totp.ts rejoins crypto.ts, so the
        // barrel has nothing to import back, and noble's hash modules follow
        // their importers into the same chunk instead of splitting across the
        // boundary. The group is a leaf by construction - shared imports only
        // vendor crypto and never app code - so it cannot form a new cycle.
        // Spec: docs/contrib/bundle-size.md (chunk budgets)
        advancedChunks: {
          groups: [
            {
              name: 'shared',
              // The browser extension's crypto (X25519, Argon2id) is its own
              // entry, which the barrel never re-exports, so it stays out of
              // this boot-path chunk and loads with the extension's code. The
              // signed inbox row (ML-KEM-768) is another such entry, loaded
              // only by a dynamic import (inbox-signed-hybrid.md section 4),
              // and so is the minisign check (minisign.js, with BLAKE2b), which
              // loads only when an update policy has a signature to check, and
              // the passkey password KDF (passkeyKdf.js, with scrypt), which
              // loads only when adding or opening a non-PRF sign-in passkey.
              // So is the S3 signer (sigv4.js), which only the web dev build of
              // a person's own bucket loads (own-storage.md, 7.4).
              test: /[\\/](?:packages|node_modules)[\\/]shared[\\/]dist[\\/](?!chunkedBlob\.js|extension\.js|inboxSigned\.js|minisign\.js|passkeyKdf\.js|phoneFill\.js|sigv4\.js)/,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    host: host || true,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    proxy: {
      // worker.ts serves this from our own origin in production. Dev runs
      // no Worker, so point the same path upstream and the homepage badge
      // stays visible (and verifiable) locally.
      '/badge/privacytools.svg': {
        target: 'https://privacytools.io',
        changeOrigin: true,
        rewrite: () => '/badge/privacynotes/rating-light.svg',
      },
      // The web clipper's download route. Dev runs the Worker on its own
      // (`wrangler dev --port 8787` from the repo root); without it a clip
      // fails as offline.
      '/clip-fetch': { target: 'http://localhost:8787' },
      // Anchored on the query, not the prefix: a bare '/favicon' key also
      // swallows the static /favicon.svg, /favicon.ico and /favicon-32.png
      // that index.html and the app's own rows ask for, and hands back
      // DuckDuckGo's 48px fallback instead. Only the lookup route carries
      // ?domain=, so only it is proxied.
      '^/favicon\\?': {
        target: 'https://icons.duckduckgo.com',
        changeOrigin: true,
        rewrite: (p) => {
          const domain = new URL(p, 'http://localhost').searchParams.get('domain');
          return `/ip3/${encodeURIComponent(domain || '')}.ico`;
        },
      },
    },
  },
});
