import { isFlushingEditorsForExit, trackExitWrite } from '../flushStash';
import { settleWithin } from '../pendingGcWait';
import { signInStamp } from '../liveSignIn';
import type { VimWriteResult } from '../vim/vimTypes';
import { activeDrafts, currentDrafts, exiting } from './fileExit';
import { adaptFile } from './adapter';
import { stampsMatch, type OpenedDirectoryRef, type OpenedFileRef } from './fileAccess';
import type { OpenedMarkdownDir, OpenedMarkdownFile, SaveState } from './types';

// A watched folder may be indexed by another app on every write.
const SAVE_DEBOUNCE_MS = 900;
const TRASH_WAIT_MS = 3000;

type Pane = {
  element: HTMLElement;
  flush: () => void;
  changed: (state: SaveState) => void;
  saved: (file: OpenedMarkdownFile) => void;
  insert: (paths: string[], shown: string[], at?: { x: number; y: number }) => boolean;
  pictures: Map<string, string>;
};

// A write returns a new file object without changing the editor's identity.
// A picker read, even under the same name, owns a fresh editor.
const openings = new WeakMap<OpenedMarkdownFile, FileDraft>();
let serial = 0;

// A write can finish after its editor has closed or switched to another file.
type SavedFileListener = (file: OpenedMarkdownFile, folder: OpenedDirectoryRef) => void;
const savedListeners = new Set<SavedFileListener>();

export function onFileSaved(listener: SavedFileListener) {
  savedListeners.add(listener);
  return () => { savedListeners.delete(listener); };
}

export function findDraft(ref: OpenedFileRef, folder?: OpenedDirectoryRef) {
  for (const draft of currentDrafts()) {
    const other = draft.file.ref;
    if (other === ref || (ref.desktopPath && ref.desktopPath === other.desktopPath)) return draft;
    if (folder && draft.folder === folder && other.location === ref.location) return draft;
  }
}

export function openDraft(file: OpenedMarkdownFile, dir: OpenedMarkdownDir | null) {
  const known = openings.get(file);
  if (known) return known;
  const folder = file.folder ?? (dir?.entries.some((e) => e.ref === file.ref) ? dir.ref : undefined);
  const prior = findDraft(file.ref, folder);
  const draft = prior?.busy ? prior : new FileDraft(file, folder);
  openings.set(file, draft);
  return draft;
}

export class FileDraft {
  readonly id = ++serial;
  readonly session = signInStamp();
  state: SaveState = { kind: 'idle' };
  pane?: Pane;
  raw: string;
  attachments = 0;
  removing = false;
  private timer: number | null = null;
  private writing?: Promise<void>;
  private dirty = false;
  private failed = '';
  private stale = '';
  private readonly usesCrlf: boolean;
  private notice?: (message: string) => void;

  constructor(public file: OpenedMarkdownFile, readonly folder?: OpenedDirectoryRef) {
    this.raw = file.raw;
    this.usesCrlf = file.raw.includes('\r\n') && !/(^|[^\r])\n|\r(?!\n)/.test(file.raw);
  }

  get busy() {
    return this.dirty || !!this.writing || !!this.attachments || this.removing;
  }

  mount(pane: Pane, notice: (message: string) => void, failed: string, stale: string) {
    this.pane = pane;
    pane.element.inert = this.removing || exiting;
    this.notice = notice;
    this.failed = failed;
    this.stale = stale;
    activeDrafts.add(this);
    pane.changed(this.state);
    return () => {
      this.pane = undefined;
      void this.flush();
      this.release();
    };
  }

  release() {
    if (this.pane || this.busy) return;
    activeDrafts.delete(this);
    this.notice = undefined;
  }

  private report(state: SaveState) {
    this.state = state;
    this.pane?.changed(state);
    if (!this.pane && (state.kind === 'stale' || state.kind === 'error')) {
      this.notice?.(this.file.ref.name + ': ' + (state.kind === 'stale' ? this.stale : state.message));
      this.notice = undefined;
    }
  }

