import { fieldKey, formOf, type FormControl } from './read';
import type { DestinationReport } from './types';

/** A form can own controls outside its subtree, including image buttons
 *  missing from form.elements. Keep the actual elements in this frame. */
interface Destinations {
  form: HTMLFormElement;
  submits: Element[];
  urls: string[];
}

// React 19 puts a throwing `javascript:` sentinel on `<form action={fn}>` and
// `<button formAction={fn}>`; legacy SPAs use no-op `javascript:void(0)`.
// Neither navigates or runs attacker code; active `javascript:` stays refused.
const REACT_FORM_ACTIONS = new Set([
  "javascript:throw new Error('A React form was unexpectedly submitted. If you called form.submit() manually, consider using form.requestSubmit() instead. If you\\'re trying to use event.stopPropagation() in a submit event handler, consider also calling event.preventDefault().')",
  "javascript:throw new Error('React form unexpectedly submitted.')",
]);
const INERT_JS_ACTION = /^javascript:\s*(?:void\s*\(\s*0\s*\)|void\s+0|(?:return\s+)?false)?\s*;?\s*$/i;

function isInertAction(address: string): boolean {
  const trimmed = address.trim();
  return REACT_FORM_ACTIONS.has(trimmed) || INERT_JS_ACTION.test(trimmed);
}

export function formDestinations(form: HTMLFormElement): Destinations | null {
  try {
    // A control named action, ownerDocument or getAttribute can replace
    // the form property. Read attributes and the base through native APIs.
    const root = Node.prototype.getRootNode.call(form);
    if (!(root instanceof Document || root instanceof ShadowRoot)) return null;
    const doc = root instanceof Document ? root : root.ownerDocument;
    const page = Object.getOwnPropertyDescriptor(Document.prototype, 'URL')!.get!.call(doc);
    const base = Object.getOwnPropertyDescriptor(Node.prototype, 'baseURI')!.get!.call(doc);
    const resolve = (address: string | null) => {
      const url = address && !isInertAction(address) ? new URL(address, base) : new URL(page);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error();
      return url.href;
    };
    const action = resolve(Element.prototype.getAttribute.call(form, 'action'));
    const urls = [action];
    const submits: Element[] = [];
    for (const button of root.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button')) {
      if (button.form !== form || (button.type !== 'submit' && button.type !== 'image')) continue;
      const override = button.getAttribute('formaction');
      urls.push(override === null ? action : resolve(override));
      submits.push(button);
    }
    return { form, submits, urls };
  } catch {
    return null;
  }
}

export function sameDestinations(a: Destinations | null, b: Destinations | null): boolean {
  return !!a && !!b && a.form === b.form && a.urls.length === b.urls.length &&
    a.urls.every((url, i) => url === b.urls[i]) && a.submits.every((el, i) => el === b.submits[i]);
}

/** Only the origins and an opaque key leave the frame. A new field, form,
 *  submitter or resolved URL invalidates the previous key, including on a
 *  browser without document IDs. */
interface Selection extends DestinationReport {
  fields: readonly FormControl[];
  owners: (HTMLFormElement | null)[];
  forms: Map<HTMLFormElement, Destinations>;
}
const selections = new WeakMap<FormControl, Selection>();

export function inspectForms(fields: readonly FormControl[]): Selection | null {
  const first = fields[0];
  if (!first) return null;
  const owners = fields.map(formOf);
  const forms = new Map<HTMLFormElement, Destinations>();
  const origins = new Set<string>();
  for (const form of owners) {
    if (!form || forms.has(form)) continue;
    const info = formDestinations(form);
    if (!info) return null;
    forms.set(form, info);
    for (const url of info.urls) origins.add(new URL(url).origin);
  }
  const prior = selections.get(first);
  if (prior && prior.fields.length === fields.length && fields.every((el, i) => prior.fields[i] === el && prior.owners[i] === owners[i])
      && [...forms].every(([form, info]) => sameDestinations(prior.forms.get(form) ?? null, info))) return prior;
  const next = { fields, owners, forms, key: fieldKey(), origins: [...origins] };
  selections.set(first, next);
  return next;
}

export type DestinationGuard = (el: FormControl) => boolean;

const guardedForms = new WeakMap<DestinationGuard, { forms: Set<HTMLFormElement | null>; allowSameOriginHttp: boolean }>();

/** The background checks site equivalence before releasing a key. Without
 *  one, only the frame's own origin can receive a form submission (and plain
 *  HTTP only when the caller explicitly verified an HTTP login or loopback). */
export function guardForms(fields: readonly FormControl[], key?: string, allowSameOriginHttp = false): DestinationGuard | null {
  const selection = inspectForms(fields);
  if (!selection || (key !== undefined && key !== selection.key)) return null;
  const docOrigin = fields[0]!.ownerDocument.location.origin;
  const allowed = (origin: string) =>
    (origin.startsWith('https://') && (Boolean(key) || origin === docOrigin)) ||
    (allowSameOriginHttp && docOrigin.startsWith('http://') && origin === docOrigin);
  if (selection.origins.some(origin => !allowed(origin))) return null;
  const guard: DestinationGuard = el => {
    const index = selection.fields.indexOf(el);
    const form = formOf(el);
    if (index >= 0 && form !== selection.owners[index]) return false;
    if (!form) return selection.owners.includes(null);
    return sameDestinations(selection.forms.get(form) ?? null, formDestinations(form));
  };
  guardedForms.set(guard, { forms: new Set(selection.owners), allowSameOriginHttp });
  return guard;
}

/** Keep step 1's guard when the password lands in the same form; when a
 *  two-step SPA mounts a fresh form, require strict same-origin transport on it. */
export function guardWatchField(initial: DestinationGuard, el: HTMLInputElement): DestinationGuard | null {
  const state = guardedForms.get(initial);
  if (state?.forms.has(formOf(el))) return initial;
  return guardForms([el], undefined, state?.allowSameOriginHttp === true);
}
