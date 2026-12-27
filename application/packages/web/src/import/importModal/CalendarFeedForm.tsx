import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NO_TEXT_ASSIST } from '../../formFields';
import { useAuth } from '../../auth';
import { CalendarPlus, FileArrowDown } from '../../icons';
import { Button, Spinner, TextField } from '../../ui';
import { calendarFeedUrl, downloadCalendarFeed } from '../calendarFeed';
import { ClipError } from '../../clipDownload';
import { useDownloadToken } from '../../sessionToken';
import { FEED_ERROR, SubscribedFeeds, useFeedSubscribe, type FeedsControl } from '../../calendarFeedUI';

/** The Webcal form: a calendar address, either downloaded once and handed
 *  to the calendar import as a file, or subscribed to: kept in the
 *  synced settings and shown read-only in the calendars, downloaded again by
 *  each device. Under the field, the subscribed calendars with Remove. The
 *  address is never shown back in a message. */
export function CalendarFeedForm({ onFile, feeds }: { onFile: (file: File) => void; feeds?: FeedsControl }) {
  const { t } = useTranslation('importExport');
  const { supabase, auth } = useAuth();
  const token = useDownloadToken(supabase, auth.status === 'authenticated' ? auth.pubkey : '');
  const [address, setAddress] = useState('');
  const [importing, setImporting] = useState(false);
  const sub = useFeedSubscribe(feeds);
  const busy = importing || sub.busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const url = calendarFeedUrl(address);
    if (!url) {
      sub.setError(t('webcal.errors.invalid'));
      return;
    }
    setImporting(true);
    sub.setError(null);
    try {
      const file = await downloadCalendarFeed(url, token);
      if (token.current()) onFile(file);
    } catch (err) {
      sub.setError(t(FEED_ERROR[err instanceof ClipError ? err.reason : 'failed']));
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="min-w-0 flex-1 basis-full space-y-3">
      <form onSubmit={submit} noValidate className="flex flex-wrap items-start gap-2">
        <div className="min-w-48 flex-1">
          <TextField
            size="sm"
            type="url"
            inputMode="url"
            autoComplete="off"
            {...NO_TEXT_ASSIST}
            aria-label={t('webcal.fieldLabel')}
            placeholder="webcal://"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              sub.setError(null);
            }}
            error={sub.error ?? undefined}
            className="w-full"
          />
        </div>
        <Button type="submit" variant="primary" icon={importing ? <Spinner size={15} className="text-current" /> : <FileArrowDown aria-hidden="true" />} disabled={busy || !address.trim()}>
          {importing ? t('webcal.downloading') : t('webcal.import')}
        </Button>
        {feeds && (
          <Button
            type="button"
            icon={sub.busy ? <Spinner size={15} className="text-current" /> : <CalendarPlus aria-hidden="true" />}
            disabled={busy || !address.trim()}
            onClick={() => void sub.subscribe(address).then((ok) => ok && setAddress(''))}
          >
            {sub.busy ? t('webcal.downloading') : t('webcal.subscribe')}
          </Button>
        )}
      </form>
      {feeds && <SubscribedFeeds feeds={feeds} />}
    </div>
  );
}
