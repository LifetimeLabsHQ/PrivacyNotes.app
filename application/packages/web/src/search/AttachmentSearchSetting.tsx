import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isDemoMode } from '../demo';
import { FileText } from '../icons';
import { ROW_TITLE, SettingsCardIcon } from '../settingsUI';
import { Switch } from '../Switch';
import { StatusLine } from '../ui';
import { askFileRead, attachmentIndexOn, useAttachmentIndexOn, useFileReadStatus } from './attachmentSearch';
import { setAttachmentIndexOn } from './keepJobText';

/**
 * Settings > Plugins: search inside files, for this device only and off
 * until the person turns it on. Turning it off forgets every text it kept.
 * Not in the demo, which stores nothing.
 */
export function AttachmentSearchSetting() {
  const { t } = useTranslation('notes');
  const on = useAttachmentIndexOn();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'saveFailed' | 'clearFailed' | null>(null);
  const read = useFileReadStatus();
  // Read now rather than at the next search, so the line below shows the read and its end.
  useEffect(() => {
    if (on) askFileRead();
  }, [on]);
  if (isDemoMode()) return null;

  async function change(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      await setAttachmentIndexOn(next);
    } catch {
      setError(!next && !attachmentIndexOn() ? 'clearFailed' : 'saveFailed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div data-setting="plugins.searchFiles" className="rounded-lg border border-divider p-3 flex items-start gap-3 text-pretty">
      <SettingsCardIcon glyph={<FileText />} />
      <div className="min-w-0 flex-1">
        <Switch
          labelClassName={ROW_TITLE}
          label={t('search.files.title')}
          description={t('search.files.desc')}
          checked={on}
          disabled={busy}
          onChange={(next) => void change(next)}
        />
        {(error || (on && read)) && (
          <div className="mt-1.5">
            {error ? (
              <StatusLine tone="danger">{error === 'clearFailed' ? t('search.files.clearFailed') : t('search.files.saveFailed')}</StatusLine>
            ) : read && (
              <StatusLine busy={read.reading}>
                {read.reading
                  ? t('search.files.reading', { current: Math.min(read.done + 1, read.total), total: read.total })
                  : read.files ? t('search.files.searchable', { count: read.files }) : t('search.files.none')}
              </StatusLine>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
