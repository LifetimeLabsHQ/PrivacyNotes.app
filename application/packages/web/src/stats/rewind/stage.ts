import { type RefObject, useLayoutEffect, useState } from 'react';
import { formatInstant } from '../../intlFormat';
import { clamp } from './clock';
import type { PillarKey } from './types';

export interface Vp {
  readonly w: number;
  readonly h: number;
  readonly m: number;
  readonly portrait: boolean;
  readonly top: number;
}

export function measureVp(w: number, h: number): Vp {
  const portrait = w < h;
  return {
    w,
    h,
    portrait,
    m: clamp(20, w * 0.044, 88),
    top: Math.round(portrait ? clamp(36, h * 0.072, 76) : clamp(32, h * 0.068, 76)),
  };
}

/** Smooth Catmull-Rom cubic path clamped at the baseline so valleys never dip below zero. */
export function smoothPath(pts: readonly (readonly [number, number])[]): string {
  if (pts.length === 0) return '';
  const first = pts[0]!;
  if (pts.length === 1) return `M${first[0].toFixed(1)},${first[1].toFixed(1)}`;
  const lowest = Math.max(...pts.map(([, py]) => py));
  const yOf = (val: number) => Math.min(val, lowest).toFixed(1);
  let out = `M${first[0].toFixed(1)},${first[1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
    const c1x = (p1[0] + (p2[0] - p0[0]) / 6).toFixed(1);
    const c1y = yOf(p1[1] + (p2[1] - p0[1]) / 6);
    const c2x = (p2[0] - (p3[0] - p1[0]) / 6).toFixed(1);
    const c2y = yOf(p2[1] - (p3[1] - p1[1]) / 6);
    out += ` C${c1x},${c1y} ${c2x},${c2y} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return out;
}

export const PILLAR_COLORS: Record<PillarKey, string> = {
  notes: '#f08a5d',
  tasks: '#7cf3c2',
  bookmarks: '#ffd02e',
  journal: '#c4b5fd',
  files: '#60a5fa',
  visuals: '#fb7185',
  calendar: '#38bdf8',
  contacts: '#2dd4bf',
  vault: '#e879f9',
};

export const PILLAR_LABEL_KEY: Record<PillarKey, string> = {
  notes: 'shell:tagsRail.notes',
  tasks: 'shell:tagsRail.tasks',
  bookmarks: 'shell:tagsRail.bookmarks',
  journal: 'notes:newMenu.journal',
  files: 'shell:tagsRail.files',
  visuals: 'settings:appearance.defaultAppsDrawings',
  calendar: 'shell:calendar.kinds.event',
  contacts: 'shell:tagsRail.contacts',
  vault: 'shell:tagsRail.vault',
};

export function hourLabel(hour: number): string {
  return formatInstant(new Date(2000, 0, 1, ((hour % 24) + 24) % 24), 'time');
}

export function scrubIndex(
  clientX: number,
  rect: DOMRect,
  count: number,
  padLeft = 0,
  padRight = 0,
): number {
  if (count <= 1) return 0;
  const start = rect.left + rect.width * padLeft;
  const span = Math.max(1, rect.width * (1 - padLeft - padRight));
  return Math.floor(clamp(0, (clientX - start) / span, 0.9999) * count);
}

/** Measures a container synchronously before paint and tracks resizes via ResizeObserver. */
export function useBoxSize(ref: RefObject<HTMLDivElement | null>): { w: number; h: number } {
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const nextW = Math.round(el.clientWidth);
      const nextH = Math.round(el.clientHeight);
      setSize((prev) => (prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, [ref]);

  return size;
}
