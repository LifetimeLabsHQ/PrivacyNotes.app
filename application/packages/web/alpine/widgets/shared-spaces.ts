import { graphemesOf } from '../../src/clipText.ts';
import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, task, personPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M15 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4a3.5 3.5 0 0 1 0 7m2 3a5 5 0 0 1 4 5v1');

const pausePath = 'M8 5v14M16 5v14';
const playPath = 'M6 4l13 8-13 8z';

export function render(t: Translate) {
  const sample = (key: string) => esc(t('alpineTour.live.' + key));
  const members = [t('collab:workspace.you'), t('alpineTour.live.partner')];
  const views = members.map((member, i) => `<div class="ex-member" role="group" aria-label="${esc(member)}">
    <div class="ex-person"><span aria-hidden="true">${i ? esc(member.slice(0, 1)) : icon(personPath)}</span>
      <b>${esc(member)}</b><bdi dir="ltr"></bdi></div>
    <label class="ex-text"><textarea rows="2" autocomplete="off" spellcheck="false" maxlength="80" dir="auto"
      aria-label="${esc(member)} · ${esc(t('alpine.sampleText'))}" placeholder="${esc(t('alpine.typeNote'))}">${sample('meet')}</textarea>
      ${icon('M4 15 16 3a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-6 1zM14 5l5 5')}</label>
    ${task(t('alpine.tickets'), true)}${task(t('alpine.boots'))}${task(t('alpine.maps'))}
    ${task(t('alpineTour.live.jacket'))}${task(t('alpineTour.live.water'))}
  </div>`);
  return frame(t, {
    title: t('alpine.weekend'), subtitle: t('alpineTour.live.demo'),
    body: `<div class="ex-pair" aria-live="off" data-play="${sample('play')}">${views.join('')}</div>`,
    hint: t('alpineTour.live.hint'), action: t('alpineTour.live.pause'), actionIcon: icon(pausePath),
  });
}

export function mount({ root, action }: Controls) {
  const pair = root.querySelector<HTMLElement>('.ex-pair')!;
  const views = Array.from(pair.querySelectorAll<HTMLElement>('.ex-member'), view => ({
    view,
    field: view.querySelector('textarea')!,
    progress: view.querySelector('bdi')!,
    cursor: document.createElement('i'),
    tasks: Array.from(view.querySelectorAll<HTMLElement>('.ex-task'), row => {
      const label = row.querySelector('span')!;
      row.dataset.full = label.textContent;
      return { row, label, text: label.firstChild as Text, box: row.querySelector('input')! };
    }),
  }));
  const boots = 1, maps = 2, jacket = 3, water = 4;
  const order = [jacket, water, boots, maps, water, jacket];
  let total: number;
  function update() {
    for (const { tasks, progress } of views) {
      progress.textContent = `${tasks.filter(task => task.box.checked).length} / ${total}`;
    }
  }

  function mark(person?: number, index?: number) {
    for (const [i, { view, cursor, tasks }] of views.entries()) {
      view.toggleAttribute('data-active', i === person);
      cursor.remove();
      if (person === undefined || index === undefined) continue;
      if (i === person) delete cursor.dataset.caret;
      else cursor.dataset.caret = views[person]!.view.getAttribute('aria-label')!;
      tasks[index]!.label.append(cursor);
    }
  }

  function* story(): Generator<number, never> {
    while (true) {
      total = 3;
      for (const { tasks } of views) {
        tasks.forEach(({ row, box }, i) => {
          row.toggleAttribute('data-pending', i >= total);
          box.checked = box.defaultChecked;
        });
      }
      update();
      yield 800;
      for (const [turn, index] of order.entries()) {
        const rows = views.map(view => view.tasks[index]!);
        mark(turn % 2, index);
        if (index === total) {
          total++;
          for (const { row, text } of rows) {
            row.removeAttribute('data-pending');
            text.data = '';
          }
          update();
          for (const { segment } of graphemesOf(rows[0]!.row.dataset.full!)) {
            for (const { text } of rows) text.appendData(segment);
            yield 105;
          }
        } else {
          yield 650;
          for (const { box } of rows) box.checked = true;
          update();
        }
        yield 1050;
        mark();
        yield 350;
      }
      yield 1900;
    }
  }

  const script = story();
  const button = action.querySelector('span')!;
  const pause = button.textContent;
  const play = pair.dataset.play!;
  let paused: boolean;
  let visible = typeof IntersectionObserver === 'undefined';
  let timer: number;
  let delay = script.next().value;
  function schedule() {
    clearTimeout(timer);
    if (visible && !paused) {
      timer = window.setTimeout(() => {
        delay = script.next().value;
        schedule();
      }, delay);
    }
  }
  function setPaused(value: boolean) {
    if (paused === value) return;
    paused = value;
    button.textContent = paused ? play : pause;
    action.dataset.alternate = paused ? pause : play;
    action.querySelector('path')!.setAttribute('d', paused ? playPath : pausePath);
    schedule();
  }
  action.addEventListener('click', () => setPaused(!paused));
  pair.addEventListener('pointerdown', () => setPaused(true));
  pair.addEventListener('focusin', () => setPaused(true));
  for (const [i, view] of views.entries()) {
    const other = views[1 - i]!;
    view.cursor.setAttribute('aria-hidden', 'true');
    view.field.addEventListener('input', () => {
      setPaused(true);
      other.field.value = view.field.value;
    });
    view.field.addEventListener('scroll', () => {
      if (document.activeElement === view.field) other.field.scrollTop = view.field.scrollTop;
    });
    view.tasks.forEach(({ box }, index) => box.addEventListener('change', () => {
      setPaused(true);
      other.tasks[index]!.box.checked = box.checked;
      update();
    }));
  }
  const observer = visible ? null : new IntersectionObserver(entries => {
    visible = entries.at(-1)!.isIntersecting;
    schedule();
  });
  observer?.observe(pair);
  setPaused(matchMedia('(prefers-reduced-motion: reduce)').matches);
  return () => {
    paused = true;
    observer?.disconnect();
    clearTimeout(timer);
  };
}
