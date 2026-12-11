/**
 * What people save with pn: the one list of examples for the homepage
 * (LandingCli.tsx) and Settings > CLI (CommandLinePane.tsx). The words are
 * `landing:cli.use<Key>Title` and `...Body`; commands are never translated.
 */
import { ClipboardText, ClockCountdown, GitBranch, Keyboard, Plugs, Robot, type Icon } from './icons';

export interface CliExample {
  key: 'Plan' | 'Chat' | 'Nightly' | 'Git' | 'Clip' | 'Shortcut';
  icon: Icon;
  command: string;
}

export const CLI_EXAMPLES: readonly CliExample[] = [
  { key: 'Plan', icon: Robot, command: 'privacynotes save --tag plan plan.md' },
  { key: 'Chat', icon: Plugs, command: 'privacynotes mcp' },
  { key: 'Nightly', icon: ClockCountdown, command: 'privacynotes save --tag nightly report.md' },
  { key: 'Git', icon: GitBranch, command: 'git log --since=8am | privacynotes save' },
  { key: 'Clip', icon: ClipboardText, command: 'pbpaste | privacynotes save --tag inbox' },
  // The steps per system: the FAQ entry quick-note-shortcut.
  { key: 'Shortcut', icon: Keyboard, command: 'zenity --text-info --editable | privacynotes save' },
];

export const cliExampleTitle = (key: CliExample['key']) => `landing:cli.use${key}Title` as const;
export const cliExampleBody = (key: CliExample['key']) => `landing:cli.use${key}Body` as const;
