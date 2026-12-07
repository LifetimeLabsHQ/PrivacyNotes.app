/**
 * Recent in Gender and Language: values written by hand on saved personas,
 * offered again. The persona index gives every value, newest first; a value
 * on the field's own list is a choice, not a written one, in any case.
 * Spec: docs/contrib/personas.md (section 15.1)
 */

/** The values of `values` not on `listed` (trimmed, ignoring case), in order,
 *  at most `max`. One that is `current` but for case or spaces is `current`
 *  exactly, so the persona's own row carries its check. With `joined` (the
 *  Language die's "German, Portuguese"), a value made only of listed ones is
 *  listed too. A value of nothing but commas and spaces is no value. */
export function writtenRecent(
  values: readonly string[],
  listed: readonly string[],
  current = '',
  { max = 5, joined = false }: { max?: number; joined?: boolean } = {},
): string[] {
  const key = (v: string) => v.trim().toLowerCase();
  const onList = new Set(listed.map(key));
  const isListed = (k: string) => onList.has(k) || (joined && k.split(',').map((part) => part.trim()).filter(Boolean).every((part) => onList.has(part)));
  const mine = key(current);
  const out: string[] = [];
  for (const v of values) {
    if (out.length >= max) break;
    const k = key(v);
    if (!k.replace(/[,\s]/g, '') || isListed(k)) continue;
    out.push(k === mine ? current : v.trim());
  }
  return out;
}
