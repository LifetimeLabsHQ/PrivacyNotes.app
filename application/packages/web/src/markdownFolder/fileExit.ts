import { signedOutSince } from '../liveSignIn';
import { settleWithin } from '../pendingGcWait';
import type { FileDraft } from './fileDraft';
import type { OpenedMarkdownFile } from './types';

// The updater and lock need the pending writes without loading the editor.
export const activeDrafts = new Set<FileDraft>();

export function* currentDrafts() {
  for (const draft of activeDrafts) {
    if (signedOutSince(draft.session)) {
      activeDrafts.delete(draft);
      continue;
    }
    yield draft;
  }
}

export function unwrittenFile() {
  for (const draft of currentDrafts()) {
    if (draft.busy) return draft.file;
  }
}

const blocked = new Set<(file: OpenedMarkdownFile) => void>();

export function onFileExitBlocked(show: (file: OpenedMarkdownFile) => void) {
  blocked.add(show);
  return () => { blocked.delete(show); };
}

// The last drain also covers typing during the updater's wait. Keep inputs
// inert until the handoff fails or the process exits.
export let exiting = false;

export function resumeFileEditing() {
  exiting = false;
  for (const draft of activeDrafts) {
    if (draft.pane && !draft.removing) draft.pane.element.inert = false;
  }
}

export async function finishFileWrites(timeout: number) {
  exiting = true;
  try {
    const writes = [];
    for (const draft of currentDrafts()) {
      if (draft.pane) {
        draft.pane.element.inert = true;
        draft.pane.flush();
      }
      writes.push(draft.flush());
    }
    await settleWithin(Promise.all(writes), timeout);
    if (!unwrittenFile()) return true;
  } catch { /* A failed editor flush must also cancel the exit. */ }
  resumeFileEditing();
  const file = unwrittenFile();
  if (file) for (const show of blocked) show(file);
  return false;
}
