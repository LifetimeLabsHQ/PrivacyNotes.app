import { useTranslation } from 'react-i18next';
import { PencilSimpleSlash, Intersect, Sparkle, ClipboardText, Copy, LinkSimple, ArrowRight, BoxArrowDown, MapPin, ShieldCheck, PILLAR_GLYPHS } from '../icons';
import { DeviceOnlyTip, ROW_TITLE, RowTitle, SectionEyebrow, SETTINGS_HELP, settingsSegClass } from '../settingsUI';
import { Switch } from '../Switch';
import { pluginsShown, useMeaningState } from '../onDeviceAi';
import { canReadPosition } from '../currentPosition';
import { AutoLocationSwitch } from '../notesView/NoteLocationChip';
import { Button, ProMark } from '../ui';
import { isTouchOnly } from '../touchOnly';
import type { SheetT, ThemeApi, SheetSettings, RowLayout } from './types';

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

/**
 * Settings > Editor > Behavior: opening, copy and paste, link clicks, typed
 * symbols, suggested connections, the confirms and the automatic location.
 * A render function `AppearanceSheet` calls, not a component, so React keeps
 * the rows across a tab switch. It must never call a hook; state is in the sheet.
 */
export function editorBehaviorRows({ t, isPro, onOpenPlugins, layout, themeApi, settings }: {
  t: SheetT;
  isPro: boolean;
  onOpenPlugins?: () => void;
  layout: RowLayout;
  themeApi: ThemeApi;
  settings: SheetSettings;
}) {
  const { row, track, helpExplain } = layout;
  const { copyFormat, setCopyFormat, pasteFormat, setPasteFormat, linkModifier, setLinkModifier, openReadOnly, setOpenReadOnly } = themeApi;
  const {
    typedSymbols, onTypedSymbolsChange, linkSuggestions, onLinkSuggestionsChange, confirmTrash, onConfirmTrashChange,
    confirmArchive, onConfirmArchiveChange, confirmLeakCheck, onConfirmLeakCheckChange,
  } = settings;
  const behaviorRows = (
    <>
      {/* Open notes read-only - a text note opens with no cursor or
          keyboard until Turn off on the note, which lasts until the note
          is left. Nothing is written to the note. Off by default.
          Device-local. (#824) */}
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

      {/* Copied text - what the plain-text part of a copy holds. Markdown
          keeps today's copy; Plain text drops the `- [ ]` and every other
          formatting character for targets that print them as they are.
          Device-local. */}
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

      {/* Pasted text - the other half of the clipboard. Plain text pastes
          from other apps as lines of text, the way Shift+paste does, for
          phones that have no such key. Device-local. */}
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

      {/* Open links with Cmd or Ctrl-click - a plain mouse click places
          the cursor instead of opening the link. Off by default. A tap
          always opens. Device-local. (#633) Hidden on touch-only devices. */}
      {!isTouchOnly() && (
        <Switch
          setting="appearance.linkModifier"
          icon={<LinkSimple className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.linkModifierTitle')}
          hint={<DeviceOnlyTip />}
          description={t('appearance.linkModifierDesc')}
          checked={linkModifier}
          onChange={setLinkModifier}
          className="gap-x-5 py-3"
        />
      )}

      {/* Typed symbols - "->" becomes an arrow, "!=" a not-equal sign, in
          the note body and the title. Off by default. Synced. (#660) */}
      <Switch
        setting="appearance.typedSymbols"
        icon={<ArrowRight className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.typedSymbolsTitle')}
        description={t('appearance.typedSymbolsDesc')}
        checked={typedSymbols}
        onChange={onTypedSymbolsChange}
        className="gap-x-5 py-3"
      />

      {/* Suggested connections and Smart connections under it: one element,
          so the divided list draws no rule between them (ui-patterns 185). */}
      <div>
        {/* Link suggestions in the Connections panel: notes on the same topic
            that no link joins. On by default. Synced. */}
        <Switch
          setting="appearance.linkSuggestions"
          icon={<Intersect className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('notes:connections.related')}
          description={t('appearance.linkSuggestionsDesc')}
          checked={linkSuggestions}
          onChange={onLinkSuggestionsChange}
          className="gap-x-5 py-3"
        />
        {/* Smart connections lives in Settings > Plugins; the Editor keeps a
            link right under the suggestions it adds to (D3). Behind the
            release switch in onDeviceAi.ts. */}
        {pluginsShown() && <SmartConnectionsLink isPro={isPro} onOpen={onOpenPlugins} />}
      </div>

      {/* Ask before moving to trash. The trash confirm's "Don't ask
          again" box turns it off; this row turns it back on. Synced. (#603) */}
      <Switch
        setting="appearance.confirmTrash"
        icon={<PILLAR_GLYPHS.trash className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.confirmTrashTitle')}
        description={t('appearance.confirmTrashDesc')}
        checked={confirmTrash}
        onChange={onConfirmTrashChange}
        className="gap-x-5 py-3"
      />

      {/* Ask before archiving, the twin of the row above: the archive
          confirm's "Don't ask again" box turns it off. Synced. (#713) */}
      <Switch
        setting="appearance.confirmArchive"
        icon={<BoxArrowDown className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.confirmArchiveTitle')}
        description={t('appearance.confirmArchiveDesc')}
        checked={confirmArchive}
        onChange={onConfirmArchiveChange}
        className="gap-x-5 py-3"
      />

      {/* Ask before a leak check: the leak check window's "Don't ask
          again" box turns it off. Synced. (#1158) */}
      <Switch
        setting="appearance.confirmLeakCheck"
        icon={<ShieldCheck className="text-accent" />}
        labelClassName={ROW_TITLE}
        label={t('appearance.confirmLeakCheckTitle')}
        description={t('appearance.confirmLeakCheckDesc')}
        checked={confirmLeakCheck}
        onChange={onConfirmLeakCheckChange}
        className="gap-x-5 py-3"
      />

      {/* Automatically add my location: one switch per type, on this phone
          only, off by default. Phones only: a desktop cannot read a
          position. */}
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
  return behaviorRows;
}
