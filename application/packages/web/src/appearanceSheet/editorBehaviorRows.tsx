import { useTranslation } from 'react-i18next';
import { PencilSimpleSlash, Intersect, Sparkle, ClipboardText, Copy, LinkSimple, ArrowRight, BoxArrowDown, MapPin, PILLAR_GLYPHS } from '../icons';
import { DeviceOnlyTip, ROW_TITLE, RowTitle, SectionEyebrow, SETTINGS_HELP, SETTINGS_ROW, SETTINGS_TRACK, settingsSegClass } from '../settingsUI';
import { Switch } from '../Switch';
import { pluginsShown, useMeaningState } from '../onDeviceAi';
import { canReadPosition } from '../currentPosition';
import { AutoLocationSwitch } from '../notesView/NoteLocationChip';
import { Button, ProMark } from '../ui';
import { WebsiteIcons } from '../PrivacySettings';
import { LinkPreferences, LinkPreview } from '../LinkPreferences';
import type { BindSetting } from '../userSettings';
import type { SheetT, ThemeApi } from './types';

/**
 * Editor > Behavior keeps one line for Smart connections once it lives in
 * Settings > Plugins: the title, its state in a word, and "Manage in Plugins".
 */
function SmartConnectionsLink({ isPro, onOpen }: { isPro: boolean; onOpen?: () => void }) {
  const { t } = useTranslation('settings');
  const on = useMeaningState().status === 'on';
  return (
    <div data-setting="appearance.smartConnectionsLink" className="pb-3 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
      <span className={ROW_TITLE}>
        <Sparkle className="text-accent" aria-hidden="true" />
        {t('onDeviceAi.title')}
        {!isPro && <ProMark />}
        <span className={`${SETTINGS_HELP} font-normal`}>{t(on ? 'appearance.spellCheckOn' : 'appearance.spellCheckOff')}</span>
      </span>
      {onOpen && <Button action="open" variant="secondary" onClick={onOpen}>{t('plugins.manage')}</Button>}
    </div>
  );
}

