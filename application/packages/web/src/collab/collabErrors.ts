// Maps Shared Spaces control-plane error codes to plain translated messages.
// Never lets raw snake_case server error tokens render in UI banners.

import { CollabEdgeError } from './wsRelay';

type Translate = (key: string) => string;

const CODE_TO_KEY: Record<string, string> = {
  roster_conflict: 'errors.rosterConflict',
  already_member: 'errors.alreadyMember',
  invite_expired: 'errors.inviteExpired',
  invite_invalid: 'errors.inviteInvalid',
  invite_not_accepted: 'errors.inviteExpired',
  invite_not_verified: 'errors.inviteVerificationFailed',
  inviter_device_mismatch: 'errors.inviteOtherDevice',
  inviter_device_unavailable: 'errors.inviteInvalid',
  member_limit_reached: 'errors.memberLimitReached',
  space_limit_reached: 'errors.spaceLimitReached',
  device_conflict: 'errors.alreadyMember',
  pro_required: 'errors.proRequired',
  seat_unavailable: 'errors.seatUnavailable',
  forbidden: 'errors.forbidden',
  approval_invalid: 'errors.approvalExpired',
  account_deleted: 'errors.forbidden',
  state_conflict: 'errors.rosterConflict',
  upgrade_limit: 'errors.actionFailed',
  cannot_remove_self: 'errors.actionFailed',
  owner_must_close: 'errors.actionFailed',
};

const RAW_CODE = /^[a-z0-9_]+$/;

export function friendlyCollabError(err: unknown, t: Translate): string {
  const code = err instanceof CollabEdgeError
    ? err.code
    : err instanceof Error
      ? err.message.trim()
      : typeof err === 'string'
        ? err.trim()
        : '';
  if (!code) return t('errors.actionFailed');
  const key = Object.hasOwn(CODE_TO_KEY, code) ? CODE_TO_KEY[code] : undefined;
  if (key) return t(key);
  if (err instanceof CollabEdgeError || RAW_CODE.test(code) || /^shared-spaces HTTP \d+$/i.test(code)) {
    return t('errors.actionFailed');
  }
  return code;
}
