/**
 * Contents of the downloadable recovery-phrase file. The onboarding screen
 * and the security pane both write it, so the layout lives in one place.
 * Saving stays with the callers: the file decrypts the whole vault, so each
 * one keeps it away from `navigator.share`.
 */

export const PHRASE_FILE_NAME = 'privacynotes-recovery-phrase.txt';

/** The list is for copying onto paper. The plain line lets people paste
 *  the words without the numbers, which would invalidate the phrase. */
export function buildPhraseFile(
  phrase: string,
  strings: { title: string; oneLine: string; footer: string },
): string {
  return [
    strings.title,
    '',
    ...phrase.split(' ').map((w, i) => `${i + 1}. ${w}`),
    '',
    strings.oneLine,
    phrase,
    '',
    strings.footer,
    '',
  ].join('\n');
}
