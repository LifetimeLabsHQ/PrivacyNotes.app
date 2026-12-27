import { normalizePath, parseSync, type Plugin } from 'vite';

// Keep the shared package whole in one chunk; excluded subpaths load behind
// dynamic imports so heavy curves/KDF/extension code never join the boot path.
export const SHARED_CHUNK_TEST =
  /[\\/](?:packages|node_modules)[\\/]shared[\\/]dist[\\/](?!chunkedBlob\.js|collab\.js|extension\.js|extension[\\/]|inboxSigned\.js|minisign\.js|passkeyAuthenticator\.js|passkeyImport\.js|passkeyKdf\.js|phoneFill\.js|sigv4\.js)/;

// Rolldown sees the star re-export in icons.tsx as an edge to every glyph,
// including those used only inside lazy dialogs. Read the named bindings
// after TS/JSX transforms. Unknown forms keep the original partition.
function iconBindings(code: string, barrel: boolean): Set<string> | null {
  const { module, errors } = parseSync('icons.js', code);
  if (errors.length) return null;
  const matches = (source: string) => barrel ? source === '@phosphor-icons/react' : /\/icons(?:\.tsx)?$/.test(source);
  const names = new Set<string>();
  for (const { entries, moduleRequest } of module.staticImports) {
    if (!matches(moduleRequest.value)) continue;
    for (const { importName } of entries) {
      if (!importName.name) return null;
      names.add(importName.name);
    }
  }
  for (const { entries } of module.staticExports) {
    for (const { importName, moduleRequest } of entries) {
      if (!moduleRequest || !matches(moduleRequest.value)) continue;
      if (barrel && importName.kind === 'AllButDefault') continue;
      if (!importName.name) return null;
      names.add(importName.name);
    }
  }
  return names.size ? names : null;
}

/**
 * Collect static-import closures at `buildEnd` so Rolldown's `codeSplitting`
 * packs ~200 tiny shared boot chunks into cycle-free semantic layers (each
 * importing only layers below) without pulling lazy modules onto boot or
 * forcing Onboarding / BurnNote / Checkout to load NotesView.
 */
