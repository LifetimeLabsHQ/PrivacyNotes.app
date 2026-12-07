/**
 * The fill script's two doors. `probe` says what this frame could fill, with
 * no secret in the question or the answer. `fill` gets one login and writes
 * it. After a username-only fill it can wait in this page for the password
 * field of the same sign-in and write that once.
 * Spec: docs/internal/plans/click-to-fill.md (sections 3.2, 3.6 and 3.7)
 */
import { activeElement, readIdentityControls, readPage, type FormControl } from './read';
import { analyzeIdentity, resolveIdentityValue, type IdentitySlot } from './identityRules';
import { analyze, classifyFocusedField, type Plan } from './rules';
import type {
  FillPart,
  FillReason,
  FillRequest,
  FrameReport,
  FrameResult,
  IdentityFillRequest,
  IdentityFrameResult,
  IdentityProbeReport,
  NewPasswordFillRequest,
} from './types';
import { focusField, writeBoxes, writeDate, writeField, writeSelect, writeTextarea, type WriteResult } from './write';

// Spec: docs/internal/plans/click-to-fill.md (section 3.7)
const FILL_WAIT_MS = 120_000;
const WATCH_EVERY_MS = 150;
const WATCH_POLL_MS = 1000;
// Spec: docs/internal/plans/click-to-fill.md (section 3.6)
const MIN_FRAME_WIDTH = 40;
const MIN_FRAME_HEIGHT = 15;

// Spec: docs/internal/plans/click-to-fill.md (section 4.6)
const FIELD_GAP_MS = 20;

const WATCHED = ['type', 'class', 'style', 'hidden', 'disabled', 'readonly', 'aria-hidden', 'aria-disabled', 'aria-readonly', 'inert'];

const gap = (ms = FIELD_GAP_MS): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A frame the script never works in: sandboxed, or too small to be a form. */
function refusedFrame(view: Window): boolean {
  if ((view as { origin?: string }).origin === 'null') return true;
  try {
    const sandbox = view.frameElement?.getAttribute('sandbox');
    if (sandbox != null && !(sandbox.includes('allow-scripts') && sandbox.includes('allow-same-origin'))) return true;
  } catch {
    // A frame of another origin cannot see its own frame element (it reads
    // null there): the background drops a sub-frame whose own scripts do not
    // run (`scriptedFrames` in fillRun.ts, beta #217).
  }
  return view !== view.top && (view.innerWidth < MIN_FRAME_WIDTH || view.innerHeight < MIN_FRAME_HEIGHT);
}

function planOf(doc: Document): { plan: Plan; active: Element | null } {
  const active = activeElement(doc);
  return { plan: analyze(readPage(doc), active), active };
}

/** The page shows an account, and it is not this login's. Compared only
 *  when both are an email or neither is: a site can show the email of an
 *  account whose login is saved under a short name. */
function otherAccount(identities: readonly string[], username: string): boolean {
  if (!username.trim()) return false;
  const kind = username.includes('@');
  const comparable = identities.filter((v) => v.includes('@') === kind);
  return comparable.length > 0 && !comparable.some((v) => same(v, username));
}

export function probe(doc: Document): FrameReport | null {
  const view = doc.defaultView;
  if (!view || refusedFrame(view)) return null;
  const { plan, active } = planOf(doc);
  const targets = [plan.username, plan.password, ...(plan.code ?? [])].filter((f) => !!f);
  const focused = !!active && targets.some((f) => f.el === active || f.group.fields.some((g) => g.el === active));
  return { step: plan.step, sure: plan.sure, focused, code: !!plan.code, reason: plan.reason };
}

let stopWatch: (() => void) | null = null;

