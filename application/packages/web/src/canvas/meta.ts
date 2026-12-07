/**
 * Pure Canvas UI metadata (icons, tint tokens, label keys, By-Goal groups, and
 * list-row summaries) shared across list rows, `+ New` menus, and filters.
 * Zero `@xyflow/react` imports so the boot path never pulls the canvas engine.
 *
 * Spec: docs/internal/specs/canvas-xyflow.md (section 2)
 */
import type { TFunction } from 'i18next';
import { NEW_GLYPHS, type Icon } from '../icons';
import { doodleStrokeCount } from '../doodle/doodleBody';
import { canvasKindOf, canvasSummary, type CanvasKind } from './doc';

export type CanvasItemKind = CanvasKind | 'drawing' | 'doodle';
export type CanvasMenuGroup = 'think' | 'diagrams' | 'sketch';

export interface CanvasKindMeta {
  kind: CanvasItemKind;
  group: CanvasMenuGroup;
  labelKey: string;
  Glyph: Icon;
  bg: string;
  text: string;
}

export const CANVAS_KINDS_ORDER: readonly CanvasItemKind[] = [
  'mindmap',
  'board',
  'brainstorm',
  'proscons',
  'flowchart',
  'decision',
  'orgchart',
  'familytree',
  'roadmap',
  'timeline',
  'storyboard',
  'drawing',
  'doodle',
  'moodboard',
];

export const CANVAS_KIND_META: Record<CanvasItemKind, CanvasKindMeta> = {
  mindmap: {
    kind: 'mindmap',
    group: 'think',
    labelKey: 'notes:newMenu.mindmap',
    Glyph: NEW_GLYPHS.mindmap,
    bg: 'bg-blue-100/80 dark:bg-blue-900/30',
    text: 'text-blue-600 dark:text-blue-400',
  },
  board: {
    kind: 'board',
    group: 'think',
    labelKey: 'notes:newMenu.boardShort',
    Glyph: NEW_GLYPHS.board,
    bg: 'bg-accent/10 dark:bg-accent/15',
    text: 'text-accent',
  },
  brainstorm: {
    kind: 'brainstorm',
    group: 'think',
    labelKey: 'notes:newMenu.brainstorm',
    Glyph: NEW_GLYPHS.brainstorm,
    bg: 'bg-yellow-100/80 dark:bg-yellow-900/30',
    text: 'text-yellow-700 dark:text-yellow-400',
  },
  proscons: {
    kind: 'proscons',
    group: 'think',
    labelKey: 'notes:newMenu.proscons',
    Glyph: NEW_GLYPHS.proscons,
    bg: 'bg-emerald-100/80 dark:bg-emerald-900/30',
    text: 'text-success',
  },
  flowchart: {
    kind: 'flowchart',
    group: 'diagrams',
    labelKey: 'notes:newMenu.flowchart',
    Glyph: NEW_GLYPHS.flowchart,
    bg: 'bg-indigo-100/80 dark:bg-indigo-900/30',
    text: 'text-indigo-600 dark:text-indigo-400',
  },
  decision: {
    kind: 'decision',
    group: 'diagrams',
    labelKey: 'notes:newMenu.decision',
    Glyph: NEW_GLYPHS.decision,
    bg: 'bg-amber-100/80 dark:bg-amber-900/30',
    text: 'text-warning',
  },
  orgchart: {
    kind: 'orgchart',
    group: 'diagrams',
    labelKey: 'notes:newMenu.orgchart',
    Glyph: NEW_GLYPHS.orgchart,
    bg: 'bg-purple-100/80 dark:bg-purple-900/30',
    text: 'text-purple-600 dark:text-purple-400',
  },
  familytree: {
    kind: 'familytree',
    group: 'diagrams',
    labelKey: 'notes:newMenu.familytree',
    Glyph: NEW_GLYPHS.familytree,
    bg: 'bg-emerald-100/80 dark:bg-emerald-900/30',
    text: 'text-emerald-600 dark:text-emerald-400',
  },
  roadmap: {
    kind: 'roadmap',
    group: 'diagrams',
    labelKey: 'notes:newMenu.roadmap',
    Glyph: NEW_GLYPHS.roadmap,
    bg: 'bg-teal-100/80 dark:bg-teal-900/30',
    text: 'text-teal-600 dark:text-teal-400',
  },
  timeline: {
    kind: 'timeline',
    group: 'diagrams',
    labelKey: 'notes:newMenu.timeline',
    Glyph: NEW_GLYPHS.timeline,
    bg: 'bg-sky-100/80 dark:bg-sky-900/30',
    text: 'text-sky-600 dark:text-sky-400',
  },
  storyboard: {
    kind: 'storyboard',
    group: 'diagrams',
    labelKey: 'notes:newMenu.storyboard',
    Glyph: NEW_GLYPHS.storyboard,
    bg: 'bg-rose-100/80 dark:bg-rose-900/30',
    text: 'text-rose-600 dark:text-rose-400',
  },
  drawing: {
    kind: 'drawing',
    group: 'sketch',
    labelKey: 'notes:newMenu.drawing',
    Glyph: NEW_GLYPHS.drawing,
    bg: 'bg-accent/10 dark:bg-accent/15',
    text: 'text-accent',
  },
  doodle: {
    kind: 'doodle',
    group: 'sketch',
    labelKey: 'editor:doodle.title',
    Glyph: NEW_GLYPHS.doodle,
    bg: 'bg-cyan-100/80 dark:bg-cyan-900/30',
    text: 'text-cyan-600 dark:text-cyan-400',
  },
  moodboard: {
    kind: 'moodboard',
    group: 'sketch',
    labelKey: 'notes:newMenu.moodboard',
    Glyph: NEW_GLYPHS.moodboard,
    bg: 'bg-orange-100/80 dark:bg-orange-900/30',
    text: 'text-orange-600 dark:text-orange-400',
  },
};