  edit(raw: string) {
    if (this.removing) return;
    // Both editors can emit LF for a file that uses CRLF on disk.
    this.raw = this.usesCrlf ? raw.replace(/\r\n?|\n/g, '\r\n') : raw;
    this.dirty = true;
    activeDrafts.add(this);
    if (this.state.kind !== 'stale') this.report({ kind: 'dirty' });
    if (this.timer !== null) window.clearTimeout(this.timer);
    if (!this.pane || isFlushingEditorsForExit() || exiting) void this.flush();
    else this.timer = window.setTimeout(() => void this.flush(), SAVE_DEBOUNCE_MS);
  }

  flush(retry = false): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    if (this.writing) return this.writing;
    if (!this.dirty || this.state.kind === 'stale' || (!retry && this.state.kind === 'error')) return Promise.resolve();
    this.writing = this.write().finally(() => {
      this.writing = undefined;
      this.release();
    });
    trackExitWrite(this.writing);
    return this.writing;
  }

  private async write() {
    const { ref } = this.file;
    while (this.dirty && this.timer === null) {
      const text = this.raw;
      try {
        if (!stampsMatch(await ref.stamp(), this.file.stamp)
          || (this.file.desktopId && await ref.trashIdentity?.() !== this.file.desktopId)) {
          this.report({ kind: 'stale' });
          return;
        }
        this.report({ kind: 'saving' });
        await ref.write(this.file.utf8Bom ? '\uFEFF' + text : text);
        const stamp = await ref.stamp();
        if (!stamp) {
          this.report({ kind: 'stale' });
          return;
        }
        const desktopId = ref.trashIdentity ? await ref.trashIdentity() : undefined;
        this.file = { ...this.file, raw: text, stamp, desktopId, adapted: adaptFile(ref.name, text) };
        openings.set(this.file, this);
        this.dirty = this.raw !== text;
        this.pane?.saved(this.file);
        this.report({ kind: this.dirty ? 'dirty' : 'saved' });
      } catch {
        this.report({ kind: 'error', message: this.failed });
        return;
      }
      if (this.folder) for (const notify of savedListeners) notify(this.file, this.folder);
    }
  }

  async writeOut(): Promise<VimWriteResult> {
    const pending = this.dirty;
    await this.flush(true);
    if (this.state.kind === 'stale') return 'changedOnDisk';
    if (this.dirty || this.attachments) return 'failed';
    return pending ? 'saved' : 'autosaved';
  }

  discard() {
    this.dirty = false;
    activeDrafts.delete(this);
  }
}

export async function trashAfterSave(dir: OpenedDirectoryRef, ref: OpenedFileRef, desktopId?: string | null) {
  async function move(id?: string | null) {
    if (id === null) throw new Error('File changed');
    if (id) await dir.trashFile(ref.location, ref.browserHandle, id);
    else await dir.trashFile(ref.location, ref.browserHandle);
  }
  let draft = findDraft(ref, dir);
  // The OS can hand us a different spelling of a picker path. A case fold
  // in JavaScript would also collapse distinct files on sensitive volumes.
  if (!draft && ref.desktopPath) {
    for (const candidate of currentDrafts()) {
      const other = candidate.file.ref.desktopPath;
      if (!other) continue;
      const { invoke } = await import('@tauri-apps/api/core');
      if (await invoke<boolean>('same_markdown_file', { path: ref.desktopPath, other })) {
        draft = candidate;
        break;
      }
    }
  }
  if (!draft) {
    await move(desktopId);
    return ref;
  }
  draft.pane?.flush();
  if (draft.removing || draft.attachments || exiting) throw new Error('File busy');
  draft.removing = true;
  if (draft.pane) draft.pane.element.inert = true;
  try {
    await settleWithin(draft.flush(), TRASH_WAIT_MS);
    if (draft.state.kind !== 'idle' && draft.state.kind !== 'saved') throw new Error('File not saved');
    const saved: OpenedMarkdownFile = draft.file;
    await move(saved.desktopId === undefined ? desktopId : saved.desktopId);
    activeDrafts.delete(draft);
    return draft.file.ref;
  } catch (err) {
    draft.removing = false;
    if (draft.pane) draft.pane.element.inert = exiting;
    draft.release();
    throw err;
  }
}