/** Wait for the password step of the sign-in the username was written for. */
function watch(doc: Document, username: string, password: string): void {
  stopWatch?.();
  const view = doc.defaultView;
  if (!view) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  const stop = (): void => {
    observer.disconnect();
    clearInterval(poll);
    clearTimeout(limit);
    clearTimeout(timer);
    view.removeEventListener('pagehide', stop);
    stopWatch = null;
  };
  const look = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      const { plan } = planOf(doc);
      if (plan.step === 'none' && plan.reason === 'signup') return stop();
      if (plan.step !== 'login' || !plan.password) return;
      // The page moved to another account, or shows a fresh form: not ours to finish.
      if (otherAccount(plan.identities, username) || (plan.username && !same(plan.username.el.value, username))) return stop();
      const result = await writeField(plan.password.el, password);
      // If the field is still animating into view or under a brief spinner,
      // stay armed so the next mutation or poll completes the fill.
      if (result === 'readonly') return;
      stop();
      if (result === 'written' || result === 'same') focusField(plan.password.el);
    } finally {
      busy = false;
    }
  };
  const schedule = (): void => {
    timer ??= setTimeout(() => {
      timer = undefined;
      void look();
    }, WATCH_EVERY_MS);
  };
  const observer = new MutationObserver(schedule);
  observer.observe(doc, { subtree: true, childList: true, attributes: true, attributeFilter: WATCHED });
  // A field inside a shadow root changes without a word to the document.
  const poll = setInterval(schedule, WATCH_POLL_MS);
  const limit = setTimeout(stop, FILL_WAIT_MS);
  view.addEventListener('pagehide', stop);
  stopWatch = stop;
}

export async function fill(doc: Document, request: FillRequest): Promise<FrameResult> {
  const view = doc.defaultView;
  if (!view || refusedFrame(view)) return { filled: [], waiting: false };
  stopWatch?.();
  const { plan } = planOf(doc);
  if (plan.step === 'none') return { filled: [], waiting: false, reason: plan.reason };
  if (plan.step === 'login' && otherAccount(plan.identities, request.username)) return { filled: [], waiting: false, reason: 'otherAccount' };

  const filled: FillPart[] = [];
  const written: HTMLInputElement[] = [];
  let reason: FillReason | undefined;
  const note = (part: FillPart, result: WriteResult, els: readonly HTMLInputElement[]): void => {
    if (result === 'written' || result === 'same') {
      filled.push(part);
      written.push(...els);
    } else reason ??= result;
  };

  if (request.codeOnly) {
    const codeFields = plan.code?.length
      ? plan.code.map((f) => f.el)
      : (() => {
          const classified = classifyFocusedField(doc, activeElement(doc));
          return classified?.kind === 'totp' ? classified.fields : [];
        })();
    if (codeFields.length && request.code) {
      const one = codeFields[0];
      note('code', codeFields.length === 1 && one ? await writeField(one, request.code, true) : await writeBoxes(codeFields, request.code), codeFields);
      const last = written[written.length - 1];
      if (last) focusField(last);
    }
    return { filled, waiting: false, reason };
  }

  if (request.onPageLoad && plan.username?.el.value.trim() && !same(plan.username.el.value, request.username)) {
    return { filled: [], waiting: false };
  }
  if (!request.onlyPassword && plan.username && request.username) {
    note('username', await writeField(plan.username.el, request.username), [plan.username.el]);
    await gap();
  }
  // A page can swap a field for a copy or enable/reveal the password when the
  // username lands: look again.
  const stale = !plan.password || !plan.password.el.isConnected || plan.code?.some((f) => !f.el.isConnected);
  const next = stale ? planOf(doc).plan : plan;
  if (next.password && request.password) {
    if (!request.onPageLoad || !next.password.el.value || next.password.el.value === request.password) {
      note('password', await writeField(next.password.el, request.password), [next.password.el]);
      if (!request.onPageLoad && !request.onlyPassword && next.code?.length && request.code) await gap();
    }
  }
  if (!request.onPageLoad && !request.onlyPassword && next.code?.length && request.code) {
    const els = next.code.map((f) => f.el);
    const one = els[0];
    note('code', els.length === 1 && one ? await writeField(one, request.code, true) : await writeBoxes(els, request.code), els);
  }

  // The cursor ends where the person goes on: the password, so Enter signs in.
  const target = (filled.includes('password') ? next.password?.el : undefined) ?? written[written.length - 1];
  if (target) {
    for (const el of written) {
      if (el === target) continue;
      el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
      el.dispatchEvent(new FocusEvent('blur', { composed: true }));
    }
    focusField(target);
  }

  const waiting = request.wait && !request.onlyPassword && plan.step === 'username' && filled.includes('username') && !filled.includes('password') && !!request.password;
  if (waiting) watch(doc, request.username, request.password);
  return { filled, waiting, reason };
}

