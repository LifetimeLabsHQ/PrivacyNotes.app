import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { guardDrawingFiles, localDrawingFonts, withoutDrawingUnload } from './excalidraw-files.ts';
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
import { createBootPartitions, SHARED_CHUNK_TEST } from './boot-partitions.ts';
import { stripMarketingAssets } from './strip-marketing-assets.ts';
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

// The apps embed the whole dist (tauri.conf.json -> build.frontendDist) but
// never open the static site: siteHref() sends help links to privacynotes.app.
// TAURI_ENV_PLATFORM (set by the Tauri CLI) flags an app build without a shell
// prefix, which Windows cmd rejects. PN_APP_BUILD=1 forces the same path;
// PN_WEB_BUILD=1 forces the site back in.
const isAppBuild =
  process.env.PN_WEB_BUILD !== '1' &&
  (process.env.PN_APP_BUILD === '1' || !!process.env.TAURI_ENV_PLATFORM);

/**
 * Keeps the help chip's questions in step with the FAQ: runs
 * `tools/sync-help-chips.mjs` (`check:help-chips` still guards CI, since the
 * committed files ship). Runs for every target: the chip is in the app.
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
 * Builds each locale's full-text Help index from `src/locales/<lng>/faq.json`
 * when imported with `?help-index` (`src/helpSearch.ts`). Runs for every
 * target so Ninja Help works offline and cannot drift from the catalogs.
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

function readMinVersion(caller: string): string {
  const raw = fs.readFileSync(path.resolve(__dirname, '../desktop/update-policy.json'), 'utf8');
  const parsed = JSON.parse(raw) as { minVersion?: unknown };
  if (typeof parsed.minVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(parsed.minVersion)) {
    throw new Error(`${caller}: could not parse minVersion from packages/desktop/update-policy.json`);
  }
  return parsed.minVersion;
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10));
  const pb = b.split('.').map((n) => Number.parseInt(n, 10));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = Number.isFinite(pa[i]) ? pa[i]! : 0;
    const db = Number.isFinite(pb[i]) ? pb[i]! : 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

// Emit /version.json into the build output. The client polls this file
// to detect when a newer version has been deployed and prompts the user
// to refresh, enforcing the release floor from update-policy.json when
// a stale tab falls below minVersion.
function emitVersionJson(): Plugin {
  return {
    name: 'emit-version-json',
    apply: 'build',
    generateBundle() {
      const version = readVersion('emit-version-json');
      const minVersion = readMinVersion('emit-version-json');
      if (compareSemver(minVersion, version) > 0) {
        throw new Error(`emit-version-json: minVersion (${minVersion}) exceeds app version (${version})`);
      }
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version, minVersion }),
      });
    },
  };
}

// Emit /demo.html as an exact copy of index.html in web builds so Cloudflare
// Pages (beta.privacynotes.app, which has no worker.ts and ships 404.html)
// serves https://beta.privacynotes.app/demo with HTTP 200 and no trailing slash.
// Production hosts (privacynotes.app, use.privacynotes.app, try.privacynotes.app)
// intercept /demo in worker.ts and 301 to https://try.privacynotes.app.
function emitPagesHtml(): Plugin {
  let shell = '';
  let outDir = 'dist';
  return {
    name: 'pn-emit-pages-html',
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
    writeBundle: {
      // Help and locale shells write directly to disk during writeBundle.
      order: 'post',
      sequential: true,
      handler() {
        if (!shell) return;
        const root = path.resolve(process.cwd(), outDir);
        // The demo opens straight into NotesView and never shows Onboarding.
        const demoShell = shell.replace(/<link rel="modulepreload"[^>]*data-pn-onboarding[^>]*>/g, '');
        fs.writeFileSync(path.join(root, 'demo.html'), demoShell);

        // Pages canonicalizes page/index.html to /page/ and page.html to /page.
        // On Pages (beta.privacynotes.app), emit the app shell at /app.html and
        // serve the static English homepage at /index.html so logged-in beta
        // users can still browse the website while the app lives under /app.
        // The production Worker already strips slashes before serving assets.
        if (process.env.CF_PAGES !== '1') return;
        fs.writeFileSync(path.join(root, 'app.html'), shell);
        for (const file of fs.globSync('*/**/index.html', { cwd: root })) {
          fs.renameSync(path.join(root, file), path.join(root, path.dirname(file) + '.html'));
        }
        const enHome = path.join(root, 'en.html');
        if (fs.existsSync(enHome)) fs.copyFileSync(enHome, path.join(root, 'index.html'));
      },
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

