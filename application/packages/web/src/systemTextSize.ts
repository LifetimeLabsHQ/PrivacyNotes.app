/**
 * The iPhone's text size (Dynamic Type). A hidden probe in WebKit's live
 * `-apple-system-body` font gives the factor `--pn-system-text`, which
 * typeScale.css and the editor's `--pn-text-scale` multiply by.
 */

/** `-apple-system-body` at the default (Large) setting. */
const DEFAULT_BODY_PX = 17;
/** The largest factor, Android's largest font size. */
const MAX_SYSTEM_TEXT = 2;

export function initSystemTextSize(): void {
  if (__PN_BUILD_PLATFORM__ !== 'ios') return;
  const probe = document.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.textContent = 'M';
  probe.style.cssText = 'font:-apple-system-body;position:fixed;top:0;left:0;visibility:hidden;pointer-events:none';
  document.body.appendChild(probe);
  const apply = () => {
    const px = parseFloat(getComputedStyle(probe).fontSize);
    if (!(px > 0)) return;
    const factor = Math.min(MAX_SYSTEM_TEXT, px / DEFAULT_BODY_PX);
    document.documentElement.style.setProperty('--pn-system-text', factor.toFixed(3));
  };
  apply();
  // The probe's box changes size with its font, which is the one signal a
  // live change of the system setting gives the page.
  new ResizeObserver(apply).observe(probe);
}
