import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import type { Icon } from '../icons';
import { SectionEyebrow } from '../settingsUI';

/**
 * @catalog GridCard
 * use: a Home widget, in the calendar tile's look. `title` and `icon` draw the head; `link` is the accent word at its end that opens where the detail lives. `style` is its place in the grid (Dashboard packs it); the content fills the box and is clipped at its edge, so a widget sizes what it shows to the box. `controls` holds the card's arranging tools (the grip tab on its top edge, the resize corner), drawn over the content and outside its clip.
 * never: an `li` of your own with `rounded-xl border bg-surface-2` in a grid; a second card look for a grid tile; a heading of your own inside a grid card.
 */
export function GridCard({
  title,
  icon,
  link,
  headerEnd,
  compactHeader,
  controls,
  style,
  children,
  className,
  ...rest
}: {
  title?: ReactNode;
  icon?: Icon;
  link?: { label: string; onClick: () => void };
  headerEnd?: ReactNode;
  /** Keep small controls beside a truncating title on a single row. */
  compactHeader?: boolean;
  controls?: ReactNode;
  style?: CSSProperties;
  children?: ReactNode;
  className?: string;
} & Omit<HTMLAttributes<HTMLLIElement>, 'title' | 'children' | 'className' | 'style'>) {
  return (
    <li
      {...rest}
      style={style}
      className={`relative flex min-h-0 min-w-0 flex-col rounded-xl border border-divider bg-surface-2 p-3 ${className ?? ''}`}
    >
      {title && (
        <div className={`${headerEnd ? 'mb-2 min-h-7' : 'mb-1.5 min-h-6'} flex min-w-0 flex-wrap items-center justify-between gap-2`}>
          <SectionEyebrow
            icon={icon}
            className={headerEnd && !compactHeader ? 'shrink-0 whitespace-nowrap' : 'min-w-0 flex-1 [&>span]:truncate'}
          >
            <span>{title}</span>
          </SectionEyebrow>
          {(headerEnd || link) && (
            <div className="ms-auto flex shrink-0 items-center gap-2">
              {headerEnd}
              {link && (
                // Under a finger the word's 16px line takes a wider, taller
                // press (an unseen box around it): the look stays the same.
                <button type="button" onClick={link.onClick} className="relative shrink-0 text-small text-accent hover:underline [@media(hover:none)]:before:absolute [@media(hover:none)]:before:-inset-x-2 [@media(hover:none)]:before:-top-3 [@media(hover:none)]:before:-bottom-2 [@media(hover:none)]:before:content-['']">
                  {link.label}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <div data-card-body="" className="@container min-h-0 min-w-0 flex-1 overflow-y-clip">
        {children}
      </div>
      {controls}
    </li>
  );
}
