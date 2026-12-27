import type { VimOptions } from './types';

/**
 * The options before any vimrc. `tabstop` 4 matches the textarea's tab display;
 * `shiftwidth` 4 with `expandtab` the rich editor's indentation. 'hlsearch' is on
 * as the find bar marks its matches; 'incsearch' and 'nrformats' are those of
 * Vim's own defaults.vim. The others are a bare Vim's.
 */
export const DEFAULT_VIM_OPTIONS: VimOptions = {
  tabstop: 4,
  shiftwidth: 4,
  expandtab: true,
  autoindent: false,
  ignorecase: false,
  smartcase: false,
  incsearch: true,
  hlsearch: true,
  wrapscan: true,
  scrolloff: 0,
  timeoutlen: 1000,
  textwidth: 0,
  joinspaces: true,
  number: false,
  relativenumber: false,
  backspace: 'indent,eol,start',
  nrformats: 'bin,hex',
  magic: true,
  tildeop: false,
  shiftround: false,
  gdefault: false,
  startofline: true,
  whichwrap: 'b,s',
  softtabstop: 0,
};

type OptionKey = keyof VimOptions;

const OPTION_ALIASES: Record<string, OptionKey> = {
  tabstop: 'tabstop',
  ts: 'tabstop',
  shiftwidth: 'shiftwidth',
  sw: 'shiftwidth',
  expandtab: 'expandtab',
  et: 'expandtab',
  autoindent: 'autoindent',
  ai: 'autoindent',
  ignorecase: 'ignorecase',
  ic: 'ignorecase',
  smartcase: 'smartcase',
  scs: 'smartcase',
  incsearch: 'incsearch',
  is: 'incsearch',
  hlsearch: 'hlsearch',
  hls: 'hlsearch',
  wrapscan: 'wrapscan',
  ws: 'wrapscan',
  scrolloff: 'scrolloff',
  so: 'scrolloff',
  timeoutlen: 'timeoutlen',
  tm: 'timeoutlen',
  textwidth: 'textwidth',
  tw: 'textwidth',
  joinspaces: 'joinspaces',
  js: 'joinspaces',
  number: 'number',
  nu: 'number',
  relativenumber: 'relativenumber',
  rnu: 'relativenumber',
  backspace: 'backspace',
  bs: 'backspace',
  nrformats: 'nrformats',
  nf: 'nrformats',
  magic: 'magic',
  tildeop: 'tildeop',
  top: 'tildeop',
  shiftround: 'shiftround',
  sr: 'shiftround',
  gdefault: 'gdefault',
  gd: 'gdefault',
  startofline: 'startofline',
  sol: 'startofline',
  whichwrap: 'whichwrap',
  ww: 'whichwrap',
  softtabstop: 'softtabstop',
  sts: 'softtabstop',
};

/** Whether `:set` sets an option that changes where things stand on the screen, after which vim takes the wanted column anew. */
export function movesText(args: string): boolean {
  return /(?:^|\s)(?:(?:no|inv)?(?:nu|number|rnu|relativenumber)(?:\s*[!&]|(?!\S|\s+[?<]))|(?:ts|tabstop|so|scrolloff)\s*(?:[-+^]?=|[:&]))/.test(args);
}

/** What an option has now, by any of its names. */
export function optionValue(options: VimOptions, name: string): VimOptions[OptionKey] | undefined {
  const key = OPTION_ALIASES[name];
  return key && options[key];
}

/** A list of flags with one more, which stands once: where it came last. */
export function withFlags(list: string, more: string): string {
  const all = [list, more].filter(Boolean).join(',').split('');
  for (let i = 0; i < all.length;) {
    if (all[i] !== ',' && all[i + 1] === ',' && all.includes(all[i]!, i + 2)) all.splice(i, 2);
    else i++;
  }
  return all.join('');
}

/** 'whichwrap' also takes a number, one bit for each pair of keys. */
export function whichwrapOf(value: string): string {
  const [digits] = /^\d+/.exec(value) ?? [];
  return digits === undefined ? value : ['b', 's', 'h,l', '<,>', '[,]'].filter((_, bit) => (Number(digits) >> bit) & 1).join(',');
}

/** Whether 'backspace' lets the keys that delete back go over `cap`; `nostop` is over the start, without a stop there. */
export function hasBackspaceMode(opts: VimOptions, cap: 'indent' | 'eol' | 'start' | 'nostop'): boolean {
  const bs = opts.backspace.trim();
  if (bs === '3') return true;
  if (bs === '2') return cap !== 'nostop';
  if (bs === '1') return cap !== 'start';
  if (bs === '0' || bs === '') return false;
  const caps = bs.split(',').map((s) => s.trim());
  return caps.includes(cap) || (cap === 'start' && caps.includes('nostop'));
}

const WRAP_FLAGS: Record<string, string> = { '<BS>': 'b', ' ': 's', '<Left>': '<', '<Right>': '>' };

/** Whether a key goes on in the next or the previous line ('whichwrap'); `[` and `]` are the arrows while typing. */
export function crossesLines(opts: VimOptions, key: string): boolean {
  return opts.whichwrap.includes(WRAP_FLAGS[key] ?? key);
}

/** The cells `<Tab>` and `<BS>` count by with 'softtabstop', 0 when it is off. */
export function softTab({ softtabstop, shiftwidth, tabstop }: VimOptions): number {
  return softtabstop < 0 ? shiftwidth || tabstop : softtabstop;
}

export function hasNrFormat(opts: VimOptions, fmt: string): boolean {
  return opts.nrformats.split(',').map((s) => s.trim()).includes(fmt);
}
