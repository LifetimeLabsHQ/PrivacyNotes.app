/**
 * The restore path (Settings > Backup > Restore). No key lives here: the phrase
 * typed into `ForeignPhrasePhase` goes through `onUnlock` to a prop that
 * decrypts in the parent, and is kept nowhere. `restoreTabBody` and
 * `settingsResetConfirm` are render functions: no hooks, never `<X />` (remounts).
 */
import { useEffect, useState } from 'react';
import { isChunkedZipBackup, ZIP_BACKUP_HEADER_BYTES } from '@notes/shared';
import { readBlobRange } from '../../attachment/readBlob';
import { openBackupPreview, releaseBackupFile } from '../../export/encryptedBackup';
import { ensureImportLogLoaded } from '../../i18n';
import type { TFunction } from 'i18next';
import { parsePrivacyNotesBackup } from '../privacynotes';
import { IMPORTERS, sourceLabel } from '../registry';
import type { ImporterEntry } from '../types';
import { BackupWrongKeyError } from '../../export';
import { ArrowCounterClockwise, Check } from '../../icons';
import type { SettingsResetScope } from '../../settingsBackup';
import { ConfirmModal } from '../../ConfirmModal';
import { RESTORE_WAIT_LINE, restoreGateNow } from '../../pullState';
import { SETTINGS_TRACK, settingsSegClass } from '../../settingsUI';
import { Button, Callout } from '../../ui';
import { holdLockReload } from '../../lockReload';
import type { ImportModalProps } from './types';
import type { ImportFlow } from './useImportFlow';
import { ForeignPhrasePhase } from './ForeignPhrasePhase';
import { RestorePickPhase, SettingsPreviewPhase } from './restorePhases';
import { ParsingPhase, ErrorPhase } from './progressPhases';
import { PreviewPhase } from './PreviewPhase';
import type { RestoreEffects } from './restoreEffects';

