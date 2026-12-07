/**
 * Which field of a page is the username, which the current password and
 * which the 2FA code. Rules and words only: `autocomplete` first, then what
 * the field is called, then where it stands. Pure over what `read.ts` read;
 * it touches nothing.
 * Spec: docs/internal/plans/click-to-fill.md (section 4)
 */
import { contextOf, headingsOf, isUsable, isVisible, readPage, type Field, type Group, type Page } from './read';
import { has, without, type Prepared, type WordList } from './text';
import type { FillStep } from './types';
import { VOCAB } from './vocab';
import { SEARCH_EXCEPT } from './words';

// Spec: docs/internal/plans/click-to-fill.md (section 4.3, step 6)
const MAX_PASSWORDS = 5;
// Spec: docs/internal/plans/click-to-fill.md (section 4.4)
const CODE_MIN_WIDTH = 60;
const BOX_MAX_WIDTH = 100;
const BOXES_MIN = 4;
const BOXES_MAX = 8;
// Spec: docs/internal/plans/click-to-fill.md (section 4.2, step 5)
const IDENTITY_MIN = 3;
const IDENTITY_MAX = 100;

type Role = 'password' | 'code' | 'codeWeak' | 'never' | 'user1' | 'user2' | 'notUser' | 'user3' | 'user4' | 'plain';
type PasswordRole = 'current' | 'new' | 'confirm';
const LEVELS = ['user1', 'user2', 'user3', 'user4'] as const;

export interface Plan {
  step: FillStep;
  sure: boolean;
  reason?: 'signup' | 'readonly';
  username?: Field;
  password?: Field;
  /** One field for the whole code, or one box for each digit. */
  code?: Field[];
  /** The accounts the page shows without a field to type one into. */
  identities: string[];
}

const words = (f: Field, list: WordList): boolean => has(f.dev, list) || has(f.human, list);
const live = (f: Field): boolean => f.usable && f.visible;
const isSearch = (text: Prepared): boolean => has(without(text, SEARCH_EXCEPT), VOCAB.search);
/** Full-word search check for `form.class`: avoids short `.tok` matches on
 *  random CSS-in-JS / utility class hashes (`css-1q2x`, `sc-aBqDef`). */
const isSearchSub = (text: Prepared): boolean => {
  const clean = without(text, SEARCH_EXCEPT).squashed;
  return !!clean && VOCAB.search.sub.some((w) => clean.includes(w));
};

function hasCard(group: Group): boolean {
  return group.fields.some((f) => f.auto.some((t) => t.startsWith('cc-')) || words(f, VOCAB.card));
}

/** A field for the whole code is wide enough for it and takes its length. */
function fitsCode(f: Field): boolean {
  const max = f.el.maxLength;
  return f.box.width >= CODE_MIN_WIDTH && (max < 0 || (max >= 6 && max <= 10) || max >= 20);
}

function roleOf(f: Field, card: boolean): Role {
  const otp = f.auto.includes('one-time-code');
  const codeWord = words(f, VOCAB.code);
  const notCode = words(f, VOCAB.notCode);
  const exactQ = f.kind !== 'password' && (/^q$/i.test(f.el.name.trim()) || /^q$/i.test(f.el.id.trim()));
  const never =
    exactQ ||
    f.auto.some((t) => t.startsWith('cc-')) ||
    !!f.el.closest('[role~="search"]') ||
    isSearch(f.dev) ||
    isSearch(f.human) ||
    isSearch(f.group.formText) ||
    isSearchSub(f.group.formClass) ||
    words(f, VOCAB.card) ||
    words(f, VOCAB.neverOther);

  if (f.kind === 'password') {
    if (otp || (codeWord && !notCode && !card)) return 'code';
    return never || (codeWord && card) ? 'never' : 'password';
  }
  const codeType = f.type === 'text' || f.type === 'number' || f.type === 'tel';
  if (otp) return 'code';
  if (codeWord && !notCode && !card && codeType) return 'code';
  if (never || (codeWord && card)) return 'never';
  const user1 = words(f, VOCAB.username);
  const user2 = f.type === 'email' || f.el.inputMode === 'email' || f.el.getAttribute('inputmode') === 'email' || f.auto.includes('email') || words(f, VOCAB.email);
  const notUser = f.personAuto || words(f, VOCAB.notUsername);
  // A password field the person unmasked with the site's "show" button.
  if (f.auto.includes('current-password')) return 'password';
  const unmaskedPassword =
    f.type === 'text' &&
    !user1 &&
    !user2 &&
    !notUser &&
    !f.auto.includes('username') &&
    !f.auto.includes('email') &&
    (has(f.idName, VOCAB.password) ||
      words(f, VOCAB.password) ||
      (f.auto.includes('new-password') && (words(f, VOCAB.passwordNew) || words(f, VOCAB.passwordConfirm))));
  if (unmaskedPassword) return 'password';
  if (user1 || (f.webauthn && !notUser)) return 'user1';
  if (user2) return 'user2';
  if (notUser) return 'notUser';
  if (words(f, VOCAB.user)) return 'user3';
  if (has(f.dev, VOCAB.technical)) return 'user4';
  if (words(f, VOCAB.codeWeak) && !notCode && !card && codeType) return 'codeWeak';
  return 'plain';
}

