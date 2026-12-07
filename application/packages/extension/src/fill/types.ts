/**
 * What travels between the background and the fill script in a page. A
 * report and a result carry codes and counts, never a value of the page or
 * of the login.
 * Spec: docs/internal/plans/click-to-fill.md (sections 3.2, 3.3 and 5)
 */

/** What a frame can do for a login right now. */
export type FillStep = 'login' | 'code' | 'username' | 'none';

/** A frame's answer to the probe. No secret is in it, and the frame's
 *  address is not: the background reads that from the browser. */
export interface FrameReport {
  step: FillStep;
  /** Found by `autocomplete` or a clear word, not by a weak word or position. */
  sure: boolean;
  /** The focused field is one the fill would write, or sits in its group. */
  focused: boolean;
  /** The frame also has a field for the 2FA code. */
  code: boolean;
  reason?: 'signup' | 'readonly';
}

export interface FillRequest {
  runId: string;
  username: string;
  password: string;
  /** The digits of the 2FA code, or empty. Never the key. */
  code: string;
  /** Wait in this page for the password step after a username-only fill. */
  wait: boolean;
  /** Inline change-password fill: write only the current password field. */
  onlyPassword?: boolean;
  /** Inline 2FA fill: write only the code field(s), leaving username/password untouched. */
  codeOnly?: boolean;
  /** Opt-in automatic fill on page load: never overwrite existing non-empty fields or fill codes. */
  onPageLoad?: boolean;
}

export interface NewPasswordFillRequest {
  password: string;
}

export type FillPart = 'username' | 'password' | 'code';

export type FillReason = 'signup' | 'otherAccount' | 'readonly' | 'tooLong' | 'refused';

export interface FrameResult {
  filled: FillPart[];
  waiting: boolean;
  reason?: FillReason;
}

/** What the window and the key learn about a run. */
export type FillOutcome =
  | 'filled'
  | 'waiting'
  | 'usernameOnly'
  | 'nothing'
  | 'insecure'
  | 'blockedPage'
  | 'noMatch'
  /** The tab left the page the window showed: the window must read it again. */
  | 'pageChanged'
  | 'locked'
  | FillReason;

/** The probe message a frame sends to the background. */
export interface FillProbeMessage {
  type: 'fillProbe';
  runId: string;
  /** Null from a frame the script does not work in. */
  report: FrameReport | null;
}

/** The fillable fields of an identity item, sent to one chosen frame. The
 *  SSN, passport and driver license numbers are not among them: fill never
 *  writes a government ID number, so it never leaves the background. */
export interface IdentityFillValues {
  title: string;
  firstName: string;
  middleName: string;
  lastName: string;
  suffix: string;
  birthDate: string;
  username: string;
  company: string;
  jobTitle: string;
  email: string;
  phone: string;
  address1: string;
  address2: string;
  address3: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

export interface IdentityFillRequest {
  runId: string;
  identity: IdentityFillValues;
}

/** A frame's answer to an identity probe: count and focus only, no page values. */
export interface IdentityProbeReport {
  count: number;
  focused: boolean;
}

export interface IdentityFrameResult {
  filled: number;
  reason?: FillReason;
}

/** The identity probe message a frame sends to the background. */
export interface FillIdentityProbeMessage {
  type: 'fillIdentityProbe';
  runId: string;
  report: IdentityProbeReport | null;
}

/** Pick the 18 fillable string fields from any identity record. */
export function identityFillValues(src: IdentityFillValues): IdentityFillValues {
  return {
    title: src.title,
    firstName: src.firstName,
    middleName: src.middleName,
    lastName: src.lastName,
    suffix: src.suffix,
    birthDate: src.birthDate,
    username: src.username,
    company: src.company,
    jobTitle: src.jobTitle,
    email: src.email,
    phone: src.phone,
    address1: src.address1,
    address2: src.address2,
    address3: src.address3,
    city: src.city,
    state: src.state,
    postalCode: src.postalCode,
    country: src.country,
  };
}

/** True when at least one fillable identity field has non-whitespace text. */
export function hasIdentityFillValues(src: IdentityFillValues): boolean {
  return Object.values(identityFillValues(src)).some((v) => v.trim().length > 0);
}

/** What the script puts on the isolated world's global for the background's calls. */
export interface FillApi {
  probe(runId: string): boolean;
  fill(request: FillRequest): Promise<FrameResult>;
  fillNewPassword(request: NewPasswordFillRequest): Promise<FrameResult>;
  probeIdentity(runId: string): boolean;
  fillIdentity(request: IdentityFillRequest): Promise<IdentityFrameResult>;
}
