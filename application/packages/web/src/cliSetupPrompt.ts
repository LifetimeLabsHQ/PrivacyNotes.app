/**
 * Copy-paste English setup prompt for Settings > Apps & plugins > CLI (no personal paths, IDs, or folder names).
 */

export type DesktopOsLabel = 'macOS' | 'Windows' | 'Linux';

export interface CliSetupPromptState {
  os: DesktopOsLabel | null;
  installed: boolean | null;
  localAccessOn: boolean;
  cloudInboxOn: boolean;
}

const SETUP_PROMPT_BODY = `Help me connect my AI app or terminal to PrivacyNotes using the PrivacyNotes CLI and MCP server. Assume I am not technical - walk me through one simple step at a time, in plain words, and wait for my confirmation before moving on.

First, fetch these official PrivacyNotes docs so you have exact commands, options, and limits:
- https://privacynotes.app/help/command-line.md
- https://privacynotes.app/help/mcp.md
- https://privacynotes.app/help/cli-security.md
If you cannot fetch .md files, use https://privacynotes.app/llms-full.txt or the web pages https://privacynotes.app/help/command-line and https://privacynotes.app/help/mcp instead.

How PrivacyNotes connects (never invent a cloud API or OAuth flow):
- It uses a local command called \`privacynotes\`, installed from the PrivacyNotes desktop app (Settings > Apps & plugins > CLI > Install). It needs Node.js 20 or newer and PrivacyNotes Pro.
- Local access (Settings > Apps & plugins > CLI > "Read and manage notes on this computer"): lets you list, search, read, organize, edit, attach pictures, or trash notes while the desktop app is open and unlocked (including in the tray). No \`privacynotes login\` needed. Respects only the folders and actions I switch on.
- Cloud inbox (Settings > Apps & plugins > CLI > Turn on + \`privacynotes login\`): add-only, sends new notes to my Agent folder even when the app is closed.
- For AI apps with MCP support, \`privacynotes mcp\` runs as a local stdio MCP server: \`"privacynotes": { "command": "privacynotes", "args": ["mcp"] }\` (GUI apps launched from the Dock or Start menu often need the full path from \`which privacynotes\` on macOS/Linux or \`where privacynotes\` on Windows).

What to do first:
1. Check what you can do in this environment. If you have terminal or computer access, offer to run the checks and setup steps for me (explaining each one first). If you do not support local MCP or terminal commands, tell me right away - explain whether we are setting up a different AI app/terminal on my computer, or that this chat app cannot connect directly because PrivacyNotes only connects locally on my device.
2. Ask me two quick questions (if I have not answered them yet): what operating system I use (Mac, Windows, or Linux), and whether I only want to add new notes or also read and organize existing notes.
3. Guide me step by step: check Node.js 20+, install \`privacynotes\` from PrivacyNotes (Settings > Apps & plugins > CLI), turn on Local access and/or Cloud inbox with only the folders and actions I want, wire up MCP if needed (using the full command path if my AI app cannot find \`privacynotes\`), and verify with \`privacynotes status\` plus one safe test.

Rules:
- Use only the official docs above. If something is not supported, say so instead of guessing.
- Never ask for my recovery phrase, PIN, or Vault items.
- If we run \`privacynotes login\`, never ask me to paste the one-time code into chat or pass it as a command-line argument; have me paste it directly into the \`privacynotes login\` prompt.
- Remind me briefly that any note an AI app reads may be sent to that AI's provider, so starting with just the Agent folder (or one folder) is safest.
- Answer in my language.`;

/** Coarse OS label from the build platform or browser platform (never a username or path). */
export function detectDesktopOs(
  build: string = typeof __PN_BUILD_PLATFORM__ === 'string' ? __PN_BUILD_PLATFORM__ : '',
  platform: string = typeof navigator !== 'undefined' ? navigator.platform : '',
): DesktopOsLabel | null {
  if (build === 'darwin') return 'macOS';
  if (build === 'windows') return 'Windows';
  if (build === 'linux') return 'Linux';
  if (/Mac/i.test(platform)) return 'macOS';
  if (/Win/i.test(platform)) return 'Windows';
  if (/Linux/i.test(platform)) return 'Linux';
  return null;
}

/** Build the copy-paste setup prompt with a zero-PII status summary of this computer. */
export function buildCliSetupPrompt(state: CliSetupPromptState): string {
  const parts: string[] = [];
  if (state.os) parts.push(state.os);
  if (state.installed !== null) {
    parts.push(`privacynotes: ${state.installed ? 'installed' : 'not installed'}`);
  }
  parts.push(`Local access: ${state.localAccessOn ? 'on' : 'off'}`);
  parts.push(`Cloud inbox: ${state.cloudInboxOn ? 'on' : 'off'}`);
  return `${SETUP_PROMPT_BODY}\n\nMy current setup on this computer:\n${parts.join(' | ')}`;
}
