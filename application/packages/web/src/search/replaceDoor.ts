/**
 * The way into Replace across notes from the boot path: the command palette
 * and the filter row open the window through here, without importing the
 * window or its engine (search/vaultReplace.ts), which load on the first open.
 */
/** What the window opens with: the words to find, and the list query that narrows the notes. */
export interface ReplaceSeed {
  find?: string;
  scope?: string;
  /** A list action can only narrow the initial results. Ninja starts with the active Space. */
  resultIds?: ReadonlySet<string>;
}

let opener: ((seed?: ReplaceSeed) => void) | null = null;
let gateDrop: ((gatedIdsKey: string) => void) | null = null;

/** The notes view's opener, while it is mounted; null when it unmounts. */
export function setReplaceOpener(open: ((seed?: ReplaceSeed) => void) | null): void {
  opener = open;
}

/** Opens Replace across notes, with its fields filled in when given. */
export function openVaultReplace(seed?: ReplaceSeed): void {
  opener?.(seed);
}

/** The engine's drop of newly gated notes from its undo, set once the engine has loaded. */
export function setReplaceGateDrop(drop: (gatedIdsKey: string) => void): void {
  gateDrop = drop;
}

/** Forgets the undo of the last replace once a note it holds is gated; nothing before the engine loads. */
export function dropGatedReplaceUndo(gatedIdsKey: string): void {
  gateDrop?.(gatedIdsKey);
}