/** One box for each digit: narrow fields in a row, each for one character
 *  (box 1 may carry `one-time-code` with `maxLength > 1` to accept a paste). */
function boxesOf(group: Group): Field[] | null {
  let run: Field[] = [];
  const isBox = (f: Field): boolean =>
    live(f) &&
    f.box.width < BOX_MAX_WIDTH &&
    (f.el.maxLength === 1 ||
      f.auto.includes('one-time-code') ||
      f.el.inputMode === 'numeric' ||
      f.el.getAttribute('inputmode') === 'numeric' ||
      /^(\[0-9\]|\\d)(\{1\}|\*)?$/.test(f.el.pattern ?? ''));
  for (const f of group.fields) {
    if (isBox(f)) run.push(f);
    else if (run.length >= BOXES_MIN) break;
    else run = [];
  }
  return run.length >= BOXES_MIN && run.length <= BOXES_MAX ? run : null;
}

interface Read {
  group: Group;
  roles: Map<Field, Role>;
  passwords: Map<Field, PasswordRole>;
  /** Whether the group contains any password field (live or hidden). */
  hasPasswords: boolean;
  /** The first current password a person can type into. */
  current?: Field;
  signup: boolean;
  readonly: boolean;
  /** The boxes of a code, when the group is sure they are one. */
  boxes: Field[] | null;
}

/** `signIn`: the form's own words say sign in and not sign up. */
export function passwordRoles(fields: readonly Field[], signIn: boolean): Map<Field, PasswordRole> {
  const out = new Map<Field, PasswordRole>();
  const many = fields.length >= 2;
  const lone = fields.length === 1;
  for (const [i, f] of fields.entries()) {
    const current = words(f, VOCAB.passwordCurrent);
    const confirm = words(f, VOCAB.passwordConfirm) || (i > 0 && has(f.idName, VOCAB.password) && f.idName.tokens.includes('2'));
    if (f.auto.includes('current-password')) out.set(f, 'current');
    // Some sign-in forms mark their one password field `new-password` to keep
    // the browser's own manager away. Read it as the current password when the
    // form says sign in and the field itself does not say new password; a
    // sign-up or reset form still gets nothing filled.
    else if (f.auto.includes('new-password')) out.set(f, lone && (f.webauthn || (signIn && !words(f, VOCAB.passwordNew))) ? 'current' : 'new');
    else if (many && confirm) out.set(f, 'confirm');
    else if (words(f, VOCAB.passwordNew) && !current) out.set(f, 'new');
    else if (current) out.set(f, 'current');
  }
  const byToken = fields.some((f) => f.auto.includes('current-password'));
  let first = !byToken;
  for (const f of fields) {
    if (out.has(f)) continue;
    out.set(f, first ? 'current' : 'new');
    first = false;
  }
  return out;
}

/** Context intent for a group: uses the page title/path only when the group's
 *  own form/headings/buttons name neither sign-in nor sign-up. */
function intentOf(context: Prepared, fallback: Prepared | null): { login: boolean; signup: boolean } {
  const login = has(context, VOCAB.login);
  const signup = has(context, VOCAB.signup);
  if (login || signup || !fallback) return { login, signup };
  return { login: has(fallback, VOCAB.login), signup: has(fallback, VOCAB.signup) };
}

