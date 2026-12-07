/**
 * Credential capture heuristics for post-submit Save / Update prompts.
 *
 * Runs pure DOM inspection on a form or page container reusing `readPage`,
 * `readGroup`, and `passwordRoles` from `fill/rules.ts`, enforcing value-keyed
 * trusted-input provenance so page scripts cannot inject fake submissions.
 * Spec: docs/internal/specs/save-login-parity.md (section 1.3)
 */
import { isUsable, isVisible, readPage, type Field, type Group } from './fill/read';
import { passwordRoles, readGroup } from './fill/rules';
import type { NotifyCapturedCredentials, NotifyTrigger } from './inlineTypes';

export const CAPTURE_TEXT_MAX = 1000;
const OBFUSCATED_MASK_RE = /^[\u2022*\u25cf\u25e6\u25aa]{4,}$/;

const TRUSTED_MAP_KEY = '__pnTrustedValues';

function getTrustedMap(): WeakMap<HTMLInputElement, string> {
  const g = globalThis as Record<string, unknown>;
  let map = g[TRUSTED_MAP_KEY];
  if (!(map instanceof WeakMap)) {
    map = new WeakMap<HTMLInputElement, string>();
    g[TRUSTED_MAP_KEY] = map;
  }
  return map as WeakMap<HTMLInputElement, string>;
}

/** Record an input element's current value as user-typed or PrivacyNotes-filled. */
export function recordTrustedInputValue(input: HTMLInputElement): void {
  getTrustedMap().set(input, input.value);
}

/** True ONLY if `input`'s exact current `.value` came from a trusted user edit or our fill. */
export function isTrustedInputValue(input: HTMLInputElement): boolean {
  return getTrustedMap().get(input) === input.value;
}

/** True when `value` is an empty/blank mask string (bullets, asterisks, etc.). */
export function isObfuscatedMask(value: string): boolean {
  if (!value) return true;
  return OBFUSCATED_MASK_RE.test(value);
}

function isUsablePasswordValue(value: string): boolean {
  if (value.length === 0 || value.length > CAPTURE_TEXT_MAX) return false;
  return !isObfuscatedMask(value);
}

function isNonLoginGroup(group: Group): boolean {
  if (group.fields.some((f) => f.kind === 'password')) return false;
  const form = group.form;
  if (form) {
    if (form.getAttribute('role') === 'search') return true;
  }
  const hasSearch = group.fields.some(
    (f) => f.el.type === 'search' || Boolean(f.el.closest('[role~="search"]')),
  );
  if (hasSearch) return true;
  const hasCc = group.fields.some((f) => f.auto.some((t) => t.startsWith('cc-')));
  if (hasCc) return true;
  const hasOtp = group.fields.some((f) => f.auto.includes('one-time-code'));
  if (hasOtp) return true;
  return false;
}

function resolveUsernameFromGroup(
  group: Group,
  roles: ReturnType<typeof readGroup>['roles'],
  lastTypedUsername: string,
): string {
  // 1. Explicit autocomplete="username" visible text field or user-classified fields.
  const candidates: Field[] = [];
  for (const f of group.fields) {
    if (f.kind !== 'text' || !f.usable) continue;
    const role = roles.get(f);
    if (role === 'password' || role === 'code' || role === 'never' || role === 'notUser') continue;
    const val = f.el.value.trim();
    if (!val) continue;
    if (f.auto.includes('username') || role === 'user1' || role === 'user2' || role === 'user3' || role === 'user4') {
      candidates.push(f);
    }
  }
  const explicitToken = candidates.find((f) => f.auto.includes('username'));
  if (explicitToken) {
    return explicitToken.el.value.trim();
  }
  const byOrder = candidates.find((f) => roles.get(f) === 'user1') ?? candidates[0];
  if (byOrder) {
    return byOrder.el.value.trim();
  }
  // 2. Fallback to remaining non-excluded text/email inputs with a non-empty value.
  for (const f of group.fields) {
    if (f.kind !== 'text' || !f.usable) continue;
    const role = roles.get(f);
    if (role === 'password' || role === 'code' || role === 'never' || role === 'notUser') continue;
    const val = f.el.value.trim();
    if (val) return val;
  }
  // 3. Hidden DOM input with explicit autocomplete="username".
  const root = group.form ?? group.fields[0]?.el.ownerDocument;
  if (root) {
    const hiddenAuto = root.querySelector?.('input[type="hidden"][autocomplete~="username"]');
    if (hiddenAuto instanceof HTMLInputElement && hiddenAuto.value.trim()) {
      return hiddenAuto.value.trim();
    }
  }
  return lastTypedUsername.trim();
}

export interface CaptureExtractionResult {
  captured: NotifyCapturedCredentials;
  primaryPasswordEl: HTMLInputElement;
}

/**
 * Extract credential submission payload from `doc`, scoped optionally to `targetForm`
 * or `submitControl` when known. Returns `null` if no usable password submission is found.
 */
