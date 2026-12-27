import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M3 6l2 2 4-4M3 15l2 2 4-4M12 6h9M12 15h9');

export function render(t: Translate, locale: string) {
  const picnic = t('alpineExamples.ninja.picnic');
  const example = `${t('looks:icons.bread')}, ${t('looks:icons.cheese')} >> ${picnic}`.toLocaleLowerCase(locale);
  const title = t('alpineFeatures.name.add-to-a-list-from-ninja');
  return frame(t, {
    symbol, title: t('common:quickSwitcher.jumpTo'), subtitle: title,
    hint: t('shell:quickAdd.items'), action: t('settings:ninjaGuide.modes.appendTitle'), actionIcon: icon('M5 12h14M12 5v14'),
    body: `<div class="ex-capture" lang="${esc(locale)}" data-new="${esc(t('shell:standalone.newList'))}" data-add="${esc(t('shell:quickAdd.addTo'))}">
      <label class="ex-text">${icon('M4 6l6 6-6 6M13 6l6 6-6 6')}
        <input dir="auto" autocomplete="off" maxlength="240" aria-label="${esc(title)}" value="${esc(example)}" placeholder="${esc(example)}">
      </label>
      <div class="ex-chips"></div>
      <div class="ex-note">
        <b dir="auto"></b>
        <div class="ex-rows" data-name="${esc(picnic)}">${task(t('trackers:labels.water'))}</div>
        <div class="ex-rows" data-name="${esc(t('heroApp.canvas.b3'))}" hidden>${task(t('alpineExamples.markdown.boots'))}</div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-capture')!;
  const input = box.querySelector('input')!;
  const chips = box.querySelector<HTMLElement>('.ex-chips')!;
  const title = box.querySelector('b')!;
  const lists = Array.from(box.querySelectorAll<HTMLElement>('.ex-rows'));
  const number = new Intl.NumberFormat(box.lang);
  const hint = status.textContent;
  const key = (name: string) => name.toLocaleLowerCase(box.lang);
  let current = lists[0]!;

  function preview() {
    const at = input.value.lastIndexOf('>>');
    const name = at < 0 ? '' : input.value.slice(at + 2).trim();
    const items = input.value.slice(0, at < 0 ? undefined : at).split(/[,،、，]/u).map(s => s.trim()).filter(Boolean);
    const destination = name ? lists.find(list => key(list.dataset.name!) === key(name)) : current;
    lists.forEach(list => { list.hidden = list !== destination; });
    title.textContent = destination?.dataset.name ?? name;
    chips.replaceChildren();
    for (const text of items) {
      const chip = document.createElement('bdi');
      chip.className = 'ex-badge';
      chip.textContent = text;
      chips.append(chip);
    }
    action.disabled = !name || !items.length;
    status.textContent = action.disabled ? input.placeholder : `${hint} · ${number.format(items.length)}`;
    if (name) {
      const badge = document.createElement('span');
      badge.className = 'ex-badge';
      badge.dataset.tone = destination ? 'ok' : 'warn';
      badge.textContent = `${destination ? box.dataset.add : box.dataset.new} · ${title.textContent}`;
      chips.append(badge);
    }
    return { name, items, destination };
  }

  function add() {
    const { name, items, destination } = preview();
    if (action.disabled) return;
    current = destination ?? document.createElement('div');
    if (!destination) {
      current.className = 'ex-rows';
      current.dataset.name = name;
      lists.push(current);
      title.after(current);
    }
    for (const item of items) {
      const row = document.createElement('label');
      row.className = 'ex-task';
      const check = document.createElement('input');
      check.type = 'checkbox';
      const text = document.createElement('span');
      text.dir = 'auto';
      text.textContent = item;
      row.append(check, text);
      current.append(row);
    }
    input.value = '';
    preview();
    status.textContent = `${title.textContent} · +${number.format(items.length)}`;
    input.focus();
  }

  input.addEventListener('input', preview);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      add();
    }
  });
  action.addEventListener('click', add);
  preview();
}
