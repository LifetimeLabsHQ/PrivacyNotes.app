import type { Editor as TipTapEditor, JSONContent } from '@tiptap/react';
import { db } from './db';

/**
 * Parsed-doc cache for big notes: `useEditor` parses its markdown synchronously
 * in the first render, which is the open freeze at huge sizes (1,415 ms for a
 * 665 KB note) while rebuilding from JSON takes ~3 ms. A row hits only on exact
 * body-string equality, so a stale row never surfaces wrong content. Never synced.
 */

/** The parse that made a cached doc. A row from another parse is a miss:
 *  raise this whenever a parse rule changes the document a body gives, or
 *  a big note opens with the old reading of its own text (and the next save
 *  writes that reading back). */
const EDITOR_PARSE_VERSION = 3;

/** Only notes at least this big are cached - below it the parse is well
 *  under the freeze bar and the cache would just burn disk. */
export const DOC_CACHE_MIN_BYTES = 100_000;

/** Rows are ~3x the note body (body copy + JSON); keep only the most
 *  recently cached handful. */
const DOC_CACHE_MAX_ROWS = 12;

/** The cached doc for this note, or undefined when the body has changed
 *  since it was cached (or was never cached). */
export async function readDocCache(noteId: string, body: string): Promise<JSONContent | undefined> {
  if (body.length < DOC_CACHE_MIN_BYTES) return undefined;
  try {
    const row = await db.editorDocCache.get(noteId);
    return row && row.body === body && row.parser === EDITOR_PARSE_VERSION ? (row.json as JSONContent) : undefined;
  } catch {
    return undefined;
  }
}

export async function writeDocCache(noteId: string, body: string, json: JSONContent): Promise<void> {
  if (body.length < DOC_CACHE_MIN_BYTES) return;
  try {
    await db.editorDocCache.put({ noteId, body, json, parser: EDITOR_PARSE_VERSION, cachedAt: Date.now() });
    if ((await db.editorDocCache.count()) > DOC_CACHE_MAX_ROWS) {
      const oldest = await db.editorDocCache.orderBy('cachedAt').first();
      if (oldest && oldest.noteId !== noteId) await db.editorDocCache.delete(oldest.noteId);
    }
  } catch {
    /* best-effort cache */
  }
}

/** Save-path variant: refresh the cache from a live (possibly just-
 *  destroyed) editor, so reopening a big note right after editing it
 *  still hits. Never throws - the save it rides on must not care. */
export function writeDocCacheFromEditor(noteId: string | undefined, body: string, editor: TipTapEditor): void {
  if (!noteId || body.length < DOC_CACHE_MIN_BYTES) return;
  try {
    void writeDocCache(noteId, body, editor.getJSON());
  } catch {
    /* editor may be destroyed mid-flush */
  }
}
