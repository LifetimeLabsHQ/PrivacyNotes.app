import { FONT_FAMILIES, HIGHLIGHT_COLORS, TEXT_COLORS, isEditorFontSize } from './editorColors';
import { isInlineCustomFontStack } from './noteFont';

/**
 * Pasted HTML keeps only styling that is one of the editor's own choices.
 * Google Docs and Word write a color, font and size on every run: black text
 * is unreadable on the dark theme, and Arial 11pt ignores the note's own font.
 * The editor's own copy carries the document itself and never comes here.
 */

/** A colour as the browser spells it once parsed, so `#e03131` matches `rgb(224, 49, 49)`. */
function canonicalColor(value: string, probe: HTMLElement): string {
  probe.style.color = '';
  probe.style.color = value;
  return probe.style.color;
}

const canonicalFont = (value: string): string => value.replace(/["']/g, '').replace(/\s*,\s*/g, ',').trim().toLowerCase();

export function keepPaletteStyles(html: string): string {
  if (!/style\s*=/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const probe = doc.createElement('span');
  const textColors = new Set(TEXT_COLORS.map((c) => canonicalColor(c.value, probe)));
  const highlightColors = new Set(
    HIGHLIGHT_COLORS.flatMap((c) => (c.value ? [canonicalColor(c.value, probe)] : [])),
  );
  const fonts = new Set(FONT_FAMILIES.map((f) => canonicalFont(f.value)));

  doc.body.querySelectorAll<HTMLElement>('[style]').forEach((el) => {
    const { style } = el;
    if (style.color && !textColors.has(canonicalColor(style.color, probe))) style.removeProperty('color');
    if (style.fontFamily && !fonts.has(canonicalFont(style.fontFamily)) && !isInlineCustomFontStack(style.fontFamily)) {
      style.removeProperty('font-family');
    }
    if (style.fontSize && !isEditorFontSize(style.fontSize)) style.removeProperty('font-size');
    if (el.tagName === 'MARK' && style.backgroundColor && !highlightColors.has(canonicalColor(style.backgroundColor, probe))) {
      style.removeProperty('background-color');
    }
    if (style.length) el.setAttribute('style', style.cssText);
    else el.removeAttribute('style');
  });
  return doc.body.innerHTML;
}
