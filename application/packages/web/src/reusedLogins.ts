import { createContext } from 'react';
import { domainFromUrlString } from './favicon';
import { loginsToRate } from './loginBody';
import type { LinkedLogin } from './personaLinks';

type SavedLogin = { id: string; updatedAt: string };
type ListedNote = SavedLogin & { type?: string; title?: string | null; body: string };

export const ReusedLoginsContext = createContext<(note: SavedLogin) => LinkedLogin[]>(() => []);

/** Share one parse with the Vault filters. A login opened elsewhere can ask
 *  for matches without waiting for a Vault visit or reading a previous space. */
export function createVaultLogins(notes: readonly ListedNote[], gatedIdsKey: string, session?: AbortSignal) {
  let logins: ReturnType<typeof loginsToRate> | undefined;
  function parse() {
    const gated = new Set(gatedIdsKey.split(' '));
    return loginsToRate(notes, (id) => gated.has(id));
  }

  function read() {
    if (session?.aborted) return [];
    return logins ??= parse();
  }

  function release() {
    if (session?.aborted && logins) logins.length = 0;
    logins = undefined;
  }

  function matches({ id, updatedAt }: SavedLogin): LinkedLogin[] {
    if (session?.aborted) return [];
    // An editor outside the Vault only needs the matches, never a retained pool.
    const pool = logins ?? parse();
    const current = pool.find((l) => l.id === id && l.updatedAt === updatedAt);
    if (!current) return [];
    const others = new Map<string, LinkedLogin>();
    for (const login of pool) {
      if (login.id === id || login.password !== current.password) continue;
      others.set(login.id, { id: login.id, title: '', username: login.username, site: domainFromUrlString(login.url) });
    }
    if (!others.size) return [];
    for (const note of notes) {
      const other = others.get(note.id);
      if (other) other.title = note.title || other.site;
    }
    return [...others.values()].sort((a, b) => a.title.localeCompare(b.title) || a.username.localeCompare(b.username));
  }

  return { read, release, matches };
}
