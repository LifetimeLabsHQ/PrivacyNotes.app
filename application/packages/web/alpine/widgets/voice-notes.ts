import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 10v4M7 6v12M12 3v18M17 7v10M21 10v4');
const play = 'M6 4l13 8-13 8Z';
const heights = [12, 22, 36, 26, 16, 30, 8, 20, 32, 42, 24, 34, 18, 26, 12, 8, 24, 38, 30, 18, 34, 22, 14, 8];
const duration = heights.length * 2;
const stamp = (second: number) => '0:' + String(second).padStart(2, '0');

export function render(t: Translate, _locale: string) {
  const chapters = [[0, 'intro'], [14, 'detour'], [32, 'key']] as const;
  return frame(t, {
    symbol, title: t('alpineExamples.local.notes'), subtitle: t('landing:sweep.catVoice'),
    hint: t('alpineExamples.voiceNotes.intro'), action: t('media:attachment.play'), actionIcon: icon(play),
    body: `<div class="ex-vnotes ex-layout ex-note" data-pause="${esc(t('media:attachment.pause'))}">
      <div dir="ltr"><bdi>0:00</bdi> / ${stamp(duration)}
        <button type="button" class="ex-btn-sm" title="${esc(t('alpineExamples.voiceNotes.speed'))}">1x</button>
      </div>
      <svg viewBox="0 0 240 48" role="slider" tabindex="0" aria-label="${esc(t('media:attachment.seek'))}"
        aria-valuemin="0" aria-valuemax="${duration}" aria-valuenow="0">
        ${heights.map((h, i) => `<g transform="translate(${10 * i} 0)">
          <rect width="10" height="48" fill="transparent"/>
          <rect x="2" y="${24 - h / 2}" width="6" height="${h}" rx="3"/></g>`).join('')}
      </svg>
      <div class="ex-chips">${chapters.map(([second, key]) =>
        `<button type="button" data-second="${second}"><bdi>${stamp(second)}</bdi> <span>${esc(t('alpineExamples.voiceNotes.' + key))}</span></button>`).join('')}</div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const note = root.querySelector<HTMLElement>('.ex-vnotes')!;
  const wave = note.querySelector('svg')!;
  const bars = wave.querySelectorAll('g');
  const chapters = note.querySelectorAll<HTMLButtonElement>('[data-second]');
  const time = note.querySelector('bdi')!;
  const speed = note.querySelector('button')!;
  const label = action.querySelector('span')!;
  const start = label.textContent;
  let second = 0, rate = 1;
  let animation: Animation | undefined;

  function cancel() {
    if (!animation) return;
    animation.onfinish = null;
    animation.cancel();
    animation = undefined;
  }
  function seek(value: number, playing = !!animation) {
    cancel();
    second = Math.max(0, Math.min(value, duration));
    time.textContent = stamp(second);
    wave.setAttribute('aria-valuenow', String(second));
    wave.setAttribute('aria-valuetext', stamp(second));
    bars.forEach((bar, i) => bar.setAttribute('fill', i * 2 <= second ? 'var(--tint)' : 'var(--ink-3)'));
    chapters.forEach((button, i) => {
      const active = second >= Number(button.dataset.second) && second < Number(chapters[i + 1]?.dataset.second ?? Infinity);
      button.setAttribute('aria-pressed', String(active));
      if (active) status.textContent = button.querySelector('span')!.textContent;
    });
    const currentBar = bars[Math.floor(second / 2)]!;
    if (playing && second < duration && typeof currentBar.animate === 'function') {
      animation = currentBar.animate([{ opacity: .45 }, { opacity: 1 }], 1000);
      animation.playbackRate = rate;
      animation.onfinish = () => seek(second + 1);
    }
    label.textContent = animation ? note.dataset.pause! : start;
    action.querySelector('path')!.setAttribute('d', animation ? 'M8 5v14M16 5v14' : play);
  }
  bars.forEach((bar, i) => { bar.onclick = () => seek(i * 2); });
  chapters.forEach(button => { button.onclick = () => seek(Number(button.dataset.second)); });
  wave.onkeydown = event => {
    const keys: Record<string, number> = { ArrowRight: second + 1, ArrowUp: second + 1,
      ArrowLeft: second - 1, ArrowDown: second - 1, Home: 0, End: duration };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    seek(keys[event.key]!);
  };
  speed.onclick = () => {
    rate = rate === 2 ? 1 : rate + .5;
    speed.textContent = rate + 'x';
    if (animation) animation.playbackRate = rate;
  };
  action.onclick = () => seek(second === duration ? 0 : second, !animation);
  seek(0);
  return cancel;
}
