/**
 * The fill script's two doors. `probe` says what this frame could fill, with
 * no secret in the question or the answer. `fill` gets one login and writes
 * it, and after a username-only fill can wait for the password field.
 */
import { activeElement, clientBox, contextOf, frameHosts, inlineTarget, inlineTargetReader, isVisible, readCardControls, readIdentityControls, readPage, type FormControl } from './read';
import { analyzeCard, classifyCardField, resolveCardValue } from './cardRules';
import { analyzeIdentity, classifyIdentityField, resolveIdentityValue, type IdentitySlot } from './identityRules';
import { analyze, classifyFocusedField, readGroup, type Plan } from './rules';
import { has } from './text';
import { VOCAB } from './vocab';
import { frameChainVisible } from './types';
import { guardForms, guardWatchField, inspectForms, type DestinationGuard } from './destinations';
import type {
  CardFillRequest,
  CardFrameResult,
  CardProbeReport,
  DestinationMode,
  DestinationReport,
  FillPart,
  FillReason,
  FillRequest,
  FrameLayout,
  FrameReport,
  FrameResult,
  IdentityFillRequest,
  IdentityFrameResult,
  IdentityProbeReport,
  NewPasswordFillRequest,
  TextFillRequest,
} from './types';
import { centreInWindow, focusField, writeBoxes, writeDate, writeField, writeSelect, writeTextarea, type WriteResult } from './write';

const FILL_WAIT_MS = 120_000;
const WATCH_EVERY_MS = 150;
const WATCH_POLL_MS = 1000;
const MIN_FRAME_WIDTH = 40;
const MIN_FRAME_HEIGHT = 15;

const FIELD_GAP_MS = 20;

const WATCHED = ['type', 'class', 'style', 'hidden', 'disabled', 'readonly', 'aria-hidden', 'aria-disabled', 'aria-readonly', 'inert'];

const gap = (ms = FIELD_GAP_MS): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

function visibleFrame(el: HTMLIFrameElement, view: Window): FrameLayout['bounds'][number] | null {
  const sandbox = el.sandbox;
  if (el.hasAttribute('sandbox') && !(sandbox?.contains('allow-scripts') && sandbox.contains('allow-same-origin'))) return null;
  const clip = { left: 0, top: 0, right: 1, bottom: 1 };
  const { visible, box } = isVisible(el, clip);
  if (!visible || !centreInWindow(el, box)) return null;
  const content = clientBox(el, box);
  const bounds = {
    x: content.x / view.innerWidth, y: content.y / view.innerHeight,
    width: content.width / view.innerWidth, height: content.height / view.innerHeight,
  };
  return clip.left || clip.top || clip.right < 1 || clip.bottom < 1 ? { ...bounds, clip } : bounds;
}

// Window identity and indexed child windows are available across origins.
// Each parent measures its own hosts. The background joins the reports.
export function frameLayout(view: Window): FrameLayout | null {
  const path: number[] = [];
  for (let child = view; child !== child.top; child = child.parent) {
    const parent = child.parent;
    if (child === parent) return null;
    let index = 0;
    while (index < parent.length && parent[index] !== child) index++;
    if (index === parent.length) return null;
    path.unshift(index);
  }
  const bounds: FrameLayout['bounds'] = {};
  const hosts = new Map<Window, HTMLIFrameElement>();
  if (!view.length) return { path, bounds };
  for (const frame of frameHosts(view.document)) {
    if (frame.contentWindow) hosts.set(frame.contentWindow, frame);
  }
  for (let i = 0; i < view.length; i++) {
    const host = hosts.get(view[i]!);
    if (!host) continue;
    const box = visibleFrame(host, view);
    if (box) bounds[i] = box;
  }
  return { path, bounds };
}

