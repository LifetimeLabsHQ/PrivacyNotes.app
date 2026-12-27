/**
 * Settings > Hotkeys: Typing, Vim (keyboard devices), and Drawing tabs.
 * Touch-only devices skip keyboard shortcut tabs. In-app rows translate; the
 * printable cheat sheet stays English.
 */
import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Keyboard, Printer, Scribble, TextT } from './icons';
import { NinjaIcon } from './NinjaIcon';
import { downloadsHref, siteHref } from './siteLinks';
import { DRAWING_HOTKEY_GROUPS, HOTKEY_GROUPS } from './hotkeysData';
import { HotkeyGroups } from './HotkeyGroups';
import { DESKTOP_APP, KEY_OS } from './shortcutMatch';
import { setSingleKeys, useSingleKeys } from './singleKeys';
import { Switch } from './Switch';
import { ROW_TITLE, SETTINGS_EYEBROW, SettingsTabStrip, settingsTabClass } from './settingsUI';
import { usePaneTab } from './settingsPaneTab';
import { Button, Kbd, ProMark, ProTeaserCard, SETTINGS_HELP } from './ui';
import { openExternal } from './openExternal';
import type { UpgradeTrigger } from './UpgradeModal';
import { proUnlocked } from './demo';
import type { VimSettings } from './vim/loadVimChunk';
import { VimrcBox } from './vim/VimrcEditor';
import { VimDiamond } from './vim/VimToggleControls';

type Tab = 'typing' | 'vim' | 'drawing';

/** "Printable cheat sheet" chip: the static A4 sheet, rendered from the
 *  same hotkeysData.ts this pane reads, so the two can never drift. Shown
 *  above and below the list. The sheet is English-only by design, so the
 *  link carries no locale. */
function CheatSheetLink({ sheet, align = 'right' }: { sheet: 'app' | 'drawing'; align?: 'left' | 'right' }) {
  const { t } = useTranslation('common');
  const query = sheet === 'drawing' ? '?app=drawing' : DESKTOP_APP ? '?app=desktop' : '';
  return (
    <div className={`flex flex-wrap gap-2 ${align === 'left' ? 'justify-start' : 'justify-end'}`}>
      <Button icon={<Printer aria-hidden="true" />} onClick={() => openExternal(siteHref(`/help/keyboard-shortcuts/cheat-sheet${query}`))}>
        {t('hotkeys.cheatSheet')}
      </Button>
    </div>
  );
}

type OpenUpgrade = (trigger: Extract<UpgradeTrigger, 'vim'>) => void;

type VimRefRow = { key: string; keys: readonly string[] };

const VIM_REF_BASICS: readonly VimRefRow[] = [
  { key: 'insert', keys: ['i'] },
  { key: 'normal', keys: ['Esc'] },
  { key: 'move', keys: ['h', 'j', 'k', 'l'] },
  { key: 'deleteUndo', keys: ['dd', 'u', '^R'] },
  { key: 'saveClose', keys: [':w', ':q'] },
];

const VIM_REF_POWER: readonly VimRefRow[] = [
  { key: 'textObjects', keys: ['ciw', 'da"'] },
  { key: 'visual', keys: ['v', 'V', '^V'] },
  { key: 'macros', keys: ['qa', '@a'] },
  { key: 'searchReplace', keys: ['/', ':%s/a/b/g'] },
  { key: 'markdown', keys: [']]', '[[', 'gq'] },
  { key: 'formatted', keys: [':Formatted'] },
];

/**
 * Dedicated Settings > Hotkeys > Vim tab: friendly intro, where to toggle Vim,
 * unfolded vimrc editor (or Pro teaser), and a quick reference for newcomers
 * and experienced Vim users.
 */
