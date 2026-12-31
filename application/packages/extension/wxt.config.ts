import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { defineConfig, type WxtViteConfig } from 'wxt';
import react from '@vitejs/plugin-react';
import { BORROWED_KEYS } from './catalog-keys';
import { advertisedShortcut } from '../web/src/extensionShortcutDefaults';

// The browser extension versions independently from packages/web/src/version.ts
// because browser stores enforce strictly increasing manifest versions.
const VERSION = (JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { version?: string }).version;
if (!VERSION || !/^\d+\.\d+\.\d+$/.test(VERSION)) throw new Error('packages/extension/package.json: invalid version');

const REPO = resolve(__dirname, '../..');
const WEB_SRC = resolve(__dirname, '../web/src');

// The files of packages/web/src the extension build reads. Every build writes
// the modules it imported into web-sources.json (committed), and the Firefox
// source zip carries that list, the files read outside the module graph (the
// locale list, the catalogs, the CSS and the UI folder Tailwind
// scans), and nothing else of the app. scripts/check-source-zip.mjs rebuilds
// from the zip, so a missing file fails there by name.
const LISTED = resolve(__dirname, 'web-sources.json');
const WEB_SOURCES = [
  'packages/web/src/extensionShortcutDefaults.ts',
  'packages/web/src/i18n.ts',
  'packages/web/src/index.css',
  'packages/web/src/styles/**',
  'packages/web/src/fonts.css',
  'packages/web/src/fonts/**',
  'packages/web/src/typeScale.css',
  'packages/web/src/ui/**',
  // The extension's own catalog, and every namespace a borrowed key names.
  ...[...new Set(['extension', ...BORROWED_KEYS.map((k) => k.split(':')[0]!)])].map((ns) => `packages/web/src/locales/*/${ns}.json`),
  ...(existsSync(LISTED) ? (JSON.parse(readFileSync(LISTED, 'utf8')) as string[]) : []),
];

const imported = new Set<string>();
/** A path with forward slashes: the bundler's module ids have them on
 *  Windows too, `resolve` and `relative` give backslashes there (beta #236 item 4). */
const slashes = (path: string): string => path.replaceAll('\\', '/');
function recordWebSources(): NonNullable<WxtViteConfig['plugins']>[number] {
  const webSrc = `${slashes(WEB_SRC)}/`;
  return {
    name: 'pn-web-sources',
    apply: 'build',
    buildEnd() {
      for (const id of this.getModuleIds()) {
        const file = slashes(id.split('?')[0]!);
        if (file.startsWith(webSrc) && !file.endsWith('.css') && !file.startsWith(webSrc + 'locales/')) imported.add(slashes(relative(REPO, file)));
      }
    },
  };
}

const LOCALES = /export const SUPPORTED_LOCALES = \[([\s\S]*?)\]/.exec(
  readFileSync(resolve(__dirname, '../web/src/i18n.ts'), 'utf8'),
)?.[1]?.match(/'[A-Za-z-]+'/g)?.map((l) => l.slice(1, -1)) ?? ['en'];

/** A plural form of a key, as i18next stores it: `resultCount_other`. */
const PLURAL_FORM = /^(.+)_(zero|one|two|few|many|other)$/;

/** Every locale's extension catalog, and the app keys of catalog-keys.mjs,
 *  as one small module: `virtual:pn-catalogs`. */
function catalogs(): NonNullable<WxtViteConfig['plugins']>[number] {
  const id = 'virtual:pn-catalogs';
  const read = (locale: string, ns: string) => {
    const file = resolve(__dirname, `../web/src/locales/${locale}/${ns}.json`);
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : null;
  };
  return {
    name: 'pn-catalogs',
    resolveId: (source: string) => (source === id ? `\0${id}` : null),
    load(loaded: string) {
      if (loaded !== `\0${id}`) return null;
      const out: Record<string, Record<string, Record<string, unknown>>> = {};
      for (const locale of LOCALES) {
        const own = read(locale, 'extension');
        if (!own) continue;
        const res: Record<string, Record<string, unknown>> = { extension: own };
        for (const path of BORROWED_KEYS) {
          const [ns, key] = path.split(':') as [string, string];
          const parts = key.split('.');
          const last = parts[parts.length - 1]!;
          let parent: unknown = read(locale, ns);
          for (const p of parts.slice(0, -1)) parent = (parent as Record<string, unknown> | null)?.[p];
          if (!parent || typeof parent !== 'object') continue;
          // A plural key lives only as its forms (`resultCount_one`,
          // `resultCount_other`): the path takes all of them.
          const picked = Object.entries(parent).filter(([k]) => k === last || PLURAL_FORM.exec(k)?.[1] === last);
          if (!picked.length) continue;
          let at = (res[ns] ??= {});
          for (const p of parts.slice(0, -1)) at = (at[p] ??= {}) as Record<string, unknown>;
          for (const [k, value] of picked) at[k] = value;
        }
        out[locale] = res;
      }
      return `export default ${JSON.stringify(out)};`;
    },
  };
}

