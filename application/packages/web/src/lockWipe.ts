/**
 * Wipes of what holds note content in memory beyond the notes (the passages
 * of search by meaning, their previews and worker). Run at a lock (App.tsx), at the
 * notes view's unmount and at sign-out (`authLoaders.dropMeaningIndex`), so
 * none of those imports the modules that hold the content. No dependencies.
 */
let generation = 0;
export function wipeGeneration(): number { return generation; }

const wipes = new Set<() => void>();

/** Adds a wipe, for the life of the page. */
export function onLockWipe(wipe: () => void): void {
  wipes.add(wipe);
}

/** Runs every wipe. One that throws never stops the others. */
export function runLockWipes(): void {
  generation++;
  for (const wipe of wipes) {
    try {
      wipe();
    } catch {
      // the next wipe runs anyway
    }
  }
}
