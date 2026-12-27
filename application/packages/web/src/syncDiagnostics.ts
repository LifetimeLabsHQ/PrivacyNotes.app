import { isDemoMode } from './demo';
import { currentOwner, PUBKEY_OWNER_KEY } from './localStore';

// The owner moves only after both histories are cleared. A tab that lost
// the vault must ignore later storage events too (syncPauseTabs.test.ts).
let owner = currentOwner();
let generation = 0;
let active: (() => boolean) | null = () => true;
const resets = new Set<() => void>();

export function onDiagnosticsEnd(reset: () => void): void {
  resets.add(reset);
}

export function clearTabDiagnostics(): void {
  generation++;
  for (const reset of resets) reset();
}

export function endDiagnostics(): void {
  active = null;
  clearTabDiagnostics();
}

export function startDiagnostics(account: string | undefined, current: () => boolean): void {
  const next = account ?? currentOwner();
  if (owner !== next) endDiagnostics();
  owner = next;
  active = current;
}

function readable(): boolean {
  if (isDemoMode() || !active?.()) return false;
  return currentOwner(owner) === owner;
}

// Capture before the first wait. A return to the same account is a new
// lifetime, even if the owner marker never moved.
export function diagnosticWriter<T extends unknown[]>(write: (...args: T) => void, account?: string) {
  const started = generation;
  const expected = account ?? owner;
  return (...args: T) => {
    if (started === generation && (!owner || owner === expected) && readable()) write(...args);
  };
}

export function diagnosticHistory<T>(key: string, load: () => T[], notify?: () => void) {
  const empty: T[] = [];
  let entries = readable() ? load() : empty;
  function update(next: T[]) {
    entries = next;
    notify?.();
  }
  onDiagnosticsEnd(() => update(empty));
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (event) => {
      if (event.key !== key && event.key !== PUBKEY_OWNER_KEY && event.key !== null) return;
      update(readable() ? load() : empty);
    });
  }
  return {
    read: () => readable() ? entries : empty,
    write(next: T[]) {
      if (!readable()) return;
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch { /* The in-memory history still works. */ }
      update(next);
    },
    clear() {
      if (!isDemoMode()) {
        try { localStorage.removeItem(key); } catch { /* Clear memory regardless. */ }
      }
      update(empty);
    },
  };
}