export function writingRows(t: SheetT, bind: BindSetting, themeApi: ThemeApi) {
  const { copyFormat, setCopyFormat, pasteFormat, setPasteFormat, openReadOnly, setOpenReadOnly } = themeApi;
  const helpExplain = SETTINGS_HELP + ' mt-0.5';
  const row = SETTINGS_ROW;
  const track = SETTINGS_TRACK;
  return {
    'appearance.openReadOnly': (
      <Switch
        setting="appearance.openReadOnly"
        icon={<PencilSimpleSlash className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.openReadOnlyTitle')}
        hint={<DeviceOnlyTip />}
        description={t('appearance.openReadOnlyDesc')}
        checked={openReadOnly}
        onChange={setOpenReadOnly}
        className="gap-x-5 py-3"
      />
    ),
    'appearance.copyFormat': (
      <div data-setting="appearance.copyFormat" className={row}>
        <div className="min-w-0">
          <RowTitle icon={Copy} hint={<DeviceOnlyTip />}>{t('appearance.copyFormatTitle')}</RowTitle>
          <p className={helpExplain}>{t('appearance.copyFormatDesc')}</p>
        </div>
        <div role="group" aria-label={t('appearance.copyFormatTitle')} className={track}>
          {(['markdown', 'plain'] as const).map((format) => (
            <button
              key={format}
              type="button"
              onClick={() => setCopyFormat(format)}
              aria-pressed={copyFormat === format}
              className={settingsSegClass(copyFormat === format)}
            >
              {format === 'markdown' ? t('appearance.copyFormatMarkdown') : t('appearance.copyFormatPlain')}
            </button>
          ))}
        </div>
      </div>
    ),
    'appearance.pasteFormat': (
      <div data-setting="appearance.pasteFormat" className={row}>
        <div className="min-w-0">
          <RowTitle icon={ClipboardText} hint={<DeviceOnlyTip />}>{t('appearance.pasteFormatTitle')}</RowTitle>
          <p className={helpExplain}>{t('appearance.pasteFormatDesc')}</p>
        </div>
        <div role="group" aria-label={t('appearance.pasteFormatTitle')} className={track}>
          {(['formatted', 'plain'] as const).map((format) => (
            <button
              key={format}
              type="button"
              onClick={() => setPasteFormat(format)}
              aria-pressed={pasteFormat === format}
              className={settingsSegClass(pasteFormat === format)}
            >
              {format === 'formatted' ? t('appearance.pasteFormatFormatted') : t('settings:appearance.copyFormatPlain')}
            </button>
          ))}
        </div>
      </div>
    ),
    'appearance.typedSymbols': (
      <Switch
        setting="appearance.typedSymbols"
        icon={<ArrowRight className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.typedSymbolsTitle')}
        description={t('appearance.typedSymbolsDesc')}
        checked={bind('typedSymbols').value}
        onChange={bind('typedSymbols').onChange}
        className="gap-x-5 py-3"
      />
    ),
    'appearance.linkSuggestions': (
      <Switch
        setting="appearance.linkSuggestions"
        icon={<Intersect className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('notes:connections.related')}
        description={t('appearance.linkSuggestionsDesc')}
        checked={bind('linkSuggestions').value}
        onChange={bind('linkSuggestions').onChange}
        className="gap-x-5 py-3"
      />
    ),
    'appearance.confirmTrash': (
      <Switch
        setting="appearance.confirmTrash"
        icon={<PILLAR_GLYPHS.trash className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.confirmTrashTitle')}
        description={t('appearance.confirmTrashDesc')}
        checked={bind('confirmTrash').value}
        onChange={bind('confirmTrash').onChange}
        className="gap-x-5 py-3"
      />
    ),
    'appearance.trashRetention': (
      <div data-setting="appearance.trashRetention" className="py-3">
        <RowTitle icon={PILLAR_GLYPHS.trash}>{t('notes:trash.autoDelete')}</RowTitle>
        <p className={helpExplain}>{t('overview.trashHint', { trash: t('shell:pillars.trash'), toggle: t('common:actions.delete') })}</p>
      </div>
    ),
    'appearance.confirmArchive': (
      <Switch
        setting="appearance.confirmArchive"
        icon={<BoxArrowDown className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.confirmArchiveTitle')}
        description={t('appearance.confirmArchiveDesc')}
        checked={bind('confirmArchive').value}
        onChange={bind('confirmArchive').onChange}
        className="gap-x-5 py-3"
      />
    ),
  };
}

export function editorBehaviorRows({ t, bind, isPro, onOpenPlugins, themeApi }: {
  t: SheetT;
  bind: BindSetting;
  isPro: boolean;
  onOpenPlugins?: () => void;
  themeApi: ThemeApi;
}) {
  const rows = writingRows(t, bind, themeApi);
  return (
    <>
      <div className="py-3">
        <SectionEyebrow icon={LinkSimple}>{t('overview.links')}</SectionEyebrow>
        <LinkPreferences links={bind('showLinks')} />
        <WebsiteIcons />
        <LinkPreview links={bind('showLinks')} />
      </div>
      {rows['appearance.openReadOnly']}
      {rows['appearance.copyFormat']}
      {rows['appearance.pasteFormat']}
      {rows['appearance.typedSymbols']}
      <div>
        {rows['appearance.linkSuggestions']}
        {pluginsShown() && <SmartConnectionsLink isPro={isPro} onOpen={onOpenPlugins} />}
      </div>
      {rows['appearance.confirmTrash']}
      {rows['appearance.confirmArchive']}
      {rows['appearance.trashRetention']}
      {canReadPosition() && (
        <div className="pt-4">
          <SectionEyebrow icon={MapPin}>{t('appearance.autoLocationTitle')}<DeviceOnlyTip phone /></SectionEyebrow>
          <p className={SETTINGS_HELP}>{t('appearance.autoLocationDesc')}</p>
          <div className="divide-y divide-divider">
            <AutoLocationSwitch
              type="note"
              setting="appearance.autoLocationNotes"
              icon={<PILLAR_GLYPHS.notes className="text-accent" />}
              label={t('appearance.autoLocationNotes')}
            />
            <AutoLocationSwitch
              type="journal"
              setting="appearance.autoLocationJournal"
              icon={<PILLAR_GLYPHS.journals className="text-accent" />}
              label={t('appearance.autoLocationJournal')}
            />
          </div>
        </div>
      )}
    </>
  );
}
