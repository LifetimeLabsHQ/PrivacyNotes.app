/**
 * The help entries about own storage (docs/contrib/own-storage.md, section 9
 * and 8.12), written in English with the build and held off the help site
 * while the setting is behind the flag of decision 8 (ownStorageRelease.ts).
 * `hiddenFaqIds()` in cryptoRelease.ts joins them, so help-page.ts leaves
 * them out of every page, the search index, the `.md` twins and the llms
 * files, and tools/check-llms.mjs fails a build that does not. No live entry
 * and no help chip names one while they are held. There is no CORS entry:
 * only the web dev build needs a CORS rule, and own-storage.md T9 gives it. Opening the setting empties this list, adds the chip
 * to the Your own storage tab, and sends the entries to translation.
 * Safe to read from Node: no `import.meta` here, since the help-site build
 * evaluates it in Node.
 */
export const OWN_STORAGE_FAQ_IDS: readonly string[] = [
  'own-storage',
  'own-storage-supported',
  'own-storage-what-moves',
  'own-storage-devices',
  'own-storage-secret',
  'own-storage-providers',
  'own-storage-certificate',
  'own-storage-lost-device',
  'own-storage-dead-mans-switch',
  'own-storage-backup',
  'restore-own-storage',
];

/** The own storage entries are live on the help site (unheld 2026-12-01). */
export function heldOwnStorageFaqIds(): readonly string[] {
  return [];
}
