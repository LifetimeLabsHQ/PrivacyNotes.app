import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { readingRows } from './appearanceSheet/editorDisplayRows';
import { readingButtons } from './appearanceSheet/segmentButtons';
import { useLineNumbersPref } from './editorPrefs';
import { writingRows } from './appearanceSheet/editorBehaviorRows';
import { ArrowSquareOut, CaretRight } from './icons';
import { LinkPreferences } from './LinkPreferences';
import { LeakChecks, WebsiteIcons } from './PrivacySettings';
import type { SettingsCategory } from './SettingsShell';
import { useTheme } from './theme';
import { TOUCH_ROW } from './touchTarget';
import { UpdateDot } from './UpdateDot';
import type { BindSetting } from './userSettings';

const arrow = <CaretRight className="shrink-0 text-pn-muted" aria-hidden="true" />;

/** Inline controls mounted inside Settings search results. Complex actions stay
 * inside their panes, including all platform, account and confirmation gates. */
export function useSettingsSearchControls(bind: BindSetting | undefined): Record<string, ReactNode> {
  const { t } = useTranslation('settings');
  const theme = useTheme();
  const lineNumbers = useLineNumbersPref();
  const spacing = bind?.('lineSpacing');
  return {
    ...(spacing ? readingRows(t, theme, lineNumbers, readingButtons(t, theme, { lineSpacing: spacing.value, onLineSpacingChange: spacing.onChange })) : {}),
    ...(bind ? {
      ...writingRows(t, bind, theme),
      'appearance.showLinks': <LinkPreferences links={bind('showLinks')} only="appearance.showLinks" />,
      'appearance.linkModifier': <LinkPreferences links={bind('showLinks')} only="appearance.linkModifier" />,
      'appearance.leakChecks': <LeakChecks bind={bind} />,
      'appearance.confirmLeakCheck': <LeakChecks bind={bind} prompt />,
    } : {}),
    'appearance.favicons': <WebsiteIcons />,
  };
}

// Every Settings destination shares one order across the sidebar, docks and phones.
export const menuGroups = [
  ['stats', 'design', 'editor', 'lists', 'spaces', 'language'],
  ['security', 'plan', 'me'],
  ['backup', 'import', 'storage'],
  ['date', 'tasks', 'trackers', 'formatBar', 'templates'],
  ['downloads', 'plugins', 'extension', 'commandLine', 'system', 'hotkeys', 'autofill'],
  ['ninja', 'about', 'help'],
] as const;

export function SettingsMenu({ categories, sidebar, current, onSelect, footer }: {
  categories: SettingsCategory[];
  sidebar: boolean;
  current?: string;
  onSelect: (id: string) => void;
  footer?: ReactNode;
}) {
  const { t } = useTranslation('settings');
  const row = `flex items-center text-start text-body transition ${TOUCH_ROW} ` + (sidebar
    ? 'w-full rounded-md px-2.5 gap-2.5 min-h-6'
    : 'min-h-[2.125rem] gap-2 py-1 after:absolute after:inset-0');
  const rest = sidebar ? 'text-pn-soft hover:bg-surface-1 hover:text-pn' : 'hover:text-accent';

  function entry(item: SettingsCategory, utility: boolean) {
    const selected = current === item.id;
    const badge = item.badgeTip;
    const label = (
      <>
        <span className="relative inline-flex shrink-0 text-accent">{item.icon}{badge && <UpdateDot ring="ring-surface-2" />}</span>
        <span className="min-w-0 hyphens-auto [overflow-wrap:anywhere]">{item.label}</span>
      </>
    );
    if (item.href) {
      return (
        <a data-settings-id={item.id} className={`${row} ${rest}`} href={item.href} target="_blank" rel="noopener noreferrer">
          {label}<ArrowSquareOut className="shrink-0 text-accent" />
        </a>
      );
    }
    return (
      <>
        <button
          type="button"
          data-settings-id={item.id}
          aria-current={selected ? 'page' : undefined}
          title={badge || undefined}
          aria-label={badge ? `${item.label} - ${badge}` : undefined}
          onClick={() => onSelect(item.id)}
          className={`${row} ${selected ? 'bg-accent/10 text-accent-strong font-medium' : rest}`}
        >
          {label}
        </button>
        {!sidebar && !utility && <span className="ms-auto shrink-0">{arrow}</span>}
      </>
    );
  }

  const groups = menuGroups.map(ids => {
    const items = ids.map(id => categories.find(c => c.id === id))
      .filter((item): item is SettingsCategory => item !== undefined);
    if (!items.length) return null;
    const utility = ids[0] === 'ninja';
    const compactGroup = utility ? 'flex flex-wrap justify-center gap-x-2 text-pn-soft'
      : 'divide-y divide-divider rounded-xl border border-divider bg-surface-1';
    return (
      <div key={ids[0]} data-settings-group={ids[0]} className={sidebar
        ? 'contents before:my-[3px] before:border-t before:border-divider first:before:hidden' : compactGroup}>
        {items.map(item => (
          <div key={item.id} className={sidebar ? 'flex basis-7' : 'relative flex items-center gap-2 px-2.5'}>
            {entry(item, utility)}
          </div>
        ))}
      </div>
    );
  });

  if (!sidebar) return <div className="@container space-y-2">{groups}{footer}</div>;
  return (
    <nav aria-label={t('shell:contextMenu.settings')} className="flex w-max min-w-56 lg:min-w-60 max-w-[min(30%,18rem)] shrink-0 flex-col border-e border-divider px-3 py-2">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pn-scrollbar-none">{groups}</div>
      {footer && <div className="mt-2 border-t border-divider pt-2">{footer}</div>}
    </nav>
  );
}
