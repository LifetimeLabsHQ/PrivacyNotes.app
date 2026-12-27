import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { formatBytes } from '../../src/formatBytes.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 5h18v14H3ZM3 6l9 7 9-7');

export function render(t: Translate, locale: string) {
  const subject = esc(t('alpineExamples.markdown.tickets') + ' · ' + t('alpineExamples.pdf.route'));
  const date = new Date('2026-10-12T08:00:00Z');
  const formatted = date.toLocaleDateString(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const from = 'rail@example.com', to = 'ana@example.com';
  const attachment = (name: string, bytes: number, type: string) =>
    `<button type="button" aria-pressed="false" data-type="${type}" dir="ltr">${name} · ${formatBytes(bytes).replace('.0 ', ' ')}</button>`;
  return frame(t, {
    title: 'tickets.eml', subtitle: t('alpineFeatures.name.saved-email-viewer'), symbol,
    body: `<div class="ex-mail ex-note" lang="${esc(locale)}">
      <div>
        <b>${subject}</b>
        <div>${esc(t('media:mail.from'))} <bdi>${from}</bdi></div>
        <div>${esc(t('media:mail.to'))} <bdi>${to}</bdi></div>
        <div>${esc(t('media:mail.date'))} <time datetime="2026-10-12">${esc(formatted)}</time></div>
        <p>${esc(t('alpineExamples.mail.body'))}</p>
        <div class="ex-chips" role="group" aria-label="${esc(t('media:mail.attachments'))}">
          ${attachment('tickets.pdf', 248000, 'application/pdf')}
          ${attachment('map.gpx', 42000, 'application/gpx+xml')}
        </div>
      </div>
      <pre hidden dir="ltr">From: ${from}
To: ${to}
Date: ${date.toUTCString()}
Subject: <bdi>${subject}</bdi>
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="rail"</pre>
    </div>`,
    hint: t('settings:appearance.editorFormatted'), action: t('alpineExamples.mail.raw'),
    actionIcon: icon('M8 5l-6 7 6 7M16 5l6 7-6 7'),
  });
}

export function mount({ root, status, action }: Controls) {
  const message = root.querySelector<HTMLElement>('.ex-mail > div')!;
  const headers = root.querySelector('pre')!;
  const chips = message.querySelectorAll('button');
  const label = action.querySelector('span')!;
  const formatted = status.textContent, raw = label.textContent;
  chips.forEach(chip => chip.addEventListener('click', () => {
    chips.forEach(other => other.setAttribute('aria-pressed', String(other === chip)));
    status.textContent = `${chip.textContent} · ${chip.dataset.type}`;
  }));
  action.addEventListener('click', () => {
    message.hidden = !message.hidden;
    headers.hidden = !message.hidden;
    chips.forEach(chip => chip.setAttribute('aria-pressed', 'false'));
    status.textContent = message.hidden ? raw : formatted;
    label.textContent = message.hidden ? formatted : raw;
  });
}