export function readGroup(group: Group, pageFallback: Prepared | null): Read {
  const card = hasCard(group);
  const roles = new Map<Field, Role>();
  for (const f of group.fields) roles.set(f, roleOf(f, card));

  const boxes = boxesOf(group);
  const boxSet = new Set(boxes ?? []);

  // A word in three or more fields is a shared prefix, not a name.
  for (const level of LEVELS) {
    const at = group.fields.filter((f) => live(f) && roles.get(f) === level);
    if (at.length >= 3) for (const f of at) roles.set(f, 'plain');
  }

  const all = group.fields.filter((f) => roles.get(f) === 'password' && !boxSet.has(f));
  const shown = all.filter(live);
  const first = shown[0];
  const firstContext = first ? contextOf(first) : null;
  const firstIntent = firstContext ? intentOf(firstContext, pageFallback) : { login: false, signup: false };
  const hasWebauthn = group.fields.some((f) => live(f) && f.webauthn);
  const signIn = (firstIntent.login || hasWebauthn) && !firstIntent.signup;
  const passwords = shown.length <= MAX_PASSWORDS ? passwordRoles(shown, signIn) : new Map<Field, PasswordRole>();
  let signup = false;
  let current: Field | undefined;
  if (first && firstContext && passwords.size) {
    const explicit = shown.some((f) => f.auto.includes('current-password') || words(f, VOCAB.passwordCurrent));
    const currents = shown.filter((f) => passwords.get(f) === 'current');
    const confirms = shown.filter((f) => passwords.get(f) === 'confirm').length;
    signup =
      !explicit &&
      ((confirms > 0 && shown.length - confirms === 1) || !currents.length || (firstIntent.signup && !firstIntent.login));
    current = signup ? undefined : currents[0];
  }

  let boxesSure = false;
  if (boxes?.[0]) {
    const context = contextOf(boxes[0]);
    const own = boxes.some((f) => words(f, VOCAB.code) || words(f, VOCAB.codeWeak));
    const cancelled = has(context, VOCAB.notCode) || boxes.some((f) => words(f, VOCAB.notCode)) || card;
    const onlyText = group.fields.filter((f) => live(f) && f.kind === 'text').every((f) => boxSet.has(f));
    boxesSure = !cancelled && !shown.length && (own || onlyText || has(context, VOCAB.code) || has(context, VOCAB.codeWeak));
  }

  // Single-field 2FA context: check the group's headings/buttons when there is
  // no password field, both to reject SMS/recovery prompts (by heading, so a
  // secondary "Use a recovery code" button never cancels a real TOTP input)
  // and to promote a generic/numeric code input under a clear 2FA heading.
  if (!shown.length && !all.length && !card && !boxesSure) {
    const liveFields = group.fields.filter(live);
    const anchor = liveFields[0];
    if (anchor) {
      const ctx = contextOf(anchor);
      const headingNotCode = has(headingsOf(anchor), VOCAB.notCode);
      const ctxCode = has(ctx, VOCAB.code);
      for (const f of liveFields) {
        const role = roles.get(f);
        if (headingNotCode && (role === 'code' || role === 'codeWeak')) {
          roles.set(f, 'plain');
          continue;
        }
        const codeType = f.type === 'text' || f.type === 'number' || f.type === 'tel';
        if (!ctxCode || headingNotCode || !codeType || !fitsCode(f) || words(f, VOCAB.notCode)) continue;
        if (role === 'never' || role === 'code' || role === 'user1' || role === 'user2') continue;
        const otpHint =
          role === 'codeWeak' ||
          f.el.inputMode === 'numeric' ||
          f.el.getAttribute('inputmode') === 'numeric' ||
          (f.el.maxLength >= 6 && f.el.maxLength <= 8) ||
          /^\^?(?:\[0-9\]|\\d)/.test(f.el.pattern ?? '');
        if (otpHint || liveFields.length === 1) roles.set(f, 'code');
      }
    }
  }

  return {
    group,
    roles,
    passwords,
    hasPasswords: all.length > 0,
    current,
    signup,
    readonly: !shown.length && all.some((f) => f.visible && !f.usable),
    boxes: boxesSure ? boxes : null,
  };
}

