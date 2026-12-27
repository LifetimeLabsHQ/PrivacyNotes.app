import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

const clock = 'M3 4v5h5M3 9a9 9 0 1 1 0 6m9-8v5l3 2';
export const symbol = icon(clock);

export function render(t: Translate) {
  const copy = (key: string) => t('alpineTour.history.' + key);
  const subtitle = t('alpineTour.name.version-history');
  const bakery = copy('bakery');
  const line = (key: string, slot: string, versions: string[]) =>
    esc(copy(key)).replace(slot, () => `<bdi data-versions="${esc(JSON.stringify(versions))}"></bdi>`);
  return frame(t, {
    title: copy('title'), subtitle, hint: copy('prompt'), action: t('shell:contextMenu.restore'), actionIcon: symbol,
    body: `${switcher(subtitle, ['09:10', '09:45', '10:20'])}
      <div class="ex-history" data-current="${esc(t('security:custody.current'))}" data-restored="${esc(copy('restored'))}"
        data-undo="${esc(t('notes:editor.undo'))}" data-compare="${esc(copy('compare'))}">
        <small>${esc(copy('changes'))}</small>
        <div>${line('train', '{{time}}', ['8:10', '8:30', '8:30'])}</div>
        <div>${line('meet', '{{place}}', [bakery, bakery, copy('station')])}</div>
      </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-history')!;
  const labels = panel.dataset;
  const heading = panel.querySelector('small')!;
  const buttons = root.querySelectorAll('.ex-choices button');
  const currentMark = document.createElement('span');
  currentMark.textContent = ' · ' + labels.current;
  const fields = Array.from(panel.querySelectorAll<HTMLElement>('[data-versions]'), field =>
    ({ field, values: JSON.parse(field.dataset.versions!) as string[] }));
  const label = action.querySelector('span')!;
  const restore = label.textContent;
  const prompt = status.textContent;
  const changes = heading.textContent;
  let current = buttons.length - 1;
  let selected = 0;
  let previous: number | undefined;

  function update() {
    buttons[current]!.append(currentMark);
    const comparing = selected !== current;
    heading.textContent = comparing ? changes : labels.current!;
    for (const { field, values } of fields) {
      const before = values[current]!;
      const after = values[selected]!;
      if (before === after) {
        field.textContent = after;
      } else {
        const removed = document.createElement('del');
        const added = document.createElement('ins');
        removed.textContent = before;
        added.textContent = after;
        field.replaceChildren(removed, ' ', added);
      }
    }
    const canUndo = previous !== undefined;
    status.textContent = canUndo ? labels.restored! : prompt;
    label.textContent = canUndo ? labels.undo! : comparing ? restore : labels.compare!;
    action.querySelector('path')!.setAttribute('d', canUndo ? 'M9 4 3 10l6 6M3 10h11a6 6 0 0 1 0 12' : comparing ? clock : swapPath);
  }

  const select = bindSwitcher(root, index => {
    if (index !== selected) previous = undefined;
    selected = index;
    update();
  });
  action.addEventListener('click', () => {
    if (previous !== undefined) {
      current = previous;
      previous = undefined;
    } else if (selected !== current) {
      previous = current;
      current = selected;
    } else {
      select(current === 0 ? buttons.length - 1 : 0);
      return;
    }
    update();
  });
  update();
}
