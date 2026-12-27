import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM2 10h20M6 15h4');

const CARDS = [
  { network: 'Visa', chunks: ['4532', '8910', '2345', '6789'], mask: '•••• •••• •••• 6789', exp: '09/29', cvv: '842', cvvMask: '•••' },
  { network: 'Mastercard', chunks: ['5412', '7512', '3412', '3456'], mask: '•••• •••• •••• 3456', exp: '11/28', cvv: '319', cvvMask: '•••' },
  { network: 'Amex', chunks: ['3782', '822463', '10005'], mask: '•••• •••••• 10005', exp: '04/30', cvv: '7412', cvvMask: '••••' },
] as const;

export function render(t: Translate, locale: string) {
  const subtitle = t('alpineTour.vault.sample');
  const first = CARDS[0]!;
  return frame(t, {
    symbol, title: t('alpineFeatures.name.payment-cards'), subtitle,
    hint: `${first.network} · •••• ${first.chunks.at(-1)}`,
    action: t('alpineTour.vault.next'), actionIcon: icon('M4 12h16m-6-6 6 6-6 6'),
    body: `<div class="ex-layout" data-locale="${esc(locale)}" data-show-num="${esc(t('common:cardForm.showNumber'))}"
      data-hide-num="${esc(t('common:cardForm.hideNumber'))}" data-show-cvv="${esc(t('common:cardForm.showCvv'))}"
      data-hide-cvv="${esc(t('common:cardForm.hideCvv'))}">
      ${switcher(subtitle, CARDS.map(card => card.network))}
      <div class="ex-note" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
        <span style="display:inline-flex;align-items:center;gap:8px;min-width:0">
          <span class="ex-badge" data-tone="ok" data-net>${first.network}</span>
          <b style="color:var(--ink)">${esc(t('heroApp.contacts.name'))}</b>
        </span>
        <span style="display:inline-flex;align-items:center;gap:6px;font-size:.86em;color:var(--ink-3)">
          <span>${esc(t('common:cardForm.expiry'))}</span>
          <bdi dir="ltr" data-exp style="color:var(--ink);font-weight:650">${first.exp}</bdi>
        </span>
      </div>
      <div class="ex-vault">
        <div>
          <span>${esc(t('common:cardForm.cardNumber'))}</span>
          <bdi dir="ltr" data-value="${first.chunks.join(' ')}" data-num>${first.mask}</bdi>
          <button type="button" data-toggle-num aria-expanded="false">${esc(t('common:cardForm.showNumber'))}</button>
        </div>
        <div>
          <span>${esc(t('common:cardForm.cvv'))}</span>
          <bdi dir="ltr" data-value="${first.cvv}" data-cvv>${first.cvvMask}</bdi>
          <button type="button" data-toggle-cvv aria-expanded="false">${esc(t('common:cardForm.showCvv'))}</button>
        </div>
      </div>
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
        <button type="button" class="ex-btn-sm" data-step-toggle aria-pressed="false">${esc(t('shell:vaultItem.largeTypeStep'))} · ${esc(t('shell:vaultItem.largeType'))}</button>
        <bdi dir="ltr" class="ex-badge" data-step-count hidden>1 / 4</bdi>
      </div>
      <div class="ex-note" data-step-panel hidden><div class="ex-chips" data-chunks style="justify-content:center"></div></div>
    </div>`,
  });
}

export function mount({ root, status, action }: Controls) {
  const panel = root.querySelector<HTMLElement>('.ex-layout')!;
  const q = <T extends HTMLElement>(sel: string) => panel.querySelector<T>(sel)!;
  const numBtn = q<HTMLButtonElement>('[data-toggle-num]');
  const cvvBtn = q<HTMLButtonElement>('[data-toggle-cvv]');
  const stepBtn = q<HTMLButtonElement>('[data-step-toggle]');
  const stepCount = q('[data-step-count]');
  const stepPanel = q('[data-step-panel]');
  const chunksBox = q('[data-chunks]');
  const fmt = new Intl.NumberFormat(panel.dataset.locale);
  let cardIdx = 0;
  let showNum = false;
  let showCvv = false;
  let stepMode = false;
  let activeChunk = 0;

  function update(announceChunk = false) {
    const card = CARDS[cardIdx]!;
    q('[data-net]').textContent = card.network;
    q('[data-exp]').textContent = card.exp;
    q('[data-num]').textContent = showNum ? card.chunks.join(' ') : card.mask;
    numBtn.textContent = showNum ? panel.dataset.hideNum! : panel.dataset.showNum!;
    numBtn.setAttribute('aria-expanded', String(showNum));
    q('[data-cvv]').textContent = showCvv ? card.cvv : card.cvvMask;
    cvvBtn.textContent = showCvv ? panel.dataset.hideCvv! : panel.dataset.showCvv!;
    cvvBtn.setAttribute('aria-expanded', String(showCvv));
    stepBtn.setAttribute('aria-pressed', String(stepMode));
    stepPanel.hidden = stepCount.hidden = !stepMode;
    if (stepMode) {
      stepCount.textContent = `${fmt.format(activeChunk + 1)} / ${fmt.format(card.chunks.length)}`;
      chunksBox.replaceChildren(...card.chunks.map((chunk, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('aria-pressed', String(i === activeChunk));
        const bdi = document.createElement('bdi');
        bdi.dir = 'ltr';
        bdi.style.fontFamily = 'monospace';
        bdi.textContent = chunk;
        btn.append(bdi);
        btn.addEventListener('click', () => { activeChunk = i; update(true); });
        return btn;
      }));
    }
    status.textContent = announceChunk && stepMode
      ? `${card.network} · ${stepCount.textContent} · ${card.chunks[activeChunk]}`
      : `${card.network} · •••• ${card.chunks.at(-1)}`;
  }

  const select = bindSwitcher(panel, i => { cardIdx = i; showNum = showCvv = false; activeChunk = 0; update(); });
  numBtn.addEventListener('click', () => { showNum = !showNum; update(); });
  cvvBtn.addEventListener('click', () => { showCvv = !showCvv; update(); });
  stepBtn.addEventListener('click', () => { stepMode = !stepMode; activeChunk = 0; update(stepMode); });
  action.addEventListener('click', () => select((cardIdx + 1) % CARDS.length));
  update();
}
