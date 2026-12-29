import { isAppBoundLogin, type AutofillSpace, type LoginCopyEntry } from '@notes/shared/extension';
import { isUuid } from '@web/uuid';
import type { InlineSpaces } from './inlineTypes';

export function isSharedSpace(id: unknown): id is string {
  return typeof id === 'string' && id.startsWith('shared:') && isUuid(id.slice(7));
}

export function isSharedLogin(login: LoginCopyEntry): boolean {
  const { spaceId, item } = login;
  return isSharedSpace(spaceId) && item.startsWith(spaceId + ':') && isUuid(item.slice(spaceId.length + 1));
}

export function canShareLogin(login: LoginCopyEntry): boolean {
  return !login.moveRestricted && !login.notesOmitted && !login.fieldsOmitted && isUuid(login.item) && !login.passkeys?.length && !login.fields?.length &&
    !login.totp && !login.notes && !login.extraUsernames?.length && !login.signIn && !login.expires && !login.persona && !isAppBoundLogin(login.urls);
}

export function loginSpaces(spaces: AutofillSpace[] = [], personal: string): AutofillSpace[] {
  return spaces.some(s => s.id === 'personal') ? spaces : [{ id: 'personal', name: personal, shared: false }, ...spaces];
}

export function spaceLabel(space: AutofillSpace, t: (key: string, values: { space: string }) => string): string {
  return space.shared ? t('autofill:sharedSpaceLabel', { space: space.name }) : space.name;
}

export function inlineSpaces(spaces: AutofillSpace[] | undefined, t: typeof import('./i18n').t, matches?: string[]): InlineSpaces | undefined {
  if (!spaces?.length) return;
  const options = loginSpaces(spaces, t('shell:spaces.personal'))
    .filter(s => !matches || matches.includes(s.id))
    .map(s => ({
      ...s, name: spaceLabel(s, t),
      ...(!matches && s.shared ? { confirm: t('autofill:confirmSharedLogin', { space: s.name }) } : {}),
    }));
  return {
    label: t('shell:spaces.label'), all: t('autofill:allMatches'), options,
    private: t('shell:spaces.privateSpaces'), shared: t('shell:spaces.sharedSpaces'),
  };
}
