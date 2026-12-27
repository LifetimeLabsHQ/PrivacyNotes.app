import { useTranslation } from 'react-i18next';
import type { CalloutType, CalloutTypeDef } from './calloutTypes';

// The [! menu keeps focus in the editor. A dialog moves focus between buttons.
export function calloutGridIndex(key: string, index: number, count: number, grid: HTMLElement | null) {
  const columns = 3;
  let delta: number;
  switch (key) {
    case 'ArrowUp': delta = -columns; break;
    case 'ArrowDown': delta = columns; break;
    case 'ArrowLeft':
    case 'ArrowRight': {
      const rtl = grid && getComputedStyle(grid).direction === 'rtl';
      delta = (key === 'ArrowRight') !== !!rtl ? 1 : -1;
      break;
    }
    default: return null;
  }
  return Math.max(0, Math.min(count - 1, index + delta));
}

/**
 * The grid of callout types: three columns, the icon over the name. The
 * toolbar's callout panel and the `[!` menu (CalloutSuggestion.tsx) both draw
 * it, so a callout is picked from the same grid however the picker opens.
 * `selected` is the keyboard cell of the `[!` menu; the toolbar has none.
 */
export function CalloutGrid({ types, selected, onPick, onHover, onPointerDown }: {
  types: readonly CalloutTypeDef[];
  selected?: number;
  onPick: (type: CalloutType) => void;
  onHover?: (index: number) => void;
  onPointerDown?: (e: React.PointerEvent<HTMLButtonElement>) => void;
}) {
  const { t } = useTranslation('editor');
  return (
    <div className="grid grid-cols-3 gap-1">
      {types.map((c, index) => {
        const CalloutIcon = c.icon;
        const isSelected = index === selected;
        const key = `callout.types.${c.type}`;
        const label = t(key, { context: 'picker' });
        const full = t(key);
        return (
          <button
            key={c.type}
            type="button"
            data-selected={isSelected || undefined}
            title={label === full ? undefined : full}
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              if (onPointerDown) onPointerDown(e);
              else e.preventDefault();
            }}
            onClick={() => onPick(c.type)}
            onKeyDown={(event) => {
              const grid = event.currentTarget.parentElement;
              const next = calloutGridIndex(event.key, index, types.length, grid);
              if (next === null) return;
              event.preventDefault();
              (grid?.children[next] as HTMLButtonElement | undefined)?.focus();
            }}
            onMouseEnter={onHover ? () => onHover(index) : undefined}
            className={`relative flex flex-col items-center gap-1 rounded-md px-0.5 py-2 text-pn-soft transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
              isSelected ? 'bg-accent/10 dark:bg-accent/20' : '[@media(hover:hover)]:hover:bg-pn/5'
            }`}
          >
            <CalloutIcon weight="bold" color={c.color || undefined} />
            <span className="max-w-full text-center text-meta leading-tight hyphens-auto break-words">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
