import type { ComponentProps, ReactNode } from 'react';
import { TOUCH_ROW } from '../touchTarget';

/**
 * @catalog Checkbox
 * use: a yes or no that is part of a form or a confirm ("Also delete its subfolders", "Require PIN to view", "I wrote it down"), with an optional `description` under the label. `card` frames it, for a choice that needs its own box. `align="start"` keeps the box on the first line of a label that wraps on touch too, as a match snippet. A setting that applies at once is a Switch.
 * never: an <input type="checkbox"> with its own classes; a red checkbox; a tick box of your own.
 */
export function Checkbox({ label, description, card = false, align, className = '', ...rest }: Omit<ComponentProps<'input'>, 'type'> & {
  label: ReactNode;
  description?: ReactNode;
  card?: boolean;
  align?: 'start';
}) {
  const start = align === 'start';
  return (
    <label
      className={`flex ${description || start ? 'items-start' : 'items-start [@media(hover:none)]:items-center'} gap-2.5 ${TOUCH_ROW} [@media(hover:none)]:py-1.5 text-body text-pn ${rest.disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}${card ? ' rounded-lg border border-divider p-3 hover:bg-surface-1 transition' : ''}${className ? ` ${className}` : ''}`}
    >
      <input type="checkbox" {...rest} className="mt-0.5 [@media(hover:none)]:mt-0 h-4 w-4 [@media(hover:none)]:h-5 [@media(hover:none)]:w-5 shrink-0 accent-accent" />
      <span className="min-w-0">
        <span className="block">{label}</span>
        {description && <span className="mt-0.5 block text-small text-pn-muted">{description}</span>}
      </span>
    </label>
  );
}
