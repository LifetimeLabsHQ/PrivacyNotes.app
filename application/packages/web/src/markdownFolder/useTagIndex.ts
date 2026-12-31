/**
 * Tags for a whole folder, read in a background pass: the scan reads names
 * only, but tags live inside files. Later passes are incremental and keep what
 * was already read, so one new file does not blank every row.
 */
import { useEffect, useRef, useState } from 'react';
import { fileContents } from './adapter';
import { countWords } from '../wordCountUtils';
import { stampsMatch, type DirectoryEntry, type FileStamp, type OpenedDirectoryRef } from './fileAccess';
import { onFileSaved } from './fileDraft';

/** Files read at once. High enough to keep the disk busy, low enough that the
 *  reads never starve the editor's own saves - both go through the same handle
 *  APIs, and a save that queues behind 2000 reads looks like a hang. */
const CONCURRENCY = 8;
/** Results are published every this many files rather than per file, so a big
 *  vault does not re-render the rail thousands of times. */
const PUBLISH_EVERY = 50;
/** A file larger than this is listed but not read by the pass: every pattern
 *  reads the whole body on the main thread, and one 50 MB file froze it and took
 *  the desktop webview down on every launch. Far above any note; a log or an
 *  export crosses it. */
const TAG_PASS_MAX_BYTES = 4 * 1024 * 1024;

/** Everything the list needs about a file that only its CONTENTS can answer.
 *  Gathered in the same pass, because having read the file already is what
 *  makes a preview and a real date free rather than a second sweep. */
export interface FileMeta {
  tags: string[];
  /** Enough body for `NoteRow` to derive its excerpt. Truncated because a
   *  thousand full files in memory is a leak wearing a cache's clothes. */
  excerpt: string;
  mtime: number | null;
  /** Bytes on disk, for the size sort. Same read as everything else here. */
  size: number | null;
  /** Words in the WHOLE body, counted here rather than downstream from
   *  `excerpt`. The excerpt is truncated, so counting it would report a
   *  fraction of the folder under a label that means a true total in every
   *  other pillar. This pass has the full text in hand and throws it away, so
   *  the honest number costs nothing but the arithmetic. */
  words: number;
}

export interface TagIndex {
  /** Tag to the number of files carrying it. */
  counts: Map<string, number>;
  /** Relative path to what reading that file told us. */
  byPath: Map<string, FileMeta>;
  /** Entries this pass has been through, against `entries.length`. An entry
   *  already known from an earlier pass counts once it has been fingerprinted,
   *  which is all a pass owes a file that has not changed. */
  scanned: number;
  done: boolean;
}

/** Body kept per file for the row preview. */
const EXCERPT_CHARS = 300;

const EMPTY: TagIndex = { counts: new Map(), byPath: new Map(), scanned: 0, done: false };

/** The fingerprint a previous pass recorded for a file, in the shape
 *  `stampsMatch` compares. Null when the platform could not answer, which that
 *  helper deliberately reads as CHANGED rather than as unchanged. */
function stampOf(meta: FileMeta): FileStamp | null {
  return meta.mtime === null || meta.size === null ? null : { size: meta.size, mtime: meta.mtime };
}

/** Tag counts rebuilt from what has been read so far. Cheaper to recompute per
 *  publish than to keep a running tally in step, because a re-read and a delete
 *  both have to REMOVE a file's previous tags as well as add its new ones. */
