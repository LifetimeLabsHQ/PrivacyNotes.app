/**
 * Re-lock timeouts for both windows of the Lock tab (the app lock's and
 * the PIN's). There is no 0 ("immediately"): PIN-protected notes would
 * re-prompt on every render. `-1` means never re-ask for the life of
 * this tab.
 */
export const TIMEOUT_OPTIONS: Array<{ value: number; labelKey: string; nativeLabelKey?: string }> = [
  { value: 1, labelKey: 'timeout.min1' },
  { value: 5, labelKey: 'timeout.min5' },
  { value: 15, labelKey: 'timeout.min15' },
  { value: 30, labelKey: 'timeout.min30' },
  { value: 60, labelKey: 'timeout.hour1' },
  { value: 240, labelKey: 'timeout.hour4' },
  { value: 480, labelKey: 'timeout.hour8' },
  { value: 720, labelKey: 'timeout.hour12' },
  { value: -1, labelKey: 'timeout.browserRestart', nativeLabelKey: 'timeout.appRestart' },
];
