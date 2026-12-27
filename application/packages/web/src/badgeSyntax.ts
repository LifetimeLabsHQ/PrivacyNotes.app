import { CALLOUT_COLORS, type CalloutType } from './calloutKeywords';
import { isInlineIconId } from './editorIconSyntax';
import { PALETTE } from './editorColors';
import { isLookColor, type LookColor } from './itemStyles';

export interface Badge {
  type: CalloutType;
  label: string;
  icon: string;
  color?: LookColor | null;
}

export function badgeColor({ type, color }: Badge): string {
  return isLookColor(color) ? PALETTE[color] : CALLOUT_COLORS[type].color;
}

export function badgeType(type: string): type is CalloutType {
  return type !== 'column' && Object.hasOwn(CALLOUT_COLORS, type) && !!CALLOUT_COLORS[type as CalloutType].color;
}

// Keep punctuation out of table separators, links, code and mark delimiters.
export const BADGE_RE = /:badge\[([a-z]+)(?:\+([a-z]+))?(?:@([a-zA-Z0-9%.-]+))?:([^[\]\r\n]+)\]/g;
const atStart = new RegExp('^' + BADGE_RE.source);

export function badgeMarkdown({ type, label, icon, color }: Badge): string {
  const text = label.replace(/[%[\]|\\`$<>&"*~_^=:#]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `:badge[${type}${isLookColor(color) ? '+' + color : ''}${icon ? '@' + encodeURIComponent(icon) : ''}:${text}]`;
}

export function readBadge(source: string): Badge | null {
  const m = atStart.exec(source);
  if (!m || m[0] !== source || !badgeType(m[1]!)) return null;
  if (/[\p{Cc}]/u.test(source)) return null;
  try {
    const color = m[2];
    if (color !== undefined && !isLookColor(color)) return null;
    const icon = decodeURIComponent(m[3] ?? '');
    if (icon && !isInlineIconId(icon) && !/^emoji:[^\s\p{Cc}]+$/u.test(icon)) return null;
    const label = decodeURIComponent(m[4]!);
    if (!label.trim() || /[\p{Cc}]/u.test(label)) return null;
    return { type: m[1] as CalloutType, icon, label, ...(color ? { color } : {}) };
  } catch {
    return null;
  }
}