// KaTeX lists woff2, woff and ttf for every font; browsers fetch only the
// first format they understand, so the legacy copies (798 KB) would ship in
// every native app unused. Our floor (macOS 11 / iOS 15, evergreen) reads woff2.
// Dropped before Vite resolves url(), so the files are never emitted.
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

// All icon weights ship. The house check reads these lists from the config.
export const PHOSPHOR_DROP_WEIGHTS: readonly string[] = [];
export const PHOSPHOR_KEEP_WEIGHTS: Record<string, readonly string[]> = {};

// pdf.js decodes JBIG2 and JPEG 2000 with WebAssembly, which our CSP forbids,
// so it falls back to two plain modules it imports by fixed name from its
// `wasmUrl` directory. Fixed names cannot go through the hashed asset pipeline:
// this copies them to pdfjs/<version>/ in the build and serves them there in
// dev. The version in the path keeps a cached old decoder away from a new pdf.js.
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

// Versioned paths keep local fonts fresh. Xiaolai costs 12.5 MB per app download
// and Assistant duplicates the app's interface font.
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
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('/@excalidraw/excalidraw/dist/') || !code.includes('window.EXCALIDRAW_ASSET_PATH')) return null;
      return localDrawingFonts(code);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0]!;
        const name = pathname.startsWith(`/${urlDir}`) ? pathname.slice(urlDir.length + 1) : '';
        if (!files.includes(name)) return next();
        res.setHeader('Content-Type', 'font/woff2');
        res.end(fs.readFileSync(path.join(fontsDir, name)));
      });
    },
    generateBundle(_, bundle) {
      // Check the emitted code too, so a moved or renamed module cannot silently skip a transform.
      const drawing = Object.values(bundle).flatMap(chunk => {
        if (chunk.type !== 'chunk') return [];
        const ownsDrawing = chunk.moduleIds.some(id =>
          id.includes('/@excalidraw/excalidraw/dist/') || id.endsWith('/stubs/excalidraw-subset.js'));
        return ownsDrawing ? [chunk.code] : [];
      }).join('\n');
      const failures = [];
      if (!drawing.includes('EXCALIDRAW_ASSET_PATH') || /esm\.sh\/|ASSETS_FALLBACK_URL/.test(drawing)) failures.push('font sources');
      if (!drawing.includes('beforeunload') || !drawing.includes('this.onBlur') || /["'`]unload["'`]/.test(drawing)) failures.push('unload listener');
      if (!drawing.includes('subsetToBase64') || /WorkerUrl|Failed to use workers for subsetting/.test(drawing)) failures.push('font worker');
      if (failures.length) throw new Error('Unexpected Excalidraw output: ' + failures.join(', '));
      for (const name of files) {
        this.emitFile({ type: 'asset', fileName: `${urlDir}${name}`, source: fs.readFileSync(path.join(fontsDir, name)) });
      }
    },
  };
}

// Excalidraw registers Xiaolai and re-adds its faces before every font load, so
// the browser would still ask for files the build does not ship. This drops the
// one registration call (the family-name constant, then `register(<that
// constant>, ...faces)`). It rewrites a third-party module and throws on any
// other shape: an Excalidraw bump must re-check it. Build only (dev pre-bundles).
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