/** The text fields a username can be: not a code, not a search box, not a name. */
function usernameCandidates(read: Read, boxSet: ReadonlySet<Field>): Field[] {
  return read.group.fields.filter((f) => {
    const role = read.roles.get(f);
    return live(f) && f.kind === 'text' && !boxSet.has(f) && role !== 'password' && role !== 'code' && role !== 'never' && role !== 'notUser';
  });
}

function pickUsername(
  read: Read,
  password: Field,
  allReads: readonly Read[],
  active: Element | null,
  pageFallback: Prepared | null,
): Field | undefined {
  const boxSet = new Set(read.boxes ?? []);
  const inGroup = usernameCandidates(read, boxSet);
  const tokened = inGroup.filter((f) => f.auto.includes('username'));
  if (tokened.length === 1) return tokened[0];
  const focusedToken = tokened.find((f) => f.el === active);
  if (focusedToken) return focusedToken;
  let before = inGroup.filter((f) => f.index < password.index);
  let roles = read.roles;
  if (!before.length && read.group.form) {
    // A field outside the form, before it: some sites keep the username there.
    for (const other of allReads) {
      if (other === read || other.group.form) continue;
      const more = usernameCandidates(other, new Set(other.boxes ?? [])).filter((f) => f.index < password.index);
      if (more.length) {
        before = more;
        roles = other.roles;
      }
    }
    // Split-form login: an immediately preceding passwordless <form> holding an
    // explicit username/email field (skipped if this form already shows an identity).
    if (!before.length && !identitiesOf(read).length) {
      const priorForms = allReads
        .filter((other) => other !== read && !!other.group.form && firstIndex(other) < password.index)
        .sort((a, b) => firstIndex(b) - firstIndex(a));
      const prev = priorForms[0];
      if (prev && !prev.hasPasswords) {
        const explicit = usernameCandidates(prev, new Set(prev.boxes ?? [])).filter((f) => {
          const role = prev.roles.get(f);
          return f.index < password.index && (f.auto.includes('username') || role === 'user1' || role === 'user2');
        });
        if (explicit[0] && !notSignIn(prev, explicit[0], pageFallback)) {
          before = explicit;
          roles = prev.roles;
        }
      }
    }
  }
  for (const level of LEVELS) {
    const at = before.filter((f) => roles.get(f) === level);
    const chosen = at.find((f) => f.el === active) ?? at[at.length - 1];
    if (chosen) return chosen;
  }
  return before.find((f) => f.el === active) ?? before[before.length - 1];
}

/** The account a page shows on its password step, in a locked or hidden field. */
function identitiesOf(read: Read): string[] {
  const out: string[] = [];
  const fits = (v: string): boolean => v.length >= IDENTITY_MIN && v.length <= IDENTITY_MAX;
  for (const f of read.group.fields) {
    const role = read.roles.get(f);
    const value = f.el.value.trim();
    if ((role === 'user1' || role === 'user2') && !live(f) && fits(value)) out.push(value);
  }
  for (const h of read.group.hidden) {
    if ((has(h.idName, VOCAB.username) || has(h.idName, VOCAB.email)) && fits(h.value)) out.push(h.value);
  }
  return out;
}

const firstIndex = (read: Read): number => read.group.fields[0]?.index ?? 0;

/** The focused group first, then the one that says "sign in", then the first. */
function best(reads: readonly Read[], active: Element | null): Read | undefined {
  const focused = reads.find((r) => r.group.fields.some((f) => f.el === active));
  if (focused) return focused;
  const named = reads.find((r) => {
    const anchor = r.current ?? r.group.fields.find(live);
    if (!anchor) return false;
    const context = contextOf(anchor);
    return has(context, VOCAB.login) && !has(context, VOCAB.signup);
  });
  return named ?? [...reads].sort((a, b) => firstIndex(a) - firstIndex(b))[0];
}

/** A group where an email or username alone would be a new account or a newsletter. */
function notSignIn(read: Read, anchor: Field, pageFallback: Prepared | null): boolean {
  const context = contextOf(anchor);
  const intent = intentOf(context, pageFallback);
  return read.signup || has(context, VOCAB.neverOther) || (intent.signup && !intent.login);
}

