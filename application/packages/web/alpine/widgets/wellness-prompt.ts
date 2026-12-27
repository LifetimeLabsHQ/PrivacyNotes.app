import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M21 12a9 9 0 0 1-13 8l-5 1 1-5A9 9 0 1 1 21 12ZM6 12h3l2-4 2 8 2-4h3');

export function render(t: Translate, locale: string) {
  const number = new Intl.NumberFormat(locale);
  const ranges = [t('stats:range.7d'), t('stats:range.30d')];
  const mood = t('stats:wellness.aiPrompt.avgMood');
  const sleep = t('stats:wellness.aiPrompt.avgSleep');
  const adherence = t('stats:wellness.aiPrompt.adherence');
  const energy = t('trackers:labels.energy');
  const score = (n: number) => `${energy}: ${number.format(n)}/${number.format(10)}`;
  const chips: [string, string, string][] = [
    [t('trackers:labels.mood'), mood.replace('{{mood}}', number.format(7.4)), mood.replace('{{mood}}', number.format(6.8))],
    [t('trackers:labels.sleep'), sleep.replace('{{hours}}', number.format(7.5)), sleep.replace('{{hours}}', number.format(7.1))],
    [energy, score(8), score(7)],
    [t('common:customForm.fields.medications'), adherence.replace('{{pct}}', number.format(86)), adherence.replace('{{pct}}', number.format(93))],
    [t('alpineExamples.prompt.journal'), t('alpineExamples.prompt.week'), t('alpineExamples.prompt.month')],
  ];
  return frame(t, {
    symbol, title: t('alpineFeatures.name.wellness-prompt'), subtitle: t('alpineExamples.prompt.sample'),
    hint: t('shell:cli.aiSetupPreview'), action: t('alpineExamples.prompt.copy'),
    actionIcon: icon('M8 8h12v13H8zM4 16V3h12'),
    body: `${switcher(t('stats:writing.timeRangeAria'), ranges)}
    <div class="ex-chips">${chips.map(([label, week, month], i) =>
      `<button type="button" aria-pressed="${i < 3}" data-week="${esc(week)}" data-month="${esc(month)}">${esc(label)}</button>`).join('')}</div>
    <pre class="ex-note ex-prompt" tabindex="0" aria-live="polite"
      data-empty="${esc(t('alpineExamples.prompt.empty'))}" data-copied="${esc(t('auth:createPhrase.copied'))}"
      data-error="${esc(t('common:ninja.lorem.copyFailed'))}">${esc(t('alpineExamples.prompt.question'))}</pre>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const preview = root.querySelector('pre')!;
  const question = preview.textContent;
  const hint = status.textContent;
  const chips = root.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const ranges = root.querySelectorAll('.ex-choices button');
  let range = 0, revision = 0;

  function update() {
    revision++;
    const lines = Array.from(chips)
      .filter(chip => chip.getAttribute('aria-pressed') === 'true')
      .map(chip => range ? chip.dataset.month : chip.dataset.week);
    action.disabled = !lines.length;
    status.textContent = hint;
    preview.textContent = lines.length
      ? [ranges[range]!.textContent, ...lines, '', question].join('\n')
      : preview.dataset.empty!;
  }

  chips.forEach(chip => {
    chip.onclick = () => {
      chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
      update();
    };
  });
  bindSwitcher(root, index => { range = index; update(); });
  action.onclick = async () => {
    const current = ++revision;
    try {
      await navigator.clipboard.writeText(preview.textContent);
      if (current === revision) status.textContent = preview.dataset.copied!;
    } catch {
      if (current !== revision) return;
      preview.focus();
      window.getSelection()?.selectAllChildren(preview);
      status.textContent = preview.dataset.error!;
    }
  };
  update();
  return () => { revision++; };
}
