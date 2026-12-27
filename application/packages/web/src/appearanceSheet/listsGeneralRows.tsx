import { WebsiteIcons } from '../PrivacySettings';
import { List, SquaresFour, Sparkle, CaretDown, HouseLine, ClockCounterClockwise, Layout, Tabs } from '../icons';
import { exemptOpts } from '../i18nExempt';
import { ROW_TITLE, RowTitle, SETTINGS_HELP, settingsSegClass } from '../settingsUI';
import { Switch } from '../Switch';
import { ViewMenu } from '../ViewMenu';
import type { SheetT, SheetSettings, RowLayout, ListPrefs, StartRows } from './types';

/**
 * Settings > Lists > General: the start view, reopen where I left off, the
 * list or grid view, open items in tabs and website icons.
 * A render function `AppearanceSheet` calls, not a component, so React keeps
 * the rows across a tab switch. It must never call a hook; state is in the sheet.
 */
export function listsGeneralRows({ t, viewMode, onViewModeChange, startRows, startRow, layout, settings, listPrefs }: {
  t: SheetT;
  viewMode: 'auto' | 'list' | 'grid';
  onViewModeChange: (mode: 'auto' | 'list' | 'grid') => void;
  startRows: StartRows;
  startRow: StartRows[number] | undefined;
  layout: RowLayout;
  settings: SheetSettings;
  listPrefs: ListPrefs;
}) {
  const { row, track, helpExplain } = layout;
  const { startView, onStartViewChange } = settings;
  const { startMenuOpen, setStartMenuOpen, startBtnRef, openItemsInTabs, setOpenItemsInTabs, reopenLastOpen, setReopenLastOpen } = listPrefs;
  const generalRows = (
    <>
      <div data-setting="appearance.startView" className={row}>
        <div className="min-w-0">
          <div className={reopenLastOpen ? 'text-pn-muted' : undefined}>
            <RowTitle icon={HouseLine}>{t('appearance.startViewTitle')}</RowTitle>
          </div>
          {reopenLastOpen && <p className={`${SETTINGS_HELP} mt-0.5`}>{t('appearance.startViewReopenOn')}</p>}
        </div>
        <button
          ref={startBtnRef}
          type="button"
          onClick={() => setStartMenuOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={startMenuOpen}
          aria-label={`${t('appearance.startViewTitle')}: ${startRow?.label ?? ''}`}
          className={`shrink-0 self-start lg:self-auto inline-flex items-center gap-2 rounded-md bg-track px-3 py-1.5 text-body font-medium hover:bg-pn-muted/20 hover:text-pn transition ${reopenLastOpen ? 'text-pn-soft' : 'text-pn'}`}
        >
          {startRow && <startRow.icon size={15} className="text-accent shrink-0" aria-hidden="true" />}
          {startRow?.label}
          <CaretDown className={`text-pn-soft transition-transform ${startMenuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        {startMenuOpen && (
          <ViewMenu
            rows={startRows}
            current={startView}
            onPick={(v) => {
              onStartViewChange(v);
              setReopenLastOpen(false);
            }}
            anchorRef={startBtnRef}
            onClose={() => setStartMenuOpen(false)}
            align="end"
          />
        )}
      </div>

      {/* Reopen where I left off - the list and the item a cold start
          opens, next to where it starts otherwise. Device-local, like the
          ids it gates. */}
      <Switch
        setting="appearance.reopenLastOpen"
        icon={<ClockCounterClockwise className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.reopenLastOpenTitle')}
        description={t('appearance.reopenLastOpenDesc')}
        checked={reopenLastOpen}
        onChange={setReopenLastOpen}
        className="gap-x-5 py-3"
      />

      {/* View - list / grid / auto layout. */}
      <div data-setting="appearance.view" className={row}>
        <div className="min-w-0">
          <RowTitle icon={Layout}>{t('appearance.viewTitle')}</RowTitle>
          <p className={helpExplain}>{t('appearance.viewDesc')}</p>
        </div>
        <div role="group" aria-label={t('appearance.viewTitle')} className={track}>
          {(['auto', 'list', 'grid'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => onViewModeChange(mode)}
              aria-pressed={viewMode === mode}
              className={`${settingsSegClass(viewMode === mode)} inline-flex items-center justify-center gap-1.5`}
            >
              {mode === 'list' ? <List /> : mode === 'grid' ? <SquaresFour /> : <Sparkle />}
              {mode === 'list' ? t('appearance.viewList') : mode === 'grid' ? t('appearance.viewGrid') : t('appearance.viewAuto', exemptOpts('settings:appearance.viewAuto'))}
            </button>
          ))}
        </div>
      </div>

      {/* Open items in tabs - a row click opens a tab, so it changes what a
          click in a list does. Device-local, like the tabs themselves. */}
      <Switch
        setting="appearance.openInTabs"
        icon={<Tabs className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.openInTabsTitle')}
        description={t('appearance.openInTabsDesc')}
        checked={openItemsInTabs}
        onChange={setOpenItemsInTabs}
        className="gap-x-5 py-3"
      />

      <WebsiteIcons example />
    </>
  );
  return generalRows;
}
