/**
 * Which side of Settings > Toolbar a gear opens (note editor: Typing, drawing
 * toolbar: Drawing), set just before Settings opens. The pane clears it once
 * it has switched, not on read, which React's second call of a state
 * initializer in development would lose.
 */
export type ToolbarSettingsTab = 'typing' | 'drawing';

let requested: ToolbarSettingsTab | null = null;

export function requestToolbarTab(tab: ToolbarSettingsTab): void {
  requested = tab;
}

/** The side a gear asked for; null when none did. */
export function readToolbarTab(): ToolbarSettingsTab | null {
  return requested;
}

export function clearToolbarTab(): void {
  requested = null;
}