// Assistant is Excalidraw's interface font; the app uses `--ui-font` (drawing.css).
// Excalidraw also names Assistant in a few rules (search field, export dialog, a
// frame's name box): this points them at `--ui-font` and drops the four
// `@font-face` rules. It rewrites a third-party module, so it throws when a
// mention of Assistant survives: an Excalidraw bump must re-check it. Build only.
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

// The CSP blocks the WASM subsetter, so dev and production share our WOFF2 encoder.
// Only the build omits UI translations because the canvas always uses bundled English.
const EXCALIDRAW_SUBSET_CHUNK = /^\.\/subset-(worker|shared)\.chunk\.js$/;
const EXCALIDRAW_UNUSED_LOCALE = /^\.\/locales\/(?!en-)[\w-]+\.js$/;
const EXCALIDRAW_UNUSED_CHUNKS = 55;

function excalidrawWithoutUnusedChunks(): Plugin {
  const subsetStub = path.resolve(__dirname, 'stubs/excalidraw-subset.js');
  const unusedStub = path.resolve(__dirname, 'stubs/excalidraw-unused-chunk.js');
  const stubbed = new Set<string>();
  return {
    name: 'pn-excalidraw-no-unused-chunks',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer?.includes('/@excalidraw/excalidraw/dist/')) return null;
      if (EXCALIDRAW_SUBSET_CHUNK.test(source)) {
        stubbed.add(source);
        return subsetStub;
      }
      if (this.environment.mode === 'build' && EXCALIDRAW_UNUSED_LOCALE.test(source)) {
        stubbed.add(source);
        return unusedStub;
      }
      return null;
    },
    buildEnd(error) {
      if (error || this.environment.mode === 'dev') return;
      // The main-thread branch needs just the shared encoder. A worker import means the trim failed.
      const encoderOnly = stubbed.has('./subset-shared.chunk.js') && !stubbed.has('./subset-worker.chunk.js');
      if (encoderOnly && stubbed.size === EXCALIDRAW_UNUSED_CHUNKS) return;
      throw new Error(
        `pn-excalidraw-no-unused-chunks: expected the shared encoder and translations (${EXCALIDRAW_UNUSED_CHUNKS} imports), found ${stubbed.size}. ` +
          'Excalidraw changed how it loads them - re-check this plugin before shipping.'
      );
    },
  };
}

// The auth card lives in the lazy Onboarding chunk, which a signed-out
// visitor only discovers after the entry graph loads: an extra round trip on the
// mobile critical path. Injects <link rel="modulepreload"> tags for it and its
// non-entry direct imports into web index.html and per-locale marketing shells.
// Skipped in app builds (local bundle) and stripped by worker.ts on app/demo hosts.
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
        const links = [...files]
          .filter((f) => !html.includes(`href="/${f}"`))
          .map((f) => `<link rel="modulepreload" crossorigin data-pn-onboarding="" href="/${f}">`)
          .join('');
        if (!links) return html;
        return html.replace('</head>', `${links}</head>`);
      },
    },
  };
}

// Vite's 500 kB chunk warning counts raw minified bytes, so it is off
// (chunkSizeWarningLimit below). pn-chunk-budgets guards the boot path (gzip-9
// static-import closure of the entry chunk plus NotesView): the build fails only on
// a STEP over BOOT_PATH_STEP_KB since bundle-baseline.json (preflight rewrites it).
// BOOT_PATH_REVIEW_KB only warns: preflight measures others' uncommitted bytes too.
const BOOT_PATH_STEP_KB = 5;
const BOOT_PATH_REVIEW_KB = 1410;

// Lazy chunks heavy enough to be worth naming in the baseline, so their drift
// is visible in review. They load on demand and do not count toward the boot
// path. Rolldown names a chunk after one of its modules, so if a name flips,
// the entry here has to follow it.
const TRACKED_LAZY_CHUNKS = ['heic-to', 'PdfPages', 'katex', 'EncryptedAttachment', 'NoteLocationMap'];

