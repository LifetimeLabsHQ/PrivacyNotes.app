import { useMemo, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { folderSearchPaths } from '../folders';
import { effectiveDateOrder, formatDay } from '../intlFormat';
import { intlLocale } from '../languages';
import { ensureSearchIntelLoaded } from '../searchIntelCatalogs';
import { inSection } from '../sectionLock';
import { countTags } from '../sidebarScope';
import { extractFilterChips, parseQuery, removeFilterChip } from '../searchQuery';
import { Popover, SettingsSegmented, settingsChipClass } from '../ui';
import { DateInputField } from '../VaultExpiryDateField';
import { itemTypeViewRows } from '../viewRows';
import { useDismissCoveredListMenu } from '../viewMode';
import { useWeekStart } from '../MonthGrid';
import type { View } from '../views';
import { useSmartViews } from './smartViewsContext';

/** The `type:` word for each item-type pillar the builder offers. */
const TYPE_OF: Partial<Record<View, string>> = {
  all: 'note', tasks: 'task', journal: 'journal', calendar: 'event', drawings: 'drawing',
  vault: 'vault', files: 'file', contacts: 'contact', bookmarks: 'link',
};
const STATUS: readonly (readonly [string, string])[] = [
  ['pinned', 'shell:tagsRail.pinned'], ['archived', 'notes:noteRow.archived'], ['locked', 'notes:noteRow.readOnly'],
  ['protected', 'shell:tagsRail.sectionProtected'], ['untagged', 'shell:tagsRail.untagged'], ['unfiled', 'shell:folders.unfiled'],
  ['todo', 'shell:dashboard.w.tasks.name'], ['overdue', 'searchIntel:filter.overdue'],
];
const CONTENT: readonly (readonly [string, string])[] = [
  ['image', 'shell:fileTypes.image'], ['pdf', 'shell:fileTypes.pdf'], ['file', 'shell:fileTypes.file'], ['audio', 'shell:fileTypes.audio'],
  ['task', 'notes:newMenu.task'], ['link', 'editor:formatBar.items.link'], ['table', 'editor:toolbar.table'],
  ['code', 'searchIntel:filter.codeBlocks'], ['callout', 'editor:toolbar.callout'], ['location', 'notes:location.title'],
  ['reminder', 'shell:alerts.reminder'], ['totp', 'notes:vaultFilter.totp'],
];
const DATES: readonly (readonly [string, string])[] = [
  ['today', 'shell:backfillPopover.today'], ['7d', 'searchIntel:filter.last7'], ['30d', 'stats:home.last30'],
  ['this-month', 'searchIntel:filter.thisMonth'], ['this-year', 'searchIntel:filter.thisYear'],
];
const MOST = 12;

/** Use quote pairs the saved-search parser already understands. */
function token(key: string, value: string): string {
  if (!/[\s()"]/.test(value) && !/^[“«]/.test(value)) return `${key}:${value}`;
  if (value.includes('"') && !value.includes('”')) return `${key}:“${value}”`;
  if (value.includes('"') && !value.includes('»')) return `${key}:«${value}»`;
  return `${key}:"${value.replaceAll('"', '')}"`;
}

function literalSuggestions(key: 'tag' | 'folder', names: readonly string[]) {
  const suggestions: { name: string; filter: string }[] = [];
  for (const name of names) {
    // The parser reserves this suffix for descendants, even inside quotes.
    if (name.endsWith('/*')) continue;
    const filter = token(key, name);
    const parsed = parseQuery(filter);
    if (parsed?.kind !== 'op' || parsed.key !== key || parsed.value !== name || parsed.end !== filter.length) continue;
    suggestions.push({ name, filter });
    if (suggestions.length === MOST) break;
  }
  return suggestions;
}

function withFilter(query: string, filter: string): string {
  const root = parseQuery(query);
  const base = root?.kind === 'or' && !root.group ? `(${query})` : query;
  return `${base} ${filter}`.trim();
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="py-2">
      <h3 className="mb-1.5 text-small font-semibold text-pn-muted">{title}</h3>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </section>
  );
}

/**
 * The filter builder under the notes list's search: one click adds a type,
 * tag, folder, state, content or date filter to the query. A date is a
 * preset or a day picked in the app's own date field.
 */
export default function SearchFilterPopover({ anchorRef, onClose }: { anchorRef: RefObject<HTMLElement | null>; onClose: () => void }) {
  ensureSearchIntelLoaded();
  const { t } = useTranslation(['searchIntel', 'notes', 'shell', 'common', 'editor', 'stats']);
  const { t: tShell } = useTranslation('shell');
  const api = useSmartViews();
  useDismissCoveredListMenu(onClose);
  const weekStart = useWeekStart();
  const [field, setField] = useState<'edited' | 'created'>('edited');
  const tags = useMemo(() => {
    if (!api) return [];
    const { notes, shutViews, inSpace, isGated } = api.scope;
    const pool = notes.filter((n) => n.trashed !== 1 && n.type !== 'template' && !(shutViews?.size && inSection(n, shutViews)) && (!inSpace || inSpace(n)));
    return literalSuggestions('tag', countTags(pool, 'entries', 'desc', isGated).tags.map(([tag]) => tag));
  }, [api]);
  if (!api) return null;
  const query = api.query.trim();
  const filters = extractFilterChips(query);
  const since = filters.find((c) => c.raw.startsWith(`${field}:>=`));
  const chip = (filter: string, label: string) => {
    const active = filters.find((c) => c.raw === filter);
    return (
      <button
        key={filter}
        type="button"
        data-filter={filter}
        aria-pressed={!!active}
        onClick={() => api.setQuery(active ? removeFilterChip(query, active) : withFilter(query, filter))}
        className={settingsChipClass(!!active)}
      >
        <span dir="auto" className="truncate max-w-[12rem]">{label}</span>
      </button>
    );
  };
  const paths = [...new Set(folderSearchPaths(api.folders).values())].sort((a, b) => a.localeCompare(b));
  const folders = literalSuggestions('folder', paths);
  return (
    <Popover open stickyTitle containFocus anchorRef={anchorRef} onClose={onClose} title={t('notes:search.filters')} className="w-96 max-h-[70dvh] overflow-y-auto">
      <div className="px-3 pb-2">
        <Section title={t('shell:quickAdd.syntax.type.label')}>
          {itemTypeViewRows(tShell).map((row) => (TYPE_OF[row.key] ? chip(`type:${TYPE_OF[row.key]}`, row.label) : null))}
        </Section>
        {tags.length > 0 && (
          <Section title={t('shell:tagsRail.tags')}>{tags.map(({ name, filter }) => chip(filter, `#${name}`))}</Section>
        )}
        {folders.length > 0 && (
          <Section title={t('common:quickSwitcher.folders')}>{folders.map(({ name, filter }) => chip(filter, name))}</Section>
        )}
        <Section title={t('searchIntel:filter.status')}>{STATUS.map(([v, key]) => chip(`is:${v}`, t(key)))}</Section>
        <Section title={t('shell:tagsRail.views')}>{CONTENT.map(([v, key]) => chip(`has:${v}`, t(key)))}</Section>
        <Section title={t('notes:noteRow.date')}>
          <SettingsSegmented<'edited' | 'created'>
            label={t('notes:noteRow.date')}
            fill
            value={field}
            onChange={setField}
            options={[
              { value: 'edited', label: t('notes:graph.viewEdited') },
              { value: 'created', label: t('notes:noteRow.created') },
            ]}
          />
          {DATES.map(([v, key]) => chip(`${field}:${v}`, t(key)))}
          <div className="flex w-full items-center gap-2 pt-1">
            <span className="text-small text-pn-muted">{t('searchIntel:filter.since')}</span>
            <DateInputField
              key={field}
              value={since?.raw.split('>=')[1] ?? ''}
              onChange={(next) => {
                const rest = since ? removeFilterChip(query, since) : query;
                if (!next) api.setQuery(rest);
                else if (/^\d{4}-\d{2}-\d{2}$/.test(next)) api.setQuery(withFilter(rest, `${field}:>=${next}`));
              }}
              ariaLabel={t('searchIntel:filter.since')}
              dateOrder={effectiveDateOrder()}
              locale={intlLocale()}
              formatDate={(d) => formatDay(d, 'date')}
              weekStart={weekStart}
            />
          </div>
        </Section>
      </div>
    </Popover>
  );
}
