import {
  charAt,
  clampNormalCol,
  isBlankChar,
  lastCharStart,
  prevCharPos,
} from './unicode';

export function firstNonBlankInText(text: string): number {
  let i = 0;
  while (i < text.length && isBlankChar(text[i] ?? '')) i++;
  return clampNormalCol(text, i);
}

export function lastNonBlankInText(text: string): number {
  if (text.length === 0) return 0;
  let i = lastCharStart(text);
  while (i > 0 && isBlankChar(charAt(text, i))) {
    i = prevCharPos(text, i);
  }
  return i;
}