// Deploy, release and native app builds only warn: deploy and release builds run
// after review, and app builds (`isAppBuild`) bake `__PN_BUILD_PLATFORM__` in, so
// platform-only code stays in chunks the web `bundle-baseline.json` eliminated.
// `build-smoke` and `pnpm preflight` own the step gate. WORKERS_CI and CF_PAGES
// are Cloudflare's; PN_BUDGETS_WARN=1 forces warn by hand.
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
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return null;
    throw err;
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
      const chunkByFile = new Map<
        string,
        { key: string; name: string; isEntry: boolean; imports: string[]; code: string }
      >();
      for (const [file, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const [id, part] of Object.entries(chunk.modules)) {
          if (part.renderedLength && /\/src\/devInspect\.ts(?:\?|$)/.test(normalizePath(id))) {
            this.error('Development inspector rendered in ' + file);
          }
        }
        // The entry is keyed on the flag, not the name, so a lazy chunk called
        // "index" is never mistaken for it.
        const key = chunk.isEntry
          ? '(entry)'
          : chunk.name || file.replace(/^assets\//, '').replace(/-[\w-]+\.js$/, '');
        chunkByFile.set(file, { key, name: chunk.name, isEntry: chunk.isEntry, imports: chunk.imports, code: chunk.code });
      }
      const boot = new Set<string>();
      function includeStatic(stack: string[]) {
        while (stack.length) {
          const file = stack.pop()!;
          if (boot.has(file) || !chunkByFile.has(file)) continue;
          boot.add(file);
          stack.push(...chunkByFile.get(file)!.imports);
        }
      }
      const chunks = [...chunkByFile];
      includeStatic(chunks.filter(([, chunk]) => chunk.isEntry).map(([file]) => file));
      includeStatic(chunks.filter(([, chunk]) => chunk.name === 'NotesView').map(([file]) => file));
      for (const file of boot) {
        const chunk = bundle[file];
        if (chunk.type !== 'chunk') continue;
        for (const [id, part] of Object.entries(chunk.modules)) {
          if (part.renderedLength && /\/src\/(tasks\/Task(Workspace|Detail|Editor|Fields|Move|GroupEditor)|Task(Reminder|Priority)Popover)\.tsx$/.test(normalizePath(id))) {
            this.error('Task interaction belongs in a lazy chunk: ' + id);
          }
        }
      }
      // Only level-9 gzip the ~15 boot and tracked lazy chunks instead of every lazy vendor chunk.
      const gzByFile = new Map<string, number>();
      for (const [file, chunk] of chunkByFile) {
        if (!boot.has(file) && !TRACKED_LAZY_CHUNKS.includes(chunk.key)) continue;
        gzByFile.set(file, zlib.gzipSync(chunk.code, { level: 9 }).length / 1000);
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
            'Not failing: this is for the owner to review. To help, move code off the boot path.'
        );
      }

      if (over.length === 0) {
        if (process.env.PN_BUNDLE_RECORD) writeBaseline();
        return;
      }
      const report = `pn-chunk-budgets:\n${over.map((l) => `  ${l}`).join('\n')}`;
      if (isDeployBuild || isAppBuild) {
        const why = isDeployBuild
          ? 'build-smoke owns this gate'
          : 'native app builds include platform code absent from the web baseline';
        this.warn(`${report}\n\nNOT failing the build: ${why}.`);
        return;
      }
      throw new Error(report);
    },
  };
}

// pn-module-roots: fail ANY build that bundles a module from outside this
// checkout. pnpm's hoisted links can point into another copy of the repo, so the
// bundler ships two copies of prosemirror (bigger Editor chunk, broken type checks)
// and every build fails once that copy goes. Allowed roots: the repo and the
// checkout behind its node_modules. No deploy carve-out; relink, never edit this list.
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
          'Relink: move node_modules/.pnpm/node_modules aside, then run `pnpm install --offline` in the repo root.'
      );
    },
  };
}

