import { normalizePath, type Plugin } from 'vite';

// Keep the shared package whole in one chunk; excluded subpaths load behind
// dynamic imports so heavy curves/KDF/extension code never join the boot path.
export const SHARED_CHUNK_TEST =
  /[\\/](?:packages|node_modules)[\\/]shared[\\/]dist[\\/](?!chunkedBlob\.js|extension\.js|extension[\\/]|inboxSigned\.js|minisign\.js|passkeyAuthenticator\.js|passkeyImport\.js|passkeyKdf\.js|phoneFill\.js|sigv4\.js)/;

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
      const walkStatic = (roots: (string | undefined)[]): Set<string> => {
        const seen = new Set<string>();
        const stack = roots.filter((r): r is string => Boolean(r));
        while (stack.length) {
          const id = stack.pop()!;
          if (seen.has(id)) continue;
          seen.add(id);
          const info = this.getModuleInfo(id);
          if (!info) continue;
          for (const dep of info.importedIds) stack.push(dep);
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
      // namespaces (looks, settingsSearch, importLog, ownStorage) lazy.
      for (const id of entryClosure) {
        if (I18N_EN_RE.test(id)) i18nEn.add(id);
      }
      const leafExclusions = new Set([...sharedClosure, ...reactClosure, ...dbClosure, ...i18nEn]);

      const notesClosure = walkStatic([notesViewId]);
      const onboardingClosure = walkStatic([findId('/src/Onboarding.tsx')]);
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