export function createBootPartitions() {
  const entryCore = new Set<string>();
  const i18nEn = new Set<string>();
  const appShared = new Set<string>();
  const routeShared = new Set<string>();
  const notesCore = new Set<string>();
  const vendorEditor = new Set<string>();

  const VENDOR_REACT_RE = /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/;
  const VENDOR_DB_RE = /[\\/]node_modules[\\/]dexie[\\/]/;
  const I18N_EN_RE = /[\\/]src[\\/]locales[\\/]en[\\/][^\\/]+\.json$/;
  const VENDOR_EDITOR_RE =
    /[\\/]node_modules[\\/](?:@tiptap|prosemirror-|@lezer|markdown-it|tiptap-markdown|lowlight|highlight\.js|dompurify)[\\/]/;

  const plugin: Plugin = {
    name: 'pn-boot-partitions',
    apply: 'build',
    buildEnd(error) {
      entryCore.clear();
      i18nEn.clear();
      appShared.clear();
      routeShared.clear();
      notesCore.clear();
      vendorEditor.clear();
      if (error) return;
      const allIds = [...this.getModuleIds()];
      const findId = (suffix: string) => allIds.find((id) => normalizePath(id).endsWith(suffix));
      const walkStatic = (
        roots: (string | undefined)[],
        edges: 'importedIds' | 'importers' = 'importedIds',
      ): Set<string> => {
        const seen = new Set<string>();
        const stack = roots.filter((r): r is string => Boolean(r));
        while (stack.length) {
          const id = stack.pop()!;
          if (seen.has(id)) continue;
          seen.add(id);
          const info = this.getModuleInfo(id);
          if (!info) continue;
          for (const next of info[edges]) stack.push(next);
        }
        return seen;
      };

      const mainId = findId('/src/main.tsx');
      const notesViewId = findId('/src/NotesView.tsx');
      const sharedClosure = walkStatic(allIds.filter((id) => SHARED_CHUNK_TEST.test(id)));
      const reactClosure = walkStatic(allIds.filter((id) => VENDOR_REACT_RE.test(id)));
      const dbClosure = walkStatic(allIds.filter((id) => VENDOR_DB_RE.test(id)));
      const entryClosure = walkStatic([mainId]);
      // Only group eager English catalogs reached from entry; keep lazy
      // namespaces (looks, settingsSearch, importLog, ownStorage, searchIntel) lazy.
      for (const id of entryClosure) {
        if (I18N_EN_RE.test(id)) i18nEn.add(id);
      }
      const leafExclusions = new Set([...sharedClosure, ...reactClosure, ...dbClosure, ...i18nEn]);

      const notesClosure = walkStatic([notesViewId]);
      const onboardingId = findId('/src/Onboarding.tsx');
      const onboardingClosure = walkStatic([onboardingId]);
      const otherRouteClosure = walkStatic([
        findId('/src/BurnNote.tsx'),
        findId('/src/CheckoutLauncher.tsx'),
        findId('/src/CryptoCheckoutLauncher.tsx'),
        findId('/src/MoveScreen.tsx'),
        findId('/src/PhraseReplacedScreen.tsx'),
        findId('/src/DeviceLimitModal.tsx'),
      ]);

      // Vendor editor libraries and all of their transitive node_modules deps
      // stay below notesCore (excluding anything already in entry/shared/routes).
      const editorCandidates = [...notesClosure].filter(
        (id) =>
          VENDOR_EDITOR_RE.test(id) &&
          !leafExclusions.has(id) &&
          !entryClosure.has(id) &&
          !onboardingClosure.has(id) &&
          !otherRouteClosure.has(id),
      );
      const editorClosure = walkStatic(editorCandidates);

      for (const id of entryClosure) {
        if (id === mainId || id.startsWith('\0') || leafExclusions.has(id)) continue;
        entryCore.add(id);
      }
      for (const id of notesClosure) {
        if (id === notesViewId || id.startsWith('\0') || leafExclusions.has(id) || entryClosure.has(id)) {
          continue;
        }
        if (onboardingClosure.has(id)) {
          appShared.add(id);
        } else if (otherRouteClosure.has(id)) {
          routeShared.add(id);
        } else if (editorClosure.has(id)) {
          vendorEditor.add(id);
        } else {
          notesCore.add(id);
        }
      }

      // A lazy consumer can share a glyph through route-shared only if it
      // already imports that layer. Otherwise it would fetch unrelated code.
      const icons = findId('/src/icons.tsx');
      if (!icons) return;
      const entryGlyphs = new Set<string>();
      const notesGlyphs = new Set<string>();
      const onboardingGlyphs = new Set<string>();
      const routeUsers = walkStatic([...routeShared], 'importers');
      // An onboarding helper can also supply icons to a lazy screen.
      const sharedOnboarding = walkStatic([...onboardingClosure].filter(id => {
        if (id === onboardingId) return false;
        const info = this.getModuleInfo(id);
        return info?.dynamicImporters?.length || info?.importers.some(parent => !onboardingClosure.has(parent));
      }));
      const lazyGlyphs = new Set<string>();
      const lazyWithoutRoute = new Set<string>();
      for (const id of [icons, ...(this.getModuleInfo(icons)?.importers ?? [])]) {
        const names = iconBindings(this.getModuleInfo(id)?.code ?? '', id === icons);
        if (!names) return;
        const groups = [];
        if (entryClosure.has(id) || otherRouteClosure.has(id) || sharedOnboarding.has(id)) groups.push(entryGlyphs);
        if (notesClosure.has(id)) groups.push(notesGlyphs);
        if (onboardingClosure.has(id)) groups.push(onboardingGlyphs);
        if (!groups.length) {
          groups.push(lazyGlyphs);
          if (!routeUsers.has(id)) groups.push(lazyWithoutRoute);
        }
        for (const glyphs of groups) {
          for (const name of names) {
            glyphs.add(name);
            if (name.endsWith('Icon')) glyphs.add(name.slice(0, -4));
          }
        }
      }
      for (const id of entryCore) {
        const glyph = /\/@phosphor-icons\/react\/dist\/(?:csr|defs)\/([^/]+)\.es\.js$/.exec(normalizePath(id))?.[1];
        if (!glyph || entryGlyphs.has(glyph)) continue;
        const notes = notesGlyphs.has(glyph);
        const lazy = lazyGlyphs.has(glyph);
        if (onboardingGlyphs.has(glyph) && (notes || lazy)) continue;
        if (notes && lazyWithoutRoute.has(glyph)) continue;
        entryCore.delete(id);
        if (notes) (lazy ? routeShared : notesCore).add(id);
      }
    },
  };

  return {
    plugin,
    VENDOR_REACT_RE,
    VENDOR_DB_RE,
    isI18nEn: (id: string) => i18nEn.has(id),
    isEntryCore: (id: string) => entryCore.has(id),
    isAppShared: (id: string) => appShared.has(id),
    isRouteShared: (id: string) => routeShared.has(id),
    isVendorEditor: (id: string) => vendorEditor.has(id),
    isNotesCore: (id: string) => notesCore.has(id),
  };
}
