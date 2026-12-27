import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon(swapPath);

export function render(t: Translate, locale: string) {
  const types = [
    t('notes:newMenu.note'),
    t('notes:newMenu.task'),
    t('notes:newMenu.journal'),
    t('notes:newMenu.event'),
  ];
  const dateStr = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(2026, 9, 14));
  const lines = [t('alpine.tickets'), t('alpine.boots'), t('alpine.maps')];
  return frame(t, {
    symbol,
    title: t('alpineFeatures.name.convert-an-item'),
    subtitle: t('shell:noteOptionsMenu.convertTo'),
    hint: types[0]!,
    action: types[1]!,
    actionIcon: icon(swapPath),
    body: `<div class="ex-conv" data-date="${esc(dateStr)}" data-lines="${esc(JSON.stringify(lines))}">
      ${switcher(t('shell:noteOptionsMenu.convertTo'), types)}
      <div class="ex-note ex-conv-card">
        <div class="ex-ro-head"><b>${esc(t('alpine.weekend'))}</b><span class="ex-badge"></span></div>
        <div class="ex-conv-body"></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const wrap = root.querySelector<HTMLElement>('.ex-conv')!;
  const badge = wrap.querySelector<HTMLElement>('.ex-badge')!;
  const body = wrap.querySelector<HTMLElement>('.ex-conv-body')!;
  const tabs = Array.from(wrap.querySelectorAll<HTMLButtonElement>('.ex-choices button'));
  const actionLabel = action.querySelector('span')!;
  const lines: string[] = JSON.parse(wrap.dataset.lines!);
  let kind = 0;

  function draw() {
    badge.textContent = kind === 2 ? wrap.dataset.date! : kind === 3 ? `${wrap.dataset.date} · 08:10` : tabs[kind]!.textContent!;
    body.replaceChildren();
    if (kind === 1) {
      for (const line of lines) {
        const label = document.createElement('label');
        label.className = 'ex-task';
        const box = document.createElement('input');
        box.type = 'checkbox';
        const span = document.createElement('span');
        span.textContent = line;
        label.append(box, span);
        body.append(label);
      }
    } else {
      for (const line of lines) {
        const p = document.createElement('p');
        p.textContent = line;
        body.append(p);
      }
    }
    status.textContent = tabs[kind]!.textContent!;
    actionLabel.textContent = tabs[(kind + 1) % tabs.length]!.textContent!;
  }

  const select = bindSwitcher(wrap, i => {
    kind = i;
    draw();
  });
  action.addEventListener('click', () => select((kind + 1) % tabs.length));
  draw();
}