export const CANVAS_MENU_GROUPS: readonly { group: CanvasMenuGroup; labelKey: string; kinds: readonly CanvasItemKind[] }[] = [
  { group: 'think', labelKey: 'notes:canvas.groupThink', kinds: ['mindmap', 'board', 'brainstorm', 'proscons'] },
  { group: 'diagrams', labelKey: 'notes:canvas.groupDiagrams', kinds: ['flowchart', 'decision', 'orgchart', 'familytree', 'roadmap', 'timeline', 'storyboard'] },
  { group: 'sketch', labelKey: 'notes:canvas.groupSketch', kinds: ['drawing', 'doodle', 'moodboard'] },
];

/** Resolve the Canvas kind of any list item under the Canvas pillar (null if not a canvas item). */
export function canvasItemKindOf(note: { type: string; body: string }): CanvasItemKind | null {
  if (note.type === 'drawing') return 'drawing';
  if (note.type === 'doodle') return 'doodle';
  if (note.type === 'canvas') return canvasKindOf(note.body);
  return null;
}

/** Concise one-line list subtitle for unlocked Canvas items (`Mind map · 3 nodes`, etc.). */
export function canvasSubtitle(note: { type: string; body: string }, t: TFunction): string {
  if (note.type === 'drawing') {
    return `${t('notes:newMenu.drawing')} · ${t('notes:canvas.drawingSubtitle')}`;
  }
  if (note.type === 'doodle') {
    const count = doodleStrokeCount(note.body);
    return `${t('editor:doodle.title')} · ${t('notes:canvas.unitStrokes', { count })}`;
  }
  if (note.type === 'canvas') {
    const sum = canvasSummary(note.body);
    const meta = CANVAS_KIND_META[sum.kind];
    let countText: string;
    switch (sum.unit) {
      case 'nodes':
        countText = t('notes:canvas.unitNodes', { count: sum.count });
        break;
      case 'steps':
        countText = t('notes:canvas.unitSteps', { count: sum.count });
        break;
      case 'phases':
        countText = t('notes:canvas.unitPhases', { count: sum.count });
        break;
      default:
        countText = t('editor:kanban.cardCount', { count: sum.count });
        break;
    }
    return `${t(meta.labelKey)} · ${countText}`;
  }
  return '';
}