function VimTab({ isPro, onOpenUpgrade, vim }: { isPro: boolean; onOpenUpgrade?: OpenUpgrade; vim: VimSettings }) {
  const { t } = useTranslation();
  const unlocked = proUnlocked(isPro);
  const paletteKey = KEY_OS === 'mac' ? '⌘K' : 'Ctrl+K';
  return (
    <div data-setting="hotkeys.vimKeys" className="space-y-6">
      <div className="space-y-2.5">
        <div className={`flex flex-wrap items-center gap-1.5 ${ROW_TITLE}`}>
          <VimDiamond />
          <span>{t('editor:vim.settings.title')}</span>
          {!isPro && <ProMark />}
        </div>
        <p className={SETTINGS_HELP}>
          <Trans i18nKey="editor:vim.settings.tabIntro" components={{ kbd: <Kbd>{null}</Kbd> }} />
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-small text-pn-muted">
          <span>{t('editor:vim.settings.toggleFrom')}</span>
          <span className="inline-flex items-center rounded-md border border-divider bg-surface-1 px-2 py-0.5 text-meta font-medium text-pn-soft">
            {t('editor:vim.settings.doorNoteMenu')}
          </span>
          <span className="inline-flex items-center rounded-md border border-divider bg-surface-1 px-2 py-0.5 text-meta font-medium text-pn-soft">
            {t('editor:vim.settings.doorFooter')}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-divider bg-surface-1 px-2 py-0.5 text-meta font-medium text-pn-soft">
            <NinjaIcon size={13} />
            <span>{t('editor:vim.settings.doorNinja', { key: paletteKey })}</span>
          </span>
        </div>
      </div>

      {!unlocked && (
        <ProTeaserCard compact onUpgrade={() => onOpenUpgrade?.('vim')}>
          {t('editor:vim.settings.proTeaser')}
        </ProTeaserCard>
      )}

      <div className="space-y-2">
        <VimrcBox vim={vim} locked={!unlocked} onLockedInteract={() => onOpenUpgrade?.('vim')} />
        <p className={SETTINGS_HELP}>
          {t('editor:vim.settings.help')}
          {!DESKTOP_APP && (
            <>
              {' '}
              <Trans i18nKey="editor:vim.settings.browserKeys" components={{ kbd: <Kbd>{null}</Kbd> }} />
            </>
          )}
        </p>
      </div>

      <div className="@container">
        <div className="grid grid-cols-1 @xl:grid-cols-2 gap-4">
          {([
            { title: t('editor:vim.settings.refBasics'), rows: VIM_REF_BASICS },
            { title: t('editor:vim.settings.refPower'), rows: VIM_REF_POWER },
          ] as const).map((group) => (
            <section key={group.title} className="rounded-lg border border-divider bg-surface-1/60 px-3.5 py-3">
              <h3 className={`${SETTINGS_EYEBROW} mb-2`}>{group.title}</h3>
              <div className="divide-y divide-divider">
                {group.rows.map((row) => (
                  <div key={row.key} className="flex items-center justify-between gap-3 py-1.5 text-small">
                    <span className="min-w-0 text-pn-soft">{t(`editor:vim.settings.ref.${row.key}`)}</span>
                    <span className="inline-flex shrink-0 items-center gap-1" dir="ltr">
                      {row.keys.map((k) => <Kbd key={k}>{k}</Kbd>)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The keys of this OS and this app: a browser shows no desktop-only row. */
function TypingTab() {
  const { t } = useTranslation('landing');
  const singleKeys = useSingleKeys();
  return (
    <div className="space-y-6">
      <CheatSheetLink sheet="app" />
      <Switch
        setting="hotkeys.singleKeys"
        label={t('about.singleKeysTitle')}
        icon={<Keyboard className="text-accent" />}
        labelClassName={ROW_TITLE}
        description={t('about.singleKeysDesc')}
        checked={singleKeys}
        onChange={setSingleKeys}
      />
      <HotkeyGroups groups={HOTKEY_GROUPS} />

      <p className="text-help text-pn-soft">
        {t('common:hotkeys.typingNote')}
      </p>

      {!DESKTOP_APP && (
        <p className="text-help text-pn-soft">
          <a
            href={downloadsHref()}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent hover:underline"
          >
            {t('common:hotkeys.desktopMore')}
          </a>
        </p>
      )}

      <CheatSheetLink sheet="app" align="left" />
    </div>
  );
}

/** The canvas's own keys: they work while the drawing has the focus. */
function DrawingTab() {
  return (
    <div className="space-y-6">
      <CheatSheetLink sheet="drawing" />
      <HotkeyGroups groups={DRAWING_HOTKEY_GROUPS} />
    </div>
  );
}

export function HotkeysPane({
  initialTab,
  isPro = false,
  onOpenUpgrade,
  vim,
}: {
  initialTab?: string;
  /** The account is Pro, for the Vim tab's Pro gate. */
  isPro?: boolean;
  onOpenUpgrade?: OpenUpgrade;
  /** The vim prefs and loader, given only where vim can run
   *  (`vimSettings`): the Vim tab shows only with them. */
  vim?: VimSettings;
}) {
  const { t } = useTranslation('notes');
  const [tab, setTab] = usePaneTab<Tab>(
    'hotkeys',
    initialTab === 'vim' && vim ? 'vim' : initialTab === 'drawing' ? 'drawing' : 'typing',
  );
  const activeTab: Tab = tab === 'vim' && !vim ? 'typing' : tab;
  const tabs: { id: Tab; setting?: string; label: string; icon: ReactNode }[] = [
    { id: 'typing', setting: 'hotkeys.typing', label: t('settings:appearance.toolbarTabTyping'), icon: <TextT aria-hidden="true" /> },
    ...(vim ? [{ id: 'vim' as const, label: t('editor:vim.door.label'), icon: <VimDiamond /> }] : []),
    { id: 'drawing', setting: 'hotkeys.drawing', label: t('newMenu.drawing'), icon: <Scribble aria-hidden="true" /> },
  ];
  return (
    <div className="flex-1 min-h-0 flex flex-col text-pn">
      <SettingsTabStrip role="tablist" aria-label={t('landing:about.tabs.hotkeys')} className="shrink-0 px-4 sm:px-6">
        {tabs.map(({ id, setting, label, icon }) => (
          <button key={id} type="button" data-setting={setting} data-tab={id} role="tab" aria-selected={activeTab === id}
            onClick={() => setTab(id)} className={settingsTabClass(activeTab === id)}>
            {icon}
            <span>{label}</span>
          </button>
        ))}
      </SettingsTabStrip>
      <div className="flex-1 overflow-y-auto text-body p-6">
        {activeTab === 'typing'
          ? <TypingTab />
          : activeTab === 'vim' && vim
            ? <VimTab isPro={isPro} onOpenUpgrade={onOpenUpgrade} vim={vim} />
            : <DrawingTab />}
      </div>
    </div>
  );
}
