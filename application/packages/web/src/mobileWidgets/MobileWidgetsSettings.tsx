import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import { deriveDisplayTitle } from '../notesViewUtils';
import { ROW_TITLE, SETTINGS_GROUP, SETTINGS_HELP, SectionEyebrow, Select, Switch } from '../ui';
import { setWidgetPreferences, useWidgetPreferences } from './index';

export type MobileWidgetsSettingsProps = {
  pinnedNoteCandidates: LocalNote[];
  appLockEnabled: boolean;
  sharedSpaceOnly: boolean;
};

export function MobileWidgetsSettings({ pinnedNoteCandidates, appLockEnabled, sharedSpaceOnly }: MobileWidgetsSettingsProps) {
  const { t } = useTranslation('shell', { keyPrefix: 'mobileWidgets' });
  const { contentEnabled, pinnedNoteId } = useWidgetPreferences();
  const selected = pinnedNoteCandidates.find(n => n.id === pinnedNoteId);
  return (
    <section data-setting="system.mobileWidgets" className="space-y-2">
      <SectionEyebrow>{t('settingsTitle')}</SectionEyebrow>
      <p className={SETTINGS_HELP}>{t('settingsDesc')}</p>
      <div className={`${SETTINGS_GROUP} bg-surface-2`}>
        <div className="space-y-2 px-3.5 py-3">
          <Switch label={t('contentToggle')} labelClassName={ROW_TITLE} description={t('contentWarning')}
            checked={contentEnabled} onChange={on => setWidgetPreferences(on, pinnedNoteId)} />
          {appLockEnabled && <p className={SETTINGS_HELP}>{t('appLockActiveHint')}</p>}
        </div>
        {contentEnabled && !sharedSpaceOnly && (
          <label className="block space-y-2 px-3.5 py-3">
            <span className={ROW_TITLE}>{t('pinnedNoteLabel')}</span>
            {pinnedNoteCandidates.length ? (
              <Select className="w-full" value={selected?.id ?? ''} aria-label={t('pinnedNotePick')}
                onChange={event => setWidgetPreferences(true, event.target.value || null)}>
                <option value="">{t(selected ? 'pinnedNoteClear' : 'pinnedNoteNone')}</option>
                {pinnedNoteCandidates.map(note => <option key={note.id} value={note.id}>{deriveDisplayTitle(note)}</option>)}
              </Select>
            ) : <p className={SETTINGS_HELP}>{t('pinnedNoteEmpty')}</p>}
          </label>
        )}
      </div>
    </section>
  );
}