export function analyze(page: Page, active: Element | null): Plan {
  const liveGroups = page.groups.filter((g) => g.fields.some(live));
  const pageFallback = liveGroups.length === 1 ? page.pageContext : null;
  const reads = page.groups.map((g) => readGroup(g, pageFallback));
  const reason = reads.some((r) => r.signup) ? 'signup' : reads.some((r) => r.readonly) ? 'readonly' : undefined;

  // 1. A current password: the sign-in form.
  const login = best(reads.filter((r) => r.current), active);
  if (login?.current) {
    const password = login.current;
    const username = pickUsername(login, password, reads, active, pageFallback);
    const single = login.group.fields.find((f) => live(f) && login.roles.get(f) === 'code' && fitsCode(f));
    return {
      step: 'login',
      sure: true,
      username,
      password,
      code: single ? [single] : (login.boxes ?? undefined),
      identities: username ? [] : identitiesOf(login),
    };
  }

  const none: Plan = { step: 'none', sure: false, reason, identities: [] };

  // 2. A code field that says so.
  const codeIn = (role: Role) =>
    reads.flatMap((r) => r.group.fields.filter((f) => live(f) && r.roles.get(f) === role && fitsCode(f) && !new Set(r.boxes ?? []).has(f)));
  const sureCode = codeIn('code');
  const focusedCode = sureCode.find((f) => f.el === active) ?? sureCode[0];
  if (focusedCode) return { step: 'code', sure: true, code: [focusedCode], identities: [] };
  const boxes = best(reads.filter((r) => r.boxes), active)?.boxes;
  if (boxes) return { step: 'code', sure: true, code: boxes, identities: [] };

  // 3. A username field that says so.
  const sureUser: { read: Read; field: Field }[] = [];
  for (const read of reads) {
    const candidates = usernameCandidates(read, new Set(read.boxes ?? []));
    const tokened = candidates.filter((f) => f.auto.includes('username'));
    const u1 = candidates.filter((f) => read.roles.get(f) === 'user1');
    const u2 = candidates.filter((f) => read.roles.get(f) === 'user2');
    const field =
      (tokened.length === 1 ? tokened[0] : tokened.find((f) => f.el === active)) ??
      u1.find((f) => f.el === active) ??
      u1[0] ??
      u2.find((f) => f.el === active) ??
      u2[0];
    if (field && !notSignIn(read, field, pageFallback)) sureUser.push({ read, field });
  }
  const user = best(sureUser.map((u) => u.read), active);
  const userField = sureUser.find((u) => u.read === user)?.field;
  if (userField) return { step: 'username', sure: true, username: userField, identities: [] };

  // 4. A weak word for a code, then for a username.
  const weakCode = codeIn('codeWeak');
  const focusedWeak = weakCode.find((f) => f.el === active) ?? weakCode[0];
  if (focusedWeak) return { step: 'code', sure: false, code: [focusedWeak], identities: [] };

  for (const read of reads) {
    const candidates = usernameCandidates(read, new Set(read.boxes ?? [])).filter((f) => read.roles.get(f) !== 'codeWeak');
    const anchor = candidates[0];
    if (!anchor || notSignIn(read, anchor, pageFallback) || !intentOf(contextOf(anchor), pageFallback).login) continue;
    const focused = candidates.find((f) => f.el === active);
    const named = candidates.find((f) => read.roles.get(f) === 'user3') ?? candidates.find((f) => read.roles.get(f) === 'user4');
    const field = focused ?? named ?? (candidates.length === 1 ? anchor : undefined);
    if (field) return { step: 'username', sure: false, username: field, identities: [] };
  }
  return none;
}

// ── Inline autofill field classification ──────────────────────────────
// Single source of truth with `analyze` so click-to-fill, keyboard fill,
// and the in-field autofill menu always agree on every input.
// Spec: docs/internal/specs/inline-autofill-menu.md (section 4)

const INLINE_INPUT_TYPES = new Set(['text', 'email', 'tel', 'number', 'url', 'password']);
const INLINE_MIN_HEIGHT = 12;
const INLINE_MIN_WIDTH = 20;

