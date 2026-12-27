export const SPACE_SLOTS = ['personal', 'work', 's1', 's2', 's3', 's4'] as const;
export type SpaceId = (typeof SPACE_SLOTS)[number];
export const ALL_SPACE_IDS: ReadonlySet<SpaceId> = new Set(SPACE_SLOTS);
const SPACE_SLOT_SET: ReadonlySet<string> = ALL_SPACE_IDS;

export function isSpaceId(v: unknown): v is SpaceId {
  return typeof v === 'string' && SPACE_SLOT_SET.has(v);
}
