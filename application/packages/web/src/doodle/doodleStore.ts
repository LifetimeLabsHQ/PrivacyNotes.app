// Pen settings survive a reload. A full-screen window belongs to one mounted block.
import type { Editor } from '@tiptap/core';
import { editorNote } from '../plugins/pluginDoors';
import { useSyncExternalStore } from 'react';
import { parseDoodle, readStyle } from './doodleFormat';
import { DEFAULT_PAPER, DEFAULT_STYLE, INK_COLORS, PAPER_COLORS, type DoodleStyle } from './doodleStyle';

export type DoodlePen = {
  /** The style a new block starts with: the last one set. */
  style: DoodleStyle;
  fill: string;
  stroke: string;
  /** The paper a new block starts with. */
  paper: string | null;
  /** The pen settings panel of the full-screen window is open. */
  panel: boolean;
};

export type DoodleState = {
  tool: 'draw' | 'erase';
  full: { editor: WeakRef<Editor>; note: string; side: string | null; id: string; uniqueAtOpen: boolean; owner?: symbol } | null;
  pen: DoodlePen;
};

const PEN_KEY = 'privacynotes.doodle.pen';

const DEFAULT_PEN: DoodlePen = { style: DEFAULT_STYLE, fill: INK_COLORS[0].value, stroke: INK_COLORS[0].value, paper: DEFAULT_PAPER, panel: false };

/** A saved pen, field by field: a field that is missing or of the wrong
 *  kind takes its default. */
export function readPen(raw: unknown): DoodlePen {
  if (!raw || typeof raw !== 'object') return DEFAULT_PEN;
  const r = raw as Record<string, unknown>;
  const ink = (v: unknown, d: string) => (INK_COLORS.some((c) => c.value === v) ? (v as string) : d);
  const paper = PAPER_COLORS.some((c) => c.value === r.paper) ? (r.paper as string | null) : DEFAULT_PEN.paper;
  return { style: readStyle(r.style), fill: ink(r.fill, DEFAULT_PEN.fill), stroke: ink(r.stroke, DEFAULT_PEN.stroke), paper, panel: r.panel === true };
}

function loadPen(): DoodlePen {
  try {
    const raw = localStorage.getItem(PEN_KEY);
    return raw ? readPen(JSON.parse(raw)) : DEFAULT_PEN;
  } catch {
    return DEFAULT_PEN;
  }
}

function savePen(pen: DoodlePen): void {
  try {
    localStorage.setItem(PEN_KEY, JSON.stringify(pen));
  } catch {
    // A full or blocked storage only loses the remembered settings.
  }
}

let state: DoodleState | null = null;
const listeners = new Set<() => void>();

export function doodleState(): DoodleState {
  if (!state) state = { tool: 'draw', full: null, pen: loadPen() };
  return state;
}

function set(patch: Partial<DoodleState>): void {
  state = { ...doodleState(), ...patch };
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useDoodle(): DoodleState {
  return useSyncExternalStore(subscribe, doodleState, doodleState);
}

export function setDoodleTool(tool: 'draw' | 'erase'): void {
  set({ tool });
}

function sideOf(editor: Editor): string | null {
  return editor.view.dom.closest('[data-side]')?.getAttribute('data-side') ?? null;
}

function hasUniqueBlock(editor: Editor, id: string): boolean {
  let matches = 0;
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'doodle' && parseDoodle(node.attrs['text'])?.id === id) matches++;
  });
  return matches === 1;
}

export function setFullDoodle(target: { editor: Editor; id: string; owner?: symbol } | null): void {
  if (!target) return set({ full: null });
  const { editor, id, owner } = target;
  const uniqueAtOpen = hasUniqueBlock(editor, id);
  set({ full: { editor: new WeakRef(editor), note: editorNote(editor), side: sideOf(editor), id, uniqueAtOpen, owner } });
}

// A touch insert has no view yet. After a sync remount, only an unambiguous block in the same pane can resume.
export function claimFullDoodle(editor: Editor, id: string, owner: symbol): void {
  const full = doodleState().full;
  if (!full || full.id !== id) return;
  const source = full.editor.deref();
  if (source === editor) {
    if (full.owner) return;
  } else {
    // Tiptap detaches the old editor before its delayed destroy runs.
    if (!full.uniqueAtOpen) return;
    if (source && !source.isDestroyed && (source.view.dom.isConnected || !hasUniqueBlock(source, id))) return;
    if (!full.note || editorNote(editor) !== full.note || sideOf(editor) !== full.side) return;
  }
  if (hasUniqueBlock(editor, id)) setFullDoodle({ editor, id, owner });
}

export function setDoodlePen(patch: Partial<DoodlePen>): void {
  const pen = { ...doodleState().pen, ...patch };
  savePen(pen);
  set({ pen });
}