export default defineConfig({
  entrypointsDir: 'entrypoints',
  publicDir: 'public',
  // The end-to-end test builds into a folder of its own: its build talks to
  // a local test server, and a build in .output would replace the one a
  // person has loaded in Chrome (the worker reads it at its next start, and
  // a connect code goes to the test server).
  outDir: process.env.PN_EXT_OUT_DIR || '.output',
  zip: {
    artifactTemplate: `privacynotes-${VERSION}-{{browser}}.zip`,
    sourcesTemplate: `privacynotes-${VERSION}-sources.zip`,
    sourcesRoot: REPO,
    includeSources: [
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'tsconfig.base.json',
      'packages/extension/**',
      'packages/shared/**',
      'packages/clipper/**',
      // Include workspace manifests from the public build tree.
      'packages/web/package.json',
      'packages/desktop/package.json',
      'packages/cli/package.json',
      ...WEB_SOURCES,
    ],
    // A build cache would make the rebuild skip a step (a tsbuildinfo tells
    // tsc that shared/dist exists when it does not).
    excludeSources: ['packages/extension/scripts/shared-logins.mjs', '**/.wxt/**', '**/dist/**', '**/*.tsbuildinfo', 'packages/extension/public/_locales/**'],
  },
  vite: () => ({
    plugins: [react(), catalogs(), recordWebSources()],
    // Match packages/web/vite.config.ts: prevent Vite 8 LightningCSS from
    // downleveling :dir() into :lang(ae,ar,...,fa) in production builds.
    css: {
      lightningcss: {
        exclude: (1 << 2) | (1 << 19),
      },
    },
    // The app's shortcut helper asks which native build it is in; the
    // extension is none (vite-env.d.ts declares the name for the app).
    define: { __PN_BUILD_PLATFORM__: '""', __PN_ENABLE_PHONE_AUTOFILL__: 'false', __PN_ENABLE_HEALTH_SYNC__: 'false' },
    resolve: {
      alias: { '@web': resolve(__dirname, '../web/src') },
      // The app's UI parts are imported from packages/web/src; their imports
      // of these packages must resolve to the extension's own copies, so the
      // bundle carries one React and the source zip needs no web install.
      dedupe: ['react', 'react-dom', 'react-i18next', 'i18next', '@phosphor-icons/react'],
    },
  }),
  hooks: {
    'build:done': () => {
      const list = `${JSON.stringify([...imported].sort(), null, 2)}\n`;
      if (!existsSync(LISTED) || readFileSync(LISTED, 'utf8') !== list) writeFileSync(LISTED, list);
    },
  },
  manifest: ({ browser }) => ({
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    version: VERSION,
    permissions: [
      'scripting',
      'activeTab',
      'storage',
      'contextMenus',
      'alarms',
      'idle',
      'clipboardRead',
      'clipboardWrite',
      // Read browser tab group names for Save tabs (#998). Shows no install
      // warning in Chrome and is supported natively on Firefox 140+.
      'tabGroups',
      // Chrome and Edge hold 10 MB in storage.local without unlimitedStorage, less
      // than one sealed clip with all its pictures. It shows no install warning.
      ...(browser === 'firefox' ? [] : ['offscreen', 'unlimitedStorage']),
    ],
    // http and https only: every save, fill, picture fetch and passkey script
    // acts on those two schemes, so `<all_urls>` asked for more than is used.
    host_permissions: ['*://*/*'],
    action: { default_title: '__MSG_extName__' },
    // Chrome and Edge take a default key for at most four commands, and
    // opening the popup counts as one; Firefox has no limit. So Chrome and
    // Edge get the four that do a job without the popup (Fill, Save as note,
    // Lock, Generate), and Open, Bookmark and New note wait in the browser's
    // shortcut page for a key the person sets. Firefox gets a key for each
    // (owner, 2026-11-11, after Bitwarden's four plus keys to set).
    // A Chromium browser on Windows does not give out Alt+Shift+P, and a
    // command that suggests it gets no key at all, so Save as note suggests
    // M there. On macOS, Option+Shift+<letter> types Unicode symbols (e.g.
    // Option+Shift+L inserts Ò) whenever a text input is focused, which blocks
    // filling autofocused forms and cycling after fill focuses the password
    // field; Command+Shift+L clashes with Bitwarden and is dropped by Chromium.
    // MacCtrl+Shift (⌃⇧) never types into inputs and clashes with neither.
    commands: {
      _execute_action: {
        ...advertisedShortcut('_execute_action', browser),
        description: '__MSG_commandOpen__',
      },
      'copy-login': {
        ...advertisedShortcut('copy-login', browser),
        description: '__MSG_commandCopyLogin__',
      },
      'save-note': {
        suggested_key: { default: 'Alt+Shift+P', windows: 'Alt+Shift+M', mac: 'MacCtrl+Shift+P' },
        description: '__MSG_commandSaveNote__',
      },
      'lock-vault': {
        suggested_key: { default: 'Alt+Shift+K', mac: 'MacCtrl+Shift+K' },
        description: '__MSG_commandLock__',
      },
      'open-ninja': {
        suggested_key: { default: 'Alt+Shift+F', mac: 'MacCtrl+Shift+F' },
        description: '__MSG_commandNinja__',
      },
      'generate-password': {
        ...(browser === 'firefox' ? { suggested_key: { default: 'Alt+Shift+G', mac: 'MacCtrl+Shift+G' } } : {}),
        description: '__MSG_commandGenerate__',
      },
      'save-bookmark': {
        ...advertisedShortcut('save-bookmark', browser),
        description: '__MSG_commandSaveBookmark__',
      },
      'save-tabs': {
        ...(browser === 'firefox' ? { suggested_key: { default: 'Alt+Shift+T', mac: 'MacCtrl+Shift+T' } } : {}),
        description: '__MSG_commandSaveTabs__',
      },
      'new-note': {
        ...(browser === 'firefox' ? { suggested_key: { default: 'Alt+Shift+N', mac: 'MacCtrl+Shift+N' } } : {}),
        description: '__MSG_commandNewNote__',
      },
      'add-login': {
        ...(browser === 'firefox' ? { suggested_key: { default: 'Alt+Shift+A', mac: 'MacCtrl+Shift+A' } } : {}),
        description: '__MSG_commandAddLogin__',
      },
    },
    // "pn" in the address bar searches the local copy; nothing leaves the browser.
    omnibox: { keyword: 'pn' },
    // Scoped strictly to the inline autofill overlay frames; popup, biometric,
    // offscreen, fill.js, and passkey scripts stay private.
    web_accessible_resources: [
      {
        resources: ['inline-shell.html'],
        matches: ['http://*/*', 'https://*/*'],
        ...(browser === 'firefox' ? {} : { use_dynamic_url: true }),
      },
      {
        // Sandboxed inner frames (`origin: null`) load their classic JS/CSS via
        // relative extension URLs inside `inline-shell.html`; Chromium requires
        // them listed without `use_dynamic_url` because sandboxed frames resolve
        // relative paths against the static extension origin.
        resources: [
          'inline-button.html',
          'inline-button.js',
          'inline-list.html',
          'inline-list.js',
          'inline-notify.html',
          'inline-notify.js',
          'inline-palette.html',
          'inline-palette.js',
        ],
        matches: ['http://*/*', 'https://*/*'],
      },
    ],
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'extension@privacynotes.app',
              strict_min_version: '140.0',
              data_collection_permissions: { required: ['websiteContent', 'authenticationInfo'] },
            },
          },
        }
      : {
          sandbox: {
            pages: ['inline-button.html', 'inline-list.html', 'inline-notify.html', 'inline-palette.html'],
          },
          content_security_policy: {
            sandbox: "sandbox allow-scripts; script-src 'self'; img-src 'self' https://privacynotes.app data:; style-src 'self' 'unsafe-inline'",
          },
        }),
  }),
});
