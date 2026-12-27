/** The accounts a login can say it signs in with instead of a password
 *  (#1293), grouped as the More list shows them. The names are brands,
 *  never translated. */
export const SIGN_IN_GROUPS = [
  ['popular', ['google', 'apple', 'microsoft', 'github', 'facebook', 'x', 'linkedin', 'amazon', 'yahoo']],
  ['workDev', ['gitlab', 'slack', 'discord', 'okta']],
  ['china', ['wechat', 'qq', 'weibo', 'alipay']],
  ['russia', ['yandex', 'vk', 'mailru']],
  ['koreaJapan', ['kakao', 'naver', 'line']],
  ['other', ['telegram', 'twitch', 'steam', 'paypal', 'spotify']],
] as const;
export type SignInProvider = (typeof SIGN_IN_GROUPS)[number][1][number];
const SIGN_IN_PROVIDERS: readonly SignInProvider[] = SIGN_IN_GROUPS.flatMap(([, ids]) => ids);

export function isSignInProvider(value: unknown): value is SignInProvider {
  return (SIGN_IN_PROVIDERS as readonly unknown[]).includes(value);
}
