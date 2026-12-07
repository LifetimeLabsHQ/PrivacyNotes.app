import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from '../icons';
import { Button, Popover, SETTINGS_TRACK, settingsSegClass } from '../ui';
import {
  TEMPLATE_TOKEN_CATALOG,
  resolveTemplateString,
  type TemplateTokenCategory,
} from './templateEngine';

const CATEGORIES: readonly TemplateTokenCategory[] = ['date', 'offsets', 'context', 'prompts', 'flow'];

export interface TemplateTokenPopoverProps {
  onInsertToken: (token: string) => void;
}

/**
 * Categorized `+ Token` browser in the Template Editor banner.
 * Displays live resolved previews for date/offset/calendar tokens and safe
 * static labels for `{{clipboard}}` and fill-in prompts so opening the popover
 * never reads the OS clipboard.
 * Spec: docs/internal/specs/templates.md (sections 4.1, 5.3)
 */
export function TemplateTokenPopover({ onInsertToken }: TemplateTokenPopoverProps) {
  const { t } = useTranslation('notes');
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<TemplateTokenCategory>('date');
  const triggerRef = useRef<HTMLButtonElement>(null);

  const items = useMemo(() => {
    const now = new Date();
    return TEMPLATE_TOKEN_CATALOG
      .filter((entry) => entry.category === category)
      .map((entry) => {
        const preview = entry.staticPreviewKey
          ? t(entry.staticPreviewKey)
          : resolveTemplateString(entry.token, { referenceDate: now }, 'body').text;
        return { ...entry, preview };
      });
  }, [category, open, t]);

  return (
    <>
      <Button
        ref={triggerRef}
        variant="secondary"
        icon={<Plus aria-hidden="true" />}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {t('templates.insertToken')}
      </Button>
      <Popover
        open={open}
        anchorRef={triggerRef}
        onClose={() => setOpen(false)}
        label={t('templates.insertToken')}
        align="end"
        className="w-[22rem] max-w-[calc(100vw-2rem)]"
      >
        <div className={`${SETTINGS_TRACK} mb-2 flex items-center gap-0.5 overflow-x-auto [scrollbar-width:none]`} role="tablist">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={category === cat}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setCategory(cat)}
              className={`shrink-0 whitespace-nowrap !px-2 ${settingsSegClass(category === cat)}`}
            >
              {cat === 'date' ? t('notes:settings.dateLabel') : t(`templates.tokenCategories.${cat}`)}
            </button>
          ))}
        </div>
        <div className="max-h-64 space-y-0.5 overflow-y-auto" role="menu">
          {items.map((entry) => (
            <button
              key={entry.token}
              type="button"
              role="menuitem"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onInsertToken(entry.token);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start transition hover:bg-pn/5"
            >
              <span className="min-w-0">
                <span className="block truncate font-mono text-small font-medium text-accent">{entry.token}</span>
                <span className="block truncate text-meta text-pn-muted">{t(entry.labelKey)}</span>
              </span>
              <span className="shrink-0 rounded bg-track px-1.5 py-0.5 font-mono text-meta text-pn-soft">
                {entry.preview}
              </span>
            </button>
          ))}
        </div>
      </Popover>
    </>
  );
}
