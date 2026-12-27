// The help site reads these IDs in Node, outside the app build.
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

export function heldOwnStorageFaqIds(): readonly string[] {
  return [];
}