export function useRestoreFlow({
  t, flow, initialRestoreFile, decryptFullBackup, onImportEncrypted, onImported, onClose,
  onExportSettingsBackup, onRestoreSettingsBackup, onResetSettings,
}: {
  t: TFunction<'importExport'>;
  flow: ImportFlow;
} & Pick<ImportModalProps, 'initialRestoreFile' | 'decryptFullBackup' | 'onImportEncrypted' | 'onImported' | 'onClose' | 'onExportSettingsBackup' | 'onRestoreSettingsBackup' | 'onResetSettings'>) {
  const { phase, setPhase, restoreGate, runParseFlow, startedInitialRestore } = flow;
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resetScope, setResetScope] = useState<SettingsResetScope>('device');
  const [resetBackupSaved, setResetBackupSaved] = useState(false);
  const [savingResetBackup, setSavingResetBackup] = useState(false);

  function openResetConfirm() {
    setResetScope('device');
    setResetBackupSaved(false);
    setShowResetConfirm(true);
  }

  async function handleSaveBackupBeforeReset() {
    if (!onExportSettingsBackup || savingResetBackup) return;
    setSavingResetBackup(true);
    try {
      const saved = await onExportSettingsBackup();
      if (saved !== false) setResetBackupSaved(true);
    } finally {
      setSavingResetBackup(false);
    }
  }

  async function handleConfirmSettingsReset() {
    if (!onResetSettings) return;
    const scope: SettingsResetScope = restoreGate === 'open' ? resetScope : 'device';
    try {
      await onResetSettings(scope);
      onClose();
    } catch (err) {
      setPhase({
        kind: 'error',
        importer: settingsBackupImporter(),
        message: err instanceof Error ? err.message : t('settingsReset.failed'),
      });
    }
  }

  async function handleImportEncryptedFile(file: File, phrase?: string): Promise<string | null> {
    let full = file.name.toLowerCase().endsWith('.pnbackupz');
    const backup = IMPORTERS.find((i) => i.restore);
    if (!backup) return null;
    // Only a backup opened by this vault's own key ring can resume feeds.
    const zipImporter: ImporterEntry = phrase === undefined ? { ...backup, parse: parsePrivacyNotesBackup } : backup;
    const imp = full ? zipImporter : encryptedBackupImporter();
    if (phrase === undefined) setPhase({ kind: 'parsing', importer: imp, status: t('status.decryptingBackup') });
    const session = flow.startSession();
    const open = async () => {
      await ensureImportLogLoaded();
      const opened = await openBackupPreview(file, session.signal, decryptFullBackup, phrase);
      if (session.signal.aborted || !session.current()) {
        releaseBackupFile(opened);
        throw new DOMException('', 'AbortError');
      }
      flow.selectedFileRef.current = opened;
      return opened;
    };
    if (!session.current()) return null;
    try {
      // A mislabeled stream must bypass the whole-file text reader. Legacy
      // text and ZIP backups share a seal, so still check the opened bytes.
      full ||= isChunkedZipBackup(await readBlobRange(file, 0, ZIP_BACKUP_HEADER_BYTES, session.signal));
      if (!session.current()) return null;
      if (full) {
        const opened = await open();
        if (await opened.slice(0, 1).text() !== '{') {
          await runParseFlow(zipImporter, opened, session);
          return null;
        }
      }
      const releaseLockReload = holdLockReload();
      try {
        if (!session.current()) return null;
        const counts = await onImportEncrypted(file, phrase, session);
        if (!session.current() || !flow.mounted.current) return null;
        onImported(counts.imported, undefined, { updated: counts.updated, unchanged: counts.unchanged });
        if (session.current()) onClose();
      } catch (err) {
        if (!session.current()) return null;
        if (full || !(err instanceof BackupWrongKeyError)) throw err;
        const opened = await open();
        if (await opened.slice(0, 2).text() !== 'PK') throw err;
        await runParseFlow(zipImporter, opened, session);
      } finally {
        releaseLockReload();
      }
    } catch (err) {
      if (session.signal.aborted || !session.current()) return null;
      if (err instanceof BackupWrongKeyError) {
        if (phrase !== undefined) return err.message;
        setPhase({ kind: 'foreignPhrase', importer: imp, file, format: full ? 'pnbackupz' : 'pnbackup' });
      } else {
        setPhase({
          kind: 'error',
          importer: imp,
          message: err instanceof Error ? err.message : t('errors.decryptionFailed'),
        });
      }
    }
    return null;
  }

  const handoff = phase.kind === 'pick' && restoreGate === 'open' ? initialRestoreFile : undefined;
  useEffect(() => {
    if (!handoff || startedInitialRestore.current) return;
    startedInitialRestore.current = true;
    const lower = handoff.name.toLowerCase();
    if (lower.endsWith('.pnbackup') || lower.endsWith('.pnbackupz')) {
      void handleImportEncryptedFile(handoff);
      return;
    }
    const imp = IMPORTERS.find((i) => i.restore);
    if (!imp) return;
    void runParseFlow(imp, handoff);
    // Intentionally fires once for the initial file handed in on mount once the restore gate opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handoff]);

  /** The .pnbackup restore runs in the parent (`onImportEncrypted`); this
   *  stands in for an importer on its progress and error screens, which
   *  name it as our backup. */
  function settingsBackupImporter(): ImporterEntry {
    return {
      id: 'privacynotes', label: t('settingsBackup.label'), description: '', accept: '.json', enabled: true, sourceTag: '',
      parse: async () => { throw new Error(); },
      group: null, icon: null, labelKey: 'settingsBackup.label', descKey: null, fileTypes: '', guide: null, restore: true,
    };
  }

  async function handleImportSettingsFile(file: File) {
    const imp = settingsBackupImporter();
    setPhase({ kind: 'parsing', importer: imp, status: t('status.readingFile') });
    try {
      const { parseSettingsBackupFile } = await import('../../settingsBackup');
      const parsed = await parseSettingsBackupFile(file);
      setPhase({ kind: 'settingsPreview', parsed, file: { name: file.name, size: file.size } });
    } catch (err) {
      setPhase({
        kind: 'error',
        importer: imp,
        message: err instanceof Error ? err.message : t('settingsBackup.invalidJson'),
      });
    }
  }

  async function handleConfirmSettingsRestore() {
    if (phase.kind !== 'settingsPreview' || !onRestoreSettingsBackup) return;
    const imp = settingsBackupImporter();
    const gate = restoreGateNow();
    if (gate !== 'open') {
      setPhase({ kind: 'error', importer: imp, message: t(RESTORE_WAIT_LINE[gate]) });
      return;
    }
    setPhase({ kind: 'parsing', importer: imp, status: t('settingsBackup.restoring') });
    try {
      await onRestoreSettingsBackup(phase.parsed);
      onClose();
    } catch (err) {
      setPhase({
        kind: 'error',
        importer: imp,
        message: err instanceof Error ? err.message : t('settingsBackup.invalidJson'),
      });
    }
  }

  function encryptedBackupImporter(): ImporterEntry {
    return {
      id: 'privacynotes', label: t('encryptedBackupLabel'), description: '', accept: '.pnbackup', enabled: true, sourceTag: '',
      parse: async () => { throw new Error(); },
      group: null, icon: null, labelKey: 'sourceLabel.privacynotes', descKey: null, fileTypes: '', guide: null, restore: true,
    };
  }

  return {
    showResetConfirm, setShowResetConfirm, resetScope, setResetScope, resetBackupSaved, savingResetBackup,
    openResetConfirm, handleSaveBackupBeforeReset, handleConfirmSettingsReset,
    handleImportEncryptedFile, handleImportSettingsFile, handleConfirmSettingsRestore,
  };
}

/** What `useRestoreFlow` returns; the shell hands it on whole. */
export type RestoreFlow = ReturnType<typeof useRestoreFlow>;

/** Render function, no hooks: the body of the Restore tab, one screen per phase. */
export function restoreTabBody({
  t, flow, restore, effects, onRestoreSettingsBackup, onResetSettings,
}: {
  t: TFunction<'importExport'>;
  flow: ImportFlow;
  restore: RestoreFlow;
  effects?: RestoreEffects;
} & Pick<ImportModalProps, 'onRestoreSettingsBackup' | 'onResetSettings'>) {
  const { phase, restoreGate, quotaCheck, handlePickImporter, handleBackToPick } = flow;
  const { openResetConfirm, handleImportEncryptedFile, handleImportSettingsFile } = restore;
  return (
    <>
      {phase.kind === 'pick' && (
        <RestorePickPhase
          gate={restoreGate}
          onPickRestore={handlePickImporter}
          onImportEncrypted={(file) => void handleImportEncryptedFile(file)}
          onImportSettings={onRestoreSettingsBackup ? (file) => void handleImportSettingsFile(file) : undefined}
          onResetSettings={onResetSettings ? openResetConfirm : undefined}
        />
      )}
      {phase.kind === 'foreignPhrase' && (
        <ForeignPhrasePhase
          onBack={handleBackToPick}
          onUnlock={(phrase) => handleImportEncryptedFile(phase.file, phrase)}
        />
      )}
      {phase.kind === 'parsing' && (
        <ParsingPhase importerLabel={sourceLabel(phase.importer, t)} status={phase.status} />
      )}
      {phase.kind === 'preview' && (
        <PreviewPhase
          effects={effects}
          oversizeCount={flow.oversizeCount}
          splitOversize={flow.splitOversize}
          onSplitOversizeChange={flow.setSplitOversize}
          importerLabel={sourceLabel(phase.importer, t)}
          file={phase.file}
          parsed={phase.parsed}
          quotaCheck={quotaCheck}
          onRecoveryChange={phase.importer.restore && phase.parsed.source === 'privacynotes' ? flow.setRecovery : undefined}
        />
      )}
      {phase.kind === 'settingsPreview' && (
        <SettingsPreviewPhase file={phase.file} parsed={phase.parsed} />
      )}
      {phase.kind === 'applying' && (
        <ParsingPhase importerLabel={sourceLabel(phase.importer, t)} status={t('status.writingNotes')} />
      )}
      {phase.kind === 'error' && (
        <ErrorPhase importerLabel={sourceLabel(phase.importer, t)} message={phase.message} detail={phase.detail} warning={phase.warning} />
      )}
    </>
  );
}

/** Render function, no hooks: the "Reset all settings" confirm, with its scope choice. */
export function settingsResetConfirm({
  t, flow, restore, onResetSettings, onExportSettingsBackup,
}: {
  t: TFunction<'importExport'>;
  flow: ImportFlow;
  restore: RestoreFlow;
} & Pick<ImportModalProps, 'onResetSettings' | 'onExportSettingsBackup'>) {
  const { restoreGate } = flow;
  const {
    showResetConfirm, setShowResetConfirm, resetScope, setResetScope, resetBackupSaved, savingResetBackup,
    handleSaveBackupBeforeReset, handleConfirmSettingsReset,
  } = restore;
  return showResetConfirm && onResetSettings && (
    <ConfirmModal
      title={t('settingsReset.title')}
      titleIcon={ArrowCounterClockwise}
      confirmIcon={ArrowCounterClockwise}
      confirmLabel={t('settingsReset.confirmButton')}
      variant="warning"
      layer="z-[60]"
      onConfirm={() => { void handleConfirmSettingsReset(); }}
      onClose={() => setShowResetConfirm(false)}
    >
      <div className="space-y-3">
        <div
          role="radiogroup"
          aria-label={t('settingsReset.scopeLabel')}
          className={SETTINGS_TRACK}
        >
          <button
            type="button"
            role="radio"
            aria-checked={resetScope === 'device'}
            onClick={() => setResetScope('device')}
            className={settingsSegClass(resetScope === 'device', true)}
          >
            {t('settings:appearance.deviceOnly')}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={resetScope === 'all'}
            disabled={restoreGate !== 'open'}
            onClick={() => setResetScope('all')}
            className={`${settingsSegClass(resetScope === 'all', true)}${restoreGate !== 'open' ? ' opacity-40 cursor-not-allowed' : ''}`}
          >
            {t('settingsReset.scopeAll')}
          </button>
        </div>

        <p className="text-small text-pn-muted leading-relaxed">
          {resetScope === 'all' ? t('settingsReset.scopeAllDesc') : t('settingsReset.scopeDeviceDesc')}
        </p>

        {restoreGate !== 'open' && (
          <Callout tone="info">{t('settingsReset.syncRequired')}</Callout>
        )}

        <Callout tone="info">{t('settingsReset.reassurance')}</Callout>

        {onExportSettingsBackup && (
          <div>
            <Button
              action="save"
              variant="secondary"
              className="w-full justify-center"
              disabled={savingResetBackup}
              onClick={() => { void handleSaveBackupBeforeReset(); }}
            >
              {t('settingsReset.saveBackupFirst')}
            </Button>
            {resetBackupSaved && (
              <p className="mt-1.5 flex items-center justify-center gap-1.5 text-small text-success">
                <Check aria-hidden="true" className="shrink-0" />
                <span>{t('settingsBackup.exportedToast')}</span>
              </p>
            )}
          </div>
        )}
      </div>
    </ConfirmModal>
  );
}
