import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2');

export function render(t: Translate, locale: string) {
  const picnic = t('alpineExamples.ninja.picnic');
  const suggestions = [
    [t('alpineExamples.ninja.name'), t('notes:connections.relatedTag').replace('{{tag}}', '#alps')],
    [t('alpineExamples.pdf.route'), t('notes:connections.relatedMention').replace('{{name}}', 'Kandersteg')],
    [picnic, t('notes:connections.relatedWords').replace('{{words}}', picnic.toLocaleLowerCase(locale))],
  ] as const;
  const labels = [t('alpineExamples.sconn.insert'), t('alpineExamples.sconn.footnote'), t('common:updateToast.dismiss')];
  return frame(t, {
    symbol, title: t('alpineExamples.rollup.trip'), subtitle: t('notes:connections.related'),
    hint: t('notes:graph.suggestedToggle') + ' · ' + new Intl.NumberFormat(locale).format(suggestions.length),
    action: t('notes:editor.undo'), actionIcon: icon('M3 10l5-5M3 10l5 5M3 10h12a6 6 0 0 1 0 12'),
    body: `<div class="ex-sconn ex-split" lang="${esc(locale)}">
      <div class="ex-note"><bdi class="ex-badge">#alps</bdi>
        <div>${esc(t('alpine.sampleTrip'))}</div>
        <div class="ex-rows" aria-label="${esc(t('editor:footnote.ariaSection'))}"></div>
      </div>
      <div class="ex-rows">${suggestions.map(([title, reason]) =>
        `<div role="group" aria-label="${esc(title)}"><b>${esc(title)}</b> · <small>${esc(reason)}</small>
          <div class="ex-chips">${labels.map(label => `<button type="button">${esc(label)}</button>`).join('')}</div>
        </div>`).join('')}
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-sconn')!;
  const text = box.querySelector<HTMLElement>('.ex-note > div')!;
  const footnotes = box.querySelector<HTMLElement>('.ex-note .ex-rows')!;
  const rows = Array.from(box.querySelectorAll<HTMLElement>('[role="group"]'));
  const number = new Intl.NumberFormat(box.lang);
  const history: (() => void)[] = [];
  action.hidden = true;
  action.onclick = () => {
    history.pop()?.();
    action.hidden = !history.length;
  };

  rows.forEach(row => {
    const title = row.querySelector('b')!.textContent;
    row.querySelectorAll('button').forEach((button, index) => {
      button.onclick = () => {
        const previous = status.textContent;
        const link = `[[${title}]]`;
        const inline = document.createElement(index === 1 ? 'sup' : 'bdi');
        const entry = document.createElement('div');
        if (index === 0) {
          inline.textContent = ' ' + link;
          text.append(inline);
        } else if (index === 1) {
          const ref = `[${number.format(footnotes.childElementCount + 1)}]`;
          inline.textContent = ref;
          text.append(inline);
          entry.textContent = ref + ' ' + link;
          footnotes.append(entry);
        }
        history.push(() => {
          inline.remove();
          entry.remove();
          row.hidden = false;
          status.textContent = previous;
          button.focus();
        });
        row.hidden = true;
        action.hidden = false;
        status.textContent = button.textContent + ' · ' + title;
        (rows.find(other => !other.hidden)?.querySelector('button') ?? action).focus();
      };
    });
  });
}