function refusedFrame(view: Window): boolean {
  if (view.origin === 'null') return true;
  const chain: FrameLayout['bounds'][number][] = [];
  while (view !== view.top) {
    if (view.innerWidth < MIN_FRAME_WIDTH || view.innerHeight < MIN_FRAME_HEIGHT) return true;
    const host = view.frameElement;
    if (!host) break;
    if (host.localName !== 'iframe') return true;
    view = view.parent;
    const bounds = visibleFrame(host as HTMLIFrameElement, view);
    if (!bounds) return true;
    chain.unshift(bounds);
  }
  return !frameChainVisible(chain);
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

function loginFields(doc: Document, plan: Plan, codeOnly: boolean): HTMLInputElement[] {
  if (!codeOnly) return [plan.username, plan.password, ...(plan.code ?? [])].filter(f => !!f).map(f => f.el);
  if (plan.code?.length) return plan.code.map(f => f.el);
  const classified = classifyFocusedField(doc, activeElement(doc));
  return classified?.kind === 'totp' ? classified.fields : [];
}

function newPasswordFields(doc: Document, targetId?: string): HTMLInputElement[] {
  const active = targetId ? inlineTarget(doc, targetId) : activeElement(doc);
  if (!(active instanceof HTMLInputElement)) return [];
  const classified = classifyFocusedField(doc, active);
  if (classified?.kind !== 'newPassword') return [];
  return classified.confirmEl && classified.confirmEl !== active ? [active, classified.confirmEl] : [active];
}

function cardFields(doc: Document): FormControl[] {
  return analyzeCard(readCardControls(doc), activeElement(doc)).matches.map((m) => m.field.el);
}

function identityFields(doc: Document): FormControl[] {
  return analyzeIdentity(readIdentityControls(doc), activeElement(doc)).matches.map((m) => m.field.el);
}

/** Probe only the chosen frame. Paths and query parameters stay in it. */
export function destinationReport(doc: Document, mode: DestinationMode, targetId?: string): DestinationReport | null {
  if (!doc.defaultView || refusedFrame(doc.defaultView)) return null;
  const target = targetId ? inlineTarget(doc, targetId) : null;
  const fields: FormControl[] =
    mode === 'text'
      ? (target ? [target] : [])
      : mode === 'generated'
        ? newPasswordFields(doc, targetId)
        : mode === 'card'
          ? cardFields(doc)
          : mode === 'identity'
            ? identityFields(doc)
            : loginFields(doc, planOf(doc).plan, mode === 'code');
  const selection = inspectForms(fields);
  return selection ? { key: selection.key, origins: selection.origins } : null;
}

let stopWatch: (() => void) | null = null;

/** Wait for the password step of the sign-in the username was written for. */
function watch(doc: Document, username: string, password: string, guard: DestinationGuard): void {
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
      if (refusedFrame(view)) return;
      const { plan } = planOf(doc);
      if (plan.step === 'none' && plan.reason === 'signup') return stop();
      if (plan.step !== 'login' || !plan.password) return;
      // The page moved to another account, or shows a fresh form: not ours to finish.
      if (otherAccount(plan.identities, username) || (plan.username && !same(plan.username.el.value, username))) return stop();
      const stepGuard = guardWatchField(guard, plan.password.el);
      if (!stepGuard) return stop();
      const result = await writeField(plan.password.el, password, 'password', stepGuard);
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
  const fields = loginFields(doc, plan, !!request.codeOnly);
  if (request.targetId) {
    const target = inlineTarget(doc, request.targetId);
    const matchesTarget = request.codeOnly
      ? !!target && fields.includes(target)
      : !!target && (target === plan.username?.el || target === plan.password?.el);
    if (!matchesTarget) return { filled: [], waiting: false };
  }
  const guard = guardForms(fields, request.destinationKey, request.allowSameOriginHttp === true);
  if (!guard) return { filled: [], waiting: false, reason: 'refused' };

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
    if (fields.length && request.code) {
      const one = fields[0];
      note('code', fields.length === 1 && one ? await writeField(one, request.code, true, guard) : await writeBoxes(fields, request.code, guard), fields);
      const last = written[written.length - 1];
      if (last) focusField(last);
    }
    return { filled, waiting: false, reason };
  }

  if (request.onPageLoad && plan.username?.el.value.trim() && !same(plan.username.el.value, request.username)) {
    return { filled: [], waiting: false };
  }
  if (!request.onlyPassword && plan.username && request.username) {
    note('username', await writeField(plan.username.el, request.username, false, guard), [plan.username.el]);
    await gap();
  }
  // A page can swap a field for a copy or enable/reveal the password when the
  // username lands: look again.
  const stale = !plan.password || !plan.password.el.isConnected || plan.code?.some((f) => !f.el.isConnected);
  const next = stale ? planOf(doc).plan : plan;
  if (next.password && request.password) {
    if (!request.onPageLoad || !next.password.el.value || next.password.el.value === request.password) {
      note('password', await writeField(next.password.el, request.password, 'password', guard), [next.password.el]);
      if (!request.onPageLoad && !request.onlyPassword && next.code?.length && request.code) await gap();
    }
  }
  if (!request.onPageLoad && !request.onlyPassword && next.code?.length && request.code) {
    const els = next.code.map((f) => f.el);
    const one = els[0];
    note('code', els.length === 1 && one ? await writeField(one, request.code, true, guard) : await writeBoxes(els, request.code, guard), els);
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
  if (waiting) watch(doc, request.username, request.password, guard);
  return { filled, waiting, reason };
}

export function isSignupEmail(doc: Document, input: HTMLInputElement): boolean {
  if (input.value || input.dataset.pnIgnore === '1' || input.multiple || input.closest('[role~="search"]')) return false;
  const page = readPage(doc);
  const field = page.fields.find((f) => f.el === input);
  if (!field?.visible || !field.usable || field.webauthn ||
      (field.type !== 'email' && !field.auto.includes('email') && input.inputMode !== 'email')) return false;
  const fallback = page.groups.filter((g) => g.fields.some((f) => f.visible && f.usable)).length === 1 ? page.pageContext : null;
  const read = readGroup(field.group, fallback);
  const context = contextOf(field);
  const intent = has(context, VOCAB.signup) || has(context, VOCAB.login) ? context : fallback;
  if (!intent || !has(intent, VOCAB.signup) || has(intent, VOCAB.login) || read.roles.get(field) === 'never') return false;
  return !field.group.fields.some((f) => f !== field && f.visible && (
    f.type === 'email' || f.auto.includes('email') || f.auto.includes('current-password') ||
    f.personAuto || f.auto.some((t) => t.startsWith('cc-')) || f.webauthn ||
    ['code', 'codeWeak', 'user2', 'never'].includes(read.roles.get(f) ?? '')
  ));
}

function explicitLabel(input: HTMLInputElement): string {
  const labels = new Set([input.getAttribute('aria-label'), ...Array.from(input.labels ?? [], (l) => l.textContent)]
    .map((s) => s?.trim()).filter(Boolean));
  return labels.size === 1 ? [...labels][0]! : '';
}

export function customFieldLabel(doc: Document, input: HTMLInputElement): string | undefined {
  if (input.type !== 'text' || input.value || input.dataset.pnIgnore === '1' || input.closest('[role~="search"]')) return;
  const label = explicitLabel(input);
  if (!label || /\b(?:recovery|security|answer|pin|password|passcode|otp|cvv|cvc)\b/i.test(label)) return;
  const page = readPage(doc);
  const field = page.fields.find((f) => f.el === input);
  if (!field?.visible || !field.usable || field.webauthn || field.auto.some((a) => a !== 'on' && a !== 'off')) return;
  const read = readGroup(field.group, page.pageContext);
  if (read.signup || has(contextOf(field), VOCAB.signup) ||
      ['never', 'password', 'code', 'codeWeak', 'user2'].includes(read.roles.get(field) ?? '') ||
      classifyFocusedField(doc, input) || classifyCardField(doc, input) || classifyIdentityField(doc, input)) return;
  if (field.group.fields.some((f) => f.el !== input && f.visible && same(explicitLabel(f.el), label))) return;
  return label;
}

export async function fillText(doc: Document, request: TextFillRequest): Promise<FrameResult> {
  const target = inlineTargetReader(doc, request.targetId);
  const input = target();
  if (!doc.defaultView || refusedFrame(doc.defaultView) || !input || !request.value) return { filled: [], waiting: false };
  const valid = () => request.kind === 'alias' ? isSignupEmail(doc, input)
    : request.kind === 'custom' && !!request.label && customFieldLabel(doc, input) === request.label;
  if (!valid()) return { filled: [], waiting: false };
  const guard = guardForms([input], request.destinationKey);
  if (!guard) return { filled: [], waiting: false, reason: 'refused' };
  const result = await writeField(input, request.value, false, el => guard(el) && target() === input && valid());
  if (result !== 'written' && result !== 'same') return { filled: [], waiting: false, reason: result };
  focusField(input);
  return { filled: ['username'], waiting: false };
}

/** Fill a newly generated password into the focused new-password field and its paired confirm-password field. */
export async function fillNewPassword(doc: Document, request: NewPasswordFillRequest): Promise<FrameResult> {
  const view = doc.defaultView;
  if (!view || refusedFrame(view) || !request.password) return { filled: [], waiting: false };
  const targetReader = request.targetId ? inlineTargetReader(doc, request.targetId) : null;
  const targets = newPasswordFields(doc, request.targetId);
  const active = targets[0];
  if (!active) return { filled: [], waiting: false };
  const formGuard = guardForms(targets, request.destinationKey);
  if (!formGuard) return { filled: [], waiting: false, reason: 'refused' };
  const filled: FillPart[] = [];
  let reason: FillReason | undefined;
  for (let i = 0; i < targets.length; i++) {
    const el = targets[i]!;
    const guard: DestinationGuard = i === 0 && targetReader
      ? (node) => formGuard(node) && targetReader() === active
      : formGuard;
    const res = await writeField(el, request.password, 'password', guard);
    if (res === 'written' || res === 'same') {
      if (!filled.includes('password')) filled.push('password');
    } else {
      reason ??= res;
      if (res === 'refused' && !formGuard(el)) break;
    }
    if (i + 1 < targets.length) await gap();
  }
  if (filled.length) focusField(active);
  return { filled, waiting: false, reason };
}

// ── Identity autofill ─────────────────────────────────────────────────

const COUNTRY_SETTLE_MS = 60;

function finishControlFocus(written: readonly FormControl[]): void {
  const last = written[written.length - 1];
  if (last) {
    for (const el of written) {
      if (el === last || !el.isConnected) continue;
      el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
      el.dispatchEvent(new FocusEvent('blur', { composed: true }));
    }
    if (last.isConnected) focusField(last);
  }
}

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
  if (request.targetId) {
    const target = inlineTarget(doc, request.targetId);
    if (!target || !plan.matches.some((m) => m.field.el === target)) return { filled: 0 };
  }
  const guard = guardForms(plan.matches.map((m) => m.field.el), request.destinationKey);
  if (!guard) return { filled: 0, reason: 'refused' };

  const presentSlots = new Set<IdentitySlot>(plan.matches.map((m) => m.slot));
  const written: FormControl[] = [];
  let reason: FillReason | undefined;
  let countryChanged = false;
  let stateMissed = false;
  let destinationAborted = false;

  const writeOne = async (slot: IdentitySlot, field: (typeof plan.matches)[number]['field']): Promise<WriteResult | null> => {
    const { value, aliases } = resolveIdentityValue(slot, field, request.identity, presentSlots);
    if (!value) return null;
    if (field.tag === 'select') return writeSelect(field.el as HTMLSelectElement, value, aliases, guard);
    if (field.tag === 'textarea') return writeTextarea(field.el as HTMLTextAreaElement, value, guard);
    if (slot === 'birthDate') return writeDate(field.el as HTMLInputElement, value, field.placeholder, guard);
    const mode =
      slot === 'phone' || slot === 'phoneNational'
        ? 'phone'
        : slot === 'postalCode'
          ? 'formatted'
          : false;
    return writeField(field.el as HTMLInputElement, value, mode, guard);
  };

  for (const [i, match] of plan.matches.entries()) {
    const res = await writeOne(match.slot, match.field);
    if (res === null) continue;
    if (res === 'written' || res === 'same') {
      written.push(match.field.el);
      if (match.slot === 'country' && res === 'written') countryChanged = true;
    } else {
      reason ??= res;
      if (res === 'refused' && !guard(match.field.el)) {
        destinationAborted = true;
        break;
      }
      if (match.slot === 'state') stateMissed = true;
    }
    if (i + 1 < plan.matches.length) await gap();
  }

  // Many checkout forms enable, mount, swap, or repopulate the State/Region field
  // after Country changes. Re-read once so dynamic Country -> State forms land in one click.
  if (!destinationAborted && countryChanged && request.identity.state.trim()) {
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

  finishControlFocus(written);

  return { filled: written.length, reason: written.length ? undefined : reason };
}

// ── Payment card autofill ─────────────────────────────────────────────

export function probeCard(doc: Document): CardProbeReport | null {
  const view = doc.defaultView;
  if (!view || refusedFrame(view)) return null;
  const plan = analyzeCard(readCardControls(doc), activeElement(doc));
  return { count: plan.matches.length, focused: plan.focused };
}

export async function fillCard(doc: Document, request: CardFillRequest): Promise<CardFrameResult> {
  const view = doc.defaultView;
  if (!view || refusedFrame(view)) return { filled: 0 };
  const plan = analyzeCard(readCardControls(doc), activeElement(doc));
  if (!plan.matches.length) return { filled: 0 };
  if (request.targetId) {
    const target = inlineTarget(doc, request.targetId);
    if (!target || !plan.matches.some((m) => m.field.el === target)) return { filled: 0 };
  }
  const guard = guardForms(plan.matches.map((m) => m.field.el), request.destinationKey);
  if (!guard) return { filled: 0, reason: 'refused' };

  const written: FormControl[] = [];
  let reason: FillReason | undefined;

  for (const [i, match] of plan.matches.entries()) {
    const { value, aliases } = resolveCardValue(match.slot, match.field, request.card);
    if (!value) continue;
    const res =
      match.field.tag === 'select'
        ? await writeSelect(match.field.el as HTMLSelectElement, value, aliases, guard)
        : await writeField(
            match.field.el as HTMLInputElement,
            value,
            match.slot === 'holder' ? false : 'formatted',
            guard,
          );
    if (res === 'written' || res === 'same') written.push(match.field.el);
    else {
      reason ??= res;
      if (res === 'refused' && !guard(match.field.el)) break;
    }
    if (i + 1 < plan.matches.length) await gap();
  }

  finishControlFocus(written);

  return { filled: written.length, reason: written.length ? undefined : reason };
}
