import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { frame, icon, task, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M16 3 8 21M3 7h5m8 10h5');

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.slash-commands');
  const commands = [
    ['badge', t('editor:badge.tab'), `<span class="ex-badge">${esc(t('alpineTour.board.trail'))}</span>`],
    ['callout', t('editor:callout.label'), `<aside><b>${esc(t('editor:callout.types.tip'))}</b> ${esc(t('alpine.maps'))}</aside>`],
    ['table', t('editor:toolbar.table'), `<table class="ex-costs"><tbody>
      <tr><th scope="row">${esc(t('looks:icons.train'))}</th><td><bdi>08:10</bdi></td></tr>
      <tr><th scope="row">${esc(t('alpineExamples.ninja.picnic'))}</th><td><bdi>12:30</bdi></td></tr>
    </tbody></table>`],
    ['checklist', t('notes:canvas.tools.checklist'), task(t('alpine.boots'))],
    ['date', t('notes:templates.token.date'), '<time></time>'],
  ] as const;
  return frame(t, {
    symbol, title, subtitle: t('alpine.tryTyping'), hint: '/badge',
    action: t('editor:toolbar.insert'), actionIcon: icon('M4 12h16M12 4v16'),
    body: `<div class="ex-slash ex-layout" lang="${esc(locale)}" data-clear="${esc(t('editor:doodle.clear'))}">
      <label class="ex-text"><input dir="ltr" value="/" aria-label="${esc(title)}" autocomplete="off" spellcheck="false"></label>
      <div class="ex-chips" role="group" aria-label="${esc(title)}">
        ${commands.map(([name, label], i) => `<button type="button" value="${name}" aria-pressed="${i === 0}">${esc(label)}</button>`).join('')}
        <span hidden>${esc(t('common:state.noResults'))}</span>
      </div>
      <div class="ex-note"><b>${esc(t('alpine.weekend'))}</b><div class="ex-layout"></div></div>
      ${commands.map(([name, , block]) => `<template data-command="${name}"><div>${block}</div></template>`).join('')}
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-slash')!;
  const input = panel.querySelector('input')!;
  const buttons = Array.from(panel.querySelectorAll('button'));
  const empty = panel.querySelector<HTMLElement>('.ex-chips span')!;
  const canvas = panel.querySelector<HTMLElement>('.ex-note .ex-layout')!;
  const label = action.querySelector('span')!;
  const insertLabel = label.textContent;
  let matches = buttons;
  let selected = 0;

  function highlight(index: number) {
    selected = index;
    buttons.forEach(button => button.setAttribute('aria-pressed', String(button === matches[index])));
    status.textContent = matches[index] ? '/' + matches[index].value : empty.textContent;
  }

  function filter() {
    const query = input.value.trim().replace(/^\/+/, '').toLocaleLowerCase(panel.lang);
    matches = buttons.filter(button => {
      button.hidden = !button.value.startsWith(query) && !button.textContent.toLocaleLowerCase(panel.lang).startsWith(query);
      return !button.hidden;
    });
    empty.hidden = matches.length > 0;
    action.disabled = !matches.length;
    highlight(0);
  }

  function resetInput() {
    input.value = '/';
    filter();
    const full = canvas.childElementCount === 4;
    input.disabled = full;
    buttons.forEach(button => { button.disabled = full; });
    label.textContent = full ? panel.dataset.clear! : insertLabel;
    action.querySelector('svg')!.style.transform = full ? 'rotate(45deg)' : '';
    (full ? action : input).focus({ preventScroll: true });
  }

  function insert(button: HTMLButtonElement | undefined) {
    if (!button || button.disabled) return;
    const template = panel.querySelector<HTMLTemplateElement>(`template[data-command="${button.value}"]`)!;
    const block = template.content.cloneNode(true) as DocumentFragment;
    const time = block.querySelector('time');
    if (time) time.textContent = new Intl.DateTimeFormat(panel.lang, { dateStyle: 'long' }).format(new Date());
    canvas.append(block);
    resetInput();
    status.textContent = `${button.textContent} · ${canvas.childElementCount}/4`;
  }

  buttons.forEach(button => { button.onclick = () => insert(button); });
  input.oninput = filter;
  input.onkeydown = event => {
    if (event.isComposing || !matches.length) return;
    if (event.key === 'Enter') insert(matches[selected]);
    else if (event.key === 'ArrowDown') highlight((selected + 1) % matches.length);
    else if (event.key === 'ArrowUp') highlight((selected + matches.length - 1) % matches.length);
    else return;
    event.preventDefault();
  };
  action.onclick = () => {
    if (!input.disabled) return insert(matches[selected]);
    canvas.replaceChildren();
    resetInput();
  };
}
