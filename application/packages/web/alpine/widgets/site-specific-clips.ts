import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 3h16v18H4zM8 8h8M8 12h5M8 16h7');

export function render(t: Translate, locale: string) {
  const sources = ['YouTube', t('shell:contacts.labels.github'), 'arXiv'];
  const chapters = [['00:00', 'stats:tabs.overview'], ['03:42', 'alpineExamples.ninja.lake'], ['08:15', 'alpineExamples.ninja.picnic']] as const;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.site-specific-clips'), subtitle: t('shell:extensionConnect.clips'),
    hint: sources[0]!, action: t('common:actions.next'), actionIcon: icon('M5 12h14m-6-6 6 6-6 6'),
    body: `<div class="ex-sclips" lang="${esc(locale)}">
      ${switcher(t('shell:clipper.sourceLabel'), sources)}
      <label class="ex-task"><input type="checkbox" checked>${esc(t('alpineExamples.siteClips.include'))}</label>
      <div class="ex-note">
        <div><b>${esc(t('alpineExamples.ninja.name'))}</b> · YouTube
          <div data-extra>
            <progress aria-label="YouTube" max="600" value="0"></progress> <bdi>00:00</bdi>
            ${chapters.map(([time, key], i) => `<button type="button" aria-pressed="${i === 0}"><bdi>${time}</bdi> ${esc(t(key))}</button>`).join('')}
          </div>
        </div>
        <div hidden><bdi>alpine/trails #42</bdi> · <b>${esc(t('alpineExamples.siteClips.issue'))}</b>
          <div data-extra>
            ${esc(t('faq:page.topics'))} <span class="ex-badge">maps</span> <span class="ex-badge">geojson</span><br>
            <span class="ex-badge" data-tone="ok">${esc(t('shell:contacts.open'))}</span>
            <span class="ex-badge">enhancement</span> <span class="ex-badge">UI</span>
          </div>
        </div>
        <div hidden><b>${esc(t('alpineExamples.siteClips.paper'))}</b> · arXiv
          <div data-extra><bdi>Mira Keller, Leo Chen</bdi>
            <p><b>${esc(t('editor:callout.types.abstract'))}</b><br>${esc(t('alpineExamples.siteClips.abstract'))}</p>
          </div>
        </div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-sclips')!;
  const include = wrap.querySelector('input')!;
  const clips = wrap.querySelectorAll<HTMLElement>('.ex-note > div');
  const sources = wrap.querySelectorAll('.ex-choices button');
  let current = 0;
  const select = bindSwitcher(wrap, index => {
    current = index;
    clips.forEach((clip, i) => { clip.hidden = i !== index; });
    status.textContent = sources[index]!.textContent;
  });
  action.onclick = () => select((current + 1) % clips.length);
  include.onchange = () => {
    wrap.querySelectorAll<HTMLElement>('[data-extra]').forEach(extra => { extra.hidden = !include.checked; });
  };
  const progress = wrap.querySelector('progress')!;
  const chapters = wrap.querySelectorAll<HTMLButtonElement>('[data-extra] button');
  chapters.forEach(button => {
    button.onclick = () => {
      const time = button.querySelector('bdi')!.textContent!;
      progress.value = Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
      progress.nextElementSibling!.textContent = time;
      chapters.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    };
  });
}
