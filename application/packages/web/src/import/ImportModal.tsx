import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { IMPORTERS, sourceLabel } from './registry';
import { useAuth } from '../auth';
import { Archive, ArrowCounterClockwise, ClockCounterClockwise, Heartbeat, FileArrowDown, FileArrowUp } from '../icons';
import { SettingsTabStrip, settingsTabClass } from '../settingsUI';
import { Button, Modal, ModalFooter } from '../ui';
import { WellnessExportTab } from '../stats/WellnessExport';
import { usePaneTab } from '../settingsPaneTab';
import { AutomaticCallout, AutomaticPane } from '../autoBackup/AutomaticPane';
import type { ImportTab, ImportModalProps } from './importModal/types';
import { pickerAccept } from './importModal/pickerAccept';
import { useImportFlow } from './importModal/useImportFlow';
import { useHoldActiveImport } from './importModal/activeImports';
import { useRestoreFlow, restoreTabBody, settingsResetConfirm } from './importModal/restoreFlow';
import { ActionRow } from './importModal/cards';
import { ImportPickPhase } from './importModal/ImportPickPhase';
import { DonePhase, DonePhaseFooter, ParsingPhase, ErrorPhase, PreviewPhaseFooter } from './importModal/progressPhases';
import { computeTypeCounts, formatTypeCountsShort } from './importModal/typeCounts';
import { PreviewPhase, DestinationRow } from './importModal/PreviewPhase';
import { RestoreReview } from './importModal/restoreEffects';
import { ExportPanel } from './importModal/ExportPanel';
import { ManualBackupPanel } from './importModal/ManualBackupPanel';

export type { ImportTab };
export { computeTypeCounts, formatTypeCountsShort };

const TRANSFER_TABS: readonly ImportTab[] = ['import', 'export', 'wellness'];
const BACKUP_TABS: readonly ImportTab[] = ['manual', 'automatic', 'restore'];

/**
 * Import / Export modal, tabbed shell. Import writes to Dexie, then the parent
 * syncs (no server writes here). Export: the portable whole-set, bookmarks-only
 * and vault-only writers; the full backups are the Backup page's Manual tab.
 * Callbacks come from the parent so the telemetry wrapper stays in one place.
 */
