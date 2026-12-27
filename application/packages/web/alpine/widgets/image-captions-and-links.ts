import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { normalizeUrl } from '../../src/linkBody.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16v12H4zM4 15l5-5 4 4 3-3 4 4M8 21h8');
const link = icon('M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2');
const widths = [45, 75, 100];

export function render(t: Translate, locale: string) {
  const percent = new Intl.NumberFormat(locale, { style: 'percent' });
  const sizes = [t('editor:font.sizes.small'), t('editor:columns.borderMedium'), t('settings:appearance.contentWidthFull')];
  const caption = esc(t('alpine.sampleLake'));
  return frame(t, {
    symbol, title: t('alpineFeatures.name.image-captions-and-links'), subtitle: t('alpine.weekend'),
    hint: t('media:image.widthAria'), action: t('editor:toolbar.addLink'), actionIcon: link,
    body: `<div class="ex-imgcap" data-remove="${esc(t('editor:link.menuRemove'))}" data-invalid="${esc(t('editor:link.errorInvalidUrl'))}">
      <div class="ex-note">
        <b>${esc(t('alpine.weekend'))}</b>
        <figure>
          <a target="_blank" rel="noopener noreferrer">
            <img src="/onboarding/alpine-lake.webp" loading="lazy" alt="${esc(t('alpine.lakeAlt'))}">
            <span class="ex-badge" hidden>${link}</span>
          </a>
          <figcaption dir="auto">${caption}</figcaption>
        </figure>
      </div>
      <div class="ex-chips" role="group" aria-label="${esc(t('media:image.widthAria'))}">
        ${widths.map((width, i) => `<button type="button" aria-pressed="${i === 1}">${esc(sizes[i]!)} ${percent.format(width / 100)}</button>`).join('')}
      </div>
      ${switcher(t('editor:toolbar.align'), [t('editor:align.left'), t('editor:align.center'), t('editor:align.right')])}
      <label class="ex-text">${esc(t('media:image.captionLabel'))}<input dir="auto" value="${caption}" placeholder="${esc(t('media:image.captionPlaceholder'))}"></label>
      <label class="ex-text">${esc(t('editor:link.urlLabel'))}<input type="url" dir="ltr" autocomplete="off" placeholder="${esc(t('editor:link.urlPlaceholder'))}"></label>
    </div>`,
  });
}

export function mount({ root, action, status }: Controls) {
  const box = root.querySelector<HTMLElement>('.ex-imgcap')!;
  const figure = box.querySelector('figure')!;
  const anchor = box.querySelector('a')!;
  const badge = anchor.querySelector('span')!;
  const caption = box.querySelector('figcaption')!;
  const input = box.querySelector('input')!;
  const url = box.querySelector<HTMLInputElement>('[type="url"]')!;
  const sizes = box.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const actionLabel = action.querySelector('span')!;
  const add = actionLabel.textContent;
  let size = 1;
  function resize(index: number) {
    size = index;
    figure.style.width = widths[index] + '%';
    sizes.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    updateLink();
  }
  function updateLink() {
    const href = normalizeUrl(url.value);
    const invalid = !!url.value.trim() && !href;
    if (href) anchor.href = href;
    else anchor.removeAttribute('href');
    badge.hidden = !href;
    url.setAttribute('aria-invalid', String(invalid));
    status.textContent = invalid ? box.dataset.invalid! : sizes[size]!.textContent;
    actionLabel.textContent = href ? box.dataset.remove! : add;
  }
  sizes.forEach((button, i) => { button.onclick = () => resize(i); });
  bindSwitcher(box, i => {
    figure.style.marginLeft = i === 0 ? '0' : 'auto';
    figure.style.marginRight = i === 2 ? '0' : 'auto';
  })(1);
  input.oninput = () => {
    caption.textContent = input.value;
    caption.hidden = !input.value.trim();
  };
  url.oninput = updateLink;
  action.onclick = () => {
    if (url.getAttribute('aria-invalid') === 'true') {
      url.select();
      return;
    }
    url.value = anchor.hasAttribute('href') ? '' : 'https://privacynotes.app/';
    updateLink();
  };
  resize(size);
}
