import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M9 3H3v6M15 3h6v6M3 15v6h6M21 15v6h-6M7 8h10v8H7z');

type Region = [x: number, y: number, width: number, height: number];
const presets: Region[] = [[12, 12, 396, 40], [12, 64, 240, 120], [264, 64, 144, 120]];

export function render(t: Translate, locale: string) {
  const title = t('alpineFeatures.name.capture-page-area');
  const labels = [t('alpineExamples.clipper.header'), t('looks:icons.chart-line'), t('shell:vaultItem.badgeCard')];
  return frame(t, {
    symbol, title, subtitle: t('extension:clip.cropHelp'), hint: t('extension:clip.selection'),
    action: t('extension:clip.screenshot'), actionIcon: symbol,
    body: `<div class="ex-crop" lang="${esc(locale)}">
      ${switcher(title, labels)}
      <svg viewBox="0 0 420 196" width="100%" aria-hidden="true">
        <g fill="var(--paper)">
          <rect width="420" height="196" rx="12"/>
          <rect x="12" y="12" width="396" height="40" rx="8" fill="var(--sheet)"/>
          <circle cx="32" cy="32" r="10" fill="var(--tint)"/>
          <path d="M54 32h80m142 0h38m18 0h20m18 0h18" stroke="var(--ink-2)" stroke-width="6" stroke-linecap="round"/>
          <rect x="12" y="64" width="240" height="120" rx="8" fill="var(--tint-wash)"/>
          <path d="M28 90h208M28 124h208M28 158h208" stroke="var(--rule-2)"/>
          <path d="M28 150l42-33 30 12 55-39 30 21 51-28v85H28z" fill="var(--tint)" opacity=".18"/>
          <path d="M28 150l42-33 30 12 55-39 30 21 51-28" fill="none" stroke="var(--tint-ink)" stroke-width="4" stroke-linejoin="round"/>
          <rect x="264" y="64" width="144" height="120" rx="8" fill="var(--sheet)"/>
          <path d="M280 85h72" stroke="var(--ink)" stroke-width="8"/>
          <path d="M280 105h110m-110 14h94m-94 14h104" stroke="var(--ink-3)" stroke-width="5"/>
          <rect x="280" y="151" width="52" height="17" rx="8" fill="var(--tint)"/>
        </g>
        <path fill="#08172e" opacity=".38" fill-rule="evenodd"/>
        <rect fill="none" stroke="var(--tint-ink)" stroke-width="2" vector-effect="non-scaling-stroke"/>
      </svg>
      <div class="ex-note" hidden>
        <svg overflow="hidden" aria-hidden="true"></svg>
        <span>${esc(t('alpineSite.screenshot'))} <bdi class="ex-badge" dir="ltr"></bdi></span>
      </div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const crop = root.querySelector<HTMLElement>('.ex-crop')!;
  const page = crop.querySelector('svg')!;
  const shade = page.querySelector(':scope > path')!;
  const outline = page.querySelector(':scope > rect')!;
  const snapshot = crop.querySelector<HTMLElement>('.ex-note')!;
  const preview = snapshot.querySelector('svg')!;
  const selection = status.textContent;
  const number = new Intl.NumberFormat(crop.lang);
  let region: Region;
  let dimensions: string;
  function show(next: Region) {
    region = next;
    const [x, y, w, h] = next;
    shade.setAttribute('d', `M0 0H420V196H0Z M${x} ${y}h${w}v${h}h-${w}Z`);
    ['x', 'y', 'width', 'height'].forEach((name, i) => outline.setAttribute(name, String(next[i])));
    dimensions = `${number.format(w)} × ${number.format(h)} px`;
    status.textContent = `${selection} · \u2066${dimensions}\u2069`;
    snapshot.hidden = true;
  }
  const select = bindSwitcher(crop, index => {
    if (presets[index]) show(presets[index]);
  });
  select(1);
  function point(event: PointerEvent) {
    const box = page.getBoundingClientRect();
    const x = Math.round((event.clientX - box.left) / box.width * 420);
    const y = Math.round((event.clientY - box.top) / box.height * 196);
    return { x: Math.max(0, Math.min(420, x)), y: Math.max(0, Math.min(196, y)) };
  }
  let start: { x: number; y: number; id: number } | undefined;
  page.onpointerdown = event => {
    if (start || event.button !== 0) return;
    page.setPointerCapture(event.pointerId);
    start = { ...point(event), id: event.pointerId };
  };
  page.onpointermove = page.onpointerup = event => {
    if (!start || start.id !== event.pointerId) return;
    const { x, y } = point(event);
    if (x !== start.x && y !== start.y) {
      select(-1);
      show([Math.min(x, start.x), Math.min(y, start.y), Math.abs(x - start.x), Math.abs(y - start.y)]);
    }
    if (event.type === 'pointerup') start = undefined;
  };
  page.onlostpointercapture = page.onpointercancel = event => {
    if (start?.id === event.pointerId) start = undefined;
  };
  action.onclick = () => {
    const [, , width, height] = region;
    const scale = Math.min(112 / width, 68 / height);
    preview.setAttribute('width', String(width * scale));
    preview.setAttribute('height', String(height * scale));
    preview.setAttribute('viewBox', region.join(' '));
    preview.replaceChildren(page.querySelector('g')!.cloneNode(true));
    snapshot.querySelector('bdi')!.textContent = dimensions;
    snapshot.hidden = false;
    status.textContent = snapshot.textContent!.trim();
  };
}
