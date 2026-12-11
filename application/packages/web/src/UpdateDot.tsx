/**
 * The "an update is waiting" dot, shared by TagsRail and the collapsed rail.
 * The parent must be `relative`; the dot is absolute so it never touches the
 * rails' width math. Pass the ring color of its surface or the halo smudges.
 */
export function UpdateDot({ ring = 'ring-surface-1' }: { ring?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`absolute -top-0.5 -end-0.5 w-2 h-2 rounded-full bg-accent-fill ring-2 ${ring}`}
    />
  );
}
