
const KEYS = {
  _execute_action: 'S',
  'copy-login': 'L',
  'save-bookmark': 'B',
} as const;

export function advertisedShortcut(
  command: keyof typeof KEYS,
  browser: string,
): { suggested_key?: { default: string; mac: string } } {
  if (browser !== 'firefox' && command !== 'copy-login') return {};
  const key = KEYS[command];
  return { suggested_key: { default: `Alt+Shift+${key}`, mac: `MacCtrl+Shift+${key}` } };
}
