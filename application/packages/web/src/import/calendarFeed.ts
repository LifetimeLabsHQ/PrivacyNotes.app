/**
 * A calendar address (`webcal://`): an `.ics` file at a web address, downloaded
 * once through the clipper's download path. A private address is as secret as
 * a password, so it never goes into a log, a message or the import summary.
 */
import { clipDownload, type TokenSource } from '../clipDownload';

/** The address to download, or null when it is not a calendar address.
 *  `webcal`, `webcals` and `http` become `https`, and `https` stays: a
 *  calendar is never downloaded over plain http, which would show its
 *  address and its events to anyone on the network path. */
export function calendarFeedUrl(raw: string): string | null {
  const text = raw.trim();
  const m = /^(webcals?|https?):\/\//i.exec(text);
  if (!m) return null;
  const rest = text.slice(m[0].length);
  let url: URL;
  try {
    url = new URL(`https://${rest}`);
  } catch {
    return null;
  }
  if (url.username || url.password || !url.hostname.includes('.')) return null;
  return url.href;
}

/** The file name the import shows: the address's last segment, `.ics` added
 *  when it lacks one. The importer names the folder after the calendar's own
 *  name and falls back to this. */
export function calendarFeedName(url: string): string {
  const segment = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
  let last = segment;
  try {
    last = decodeURIComponent(segment);
  } catch {
    // A stray % stays as it is.
  }
  last ||= 'calendar';
  return /\.ics$/i.test(last) ? last : `${last}.ics`;
}

/** Download the calendar at `url` (already passed through `calendarFeedUrl`)
 *  as a file the importer reads. Throws `ClipError` on a refusal. */
export async function downloadCalendarFeed(url: string, token: TokenSource): Promise<File> {
  const got = await clipDownload(url, 'calendar', token);
  const bytes = new Uint8Array(got.bytes.byteLength);
  bytes.set(got.bytes);
  return new File([bytes], calendarFeedName(got.url), { type: 'text/calendar' });
}