/** Fill a newly generated password into the focused new-password field and its paired confirm-password field. */
export async function fillNewPassword(doc: Document, request: NewPasswordFillRequest): Promise<FrameResult> {
  const view = doc.defaultView;
  if (!view || refusedFrame(view) || !request.password) return { filled: [], waiting: false };
  const active = activeElement(doc);
  const classified = classifyFocusedField(doc, active);
  if (classified?.kind !== 'newPassword' || !(active instanceof HTMLInputElement)) {
    return { filled: [], waiting: false };
  }
  const filled: FillPart[] = [];
  let reason: FillReason | undefined;
  const targets = [active, ...(classified.confirmEl && classified.confirmEl !== active ? [classified.confirmEl] : [])];
  for (let i = 0; i < targets.length; i++) {
    const el = targets[i]!;
    const res = await writeField(el, request.password);
    if (res === 'written' || res === 'same') {
      if (!filled.includes('password')) filled.push('password');
    } else {
      reason ??= res;
    }
    if (i + 1 < targets.length) await gap();
  }
  if (filled.length) focusField(active);
  return { filled, waiting: false, reason };
}

// ── Identity autofill ─────────────────────────────────────────────────

const COUNTRY_SETTLE_MS = 60;

export function probeIdentity(doc: Document): IdentityProbeReport | null {
  const view = doc.defaultView;
  if (!view || refusedFrame(view)) return null;
  const plan = analyzeIdentity(readIdentityControls(doc), activeElement(doc));
  return { count: plan.matches.length, focused: plan.focused };
}

export async function fillIdentity(doc: Document, request: IdentityFillRequest): Promise<IdentityFrameResult> {
  const view = doc.defaultView;
  if (!view || refusedFrame(view)) return { filled: 0 };
  const active = activeElement(doc);
  const plan = analyzeIdentity(readIdentityControls(doc), active);
  if (!plan.matches.length) return { filled: 0 };

  const presentSlots = new Set<IdentitySlot>(plan.matches.map((m) => m.slot));
  const written: FormControl[] = [];
  let reason: FillReason | undefined;
  let countryChanged = false;
  let stateMissed = false;

  const writeOne = async (slot: IdentitySlot, field: (typeof plan.matches)[number]['field']): Promise<WriteResult | null> => {
    const { value, aliases } = resolveIdentityValue(slot, field, request.identity, presentSlots);
    if (!value) return null;
    if (field.tag === 'select') return writeSelect(field.el as HTMLSelectElement, value, aliases);
    if (field.tag === 'textarea') return writeTextarea(field.el as HTMLTextAreaElement, value);
    if (slot === 'birthDate') return writeDate(field.el as HTMLInputElement, value, field.placeholder);
    const mode =
      slot === 'phone' || slot === 'phoneNational'
        ? 'phone'
        : slot === 'postalCode'
          ? 'formatted'
          : false;
    return writeField(field.el as HTMLInputElement, value, mode);
  };

  for (const [i, match] of plan.matches.entries()) {
    const res = await writeOne(match.slot, match.field);
    if (res === null) continue;
    if (res === 'written' || res === 'same') {
      written.push(match.field.el);
      if (match.slot === 'country' && res === 'written') countryChanged = true;
    } else {
      reason ??= res;
      if (match.slot === 'state') stateMissed = true;
    }
    if (i + 1 < plan.matches.length) await gap();
  }

  // Many checkout forms enable, mount, swap, or repopulate the State/Region field
  // after Country changes. Re-read once so dynamic Country -> State forms land in one click.
  if (countryChanged && request.identity.state.trim()) {
    const origState = plan.matches.find((m) => m.slot === 'state');
    const needsRetry = !origState || stateMissed || !origState.field.el.isConnected || (origState.field.tag === 'select' && !(origState.field.el as HTMLSelectElement).value);
    if (needsRetry) {
      await gap(COUNTRY_SETTLE_MS);
      const freshPlan = analyzeIdentity(readIdentityControls(doc), activeElement(doc));
      const freshState = freshPlan.matches.find((m) => m.slot === 'state');
      if (freshState) {
        const res = await writeOne('state', freshState.field);
        if (res === 'written' || res === 'same') written.push(freshState.field.el);
      }
    }
  }

  const last = written[written.length - 1];
  if (last) {
    for (const el of written) {
      if (el === last || !el.isConnected) continue;
      el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
      el.dispatchEvent(new FocusEvent('blur', { composed: true }));
    }
    if (last.isConnected) focusField(last);
  }

  return { filled: written.length, reason: written.length ? undefined : reason };
}
