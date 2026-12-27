/**
 * Folder id -> name for the folder chip a list row or grid tile draws beside its
 * tags. A context, not a prop: the chip is drawn deep inside `TagChips`, and
 * `NotesView` provides the map once, so a rename re-labels every visible chip.
 */
import { onSessionWipe } from './localKey';
import { createContext, createElement, useContext, type ReactNode } from 'react';
import { EMPTY_FOLDER_GROUP_TREE, type FolderGroupTree } from './folders';

export const FolderNamesContext = createContext<ReadonlyMap<string, string>>(new Map());

/**
 * Folder id -> group header label (full path like "Prose / Arabic" so nested
 * folders sharing a leaf name never render duplicate headers).
 */
export const FolderGroupLabelsContext = createContext<ReadonlyMap<string, string>>(new Map());

/** Folder tree metadata (rank, depth, parent, leaf/path labels) for Group by Folder. */
export const FolderGroupTreeContext = createContext<FolderGroupTree>(EMPTY_FOLDER_GROUP_TREE);

/** Tree nesting depth for a list row under hierarchical Group by Folder (0 = flush). */
export const ListRowDepthContext = createContext(0);

/** Supplies the folder nesting depth to an ItemRow without adding a DOM wrapper. */
export function ListRowDepth({ depth, children }: { depth?: number; children: ReactNode }) {
  return createElement(ListRowDepthContext.Provider, { value: depth ?? 0 }, children);
}

// Latest folder id -> group label map and tree, synced on every NotesView render
// (the pattern of viewRows.ts `setViewOrder`), so pure list selectors like
// `selectTaskNotes` can order by folder without changing their signature.
let currentFolderGroupLabels: ReadonlyMap<string, string> = new Map();
let currentFolderGroupTree: FolderGroupTree = EMPTY_FOLDER_GROUP_TREE;

onSessionWipe(() => {
  setFolderGroupLabels(new Map());
  setFolderGroupTree(EMPTY_FOLDER_GROUP_TREE);
});

export function setFolderGroupLabels(names: ReadonlyMap<string, string>): void {
  currentFolderGroupLabels = names;
}

export function getFolderGroupLabels(): ReadonlyMap<string, string> {
  return currentFolderGroupLabels;
}

export function setFolderGroupTree(tree: FolderGroupTree): void {
  currentFolderGroupTree = tree;
}

export function getFolderGroupTree(): FolderGroupTree {
  return currentFolderGroupTree;
}

/**
 * The item's folder name, or null when it is unfiled - which is also what a
 * free account always gets, since it has no folders. Callers render nothing
 * on null, so an unfiled item never shows an empty chip.
 */
export function useFolderName(folderId: string | null | undefined): string | null {
  const names = useContext(FolderNamesContext);
  return folderId ? names.get(folderId) ?? null : null;
}
