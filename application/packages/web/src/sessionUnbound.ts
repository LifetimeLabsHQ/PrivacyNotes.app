/**
 * Refusal of a session with no device binding: `session_unbound`, never
 * `mfa_required`, because only a registration repairs it (auth.tsx runs it).
 * Imports nothing, so device and sync code report without a cycle.
 */

/** A pass that met the refusal stops with this, so its catch can register again. */
export class SessionUnboundError extends Error {
  constructor() {
    super('session_unbound');
    this.name = 'SessionUnboundError';
  }
}

/** The refusal as PostgREST hands it to supabase-js (the message under PT403),
 *  or an edge function's body. Anything else is an ordinary failure. */
export function isSessionUnboundRefusal(error: unknown): boolean {
  if (error instanceof SessionUnboundError) return true;
  if (!error || typeof error !== 'object') return false;
  const e = error as { message?: unknown; code?: unknown; error?: unknown };
  return (e.message === 'session_unbound' && e.code === 'PT403') || e.error === 'session_unbound';
}

let answer: (() => Promise<boolean>) | null = null;

/** auth.tsx sets the one answer: register this device again. Returns the unset. */
export function answerSessionUnbound(fn: () => Promise<boolean>): () => void {
  answer = fn;
  return () => {
    if (answer === fn) answer = null;
  };
}

/** Asks for the registration. True once it ran and the session is bound. */
export function reportSessionUnbound(): Promise<boolean> {
  return answer ? answer().catch(() => false) : Promise.resolve(false);
}
