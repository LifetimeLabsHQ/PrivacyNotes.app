import { HelpChip } from '../HelpChip';
import { List, SquaresFour, Sparkle, CaretDown, Globe, HouseLine, ClockCounterClockwise, Layout, Tabs } from '../icons';
import { exemptOpts } from '../i18nExempt';
import { DeviceOnlyTip, ROW_TITLE, RowTitle, SETTINGS_HELP, settingsSegClass } from '../settingsUI';
import { Switch } from '../Switch';
import { ViewMenu } from '../ViewMenu';
import type { SheetT, ThemeApi, SheetSettings, RowLayout, ListPrefs, StartRows } from './types';

/**
 * Settings > Lists > General: the start view, reopen where I left off, the
 * list or grid view, open items in tabs and website icons.
 * A render function, not a component: `AppearanceSheet` calls it and places
 * what it returns, so React sees these rows as part of the sheet's own tree
 * and keeps them across a tab switch. It must never call a hook; the state
 * it shows lives in the sheet.
 */
export function listsGeneralRows({ t, viewMode, onViewModeChange, startRows, startRow, layout, themeApi, settings, listPrefs }: {
  t: SheetT;
  viewMode: 'auto' | 'list' | 'grid';
  onViewModeChange: (mode: 'auto' | 'list' | 'grid') => void;
  startRows: StartRows;
  startRow: StartRows[number] | undefined;
  layout: RowLayout;
  themeApi: ThemeApi;
  settings: SheetSettings;
  listPrefs: ListPrefs;
}) {
  const { row, track, helpExplain } = layout;
  const { favicons, setFavicons } = themeApi;
  const { startView, onStartViewChange } = settings;
  const { startMenuOpen, setStartMenuOpen, startBtnRef, openItemsInTabs, setOpenItemsInTabs, reopenLastOpen, setReopenLastOpen, exampleFavicon } = listPrefs;
  const generalRows = (
    <>
      {/* Start in - which view the app opens on. First on the tab because
          it answers the question a person arrives with, and because a menu
          here has the whole pane below it to open into. The menu is the one
          the phone pillar switcher uses, so a pillar added later appears in
          both without a second list.
          Spec: docs/internal/specs/start-view.md */}
      {/* While "Reopen where I left off" is on, it decides where a start
          lands, so this row dims and says so. It stays clickable: picking
          a view turns the switch off. The two never both apply (#828).
          Spec: docs/internal/specs/keep-my-place.md (section 4) */}
      <div data-setting="appearance.startView" className={row}>
        <div className="min-w-0">
          <div className={reopenLastOpen ? 'opacity-50' : undefined}>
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
          className={`shrink-0 self-start lg:self-auto inline-flex items-center gap-2 rounded-md bg-track px-3 py-1.5 text-body font-medium text-pn hover:bg-pn-muted/20 transition${reopenLastOpen ? ' opacity-50 hover:opacity-100' : ''}`}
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
          ids it gates.
          Spec: docs/internal/specs/keep-my-place.md (section 3) */}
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
          click in a list does. Device-local, like the tabs themselves.
          Spec: docs/internal/specs/note-tabs.md */}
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

      {/* Website icons - the site logo on links and vault logins. The one
          thing they cost is a request per new domain to our proxy, so the
          off switch is device-local like text size, not synced. The full
          privacy story lives in About > Trust; the row keeps the one-line
          version.
          Spec: docs/internal/design-decisions.md (Website icons toggle) */}
      <div>
      <Switch
        setting="appearance.favicons"
        icon={<Globe className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.faviconsTitle')}
        hint={<DeviceOnlyTip />}
        description={
          <>
            {/* The example is live: real domain, real proxy response, and the
                icon disappears with the toggle, so the control demonstrates
                itself rather than describing itself. Where there is no lookup
                (the demo) it draws the globe the rows draw instead. */}
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span>{t('appearance.faviconsDesc')}</span>
              <span className="inline-flex items-center gap-1.5">
                {t('appearance.faviconsExample')}
                {favicons && (exampleFavicon ? (
                  <img
                    src={exampleFavicon}
                    alt=""
                    width={14}
                    height={14}
                    className="rounded-[3px]"
                    onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }}
                  />
                ) : (
                  <Globe aria-hidden="true" />
                ))}
                <span className="text-accent">google.com</span>
              </span>
            </span>
            {/* The proxy line describes the lookup, so it shows only where
                there is one. */}
            {exampleFavicon && <span className="block mt-0.5">{t('appearance.faviconsProxy')}</span>}
          </>
        }
        checked={favicons}
        onChange={setFavicons}
        className="gap-x-5 py-3"
      />
      <HelpChip surface="favicons" className="-mt-1 mb-2" />
      </div>
    </>
  );
  return generalRows;
}
