/**
 * Locale-independent date parsing for Apple Journal HTML exports.
 * `.pageHeader` holds the writer's local date while the filename is UTC;
 * matches integer tokens against `[d-1, d, d+1]` with no month-name tables.
 */

/** Fold any Unicode decimal digit (Arabic-Indic, fullwidth, etc.) to ASCII 0-9. */
function asciiDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (ch) => {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0x30 && cp <= 0x39) return ch;
    let start = cp;
    while (start > 0 && /^\p{Nd}$/u.test(String.fromCodePoint(start - 1))) start--;
    return String((cp - start) % 10);
  });
}

/** Match header integers uniquely against [fromName - 1d, fromName, fromName + 1d]. */
function matchLocalDate(header: string, fromName: Date): Date | null {
  const withoutTime = asciiDigits(header).replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');
  const nums = (withoutTime.match(/\d+/g) ?? []).map(Number);
  if (nums.length !== 2 && nums.length !== 3) return null;
  const hasFourDigitYear = nums.some((n) => n >= 1000);

  const matches: Date[] = [];
  for (const offset of [-1, 0, 1]) {
    const candidate = new Date(fromName.getFullYear(), fromName.getMonth(), fromName.getDate() + offset, 12);
    const cy = candidate.getFullYear();
    const cm = candidate.getMonth() + 1;
    const cd = candidate.getDate();
    const yearToken = hasFourDigitYear ? cy : cy % 100;
    const pool = [...nums];
    const take = (target: number): boolean => {
      const idx = pool.indexOf(target);
      if (idx < 0) return false;
      pool.splice(idx, 1);
      return true;
    };
    if (!take(yearToken)) continue;
    if (nums.length === 3 && !take(cm)) continue;
    if (!take(cd)) continue;
    if (pool.length === 0) matches.push(candidate);
  }
  return matches.length === 1 ? matches[0]! : null;
}

/**
 * Resolve the local calendar date for an entry. Fast path uses `Date.parse`
 * within +/-2 days of the filename date; falls back to `matchLocalDate` for
 * non-English or all-numeric `DD/MM/YYYY` headers. Noon avoids DST midnight skips.
 */
export function entryDate(header: string | null, filename: string): Date {
  const stamp = filename.match(/(\d{4})-(\d{2})-(\d{2})/);
  const fromName = stamp
    ? new Date(Number(stamp[1]), Number(stamp[2]) - 1, Number(stamp[3]), 12)
    : null;

  if (header) {
    const clean = header.replace(/\s+/g, ' ').trim();
    // Avoid `new Date('YYYY-MM-DD')` parsing as UTC midnight and shifting a day back in negative offsets.
    const isoOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
    const parsed = isoOnly
      ? new Date(Number(isoOnly[1]), Number(isoOnly[2]) - 1, Number(isoOnly[3]), 12)
      : new Date(clean);
    if (!Number.isNaN(parsed.getTime())) {
      const local = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 12);
      if (!fromName || Math.abs(local.getTime() - fromName.getTime()) <= 2 * 86400000) {
        return local;
      }
      // A parsed named-month date outside +/-2 days is genuinely far off; only retry all-numeric DD/MM headers.
      if (fromName && (asciiDigits(clean).match(/\d+/g)?.length ?? 0) === 3) {
        const matched = matchLocalDate(clean, fromName);
        if (matched) return matched;
      }
    } else if (fromName) {
      const matched = matchLocalDate(clean, fromName);
      if (matched) return matched;
    }
  }
  return fromName ?? new Date();
}
