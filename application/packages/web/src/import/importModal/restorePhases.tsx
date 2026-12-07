import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { IMPORTERS } from '../registry';
import type { ImporterEntry } from '../types';
import { ArrowCounterClockwise, FileZip, Gear } from '../../icons';
import type { ParsedSettingsBackup } from '../../settingsBackup';
import { RESTORE_WAIT_LINE, type RestoreGate } from '../../pullState';
import { formatBytes } from '../../formatBytes';
import { SETTINGS_HELP } from '../../settingsUI';
import { Callout } from '../../ui';
import { formatInstant } from '../../intlFormat';
import { HelpChip } from '../../HelpChip';
import { pickerAccept } from './pickerAccept';
import { ActionRow, PN_ICON } from './cards';

/** Restore tab pick phase - PrivacyNotes backup restore, 1-col with full descriptions. */
export function RestorePickPhase({ gate, onPickRestore, onImportEncrypted, onImportSettings, onResetSettings }: {
  gate: RestoreGate;
  onPickRestore: (imp: ImporterEntry) => void;
  onImportEncrypted: (file: File) => void;
  onImportSettings?: (file: File) => void;
  onResetSettings?: () => void;
}) {
  const { t } = useTranslation('importExport');
  const encFileRef = useRef<HTMLInputElement | null>(null);
  const settingsFileRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="space-y-3">
      <p className={SETTINGS_HELP}>
        {t('restorePick.intro')}
      </p>

      {gate !== 'open' && <Callout>{t(RESTORE_WAIT_LINE[gate])}</Callout>}

      <div className="space-y-1.5">
        <ActionRow
          setting="restore.fullBackup"
          title={t('restorePick.fullBackupTitle')}
          description={t('restorePick.fullBackupDesc')}
          glyph={<FileZip size={20} aria-hidden="true" />}
          disabled={gate !== 'open'}
          onClick={() => {
            const imp = IMPORTERS.find((i) => i.restore);
            if (imp) onPickRestore(imp);
          }}
        />
        <ActionRow
          setting="restore.encryptedBackup"
          title={t('restorePick.encryptedBackupTitle')}
          description={t('restorePick.encryptedBackupDesc')}
          locked
          src={PN_ICON}
          disabled={gate !== 'open'}
          onClick={() => encFileRef.current?.click()}
        />
        {onImportSettings && (
          <ActionRow
            setting="restore.settingsBackup"
            title={t('restorePick.settingsBackupTitle')}
            description={t('restorePick.settingsBackupDesc')}
            glyph={<Gear size={20} aria-hidden="true" />}
            disabled={gate !== 'open'}
            onClick={() => settingsFileRef.current?.click()}
          />
        )}
        {onResetSettings && (
          <ActionRow
            setting="restore.resetSettings"
            title={t('restorePick.resetSettingsTitle')}
            description={t('restorePick.resetSettingsDesc')}
            glyph={<ArrowCounterClockwise size={20} aria-hidden="true" />}
            onClick={onResetSettings}
          />
        )}
      </div>

      <input
        ref={encFileRef}
        type="file"
        className="hidden"
        accept={pickerAccept('.pnbackup,.pnbackupz')}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (encFileRef.current) encFileRef.current.value = '';
          if (file) onImportEncrypted(file);
        }}
      />
      {onImportSettings && (
        <input
          ref={settingsFileRef}
          type="file"
          className="hidden"
          accept={pickerAccept('.json')}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (settingsFileRef.current) settingsFileRef.current.value = '';
            if (file) onImportSettings(file);
          }}
        />
      )}

      <HelpChip surface="restore" />
    </div>
  );
}

export function SettingsPreviewPhase({
  file,
  parsed,
}: {
  file: { name: string; size: number };
  parsed: ParsedSettingsBackup;
}) {
  const { t } = useTranslation('importExport');
  const savedWhen = parsed.exportedAt
    ? formatInstant(parsed.exportedAt, 'dateTime')
    : null;
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-divider bg-surface-2 px-3.5 py-3">
        <div className="text-body font-medium">{t('settingsBackup.previewTitle')}</div>
        <div className="text-small text-pn-muted mt-0.5 break-all">
          {file.name} · {formatBytes(file.size)}
          {savedWhen ? ` · ${t('settingsBackup.exportedAt', { when: savedWhen })}` : ''}
        </div>
      </div>

      <div className="rounded-lg border border-divider bg-surface-2 px-3.5 py-3">
        <div className="text-small font-medium text-pn-soft mb-2">{t('settingsBackup.includes')}</div>
        <ul className="space-y-1 text-small text-pn list-disc ps-5">
          {parsed.groups.map((group) => (
            <li key={group}>{t(`settingsBackup.groups.${group}`)}</li>
          ))}
        </ul>
      </div>

      <Callout tone="warning">
        {t('settingsBackup.overwriteWarning')}
      </Callout>
    </div>
  );
}
