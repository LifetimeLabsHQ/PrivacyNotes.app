import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2');

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.link-controls');
  const hints = ['previewPlain', 'previewClick', 'previewModifier'].map(key => t('settings:overview.' + key));
  return frame(t, {
    symbol, title, subtitle: t('settings:overview.linkSettings'), hint: hints[0]!,
    action: t('alpineExamples.linkControls.simulate'), actionIcon: icon('M5 19 19 5M7 5h12v12'),
    body: `<div class="ex-lctrl" lang="${esc(locale)}" data-hints="${esc(JSON.stringify(hints))}">
      ${switcher(title, [t('settings:appearance.copyFormatPlain'), t('alpineExamples.linkControls.single'), t('alpineExamples.linkControls.modifier')])}
      <div class="ex-note ex-layout">
        <b>PrivacyNotes</b>
        ${['https://privacynotes.app/help', 'hi@example.org'].map(value =>
          `<span dir="ltr" contenteditable="plaintext-only" spellcheck="false">${value}</span>`).join('')}
        <div hidden>${esc(t('importExport:preview.previewLabel'))} · <bdi dir="ltr"></bdi></div>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-lctrl')!;
  const hints: string[] = JSON.parse(panel.dataset.hints!);
  const links = panel.querySelectorAll<HTMLElement>('.ex-note span');
  const preview = panel.querySelector('bdi')!;
  const banner = preview.parentElement!;
  let target = links[0]!;
  let mode = 0;

  function open(link: HTMLElement) {
    preview.textContent = link.textContent;
    banner.hidden = false;
    status.textContent = banner.textContent;
  }
  const select = bindSwitcher(panel, index => {
    mode = index;
    banner.hidden = true;
    status.textContent = hints[mode]!;
    links.forEach(link => {
      link.setAttribute('contenteditable', mode ? 'false' : 'plaintext-only');
      if (mode) link.setAttribute('role', 'link');
      else link.removeAttribute('role');
      link.tabIndex = 0;
    });
  });
  select(0);
  links.forEach(link => {
    link.onfocus = () => { target = link; };
    link.onclick = event => {
      target = link;
      if (!mode) return;
      if (mode === 2 && !event.metaKey && !event.ctrlKey) {
        banner.hidden = true;
        status.textContent = hints[2]! + ' ' + link.textContent;
      } else open(link);
    };
    link.onkeydown = event => {
      if (mode && event.key === 'Enter') open(link);
    };
  });
  action.onclick = () => {
    select(2);
    open(target);
  };
}
