import type { EditorView } from '@codemirror/view';
import { DEFAULT_VIM_OPTIONS, type SaidByApp } from './engine/index';
import i18n from './vimLocale';
import {
  addMapping,
  changeTogether,
  clearMappings,
  isBuiltinKey,
  mapCommandNamed,
  mappingLedger,
  plainKeys,
  readMapCommand,
  removeAllAdded,
  removeMapping,
  setLeader,
  splitBar,
  type MapEntry,
  type MapMode,
} from './mappings';
import {
  getOptionValue,
  readSetArg,
  resetOptions,
  setArgs,
  setOption,
  type NoEffectOption,
  type OptionName,
  type SetArg,
} from './options';

/**
 * The vimrc's cap in UTF-8 bytes, matching `VIMRC_MAX_BYTES` in `vimPrefs.ts`.
 * Not imported from `vimPrefs.ts` so the lazy chunk stays separated from boot code.
 */
const VIMRC_MAX_BYTES = 65536;

export type VimrcProblem = { line: number; message: string };
export type VimrcResult = {
  /** The leader after the last `let mapleader`, default `\`. */
  leader: string;
  /** The same for `let maplocalleader`. */
  localLeader: string;
  maps: (MapEntry & { line: number; at: number })[];
  unmaps: { lhs: string; modes: MapMode[]; line: number; at: number }[];
  mapclears: { modes: MapMode[]; line: number; at: number }[];
  sets: { option: OptionName; value: string | boolean | number; line: number; reset?: true }[];
  errors: VimrcProblem[];
  noEffect: { line: number; option: NoEffectOption }[];
  /** Vim key names in a map line that no key here can send. */
  keys: { line: number; key: string }[];
};

const ESCAPES: Record<string, string> = { t: '<Tab>', e: '<Esc>', r: '<CR>', b: '<BS>' };

