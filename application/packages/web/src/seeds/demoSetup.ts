import { loadLocalSettings, saveLocalSettings } from '../userSettings';

// Kon's Related link and Elena's card are seeded in parallel.
export const DEMO_PARIS_CONTACT = { sentinel: '30c5', title: 'Elena Vance' };

// Ordinary settings edits can continue in memory on a refused write.
// A fresh demo cannot mark setup complete until the revision is on disk.
export function saveSeedSettings(...args: Parameters<typeof saveLocalSettings>): void {
  const saved = saveLocalSettings(...args);
  if (loadLocalSettings().settingsRev !== saved.settingsRev) throw new Error('Demo settings were not saved');
}

// A retry clears the database. Even nested groups must finish first.
export async function finishSeedWrites(writes: PromiseLike<unknown>[]): Promise<void> {
  const results = await Promise.allSettled(writes);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}
