/**
 * The restore path of the window (Settings > Backup > Restore): a sealed
 * backup (.pnbackupz, .pnbackup), a backup from another vault and its
 * recovery phrase, a settings file, and the settings reset.
 *
 * The window holds no key. `decryptFullBackup` and `onImportEncrypted` are
 * props and decrypt in the parent (`notesView/useExports.ts`). What passes
 * through here is the picked file and, for one call, the phrase typed into
 * `ForeignPhrasePhase`: the `onUnlock` closure in `restoreTabBody` hands it
 * to one of the two props and keeps it nowhere.
 *
 * `useRestoreFlow` is hooks 19 to 23 of `ImportModal`, in their old order.
 * `restoreTabBody` and `settingsResetConfirm` are render functions: plain
 * functions that return JSX, called by the shell at the place the JSX stood.
 * A render function must never call a hook and must never be used as
 * `<X />`: React would then see a new component and mount its subtree again.
 */
import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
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

  async function handleImportEncryptedFile(file: File) {
    // A .pnbackupz is the full-backup zip sealed under
    // the phrase key: decrypt, then run the NORMAL zip
    // restore flow, preview and blob restore included.
    // A wrong-key failure opens the inline foreign-phrase
    // prompt so backups from another device or local-only
    // vault can be unlocked without switching accounts.
    if (file.name.toLowerCase().endsWith('.pnbackupz')) {
      const imp = IMPORTERS.find((i) => i.restore);
      if (!imp) return;
      setPhase({ kind: 'parsing', importer: imp, status: t('status.decryptingBackup') });
      try {
        const zipFile = await decryptFullBackup(file);
        await runParseFlow(imp, zipFile);
      } catch (err) {
        if (err instanceof BackupWrongKeyError) {
          setPhase({ kind: 'foreignPhrase', importer: imp, file, format: 'pnbackupz' });
          return;
        }
        setPhase({
          kind: 'error',
          importer: imp,
          message: err instanceof Error ? err.message : t('errors.decryptionFailed'),
        });
      }
      return;
    }
    const imp = encryptedBackupImporter();
    setPhase({ kind: 'parsing', importer: imp, status: t('status.decryptingBackup') });
    const releaseLockReload = holdLockReload();
    try {
      const counts = await onImportEncrypted(file);
      onImported(counts.imported, undefined, { updated: counts.updated, unchanged: counts.unchanged });
      onClose();
    } catch (err) {
      if (err instanceof BackupWrongKeyError) {
        setPhase({ kind: 'foreignPhrase', importer: imp, file, format: 'pnbackup' });
        return;
      }
      setPhase({
        kind: 'error',
        importer: imp,
        message: err instanceof Error ? err.message : t('errors.decryptionFailed'),
      });
    } finally {
      releaseLockReload();
    }
  }

  useEffect(() => {
    if (!initialRestoreFile || startedInitialRestore.current) return;
    // Wait on the calm RestorePickPhase callout until sync opens the gate,
    // then start automatically without dropping the handed-in file.
    if (restoreGate !== 'open') return;
    startedInitialRestore.current = true;
    const lower = initialRestoreFile.name.toLowerCase();
    if (lower.endsWith('.pnbackup') || lower.endsWith('.pnbackupz')) {
      void handleImportEncryptedFile(initialRestoreFile);
      return;
    }
    const imp = IMPORTERS.find((i) => i.restore);
    if (!imp) return;
    void runParseFlow(imp, initialRestoreFile);
    // Intentionally fires once for the initial file handed in on mount once the restore gate opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRestoreFile, restoreGate]);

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
  t, flow, restore, decryptFullBackup, onImportEncrypted, onImported, onClose, onRestoreSettingsBackup, onResetSettings,
}: {
  t: TFunction<'importExport'>;
  flow: ImportFlow;
  restore: RestoreFlow;
} & Pick<ImportModalProps, 'decryptFullBackup' | 'onImportEncrypted' | 'onImported' | 'onClose' | 'onRestoreSettingsBackup' | 'onResetSettings'>) {
  const { phase, setPhase, restoreGate, quotaCheck, handlePickImporter, runParseFlow, handleBackToPick } = flow;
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
          onUnlock={async (phrase) => {
            if (phase.format === 'pnbackupz') {
              try {
                const zipFile = await decryptFullBackup(phase.file, phrase);
                await runParseFlow(phase.importer, zipFile);
                return null;
              } catch (err) {
                if (err instanceof BackupWrongKeyError) return err.message;
                setPhase({
                  kind: 'error',
                  importer: phase.importer,
                  message: err instanceof Error ? err.message : t('errors.decryptionFailed'),
                });
                return null;
              }
            }
            const releaseLockReload = holdLockReload();
            try {
              const counts = await onImportEncrypted(phase.file, phrase);
              onImported(counts.imported, undefined, { updated: counts.updated, unchanged: counts.unchanged });
              onClose();
              return null;
            } catch (err) {
              if (err instanceof BackupWrongKeyError) return err.message;
              setPhase({
                kind: 'error',
                importer: phase.importer,
                message: err instanceof Error ? err.message : t('errors.decryptionFailed'),
              });
              return null;
            } finally {
              releaseLockReload();
            }
          }}
        />
      )}
      {phase.kind === 'parsing' && (
        <ParsingPhase importerLabel={sourceLabel(phase.importer, t)} status={phase.status} />
      )}
      {phase.kind === 'preview' && (
        <PreviewPhase importerLabel={sourceLabel(phase.importer, t)} file={phase.file} parsed={phase.parsed} quotaCheck={quotaCheck} />
      )}
      {phase.kind === 'settingsPreview' && (
        <SettingsPreviewPhase file={phase.file} parsed={phase.parsed} />
      )}
      {phase.kind === 'applying' && (
        <ParsingPhase importerLabel={sourceLabel(phase.importer, t)} status={t('status.writingNotes')} />
      )}
      {phase.kind === 'error' && (
        <ErrorPhase importerLabel={sourceLabel(phase.importer, t)} message={phase.message} detail={phase.detail} />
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
