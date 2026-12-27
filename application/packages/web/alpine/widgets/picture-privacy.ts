import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { formatBytes } from '../../src/formatBytes.ts';
import { frame, icon, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M3 16l5-5 5 5 3-3 5 5M17 9a2 2 0 1 1-4 0 2 2 0 1 1 4 0');
const original = 3_800_000;

export function render(t: Translate, locale: string) {
  const date = new Date(2026, 6, 18).toLocaleDateString(locale, { dateStyle: 'medium' });
  return frame(t, {
    title: t('alpineFeatures.name.picture-privacy'), subtitle: 'IMG_4812.JPG',
    hint: formatBytes(original), action: t('settings:images.compressionTitle'), actionIcon: icon(swapPath),
    body: `<div class="ex-photo" lang="${esc(locale)}">
      <div class="ex-note ex-rows">
        <div>${esc(t('notes:location.title'))}<bdi dir="ltr">46.498° N, 7.729° E</bdi>
          <span class="ex-badge" data-tone="ok">${esc(t('alpineExamples.photo.stripped'))}</span></div>
        <div>${esc(t('looks:icons.camera'))}<bdi>Phone 15 Pro</bdi></div>
        <div>${esc(t('editor:toolbar.date'))}<bdi>${esc(date)}</bdi></div>
        <div>${esc(t('shell:listPrefs.chipSize'))}<bdi>${formatBytes(original)}</bdi></div>
      </div>
      <div class="ex-chips"><button type="button" aria-pressed="true">${esc(t('settings:images.removeLocationTitle'))}</button></div>
      <label>${esc(t('stats:wellness.report.columnQuality'))} <bdi></bdi>
        <input type="range" min="60" max="100" value="80">
      </label>
      <div><span class="ex-badge" data-saved="${esc(t('alpineExamples.photo.saved'))}"></span></div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const photo = root.querySelector<HTMLElement>('.ex-photo')!;
  const chip = photo.querySelector('button')!;
  const gps = photo.querySelector('bdi')!;
  const badge = photo.querySelector<HTMLElement>('[data-tone]')!;
  const slider = photo.querySelector('input')!;
  const quality = photo.querySelector('label bdi')!;
  const saved = photo.querySelector<HTMLElement>('[data-saved]')!;
  const percent = new Intl.NumberFormat(photo.lang, { style: 'percent' });
  function strip(on: boolean) {
    chip.setAttribute('aria-pressed', String(on));
    gps.style.textDecoration = on ? 'line-through' : 'none';
    badge.hidden = !on;
  }
  function estimate() {
    const ratio = slider.valueAsNumber / 100;
    const size = Math.round(original * ratio ** 3);
    quality.textContent = percent.format(ratio);
    slider.setAttribute('aria-valuetext', quality.textContent);
    saved.textContent = saved.dataset.saved!.replace('{{percent}}', percent.format(1 - size / original));
    status.textContent = '≈ ' + formatBytes(size);
  }
  chip.onclick = () => strip(chip.getAttribute('aria-pressed') !== 'true');
  slider.oninput = estimate;
  action.onclick = () => {
    slider.value = slider.valueAsNumber > 80 ? '80' : slider.valueAsNumber > 60 ? '60' : '100';
    estimate();
  };
  strip(true);
  estimate();
}