function leaderOf(line: string): [which: 'leader' | 'localLeader', leader: string, next: string | null] | null {
  const m = /^let\s+(?:g:)?map(local)?leader\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(?:\|(.*)|".*)?$/.exec(line);
  if (!m) return null;
  let bad = false;
  const value = m[3] ?? m[2]!.replace(/\\(<[^<>]+>|.)/g, (_, c: string) => {
    if (/^<space>$/i.test(c)) return ' ';
    if (/^[0-7xXuUnf]$/.test(c)) bad = true;
    return ESCAPES[c] ?? c;
  });
  return [m[1] ? 'localLeader' : 'leader', bad ? '' : value || '\\', m[4] ?? null];
}

/** As `splitBar`, for a command that a `"` begins a comment behind: that takes the bars after it too. */
function splitComment(rest: string): [head: string, next: string | null] {
  const [head, next] = splitBar(rest);
  const comment = head.search(/(?<!\\)"/);
  return comment < 0 ? [head, next] : [head.slice(0, comment), null];
}

type Heredoc = { marker: string; trim: boolean; indent: string };

const form = (w: string, full: string, min: number) => w.length >= min && full.startsWith(w);
const named = (w: string, names: Array<[full: string, min: number]>) => names.some(([full, min]) => form(w, full, min));

/** Only a script may leave its end marker out, or begin it with a small letter. */
function heredoc(src: string, indent = ''): Heredoc | null {
  const m = /^(?:(let|const?)\s.*=|(?:lua|py|python|python3|py3|pyx|pythonx|perl|ruby|rub|mzscheme|mz|tcl)\s*)<<\s*((?:(?:trim|eval)(?:\s+|$))*)([^\s"]\S*)?\s*(?:".*)?$/
    .exec(src);
  if (!m || (m[1] && !/^[^a-z]/.test(m[3] ?? ''))) return null;
  return { marker: m[3] ?? '.', trim: /trim/.test(m[2]!), indent };
}

const docEnds = (doc: Heredoc, raw: string) => raw === doc.marker || (doc.trim && raw === doc.indent + doc.marker);
const indentOf = (raw: string) => /^\s*/.exec(raw)![0];

function joinLines(raws: string[]): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  let doc: Heredoc | null = null;
  let sealed = false;
  raws.forEach((raw, i) => {
    const t = raw.trimStart();
    const prev = out[out.length - 1];
    if (!doc && !sealed && prev) {
      if (t.startsWith('\\')) return void (prev.text += t.slice(1));
      if (t.startsWith('"\\ ')) return;
      doc = heredoc(prev.text.trim().replace(/^:+\s*/, ''), indentOf(prev.text));
    }
    out.push({ line: i + 1, text: raw });
    sealed = !!doc;
    if (doc && docEnds(doc, raw)) doc = null;
  });
  return out;
}

const MODIFIERS: Array<[string, number]> = [
  ['silent', 3], ['unsilent', 3], ['keepjumps', 5], ['keepmarks', 3], ['keepalt', 5], ['keeppatterns', 5], ['lockmarks', 3],
  ['noautocmd', 3], ['noswapfile', 3], ['vertical', 4], ['horizontal', 3], ['leftabove', 5], ['aboveleft', 3],
  ['belowright', 3], ['rightbelow', 6], ['topleft', 2], ['botright', 2], ['tab', 3], ['hide', 3], ['browse', 3],
  ['confirm', 4], ['sandbox', 3], ['verbose', 4], ['legacy', 3],
];
const EXPRESSION: Array<[string, number]> = [
  ['if', 2], ['elseif', 5], ['while', 2], ['for', 3], ['let', 3], ['const', 4], ['var', 3], ['call', 3], ['eval', 2],
  ['echo', 2], ['echon', 5], ['echomsg', 5], ['echoerr', 5], ['execute', 3], ['return', 4], ['throw', 2],
];
const WHOLE_LINE: Array<[string, number]> = [
  ['autocmd', 2], ['command', 3], ['normal', 4], ['global', 1], ['vglobal', 1], ['windo', 5], ['bufdo', 5], ['argdo', 5],
  ['tabdo', 5], ['folddoopen', 5], ['folddoclosed', 7], ['debug', 3], ['help', 1], ['function', 2],
];

const WORD = /[\s:]*([a-z]+)(!?)(?!\w)/iy;
function wordAt(cmd: string, modifiers: boolean, from = 0): [word: string, end: number] {
  for (let at = from; ;) {
    WORD.lastIndex = at;
    const m = WORD.exec(cmd);
    if (!m) return ['', at];
    at = WORD.lastIndex;
    if (!modifiers || !named(m[1]!, MODIFIERS)) return [m[1]! + m[2]!, at];
  }
}
function splitWord(cmd: string, modifiers: boolean): [word: string, rest: string] {
  const [word, end] = wordAt(cmd, modifiers);
  return [word, cmd.slice(end)];
}

/** A command without the blanks and colons before it. */
const bareCommand = (cmd: string) => cmd.replace(/^[ \t:]+/, '');

/** The commands of a line, or the first `most` of them. */
function commandsOf(line: string, most = Infinity): string[] {
  const out: string[] = [];
  let start = 0;
  let quote = '';
  let cmd: { expr: boolean; whole: boolean; map: boolean } | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (!cmd) {
      const w = wordAt(line, true, start)[0].replace(/!$/, '');
      cmd = { expr: named(w, EXPRESSION), whole: named(w, WHOLE_LINE), map: !!mapCommandNamed(w) };
    }
    if (quote) {
      if (c === quote) quote = '';
      else if (c === '\\' && quote === '"') i++;
    } else if (!/\w/.test(c) && cmd.whole) {
      break;
    } else if (c === '\\' && (line[i + 1] === '|' || line[i + 1] === '"')) {
      i++;
    } else if (c === '"' && !cmd.expr && !cmd.map) {
      return [...out, line.slice(start, i)];
    } else if (cmd.expr && (c === '"' || c === "'")) {
      quote = c;
    } else if (c === '|' && !(cmd.expr && line[i + 1] === '|')) {
      if (out.push(line.slice(start, i)) === most) return out;
      start = i + 1;
      cmd = null;
    } else if (c === '|') {
      i++;
    }
  }
  return [...out, line.slice(start)];
}

function blockOf(cmd: string, modifiers = true): 'open' | 'close' | 'function' | 'def' | null {
  const [word, rest] = splitWord(cmd, modifiers);
  const w = word.replace(/!$/, '');
  if (['if', 'for', 'try'].includes(w) || form(w, 'while', 2)) return 'open';
  if (form(w, 'endif', 2) || form(w, 'endwhile', 4) || form(w, 'endfor', 5) || form(w, 'endtry', 4)) return 'close';
  if (form(w, 'function', 2)) return /^\s*[^\s/"]/.test(rest) ? 'function' : null;
  return w === 'def' ? 'def' : null;
}

type Block = { open: Array<'block' | 'function' | 'def'>; doc: Heredoc | null };
const NO_BLOCK: Block = { open: [], doc: null };
const opensScript = (src: string) => !!heredoc(src) || ['open', 'function', 'def'].includes(blockOf(commandsOf(src, 1)[0]!) ?? '');

function inBlock(b: Block, raw: string): Block | null {
  const open = [...b.open];
  let doc = b.doc;
  if (doc) {
    if (docEnds(doc, raw)) doc = null;
  } else {
    const src = raw.trim().replace(/^:+\s*/, '');
    doc = heredoc(src, indentOf(raw));
    const top = open[open.length - 1];
    if (doc) {
      // Read to end marker.
    } else if (top === 'function' || top === 'def') {
      const w = splitWord(src, false)[0].replace(/!$/, '');
      const step = blockOf(src, false);
      if (top === 'function' ? form(w, 'endfunction', 4) : form(w, 'enddef', 4)) open.pop();
      else if (step === 'function' || (step === 'def' && top === 'def')) open.push(step);
    } else {
      for (const cmd of commandsOf(src)) {
        const step = blockOf(cmd);
        if (step === 'open') open.push('block');
        else if (step === 'function' || step === 'def') open.push(step);
        else if (step === 'close' && open[open.length - 1] === 'block') open.pop();
      }
    }
  }
  return open.length || doc ? { open, doc } : null;
}

/** Vim's number for what is wrong with an argument of `:set`. */
const SET_ERROR = { unknown: 'E518: ', value: 'E474: ', number: 'E521: ', positive: 'E487: ', trailing: 'E488: ', character: 'E539: ', unsupported: '' };
const setErrorText = ({ error, character }: Extract<SetArg, { error: unknown }>, input: string) =>
  i18n.t(error === 'unsupported' ? 'vim:unsupported' : `vim:set.${error}`, { input, character });

let leadersNow: [leader: string, local: string] = ['\\', '\\'];

const blank = (): VimrcResult => ({ leader: '\\', localLeader: '\\', maps: [], unmaps: [], mapclears: [], sets: [], errors: [], noEffect: [], keys: [] });

/**
 * Parse a vimrc string into validated maps, unmaps, mapclears, sets,
 * errors, and known no-effect directives without mutating live editors.
 */
export function parseVimrc(text: string): VimrcResult {
  const r = blank();
  if (new TextEncoder().encode(text).length > VIMRC_MAX_BYTES) {
    r.errors.push({ line: 0, message: i18n.t('vim:vimrc.tooBig') });
    return r;
  }
  const now: Record<string, string | boolean | number> = { ...DEFAULT_VIM_OPTIONS };
  setLeader('\\');
  let block: Block | null = null;
  /** What the lines before leave mapped or turned off, on top of what the prompt did: applying goes the same way. */
  const there = new Map<string, { off: boolean; own: boolean }>();
  const note = (mode: MapMode, lhs: string, off: boolean, own: boolean) => [lhs, plainKeys(lhs)].forEach((keys) => there.set(`${mode} ${keys}`, { off, own }));
  mappingLedger().forEach((e) => e.source !== 'vimrc' && note(e.mode, e.lhs, !!e.shadow, false));
  let at = 0;
  try {
    joinLines(text.split(/\r\n|\r|\n/)).forEach(({ line, text: raw }) => {
      if (block) {
        block = inBlock(block, raw);
        return;
      }
      const fail = (key: string, input: string): null => {
        r.errors.push({ line, message: i18n.t(key, { input: input.trimEnd() }) });
        return null;
      };
      const unknown = (src: string): null => {
        fail('vim:vimrc.unknown', src);
        const cmds = commandsOf(src).map((c) => c.trim().replace(/^:+\s*/, ''));
        const idx = cmds.findIndex((c, i) => i > 0 && opensScript(c));
        if (idx < 0) return null;
        const body = cmds.slice(idx).join(' | ');
        fail('vim:unsupported', body);
        block = inBlock(NO_BLOCK, body);
        return null;
      };
      /** What is still to read, or null when it opens a block. */
      const then = (next: string | null, indent = ''): string | null => {
        const src = bareCommand(next ?? '');
        if (!opensScript(src)) return src;
        fail('vim:unsupported', src);
        block = inBlock(NO_BLOCK, indent + src);
        return null;
      };
      /** Reads the first command of `src`; what is left to read, or null. */
      const readOne = (src: string): string | null => {
        if (src.startsWith('"')) return null;
        // Only letters are the name: `nnoremap<F2> x`. No name before a bar is an error as well: it prints a line, and at its start Vim has none.
        const [, word = '', bang, rest = ''] = /^([a-z]*)(!?)[ \t]*(.*)$/is.exec(src)!;
        if (word === 'let') {
          const read = leaderOf(src);
          if (read === null) return unknown(src);
          const [which, leader, next] = read;
          if (!leader) return fail('vim:unsupported', src);
          r[which] = leader;
          setLeader(r.leader, r.localLeader);
          return then(next);
        }
        if (form(word, 'set', 2) || form(word, 'setlocal', 4) || form(word, 'setglobal', 4)) {
          const [head, next] = splitComment(rest);
          for (const arg of setArgs(head)) {
            const read = readSetArg(arg, (name) => now[name]!);
            if ('error' in read) {
              r.errors.push({ line, message: setErrorText(read, arg) });
              if (read.falls) {
                now[read.falls.option] = read.falls.value;
                r.sets.push({ ...read.falls, line });
              }
              // At a wrong value Vim leaves the line. An option unknown here may be one it has.
              if (read.error !== 'unknown' && read.error !== 'unsupported') return null;
            } else if ('noEffect' in read) r.noEffect.push({ line, option: read.noEffect });
            else if ('option' in read) {
              now[read.option] = read.value;
              r.sets.push({ option: read.option, value: read.value, line, ...(read.reset && { reset: true as const }) });
            }
          }
          return then(next);
        }
        const syntax = word.length >= 2 && 'syntax'.startsWith(word);
        if (!bang && (syntax || (word.length >= 5 && 'filetype'.startsWith(word)))) {
          const [head, next] = splitComment(rest);
          if (!(syntax ? /^(on|enable|off)$/ : /^((plugin|indent)\s+){0,2}(on|off)$/).test(head.trim())) {
            return unknown(src);
          }
          r.noEffect.push({ line, option: syntax ? 'syntax' : 'filetype' });
          return then(next);
        }
        const spec = mapCommandNamed(word);
        if (!spec) return unknown(src);
        const [head, next] = spec.kind === 'mapclear' ? splitComment(rest) : splitBar(rest);
        const step = readMapCommand(spec, !!bang, head);
        const shown = next === null ? src : src.slice(0, src.length - next.length - 1).trimEnd();
        if ('error' in step) return fail(`vim:${step.error}`, step.input ?? shown);
        // A left side no key sends is not added; its line says so.
        if (step.kind === 'map' && step.noKeys.length > 0) {
          step.noKeys.forEach((key) => r.keys.push({ line, key }));
          return then(next);
        }
        if (step.kind === 'mapclear') {
          r.mapclears.push({ modes: step.modes, line, at: at++ });
          there.forEach(({ own }, k) => own && step.modes.some((mode) => k.startsWith(`${mode} `)) && there.delete(k));
        } else if (step.kind === 'unmap') {
          const found = step.modes.filter((mode) => {
            const k = `${mode} ${step.lhs}`;
            const was = there.get(k);
            // A mapping of Tab is none of `<C-i>`, and holds the key.
            if (was ? was.off : there.has(`${mode} ${plainKeys(step.lhs)}`) || !isBuiltinKey(step.lhs, mode)) return false;
            if (was) there.delete(k);
            else note(mode, step.lhs, true, true);
            return true;
          });
          if (found.length === 0) return fail('vim:map.none', shown);
          r.unmaps.push({ lhs: step.lhs, modes: step.modes, line, at: at++ });
        } else {
          r.maps.push({ lhs: step.lhs, rhs: step.rhs, modes: step.modes, noremap: step.noremap, source: 'vimrc', line, at: at++ });
          step.modes.forEach((mode) => note(mode, step.lhs, false, true));
        }
        return then(next);
      };
      for (let src = then(raw, indentOf(raw)); src;) src = readOne(src);
    });
  } finally {
    setLeader(...leadersNow);
  }
  return r;
}

/** Apply a parsed vimrc globally across all live and future Vim editors. */
export function applyVimrc(r: VimrcResult): void {
  if (r.errors.some((e) => e.line === 0)) return;
  leadersNow = [r.leader, r.localLeader];
  setLeader(...leadersNow);
  const steps: Array<{ at: number; run: () => void }> = [
    ...r.maps.map((e) => ({ at: e.at, run: () => addMapping(e) })),
    ...r.unmaps.map((e) => ({ at: e.at, run: () => removeMapping(e.lhs, e.modes, 'vimrc') })),
    ...r.mapclears.map((e) => ({ at: e.at, run: () => clearMappings(e.modes, 'vimrc') })),
  ].sort((a, b) => a.at - b.at);
  changeTogether(() => {
    removeAllAdded('vimrc');
    steps.forEach((s) => s.run());
  });
  resetOptions();
  for (const s of r.sets) setOption(s.option, s.value, s.reset);
}

/** Validate a vimrc string for Settings > Hotkeys without applying changes. */
export function checkVimrc(text: string): Pick<VimrcResult, 'errors' | 'noEffect' | 'keys'> {
  const { errors, noEffect, keys } = parseVimrc(text);
  return { errors, noEffect, keys };
}

function showOption(name: OptionName): string {
  const value = getOptionValue(name);
  return typeof value === 'boolean' ? `${value ? '  ' : 'no'}${name}` : `  ${name}=${value}`;
}

/** Interactive `:set` Ex command hook wired into native VimEngine. */
export function executeExSet(_view: EditorView, rawArgs: string): SaidByApp {
  const shown: string[] = [];
  const args = setArgs(rawArgs);
  for (const arg of args.length > 0 ? args : ['']) {
    if (arg === 'all&') {
      resetOptions();
      continue;
    }
    if (arg === '' || arg === 'all') {
      const names = (Object.keys(DEFAULT_VIM_OPTIONS) as OptionName[]).sort();
      shown.push('--- Options ---', ...names.filter((name) => arg || getOptionValue(name) !== DEFAULT_VIM_OPTIONS[name]).map(showOption));
      continue;
    }
    const read = readSetArg(arg);
    if ('query' in read && read.query) shown.push(showOption(read.query));
    if ('error' in read) {
      if (read.falls) setOption(read.falls.option, read.falls.value);
      return { above: shown, message: SET_ERROR[read.error] + setErrorText(read, arg), isError: true };
    }
    if ('option' in read) setOption(read.option, read.value, read.reset);
    else if ('noEffect' in read) shown.push(i18n.t('vim:set.noEffect', { input: arg }));
  }
  return { message: shown.join('\n') };
}
