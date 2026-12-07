/**
 * Whether Settings > CLI shows. `privacynotes` reaches people through the desktop
 * app's Install button (src-tauri/src/cli_install.rs), so the pane shows in
 * the desktop apps only.
 * Spec: docs/internal/plans/agent-cli.md (C2, C9)
 */
import { DESKTOP_APP } from './shortcutMatch';

export function commandLineShown(): boolean {
  return DESKTOP_APP;
}

/**
 * Whether local desktop access (CLI/MCP read & manage over a local socket)
 * shows in Settings > CLI and mounts its host. Desktop apps only (Windows,
 * macOS, Linux); enabled in release builds after all three OS checks passed.
 * Spec: docs/internal/specs/cli-local-access.md (L16)
 */
export function localAccessShown(): boolean {
  return DESKTOP_APP;
}
