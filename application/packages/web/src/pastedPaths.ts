/**
 * A Windows path pasted as text keeps every backslash. Markdown reads `\_`
 * as an escape (`C:\Docs\_Test` would paste as `C:\Docs_Test`), so a raw
 * path's backslashes are doubled first. A path holding `\\`, or code, stays.
 */
export function keepWindowsPathBackslashes(text: string): string {
  if (!text.includes('\\')) return text;
  let fence: string | null = null;
  return text
    .split('\n')
    .map((line) => {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length && /^ {0,3}(`{3,}|~{3,})\s*$/.test(line)) fence = null;
        return line;
      }
      if (marker) {
        fence = marker;
        return line;
      }
      if (/^(?: {4}|\t)/.test(line)) return line;
      return keepInLine(line);
    })
    .join('\n');
}

/** A drive (`C:\`) or a network share (`\\server`), after a line start, a
 *  space, a quote or `(`. */
const PATH_START = /(?<=^|[\s"'(])(?:[A-Za-z]:\\|\\\\(?=[^\\\s]))/g;
/** What ends a path: what no Windows path can hold, and a backtick. */
const PATH_STOP = /[\r\t<>"|?*`]/g;

function keepInLine(line: string): string {
  let out = '';
  let from = 0;
  PATH_START.lastIndex = 0;
  for (let m = PATH_START.exec(line); m; m = PATH_START.exec(line)) {
    const start = m.index;
    PATH_STOP.lastIndex = start + m[0].length;
    const stop = PATH_STOP.exec(line);
    const end = stop ? stop.index : line.length;
    const path = line.slice(start, end);
    // A share's own `\\` opens it; any other `\\` says this is Markdown.
    const body = m[0].startsWith('\\\\') ? path.slice(2) : path;
    if (!body.includes('\\\\')) {
      // A backslash right before the stop escapes that character, not a path.
      const last = path.endsWith('\\') && stop && stop[0] !== '\r' ? path.length - 1 : path.length;
      out += line.slice(from, start) + path.slice(0, last).replace(/\\/g, '\\\\') + path.slice(last);
      from = end;
    }
    PATH_START.lastIndex = end;
  }
  return out + line.slice(from);
}
