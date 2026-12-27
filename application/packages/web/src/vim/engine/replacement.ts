import { cased } from './unicode';

const inCase = (ch: string, to: 'upper' | 'lower') => String.fromCodePoint(cased(ch.codePointAt(0)!, to));

/**
 * What `:s` puts in for one match: `&`, `\0` to `\9`, `\r` or a CR itself, `\t`, and `\u`, `\l`, `\U`, `\L` up
 * to `\e`. `ofLines`: a `\u` waits for what comes behind a line break of the match, as in no text of `substitute()`.
 */
export function expandReplacement(replacement: string, group: (index: number) => string, ofLines = false): string {
  let mode: 'none' | 'upper-all' | 'lower-all' = 'none';
  let nextCharCase: 'none' | 'upper' | 'lower' = 'none';
  let out = '';

  const emit = (chunk: string, found = false): void => {
    for (const ch of chunk) {
      if (found && ofLines && ch === '\n') {
        out += ch;
        continue;
      }
      // It is `gU` that has a capital for this one.
      if (ch === 'ß') out += ch;
      else if (nextCharCase !== 'none') out += inCase(ch, nextCharCase);
      else out += mode === 'none' ? ch : inCase(ch, mode === 'upper-all' ? 'upper' : 'lower');
      nextCharCase = 'none';
    }
  };

  for (let i = 0; i < replacement.length; i++) {
    const ch = replacement[i] ?? '';
    if (ch === '\\' && i + 1 < replacement.length) {
      const next = replacement[i + 1] ?? '';
      i++;
      if (next === 'u') {
        nextCharCase = 'upper';
      } else if (next === 'l') {
        nextCharCase = 'lower';
      } else if (next === 'U') {
        mode = 'upper-all';
      } else if (next === 'L') {
        mode = 'lower-all';
      } else if (next === 'e' || next === 'E') {
        mode = 'none';
        nextCharCase = 'none';
      } else if (next === 'r') {
        emit('\n');
      } else if (next === 't') {
        emit('\t');
      } else if (next === 'n') {
        emit('\n');
      } else if (next === 'b') {
        emit('\b');
      } else if (next >= '0' && next <= '9') {
        emit(group(Number(next)), true);
      } else {
        emit(next);
      }
      continue;
    }

    if (ch === '&') {
      emit(group(0), true);
      continue;
    }

    emit(ch === '\r' ? '\n' : ch);
  }

  return out;
}