export function ImportModal({
  onClose, onImported, onOpenImportResult, section = 'transfer', initialTab, initialRestoreFile, initialImport,
  notes, isNoteLocked, gateExport,
  onExportAllMdZip, onExportAllHtmlZip, onExportAllDocxZip, onExportAllJson, onExportEncrypted,
  onExportVault, onExportVaultZip, onExportVaultCxf, onCxpExport, onExportBookmarks, onExportContacts,
  onExportCalendar, onExportDrawings, onExportNotesMdZip,
  onImportEncrypted, onExportEncryptedZip, onExportSettingsBackup, onRestoreSettingsBackup, onResetSettings,
  decryptFullBackup, onBlobsRestored, onImportFolders, onImportSettings, onImportTagColors,
  importTarget, onCreateImportFolder, onUndoImportFolders, embedded = false, wellness, calendarFeeds, onOpenHealthSync,
}: ImportModalProps) {
  const { t } = useTranslation('importExport');
  const { auth, supabase } = useAuth();
  const isPro = auth.status === 'authenticated' ? auth.isPro : false;

  const backup = section === 'backup';
  const tabs = backup ? BACKUP_TABS : TRANSFER_TABS;
  const [tab, setTab] = usePaneTab<ImportTab>(
    backup ? 'backup' : 'importExport',
    initialTab && tabs.includes(initialTab) ? initialTab : tabs[0] ?? 'import',
  );
  // The import run, then the restore path: hooks 4 to 18 and 19 to 23, in the old order.
  const flow = useImportFlow({
    t, auth, supabase, isPro, importTarget, onCreateImportFolder, onImportFolders, onUndoImportFolders,
    onImportSettings, onImportTagColors, onBlobsRestored, onImported, onOpenImportResult, onClose,
  });
  const restore = useRestoreFlow({
    t, flow, initialRestoreFile, decryptFullBackup, onImportEncrypted, onImported, onClose,
    onExportSettingsBackup, onRestoreSettingsBackup, onResetSettings,
  });
  const {
    phase, effects, fileInputRef, activeImporter, autoTag, setAutoTag, destination, setDestination,
    folderTags, setFolderTags, browserTags, setBrowserTags, splitOversize, setSplitOversize, oversizeCount,
    importPhotos, setImportPhotos, photoEstimate, quotaCheck,
    bookmarkArchiveBlocked, bookmarkArchiveAcknowledged, setBookmarkArchiveAcknowledged,
    handlePickImporter, handleFileSelected, runParseFlow, handleConfirm, handleBackToPick,
  } = flow;
  const { handleConfirmSettingsRestore } = restore;
  // Hooks 24 to 26: a run past the picker holds back a Credential Exchange
  // import another app hands over, and a file handed in (`initialImport`) runs
  // once, straight to the preview like a picked file.
  useHoldActiveImport(phase.kind !== 'pick');
  const startedInitialImport = useRef<typeof initialImport>(undefined);
  useEffect(() => {
    if (!initialImport || startedInitialImport.current === initialImport) return;
    const importer = IMPORTERS.find((i) => i.id === initialImport.importerId && i.enabled);
    if (!importer) return;
    startedInitialImport.current = initialImport;
    setTab('import');
    // A calendar opened from disk carries no provider choice.
    const source = importer.id === 'google-calendar'
      ? { ...importer, label: t('settings:appearance.defaultAppsFormats.ics'), labelKey: null }
      : importer;
    void runParseFlow(source, initialImport.file);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one run per handed-in file
  }, [initialImport]);

  return (
    <Modal
      embedded={embedded}
      embeddedClassName="flex-1 min-h-0 flex flex-col text-pn"
      onClose={onClose}
      title={tab === 'import' ? t('shell.importTitle') : tab === 'export' || tab === 'wellness' ? t('shell.exportTitle') : tab === 'restore' ? t('shell.restoreTitle') : t('shell.backupTitle')}
      header="bar"
      // The width of a one-page Settings window, which the source tiles were
      // laid out for: at max-w-lg they squeezed into a narrow column.
      className="max-w-2xl max-h-[85vh] flex flex-col"
    >
        <SettingsTabStrip
          role="tablist"
          aria-label={backup ? t('shell.backupTablistLabel') : t('shell.tablistLabel')}
          className="shrink-0 px-4 sm:px-6"
        >
          {([
            { id: 'import' as const, setting: 'import.import', label: t('shell.tabImport'), icon: <FileArrowDown aria-hidden="true" /> },
            { id: 'export' as const, setting: 'import.export', label: t('shell.tabExport'), icon: <FileArrowUp aria-hidden="true" /> },
            { id: 'manual' as const, setting: 'backup.manual', label: t('shell.tabManual'), icon: <Archive aria-hidden="true" /> },
            { id: 'automatic' as const, setting: 'import.automatic', label: t('shell.tabAutomatic'), icon: <ClockCounterClockwise aria-hidden="true" /> },
            { id: 'restore' as const, setting: 'import.restore', label: t('shell.tabRestore'), icon: <ArrowCounterClockwise aria-hidden="true" /> },
            // Shown when the pane has the tracker data to export.
            ...(wellness ? [{ id: 'wellness' as const, setting: 'import.wellness', label: t('notes:settings.trackersLabel'), icon: <Heartbeat aria-hidden="true" /> }] : []),
          ]).filter((tb) => tabs.includes(tb.id)).map((tb) => (
            <button
              key={tb.id}
              data-setting={tb.setting}
              role="tab"
              aria-selected={tab === tb.id}
              onClick={() => setTab(tb.id)}
              className={settingsTabClass(tab === tb.id)}
            >
              {tb.icon}
              <span>{tb.label}</span>
            </button>
          ))}
        </SettingsTabStrip>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {tab === 'import' ? (
            <>
              {phase.kind === 'pick' && (
                  <ImportPickPhase
                    onPick={handlePickImporter}
                    onPickFile={(imp, file) => void runParseFlow(imp, file)}
                    calendarFeeds={calendarFeeds}
                    onOpenHealthSync={onOpenHealthSync ? () => {
                      if (!embedded) onClose();
                      onOpenHealthSync();
                    } : undefined}
                    onCalendarFeed={(file) => {
                      const calendar = IMPORTERS.find((i) => i.id === 'google-calendar');
                      // The Google Calendar importer reads any .ics; the
                      // preview names the source as the person chose it.
                      if (calendar) void runParseFlow({ ...calendar, label: t('webcal.title') }, file);
                    }}
                  />
              )}

              {phase.kind === 'parsing' && (
                <ParsingPhase
                  importerLabel={sourceLabel(phase.importer, t)}
                  status={phase.status}
                />
              )}

              {phase.kind === 'preview' && (
                <PreviewPhase
                  importerLabel={sourceLabel(phase.importer, t)}
                  file={phase.file}
                  parsed={phase.parsed}
                  alreadyImported={phase.alreadyImported}
                  newNotes={phase.newNotes}
                  effects={effects}
                  quotaCheck={quotaCheck}
                  onRecoveryChange={phase.importer.restore && phase.parsed.source === 'privacynotes' ? flow.setRecovery : undefined}
                  sourceTag={phase.importer.sourceTag || undefined}
                  autoTag={autoTag}
                  onAutoTagChange={setAutoTag}
                  folderTags={folderTags}
                  browserTags={browserTags}
                  onBrowserTagsChange={setBrowserTags}
                  onFolderTagsChange={setFolderTags}
                  photoEstimate={photoEstimate}
                  importPhotos={importPhotos}
                  onImportPhotosChange={setImportPhotos}
                  oversizeCount={oversizeCount}
                  splitOversize={splitOversize}
                  onSplitOversizeChange={setSplitOversize}
                  bookmarkArchiveAcknowledged={bookmarkArchiveAcknowledged}
                  onBookmarkArchiveAcknowledged={setBookmarkArchiveAcknowledged}
                  destinationRow={importTarget && !phase.importer.restore && (
                    <DestinationRow
                      target={importTarget}
                      newFolderName={sourceLabel(phase.importer, t)}
                      value={destination}
                      onChange={setDestination}
                    />
                  )}
                />
              )}

              {phase.kind === 'applying' && (
                <ParsingPhase
                  importerLabel={sourceLabel(phase.importer, t)}
                  status={phase.status ?? t('status.writingNotes')}
                />
              )}

              {phase.kind === 'done' && <DonePhase phase={phase} />}

              {phase.kind === 'error' && (
                <ErrorPhase
                  importerLabel={sourceLabel(phase.importer, t)}
                  message={phase.message}
                  detail={phase.detail}
                  warning={phase.warning}
                />
              )}
            </>
          ) : tab === 'restore' ? (
            restoreTabBody({
              t, flow, restore, effects, onRestoreSettingsBackup, onResetSettings,
            })
          ) : tab === 'automatic' ? (
            <AutomaticPane />
          ) : tab === 'manual' ? (
            <ManualBackupPanel
              notes={notes}
              onExportAllMdZip={onExportAllMdZip}
              onExportEncrypted={onExportEncrypted}
              onExportEncryptedZip={onExportEncryptedZip}
              onExportSettingsBackup={onExportSettingsBackup}
              automatic={<AutomaticCallout onOpen={() => setTab('automatic')} />}
            />
          ) : tab === 'wellness' && wellness ? (
            <WellnessExportTab notes={notes} {...wellness} gateExport={gateExport} Row={ActionRow} />
          ) : (
            // The window stays open after an export: a daily routine writes
            // more than one backup, and the progress window sits above it.
            <ExportPanel
              notes={notes}
              isNoteLocked={isNoteLocked}
              gateExport={gateExport}
              onExportAllHtmlZip={onExportAllHtmlZip}
              onExportAllDocxZip={onExportAllDocxZip}
              onExportAllJson={onExportAllJson}
              onExportBookmarks={onExportBookmarks}
              onExportContacts={onExportContacts}
              onExportCalendar={onExportCalendar}
              onExportDrawings={onExportDrawings}
              onExportNotesMdZip={onExportNotesMdZip}
              onExportVault={onExportVault}
              onExportVaultZip={onExportVaultZip}
              onExportVaultCxf={onExportVaultCxf}
              onCxpExport={onCxpExport}
            />
          )}
        </div>

        {/* A picking tab needs no footer: the X closes the window, and a lone
            line there reads as stray text. The footer comes back while an
            import runs, for Back and Import. */}
        {!(tab === 'export' || tab === 'manual' || tab === 'automatic' || tab === 'wellness' || phase.kind === 'pick' || phase.kind === 'foreignPhrase' || phase.kind === 'reviewSettings') && (
        <ModalFooter bar>
          {phase.kind === 'preview' ? (
            <PreviewPhaseFooter
              phase={phase}
              quotaExceeds={quotaCheck?.exceeds === true}
              bookmarkArchiveBlocked={bookmarkArchiveBlocked}
              onBack={handleBackToPick}
              onClose={onClose}
              onConfirm={handleConfirm}
            />
          ) : phase.kind === 'done' ? (
            <DonePhaseFooter
              phase={phase}
              currentPubkey={auth.status === 'authenticated' ? auth.pubkey : null}
              onClose={onClose}
              onOpenImportResult={onOpenImportResult}
            />
          ) : phase.kind === 'settingsPreview' ? (
            <>
              <Button action="back" onClick={handleBackToPick} />
              <Button action="restore" variant="primary" onClick={() => void handleConfirmSettingsRestore()}>
                {t('settingsBackup.restoreButton')}
              </Button>
            </>
          ) : phase.kind === 'error' && phase.warning ? (
            <Button action="done" onClick={onClose} />
          ) : phase.kind === 'error' ? (
            <>
              <Button action="back" onClick={handleBackToPick} />
              <Button action="cancel" onClick={onClose} />
            </>
          ) : (
            <div className="text-small text-pn-muted w-full text-center">
              {t('shell.working')}
            </div>
          )}
        </ModalFooter>
        )}

        {/* Hidden file input - shared by all importer cards. */}
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          accept={pickerAccept(activeImporter?.accept ?? '')}
          onChange={handleFileSelected}
        />

        {phase.kind === 'reviewSettings' && <RestoreReview key={phase.revision} review={phase} />}
        {settingsResetConfirm({ t, flow, restore, onResetSettings, onExportSettingsBackup })}
    </Modal>
  );
}
