/** Schemes any link in the app may open; verified against capabilities/*.json in a test. */
export const OPEN_EXTERNAL_SCHEMES = ['http:', 'https:', 'tel:', 'sms:', 'mailto:'] as const;

export const OPENABLE = new RegExp(`^(${OPEN_EXTERNAL_SCHEMES.map((s) => s.slice(0, -1)).join('|')}):`, 'i');