function countTags(byPath: Map<string, FileMeta>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const meta of byPath.values()) {
    for (const tag of meta.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return counts;
}

function metadata(stamp: FileStamp | null, content: { body: string; tags: string[] }): FileMeta {
  if (stamp && stamp.size > TAG_PASS_MAX_BYTES) {
    return { tags: [], excerpt: '', mtime: stamp.mtime, size: stamp.size, words: 0 };
  }
  return {
    tags: content.tags,
    excerpt: content.body.slice(0, EXCERPT_CHARS),
    mtime: stamp?.mtime ?? null,
    size: stamp?.size ?? null,
    words: countWords(content.body),
  };
}

export function useTagIndex(entries: DirectoryEntry[] | null, root: OpenedDirectoryRef | undefined): TagIndex {
  const [index, setIndex] = useState<TagIndex>(EMPTY);
  const rootRef = useRef(root);
  /** What every pass so far has read, keyed by path and kept ACROSS effect
   *  runs. This is what makes a rescan incremental instead of a restart. */
  const readRef = useRef(new Map<string, FileMeta>());
  /** Whether a full pass has finished over what is in that cache. Consumers key
   *  their "not read yet" copy off `done` - `MarkdownListPane` hides every
   *  row's preview and date while it is false - so an incremental pass over an
   *  already-read folder must not drop it back to false for the one new file. */
  const doneRef = useRef(false);

  useEffect(() => {
    const read = readRef.current;
    if (rootRef.current !== root) {
      rootRef.current = root;
      read.clear();
    }
    if (!entries || entries.length === 0) {
      read.clear();
      doneRef.current = false;
      setIndex({ ...EMPTY, done: true });
      return;
    }

    // Guards every publish and every cache write below. Without it, switching
    // folders mid-pass lets the old folder's tags land in the new folder's rail,
    // and a superseded pass writes its results over a newer one's.
    let cancelled = false;

    // Files that are gone stop counting straight away: their tags are no longer
    // in the folder, and the rail would otherwise offer a filter matching
    // nothing. Nothing survived means this is a folder we have not read, so
    // `done` starts false again.
    const live = new Map(entries.map((e) => [e.relPath, e.ref]));
    for (const relPath of read.keys()) if (!live.has(relPath)) read.delete(relPath);
    if (read.size === 0) doneRef.current = false;

    let scanned = 0;
    let cursor = 0;

    const publish = (done: boolean) => {
      if (cancelled) return;
      if (done) doneRef.current = true;
      setIndex({ counts: countTags(read), byPath: new Map(read), scanned, done: doneRef.current });
    };

    // Rescans replace browser handles. Only the latest save may finish a
    // pending handle comparison, and a standalone pick may share the name.
    const checking = new Map<string, symbol>();
    const unsubscribe = onFileSaved((file, folder) => {
      if (folder !== root || file.ref.resolveAsset) return;
      const path = file.ref.location;
      const row = live.get(path);
      if (!row) return;
      checking.delete(path);
      const apply = () => {
        read.set(path, metadata(file.stamp, file.adapted));
        publish(false);
      };
      if (row === file.ref || (row.desktopPath && row.desktopPath === file.ref.desktopPath)) {
        apply();
      } else if (row.browserHandle && file.ref.browserHandle) {
        const token = Symbol();
        checking.set(path, token);
        void file.ref.browserHandle.isSameEntry(row.browserHandle).then((same) => {
          if (cancelled || checking.get(path) !== token) return;
          checking.delete(path);
          if (same) apply();
        }).catch(() => {});
      }
    });

    async function worker() {
      while (!cancelled) {
        const i = cursor++;
        const entry = entries![i];
        if (!entry) return;
        try {
          // Fingerprint first. A stat is a fraction of a read, so an unchanged
          // file costs one and keeps the metadata it already has, which is what
          // turns "one file was created" back into one file's worth of work.
          // A completed save supersedes both an old stamp and an old read.
          const known = read.get(entry.relPath);
          const stamp = await entry.ref.stamp();
          if (cancelled) return;
          if (read.get(entry.relPath) === known && (!known || !stampsMatch(stampOf(known), stamp))) {
            const raw = stamp && stamp.size > TAG_PASS_MAX_BYTES ? '' : await entry.ref.read();
            if (cancelled) return;
            if (read.get(entry.relPath) === known) read.set(entry.relPath, metadata(stamp, fileContents(raw)));
          }
        } catch {
          // An unreadable file is not worth failing the whole pass over - it
          // simply contributes no tags. It stays listed and openable, where the
          // error can be reported in context.
        }
        scanned++;
        if (scanned % PUBLISH_EVERY === 0) publish(false);
      }
    }

    // Publish what is already known BEFORE reading anything, so the rows carry
    // their metadata through the whole pass rather than emptying and refilling.
    publish(false);
    void Promise.all(Array.from({ length: Math.min(CONCURRENCY, entries.length) }, worker))
      .then(() => publish(true));

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [entries, root]);

  return rootRef.current === root ? index : EMPTY;
}