export function extractCapturedCredentials(
  doc: Document,
  opts: {
    form?: HTMLFormElement | null;
    submitControl?: Element | null;
    lastTypedUsername?: string;
    trigger: NotifyTrigger;
  },
): CaptureExtractionResult | null {
  const page = readPage(doc);
  if (!page.groups.length) return null;

  const targetForm =
    opts.form ??
    (opts.submitControl instanceof HTMLElement ? opts.submitControl.closest('form') : null);

  let chosenGroup: Group | undefined;
  if (targetForm) {
    chosenGroup = page.groups.find((g) => g.form === targetForm);
  }
  if (!chosenGroup && opts.submitControl) {
    chosenGroup = page.groups.find((g) =>
      g.fields.some((f) => f.el === opts.submitControl || f.el.closest('form,[role="dialog"]') === opts.submitControl?.closest('form,[role="dialog"]')),
    );
  }
  if (!chosenGroup) {
    chosenGroup = page.groups.find((g) =>
      g.fields.some((f) => f.kind === 'password' && f.usable && f.el.value.length > 0),
    );
  }
  if (!chosenGroup || isNonLoginGroup(chosenGroup)) return null;

  const pageFallback = page.groups.filter((g) => g.fields.some((f) => f.usable && f.visible)).length === 1
    ? page.pageContext
    : null;
  const read = readGroup(chosenGroup, pageFallback);

  const pwFields = chosenGroup.fields.filter(
    (f) =>
      (f.kind === 'password' || read.roles.get(f) === 'password') &&
      isUsable(f.el) &&
      !f.el.disabled &&
      !f.el.inert &&
      isVisible(f.el).visible &&
      read.roles.get(f) !== 'code' &&
      read.roles.get(f) !== 'never',
  );
  if (!pwFields.length) return null;

  const pwRoles = passwordRoles(pwFields, !read.signup);
  let currentField: Field | undefined;
  let newField: Field | undefined;
  let confirmField: Field | undefined;
  const newOrConfirmValues: string[] = [];

  for (const f of pwFields) {
    const val = f.el.value;
    if (!val) continue;
    const role = pwRoles.get(f) ?? 'current';
    if (role === 'confirm') {
      if (!confirmField) confirmField = f;
      newOrConfirmValues.push(val);
    } else if (role === 'new') {
      if (!newField) newField = f;
      newOrConfirmValues.push(val);
    } else {
      if (!currentField) currentField = f;
    }
  }

  // Client-side confirm mismatch suppression: do not prompt when new/confirm password inputs disagree.
  if (newOrConfirmValues.length > 1 && new Set(newOrConfirmValues).size > 1) {
    return null;
  }

  let currentPassword = currentField && isUsablePasswordValue(currentField.el.value) ? currentField.el.value : '';
  let newPassword = newField && isUsablePasswordValue(newField.el.value) ? newField.el.value : '';

  // Single current-classified password on a clear signup form acts as the new password.
  if (read.signup && !newPassword && currentPassword && pwFields.length <= 2) {
    newPassword = currentPassword;
    currentPassword = '';
  }

  const effectiveField = newPassword ? newField ?? currentField : currentField;
  const effectivePassword = newPassword || currentPassword;
  if (!effectiveField || !isUsablePasswordValue(effectivePassword)) return null;

  const username = resolveUsernameFromGroup(chosenGroup, read.roles, opts.lastTypedUsername ?? '');
  if (username.length > CAPTURE_TEXT_MAX) return null;

  const formKind =
    currentPassword && newPassword
      ? 'change'
      : read.signup
        ? 'signup'
        : newPassword && !currentPassword && chosenGroup.fields.some((f) => f.auto.includes('current-password'))
          ? 'change'
          : newPassword
            ? 'signup'
            : 'login';

  return {
    captured: {
      username,
      password: effectivePassword,
      currentPassword,
      newPassword,
      isSignup: read.signup || formKind === 'signup',
      formKind,
      passwordTrusted: isTrustedInputValue(effectiveField.el),
      trigger: opts.trigger,
    },
    primaryPasswordEl: effectiveField.el,
  };
}

/**
 * Extract step-1 typed username on multi-step login forms that contain NO password input yet.
 */
export function extractStageUsername(
  doc: Document,
  opts: { form?: HTMLFormElement | null; submitControl?: Element | null },
): string | null {
  const page = readPage(doc);
  const targetForm =
    opts.form ??
    (opts.submitControl instanceof HTMLElement ? opts.submitControl.closest('form') : null);
  const group = targetForm
    ? page.groups.find((g) => g.form === targetForm)
    : page.groups[0];
  if (!group || isNonLoginGroup(group)) return null;
  if (group.fields.some((f) => f.kind === 'password' && f.usable)) return null;

  const read = readGroup(group, page.groups.length === 1 ? page.pageContext : null);
  for (const f of group.fields) {
    if (f.kind !== 'text' || !f.usable) continue;
    const role = read.roles.get(f);
    if (role !== 'user1' && role !== 'user2' && !f.auto.includes('username')) continue;
    if (!isTrustedInputValue(f.el)) continue;
    const v = f.el.value.trim();
    if (v.length > 0 && v.length <= CAPTURE_TEXT_MAX) return v;
  }
  return null;
}
