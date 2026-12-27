import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { formatBytes } from '../../src/formatBytes.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M12 16V3m-6 6 6-6 6 6M4 14v6h16v-6');

export function render(t: Translate, locale: string) {
  const files = [['lake.jpg', 2_400_000, 75], ['route.pdf', 680_000, 50], ['trail.mp4', 38_000_000, 0]] as const;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.upload-manager'), subtitle: t('alpineExamples.cli.encrypted'),
    hint: t('common:actions.done'), action: t('alpineExamples.stepUpload'), actionIcon: icon('M5 5v14l11-7zM19 5v14'),
    body: `<div class="ex-upmgr ex-rows" lang="${esc(locale)}" data-resume="${esc(t('trackers:config.resume'))}" data-paused="${esc(t('trackers:config.paused'))}">
      ${files.map(([name, size, value]) => `<div role="group" aria-label="${name}">
        <div><bdi>${name}</bdi> <small>${formatBytes(size)}</small>
          <progress aria-label="${name}" max="100" value="${value}"></progress>
        </div>
        <small></small>
        <button type="button" class="ex-badge">${esc(t('media:attachment.pause'))}</button>
        <span class="ex-badge" data-tone="ok" hidden>${esc(t('common:actions.done'))}</span>
      </div>`).join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const queue = root.querySelector<HTMLElement>('.ex-upmgr')!;
  const percent = new Intl.NumberFormat(queue.lang, { style: 'percent' });
  const count = new Intl.NumberFormat(queue.lang);
  const done = status.textContent;
  const pause = queue.querySelector('button')!.textContent;
  const files = Array.from(queue.children, row => ({
    bar: row.querySelector('progress')!, label: row.querySelector('div + small')!,
    button: row.querySelector('button')!, badge: row.querySelector('span')!, paused: false,
  }));

  function update() {
    let finished = 0;
    for (const file of files) {
      const complete = file.bar.value === 100;
      if (complete) finished++;
      file.button.hidden = complete;
      file.badge.hidden = !complete;
      file.button.textContent = file.paused ? queue.dataset.resume! : pause;
      file.label.textContent = (file.paused ? queue.dataset.paused + ' · ' : '') + percent.format(file.bar.value / 100);
    }
    status.textContent = `${done} · ${count.format(finished)}/${count.format(files.length)}`;
    action.disabled = files.every(file => file.paused || file.bar.value === 100);
    if (action.disabled) action.setAttribute('aria-disabled', 'true');
    else action.removeAttribute('aria-disabled');
  }

  for (const file of files) file.button.onclick = () => {
    file.paused = !file.paused;
    update();
  };
  action.onclick = () => {
    for (const file of files) if (!file.paused && file.bar.value < 100) file.bar.value += 25;
    update();
  };
  update();
}
