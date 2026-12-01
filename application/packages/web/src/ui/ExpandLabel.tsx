/**
 * A label that slides open beside an icon while its `group` parent is hovered
 * (a grid column from 0fr to 1fr), and stays shut on a touch screen, where
 * the parent's `aria-label` names it. The sidebar footer actions and the kind
 * bar of the Vault and Files (`KindChips`) use it.
 * Spec: docs/internal/design/ui-patterns.md sections 46 and 190
 */
export function ExpandLabel({ children, open = false, className = '' }: {
  children: string;
  /** Keep the label open even without hover (e.g. an active chip whose icon repeats across options). */
  open?: boolean;
  /** Extra classes on the outer column, such as `pn-sb-wide` in the sidebar. */
  className?: string;
}) {
  return (
    <span className={`grid min-w-0 transition-[grid-template-columns] duration-100 ${open ? 'grid-cols-[minmax(0,1fr)]' : 'grid-cols-[0fr] group-hover:grid-cols-[minmax(0,1fr)] [@media(hover:none)]:hidden'} ${className}`}>
      <span className={`overflow-hidden truncate whitespace-nowrap text-small font-medium transition-[opacity,padding] duration-100 ${open ? 'opacity-100 ps-1' : 'opacity-0 group-hover:opacity-100 group-hover:ps-1'}`}>{children}</span>
    </span>
  );
}
