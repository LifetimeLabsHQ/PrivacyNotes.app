import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M9 18V5l12-3v13M9 18a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0M21 15a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0');
const play = 'M6 4l13 8-13 8Z';

export function render(t: Translate, _locale: string) {
  return frame(t, {
    symbol, title: t('editor:toolbar.music'), subtitle: t('editor:abc.title'),
    hint: '120 BPM', action: t('media:attachment.play'), actionIcon: icon(play),
    body: `<div class="ex-score" data-stop="${esc(t('editor:audio.stop'))}">
      <label class="ex-text"><input dir="ltr" spellcheck="false" maxlength="64" value="C D E G | A G E C"
        aria-label="${esc(t('editor:abc.sourceLabel'))}"></label>
      <div dir="ltr"><svg width="100%" role="group" aria-label="${esc(t('editor:abc.title'))}" fill="var(--ink)"></svg></div>
      <div class="ex-split">
        <label>${esc(t('editor:abc.tempo'))} <input type="range" min="80" max="160" value="120" dir="ltr"></label>
        <div>${esc(t('editor:abc.transpose'))}
          <span dir="ltr">
            <button class="ex-btn-sm" type="button" aria-label="${esc(t('editor:abc.transposeDown'))}">−</button>
            <bdi>0</bdi>
            <button class="ex-btn-sm" type="button" aria-label="${esc(t('editor:abc.transposeUp'))}">+</button>
          </span>
        </div>
      </div>
    </div>`,
  });
}

const pitches = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

export function mount({ root, status, action }: Controls) {
  const score = root.querySelector<HTMLElement>('.ex-score')!;
  const source = score.querySelector('input')!;
  const tempo = score.querySelector<HTMLInputElement>('[type="range"]')!;
  const svg = score.querySelector('svg')!;
  const [down, up] = score.querySelectorAll('button');
  const caption = action.querySelector('span')!;
  const start = caption.textContent;
  let transpose = 0;
  let anim: Animation | undefined;
  let audio: AudioContext | undefined;
  let voice: OscillatorNode | undefined;
  let playing = false;
  const notes: { pitch: number; group: SVGGElement }[] = [];

  function tone(pitch: number, seconds: number) {
    try {
      audio ??= new AudioContext();
      if (audio.state === 'suspended') void audio.resume().catch(() => {});
      const gain = audio.createGain(), now = audio.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(.1, now + .015);
      gain.gain.exponentialRampToValueAtTime(.0001, now + seconds * .95);
      voice = audio.createOscillator();
      voice.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
      voice.connect(gain).connect(audio.destination);
      voice.start();
      voice.stop(now + seconds);
    } catch {
      // The visual playhead also works when the browser blocks audio.
    }
  }
  function highlight(index: number) {
    notes.forEach(({ group }, i) => {
      group.setAttribute('fill', i === index ? 'var(--tint-ink)' : 'var(--ink)');
      group.firstElementChild!.setAttribute('fill', i === index ? 'var(--tint)' : 'transparent');
    });
  }
  function setPlaying(value: boolean) {
    playing = value;
    caption.textContent = value ? score.dataset.stop! : start;
    action.querySelector('path')!.setAttribute('d', value ? 'M5 5h14v14H5z' : play);
  }
  function stop() {
    if (anim) {
      anim.onfinish = null;
      anim.cancel();
      anim = undefined;
    }
    voice?.disconnect();
    voice = undefined;
    highlight(-1);
    setPlaying(false);
  }
  function sound(index: number) {
    const note = notes[index];
    if (!note) return stop();
    highlight(index);
    const seconds = 60 / tempo.valueAsNumber;
    tone(note.pitch, seconds);
    if (playing && typeof note.group.animate === 'function') {
      anim = note.group.animate([{ opacity: 1 }, { opacity: 1 }], { duration: seconds * 1000 });
      anim.onfinish = () => { if (playing) sound(index + 1); };
    }
  }

  function showTempo() {
    status.textContent = action.disabled ? source.getAttribute('aria-label') : tempo.value + ' BPM';
  }
  function draw() {
    stop();
    notes.length = 0;
    svg.replaceChildren();
    down!.disabled = transpose === -2;
    up!.disabled = transpose === 2;
    score.querySelector('bdi')!.textContent = (transpose > 0 ? '+' : '') + transpose;
    const line = source.value.replace(/\s/g, '');
    action.disabled = !/^[A-Ga-g|]+$/.test(line) || !/[A-Ga-g]/.test(line);
    showTempo();
    const width = action.disabled ? 320 : Math.max(320, line.length * 36 + 16);
    svg.setAttribute('viewBox', `0 0 ${width} 134`);
    svg.style.minWidth = Math.round(width * .8) + 'px';
    function part<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
      const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
      return element;
    }
    function stroke(d: string) {
      svg.append(part('path', { d, stroke: 'var(--ink-3)' }));
    }
    for (let y = 36; y <= 76; y += 10) stroke(`M4 ${y}H${width - 4}`);
    if (action.disabled) return;
    Array.from(line).forEach((letter, i) => {
      const x = 8 + (i + .5) * (width - 16) / line.length;
      if (letter === '|') return stroke(`M${x} 36v40`);
      const pitch = (letter === letter.toUpperCase() ? 60 : 72) + pitches.indexOf(letter.toUpperCase()) + transpose;
      const name = pitches[pitch % 12]!;
      const step = (Math.floor(pitch / 12) - 5) * 7 + 'CDEFGAB'.indexOf(name[0]!);
      const y = 86 - step * 5;
      const group = part('g', {
        transform: `translate(${x} 0)`, tabindex: 0, role: 'button',
        'aria-label': name + (Math.floor(pitch / 12) - 1),
      });
      const target = part('rect', { x: -17, y: 5, width: 34, height: 124, rx: 8, opacity: .18 });
      const stem = y <= 56 ? 'M-6 0h1.6v30H-6Z' : 'M6 0H4.4v-30H6Z';
      const mark = part('path', {
        d: `M-6 0a6 4 -20 1 0 12 0a6 4 -20 1 0 -12 0${stem}`,
        transform: `translate(0 ${y})`,
      });
      const text = part('text', { y: 121, 'text-anchor': 'middle' });
      text.textContent = name;
      group.append(target, mark, text);
      if (y >= 86) stroke(`M${x - 10} 86h20`);
      for (let bar = 26; bar >= y; bar -= 10) stroke(`M${x - 10} ${bar}h20`);
      if (name.length > 1) {
        const sharp = part('text', { x: -12, y: y + 5, 'text-anchor': 'middle' });
        sharp.textContent = '♯';
        group.append(sharp);
      }
      const index = notes.length;
      const audition = () => { stop(); sound(index); };
      group.onclick = audition;
      group.onkeydown = event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        audition();
      };
      notes.push({ pitch, group });
      svg.append(group);
    });
    highlight(-1);
  }
  down!.onclick = () => { transpose--; draw(); };
  up!.onclick = () => { transpose++; draw(); };
  source.oninput = draw;
  tempo.oninput = showTempo;
  action.onclick = () => {
    if (playing) return stop();
    stop();
    setPlaying(true);
    sound(0);
  };
  draw();
  return () => {
    stop();
    if (audio) void audio.close().catch(() => {});
  };
}
