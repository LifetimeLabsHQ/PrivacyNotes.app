/**
 * Standalone Doodle ('doodle') body helpers reusing `doodleFormat.ts` with
 * zero format fork.
 *
 * Spec: docs/internal/specs/canvas-xyflow.md (section 1.3)
 */
import { newDoodleId, parseDoodle, serializeDoodle } from './doodleFormat';
import { DEFAULT_PAPER, DEFAULT_STYLE } from './doodleStyle';

/** Initial encrypted body for a brand-new standalone Doodle item. */
export function emptyDoodleBody(): string {
  return serializeDoodle({
    id: newDoodleId(),
    paper: DEFAULT_PAPER,
    style: DEFAULT_STYLE,
    strokes: [],
  });
}

/** Number of strokes in a standalone Doodle body (0 if invalid or empty). */
export function doodleStrokeCount(body: string): number {
  return parseDoodle(body)?.strokes.length ?? 0;
}

/** True when a valid standalone Doodle body has zero strokes drawn. */
export function isEmptyDoodle(body: string): boolean {
  const data = parseDoodle(body);
  return !!data && data.strokes.length === 0;
}
