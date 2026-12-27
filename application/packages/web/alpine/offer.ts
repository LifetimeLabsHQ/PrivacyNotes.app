import { dismissOnSite, EARLY_PRICE_BANNER_ID, siteDismissedIds } from '../src/announcements.ts';
import { earlyPriceDaysLeft, EARLY_PRICE_ENDS_AT } from '../src/pricing.ts';
import { offerRegion, updateOfferMetadata, webOffer } from '../src/proOffer.ts';
import { totals, usd } from './receipt.ts';

export function pricing(calc: HTMLElement) {
  const locale = document.documentElement.lang;
  const plurals = new Intl.PluralRules(locale);
  const formatCount = (el: HTMLElement, n: number) =>
    el.dataset[plurals.select(n)]!.replace('{{count}}', n.toLocaleString(locale));
  const boxes = Array.from(calc.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
  const lines = calc.querySelectorAll<HTMLElement>('[data-bills] li');
  const receipt = calc.querySelector<HTMLElement>('.pn-receipt-wrap')!;
  const preview = calc.querySelector<HTMLButtonElement>('.cancel-preview')!;
  const count = calc.querySelector<HTMLElement>('[data-count-label]')!;
  const difference = calc.querySelector<HTMLElement>('[data-difference]')!;
  const total = calc.querySelector<HTMLOutputElement>('[data-total]')!;
  let annual = 0;
  let price = Number(calc.dataset.pro);
  const stamp = receipt.querySelector<HTMLElement>('.pn-receipt-stamp span')!;

  function cancelPreview(active: boolean) {
    receipt.toggleAttribute('data-cancelled', active);
    preview.setAttribute('aria-pressed', String(active));
    if (!active) {
      total.value = usd(annual, locale, true);
      return;
    }
    // The stamp may be interrupted when someone changes their selection.
    const stampIn = stamp.getAnimations().find(a => a instanceof CSSTransition && a.transitionProperty === 'transform');
    if (stampIn) void stampIn.finished.then(() => { total.value = usd(0, locale, true); }, () => {});
    else total.value = usd(0, locale, true);
  }

  function recalculate() {
    let selected = 0;
    annual = 0;
    boxes.forEach((box, i) => {
      const line = lines[i]!;
      line.hidden = !box.checked;
      if (!box.checked) return;
      line.style.setProperty('--i', String(selected++));
      annual += Number(box.value);
    });
    const amounts = totals(annual, price, locale);
    count.textContent = formatCount(count, selected);
    calc.querySelector<HTMLElement>('[data-empty]')!.hidden = selected !== 0;
    calc.querySelector<HTMLElement>('.keep')!.hidden = selected === 0;
    calc.querySelector<HTMLElement>('[data-five]')!.textContent = amounts.five;
    calc.querySelector<HTMLElement>('[data-keep]')!.textContent = amounts.keep;
    difference.textContent = difference.dataset[amounts.difference]!;
    calc.querySelector<HTMLElement>('[data-bar-them]')!.style.width = amounts.them + '%';
    calc.querySelector<HTMLElement>('[data-bar-us]')!.style.width = amounts.us + '%';
    preview.disabled = selected === 0;
    const settle = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : selected * 70 + 120;
    receipt.style.setProperty('--settle', settle + 'ms');
    cancelPreview(false);
  }

  preview.addEventListener('click', () => cancelPreview(!receipt.hasAttribute('data-cancelled')));
  for (const box of boxes) {
    box.disabled = false;
    box.addEventListener('change', () => {
      if (box.checked) {
        for (const other of boxes) if (other !== box && other.name === box.name) other.checked = false;
      }
      recalculate();
    });
  }
  recalculate();

  const banner = document.querySelector<HTMLElement>('.price-notice');
  if (banner) banner.hidden = siteDismissedIds().includes(EARLY_PRICE_BANNER_ID);
  banner?.querySelector('button')!.addEventListener('click', () => {
    dismissOnSite(EARLY_PRICE_BANNER_ID);
    banner.hidden = true;
  });

  // Static HTML can outlive the offer. Recheck on wake and when restoring a tab from history.
  let timer = 0;
  let generation = 0;
  function checkDeadline() {
    const id = ++generation;
    clearTimeout(timer);
    const now = Date.now();
    const days = earlyPriceDaysLeft(now);
    if (days !== null) {
      if (!banner) return;
      const label = formatCount(banner, days);
      for (const el of document.querySelectorAll('[data-days-left]')) el.textContent = label;
      const nextChange = EARLY_PRICE_ENDS_AT - (days - 1) * 86_400_000;
      timer = window.setTimeout(checkDeadline, nextChange - now);
      return;
    }
    for (const el of document.querySelectorAll('[data-early]')) el.remove();
    function show(country: string) {
      if (id !== generation) return;
      const offer = webOffer(country, false, now);
      price = offer.usd;
      calc.dataset.pro = String(price);
      for (const el of calc.querySelectorAll('[data-pro-price]')) el.textContent = usd(price, locale, !Number.isInteger(price));
      document.querySelector('[data-local-offer]')!.textContent = offer.current;
      const note = document.querySelector<HTMLElement>('[data-offer-note]')!;
      note.textContent = offer.future ? note.dataset.future!.replace('{{price}}', offer.future) : '';
      updateOfferMetadata(offer);
      recalculate();
    }
    show('');
    if (!document.hidden && !location.search.includes('demo=1') && location.hostname !== 'try.privacynotes.app') {
      void offerRegion().then(show);
    }
  }
  window.addEventListener('pageshow', checkDeadline);
  document.addEventListener('visibilitychange', checkDeadline);
  checkDeadline();
}