export type InlineFieldKind =
  | { kind: 'username'; step: FillStep; formEl: HTMLFormElement | null; candidateEmailOnly: boolean }
  | { kind: 'currentPassword'; step: FillStep; onlyPassword: boolean }
  | { kind: 'newPassword'; confirmEl: HTMLInputElement | null; usernameEl: HTMLInputElement | null }
  | { kind: 'totp'; fields: HTMLInputElement[] }
  | null;

function isInlineInputCandidate(el: Element | null): el is HTMLInputElement {
  if (!el || el.tagName?.toLowerCase() !== 'input') return false;
  const input = el as HTMLInputElement;
  if (input.dataset?.pnIgnore === '1') return false;
  const type = (input.type || 'text').toLowerCase();
  if (!INLINE_INPUT_TYPES.has(type)) return false;
  if (!isUsable(input)) return false;
  if (input.closest('[role~="search"]')) return false;
  const { visible, box } = isVisible(input);
  if (!visible || box.width < INLINE_MIN_WIDTH || box.height < INLINE_MIN_HEIGHT) return false;
  return true;
}

export function classifyFocusedField(doc: Document, el: Element | null): InlineFieldKind {
  if (!isInlineInputCandidate(el)) return null;
  const page = readPage(doc);
  const liveGroups = page.groups.filter((g) => g.fields.some(live));
  const pageFallback = liveGroups.length === 1 ? page.pageContext : null;
  const reads = page.groups.map((g) => readGroup(g, pageFallback));
  const owner = reads.find((r) => r.group.fields.some((f) => f.el === el));
  if (!owner) return null;
  const field = owner.group.fields.find((f) => f.el === el);
  if (!field || !live(field)) return null;

  const role = owner.roles.get(field);
  if (role === 'never') return null;

  // 1. 2FA / TOTP: split digit boxes or single code field.
  if (owner.boxes?.some((b) => b.el === el)) {
    return { kind: 'totp', fields: owner.boxes.map((b) => b.el) };
  }
  if ((role === 'code' || role === 'codeWeak') && fitsCode(field)) {
    return { kind: 'totp', fields: [el] };
  }

  // 2. Password fields: distinguish current password vs new/confirm password.
  const pwRole = owner.passwords.get(field);
  if (pwRole === 'new' || pwRole === 'confirm') {
    const newFields = owner.group.fields.filter((f) => live(f) && (owner.passwords.get(f) === 'new' || owner.passwords.get(f) === 'confirm'));
    const confirmField = newFields.find((f) => f.el !== el);
    const candidates = usernameCandidates(owner, new Set(owner.boxes ?? []));
    const usernameField =
      candidates.find((f) => f.auto.includes('username')) ??
      candidates.find((f) => owner.roles.get(f) === 'user1') ??
      candidates.find((f) => owner.roles.get(f) === 'user2') ??
      candidates[0];
    return {
      kind: 'newPassword',
      confirmEl: confirmField?.el ?? null,
      usernameEl: usernameField?.el ?? null,
    };
  }
  if (pwRole === 'current' || owner.current?.el === el) {
    const hasNewPassword = owner.group.fields.some(
      (f) => live(f) && (owner.passwords.get(f) === 'new' || owner.passwords.get(f) === 'confirm'),
    );
    return {
      kind: 'currentPassword',
      step: 'login',
      onlyPassword: hasNewPassword,
    };
  }

  // 3. Username / email fields.
  const plan = analyze(page, el);
  if (plan.code?.some((f) => f.el === el)) {
    return { kind: 'totp', fields: plan.code.map((f) => f.el) };
  }
  if (plan.username?.el === el) {
    // On a passwordless group, a bare email field without strong login context
    // is treated as `candidateEmailOnly` so background only surfaces it when an
    // unlocked login already matches the site (avoids newsletter/contact noise).
    if (plan.step === 'login') {
      return { kind: 'username', step: 'login', formEl: owner.group.form, candidateEmailOnly: false };
    }
    const card = hasCard(owner.group);
    if (card || notSignIn(owner, field, pageFallback)) return null;
    const ctx = contextOf(field);
    const intent = intentOf(ctx, pageFallback);
    const strongLogin =
      field.auto.includes('username') ||
      field.webauthn ||
      role === 'user1' ||
      (intent.login && !intent.signup);
    return {
      kind: 'username',
      step: 'username',
      formEl: owner.group.form,
      candidateEmailOnly: !strongLogin,
    };
  }

  return null;
}
