import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../../db';
import { Archive, FileZip, Gear } from '../../icons';
import { SETTINGS_HELP, SectionEyebrow } from '../../settingsUI';
import { HelpChip } from '../../HelpChip';
import { PN_ICON, splitFileType, ActionRow } from './cards';

/**
 * The Manual tab of Backup: the three full backups, each one file of
 * everything. They keep the Restore rows: their names are long, so a card
 * would cut them. The automatic backups callout sits above them.
 */
export function ManualBackupPanel({
  notes,
  onExportAllMdZip,
  onExportEncrypted,
  onExportEncryptedZip,
  onExportSettingsBackup,
  automatic,
}: {
  notes: LocalNote[];
  onExportAllMdZip: (ns: LocalNote[]) => void;
  onExportEncrypted: (ns: LocalNote[]) => void;
  onExportEncryptedZip: (ns: LocalNote[]) => void;
  onExportSettingsBackup?: () => Promise<boolean | void> | void;
  automatic: ReactNode;
}) {
  const { t } = useTranslation('importExport');
  const fullBackups: { setting: string; title: string; desc: string; locked?: boolean; unlocked?: boolean; glyph?: ReactNode; src?: string; run: () => void }[] = [
    { setting: 'export.encryptedZip', title: t('export.encryptedZipBackupTitle'), desc: t('export.encryptedZipBackupDesc'), locked: true, src: PN_ICON, run: () => onExportEncryptedZip(notes) },
    { setting: 'export.encryptedBackup', title: t('export.encryptedBackupTitle'), desc: t('export.encryptedBackupDesc'), locked: true, src: PN_ICON, run: () => onExportEncrypted(notes) },
    { setting: 'export.zipBackup', title: t('export.zipBackupTitle'), desc: t('export.zipBackupDesc'), unlocked: true, glyph: <FileZip size={20} aria-hidden="true" />, run: () => onExportAllMdZip(notes) },
  ];
  const settingsTitle = splitFileType(t('export.settingsBackupTitle'));
  return (
    <div className="space-y-3">
      <p className={SETTINGS_HELP}>{t('export.manualIntro')}</p>
      {automatic}
      <section className="space-y-1.5">
        <SectionEyebrow icon={Archive} className="pt-1">{t('export.fullBackupHeading')}</SectionEyebrow>
        {fullBackups.map((e) => {
          const { name, type } = splitFileType(e.title);
          return <ActionRow key={e.setting} setting={e.setting} title={name} type={type} description={e.desc} locked={e.locked} unlocked={e.unlocked} glyph={e.glyph} src={e.src} onClick={e.run} />;
        })}
      </section>
      {onExportSettingsBackup && (
        <section className="space-y-1.5">
          <SectionEyebrow icon={Gear} className="pt-1">{t('export.settingsOnlyHeading')}</SectionEyebrow>
          <ActionRow
            setting="export.settingsBackup"
            title={settingsTitle.name}
            type={settingsTitle.type}
            description={t('export.settingsBackupDesc')}
            glyph={<Gear size={20} aria-hidden="true" />}
            onClick={() => void onExportSettingsBackup()}
          />
        </section>
      )}
      <HelpChip surface="export" />
    </div>
  );
}
