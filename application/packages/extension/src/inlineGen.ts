/** Shared password/alias generation and password colorization helpers used by
 *  both the inline autofill menu and Extension Ninja. */
import { BIP39_WORDS } from '@notes/shared';
import { generateFrom, parseAliasDomain, parseAliasEmail, usernameOptions, type PwGen } from '@web/passwordGen';
import { passwordCharClass } from '@web/PasswordText';
import type { PasswordSegment } from './inlineTypes';
import { proHint } from './logins';
import { readPrefs } from './prefs';

/** Convert a generated password into character-class segments matching PasswordText.tsx. */
export function colorizePassword(pw: string): PasswordSegment[] {
  const out: PasswordSegment[] = [];
  for (const ch of pw) {
    const cls = passwordCharClass(ch);
    const prev = out[out.length - 1];
    if (prev && prev.cls === cls) prev.text += ch;
    else out.push({ text: ch, cls });
  }
  return out;
}

export function aliasOptions(gen: PwGen, synced: { aliasEmail?: string; aliasDomain?: string } | null) {
  const aliasEmail = gen.aliasEmail || synced?.aliasEmail || '';
  const aliasDomain = gen.aliasDomain || synced?.aliasDomain || '';
  if (gen.aliasStyle === 'plus' ? !parseAliasEmail(aliasEmail) : !parseAliasDomain(aliasDomain)) return null;
  return { ...usernameOptions(gen), kind: 'alias' as const, aliasEmail, aliasDomain };
}

export async function generateCandidatePassword(): Promise<string> {
  const [{ pwGen }, pro] = await Promise.all([readPrefs(), proHint()]);
  const effective = pwGen.mode === 'passphrase' && !pro ? { ...pwGen, mode: 'password' as const } : pwGen;
  return generateFrom(effective, BIP39_WORDS);
}