// pn-chunk-cycles: fail ANY build, the deploy included, that emits a static
// import cycle between chunks. A module severed from its package can land in a
// chunk that imports back; the bundler stays silent, but evaluation reads
// uninitialised bindings and throws before first render: an outage, so unlike
// pn-chunk-budgets NO deploy carve-out. Fix via advancedChunks, never silence the
// check.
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
          'never silence this check.'
      );
    },
  };
}

/**
 * The CPU build of onnxruntime for every importer (`ppu-paddle-ocr` imports
 * the bare name): the default entry is the WebGPU build, which loads a
 * 29.5 MB `.wasm` we do not host.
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
 * Drops the onnxruntime `.wasm` its glue names with `new URL(...)`: the plugin
 * worker gets the bytes from the host after a SHA-256 check, so a copy in `dist`
 * would be a second, unchecked source.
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
 * The Bergamot glue is Firefox's file, byte for byte
 * : a classic script with no export that writes onto
 * `this`, undefined in a module. The build adds an export and `globalThis`.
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

const bootPartitions = createBootPartitions();

export default defineConfig({
  // The platform the app is BUILT for, from Tauri's build environment, so the
  // client never infers it from a user-agent string: an iPad's webview reports a
  // Mac user agent, so detectPlatform() answered 'desktop' and the iPad got the
  // desktop sign-in and checkout paths. Empty for the web build.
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
    pdfjsDecoders(),
    excalidrawFonts(),
    {
      name: 'pn-excalidraw-canvas',
      enforce: 'pre',
      transform(code, id) {
        if (!/\/@excalidraw\/excalidraw\/dist\/(?:dev|prod)\/index\.js(?:\?|$)/.test(id)) return null;
        return guardDrawingFiles(withoutDrawingUnload(code), normalizePath(path.resolve(__dirname, 'src/drawing/sceneGuards.ts')));
      },
    },
    excalidrawWithoutXiaolai(),
    excalidrawWithoutAssistant(),
    excalidrawWithoutUnusedChunks(),
    // See isAppBuild above: the native apps embed dist/ wholesale, and the
    // static site is web-only.
    announceBuildTarget(),
    stripMarketingAssets(isAppBuild),
    ...(isAppBuild
      ? []
      : [marketingShellPlugin(), preloadOnboarding(), changelogPagePlugin(), helpPagePlugin(), roadmapPagePlugin(), licensesPagePlugin(), themesPagePlugin(), brandPagePlugin(), emitPagesHtml(), landingPagesPlugin(), authDesktopPagePlugin(), authConnectPagePlugin(), authCallbackPagePlugin(), searchCoreScriptPlugin(), footerLinesScriptPlugin()]),
    chunkBudgets(),
    chunkCycles(),
    moduleRoots(),
    bootPartitions.plugin,
  ],
  resolve: {
    alias: {
      // @supabase/supabase-js builds a RealtimeClient in its constructor, so realtime
      // (plus @supabase/phoenix) would ship in the entry chunk though nothing calls
      // supabase.channel(). The stub keeps the constructor happy and throws if reached.
      // Do NOT re-add a storage-js stub: blobStore.ts calls supabase.storage.from(...)
      // for every picture and file; supabase-js re-exports it, so nothing imports it by name.
      '@supabase/realtime-js': path.resolve(__dirname, 'stubs/realtime-js.js'),
      // The drawing canvas's Mermaid import, and Mermaid with it. See the stub.
      '@excalidraw/mermaid-to-excalidraw': path.resolve(__dirname, 'stubs/mermaid-to-excalidraw.js'),
    },
  },
  // Module workers that split their code: the plugin worker imports each
  // engine on its first use, which the default `iife` format cannot do.
  // licensesWorkerModules: the /licenses page lists what ships only in a worker.
  worker: { format: 'es', plugins: () => [ortCpuBuild(), noOrtWasm(), bergamotGlue(), ...(isAppBuild ? [] : [licensesWorkerModules()])] },
  // The dev prebundle resolves imports without pn-ort-cpu-build, so it gave
  // `ppu-paddle-ocr` the WebGPU build of onnxruntime: a second runtime that
  // fetched its `.wasm` from a CDN and grew past 7 GB in WebKitGTK. Served
  // as plain modules, its `onnxruntime-web` import goes through the plugin
  // and reaches the same module as the worker's own import.
  optimizeDeps: {
    exclude: ['@excalidraw/excalidraw', 'ppu-paddle-ocr', 'onnxruntime-web'],
    // Excalidraw needs the transforms above, but its CommonJS dependencies
    // need Vite's interop when a drawing preview loads first in development.
    include: [
      '@braintree/sanitize-url', 'es6-promise-pool', 'fuzzy', 'lodash.debounce', 'lodash.throttle',
      'png-chunk-text', 'png-chunks-encode', 'png-chunks-extract', 'tunnel-rat',
    ].map(dep => `@excalidraw/excalidraw > ${dep}`),
  },
  // Vite 8 runs LightningCSS for production CSS minification against build.target
  // (chrome107/safari16). Without excluding DirSelector (4) and LogicalProperties
  // (524288) - matching @tailwindcss/node in dev - LightningCSS rewrites every
  // :dir(rtl)/:dir(ltr) into :lang(ae,ar,...,fa), breaking mixed-direction rules
  // in dist/ while dev mode passes. Spec: tools/boot-smoke.mjs (built-css-rtl)
  css: {
    lightningcss: {
      exclude: (1 << 2) | (1 << 19),
    },
  },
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
    // pn-chunk-budgets computes exact level-9 gzip sizes for boot and tracked chunks.
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        // Keep the shared package whole in one chunk, and pack the boot-path
        // static closures into cycle-free semantic layers (boot-partitions.ts)
        // so V8 parses ~12 chunks in parallel without ~200 tiny <2 kB modules.
        codeSplitting: {
          groups: [
            {
              name: 'shared',
              priority: 50,
              // The browser extension's crypto (X25519, Argon2id) is its own entry, which the
              // barrel never re-exports, so it stays out of this boot-path chunk. So does
              // passkeyAuthenticator.js: a group takes its modules' imports with it, and its
              // P-256 would land here once passkeyImport.js (a Vault import) uses the curve.
              // Other entries, each behind a dynamic import: the signed inbox row (ML-KEM-768),
              // minisign (BLAKE2b), passkeyKdf.js (scrypt), sigv4.js (S3 signer, web dev build only).
              test: SHARED_CHUNK_TEST,
            },
            {
              name: 'vendor-react',
              priority: 45,
              test: bootPartitions.VENDOR_REACT_RE,
            },
            {
              name: 'vendor-db',
              priority: 44,
              test: bootPartitions.VENDOR_DB_RE,
            },
            {
              name: 'i18n-en',
              priority: 42,
              includeDependenciesRecursively: false,
              test: bootPartitions.isI18nEn,
            },
            {
              name: 'entry-core',
              priority: 30,
              includeDependenciesRecursively: false,
              test: bootPartitions.isEntryCore,
            },
            {
              name: 'app-shared',
              priority: 20,
              includeDependenciesRecursively: false,
              test: bootPartitions.isAppShared,
            },
            {
              name: 'route-shared',
              priority: 15,
              includeDependenciesRecursively: false,
              test: bootPartitions.isRouteShared,
            },
            {
              name: 'vendor-editor',
              priority: 12,
              includeDependenciesRecursively: false,
              test: bootPartitions.isVendorEditor,
            },
            {
              name: 'notes-core',
              priority: 10,
              includeDependenciesRecursively: false,
              test: bootPartitions.isNotesCore,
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
