import type { Text } from '@codemirror/state';
import { PatternError, type CharSet, type ParsedPattern, type PatternNode } from './patternParse';
import { charClass, foldOf, isMark } from './unicode';

/** What a pattern can ask about besides the text. */
export interface PatternScene {
  doc: Text;
  /** Where the caret stood when the pattern was read: `\%.l` and the like mean that place. */
  caret: number;
  /** Whether it stands here now (`\%#`), where a running `:s` has taken it along. */
  isCaret?: (pos: number) => boolean;
  mark: (name: string) => number | null;
  /** Whether the selection, or the last one, has a character. */
  selected: (pos: number) => boolean;
  /** The line (`l`), the byte (`c`) or the display column (`v`) of a place, from 1. */
  count: (pos: number, unit: string, isCaret?: boolean) => number;
  /** It is one text and not the lines of a note: a line break is a character like the others. */
  flat?: boolean;
  /** How many steps one command may take before it gives up. */
  fuel: { left: number };
}

export interface PatternMatch {
  /** Where the pattern began to match, before `\zs`. */
  begin: number;
  from: number;
  to: number;
  /** What `\1` to `\9` hold, and `\0`. */
  group: (index: number) => string;
}

const CHAR = 0;
const MARKED = 1;
const SET = 2;
const LOOP = 3;
const SPLIT = 4;
const JUMP = 5;
const SAVE = 6;
const ROUND = 7;
const AGAIN = 8;
const LOOK = 9;
const ATOMIC = 10;
const PLACE = 11;
const GROUP_AGAIN = 12;
const DONE = 13;

/** One step of a pattern made ready to run. */
interface Step {
  op: number;
  code: number;
  marks: number[];
  set: CharSet | null;
  /** Where to go on, and where else; or the least and the most rounds. */
  x: number;
  y: number;
  greedy: boolean;
  /** Of a loop: the character behind it, when that is known. */
  follow: number;
  inner: Step[] | null;
  node: PatternNode | null;
  /** The slots of the loops around it, outer ones first, in which a round that matches nothing changes what a group holds. */
  rounds: number[];
  /** Its number among the states that `isNew` tells apart: one for each count of `rounds` that are still empty. */
  state: number;
}

/** How many parts a pattern may have, those of its repeats and of what it looks for beside a place counted too. */
const MOST_PARTS = 120_000;
const blank: Step = { op: DONE, code: 0, marks: [], set: null, x: 0, y: 0, greedy: true, follow: -1, inner: null, node: null, rounds: [], state: 0 };

/** Whether a part sets a group, `\zs` or `\ze`. */
const sets = (node: PatternNode): boolean =>
  node.kind === 'group' || node.kind === 'edge' || ('parts' in node ? node.parts.some(sets) : 'body' in node && sets(node.body));

/** What a match can begin with: null when it can be empty. */
type FirstChars = { ascii: Uint8Array; other: boolean };

export class PatternProgram {
  readonly steps: Step[];
  /** Slots 0 and 1 are `\zs` and `\ze`, then two for every group, then one for every loop. */
  slots: number;
  readonly first: FirstChars | null;
  readonly fromLineStart: boolean;
  readonly remembers: boolean;
  /** `rounds` of the steps being added. */
  private around: number[] = [];
  private added = 0;

  constructor(readonly parsed: ParsedPattern) {
    this.slots = 2 + 2 * (parsed.repeatsGroup ? 10 : parsed.groups + 1);
    this.steps = this.build(parsed.root);
    const first = { ascii: new Uint8Array(128), other: false };
    this.first = this.addFirst(parsed.root, first) ? null : first;
    const { root } = parsed;
    const start = root.kind === 'seq' ? root.parts[0] : root;
    this.fromLineStart = start?.kind === 'place' && start.lineStart === true;
    this.remembers = !parsed.repeatsGroup;
  }

  private build(node: PatternNode): Step[] {
    const steps: Step[] = [];
    this.add(steps, node);
    steps.push({ ...blank });
    let state = 0;
    steps.forEach((step, i) => {
      step.state = state;
      state += step.rounds.length + 1;
      const next = steps[i + 1];
      if (step.op === LOOP && next?.op === CHAR && !this.parsed.ignoreCase && next.code < 0x10000) step.follow = next.code;
    });
    return steps;
  }

  private add(steps: Step[], node: PatternNode): void {
    if (++this.added > MOST_PARTS) throw new PatternError('E363: Pattern uses more memory than \'maxmempattern\'');
    const push = (step: Partial<Step>) => steps.push({ ...blank, rounds: this.around, ...step });
    const { ignoreCase } = this.parsed;
    switch (node.kind) {
      case 'char':
        push({ op: CHAR, code: ignoreCase ? foldOf(node.code) : node.code });
        break;
      case 'marked':
        // The letter under a mark counts as it is, also where case does not.
        push({ op: MARKED, code: node.code ?? -1, marks: this.parsed.ignoreMarks && node.code !== null ? [] : node.marks });
        break;
      case 'set':
        push({ op: SET, set: node.set });
        break;
      case 'seq':
        for (const part of node.parts) this.add(steps, part);
        break;
      case 'either': {
        const ends: number[] = [];
        if (!node.parts.length) push({ op: PLACE, node: { kind: 'place', holds: () => false } });
        node.parts.forEach((part, i) => {
          const last = i === node.parts.length - 1;
          const at = steps.length;
          if (!last) push({ op: SPLIT, x: at + 1 });
          this.add(steps, part);
          if (last) return;
          ends.push(steps.length);
          push({ op: JUMP });
          steps[at]!.y = steps.length;
        });
        for (const end of ends) steps[end]!.x = steps.length;
        break;
      }
      case 'group':
        push({ op: SAVE, x: 2 + 2 * node.index });
        this.add(steps, node.body);
        push({ op: SAVE, x: 3 + 2 * node.index });
        break;
      case 'edge':
        push({ op: SAVE, x: node.end ? 1 : 0 });
        break;
      case 'some': {
        const skips = node.parts.map((part) => {
          const at = steps.length;
          push({ op: SPLIT, x: at + 1 });
          this.add(steps, part);
          return at;
        });
        for (const at of skips) steps[at]!.y = steps.length;
        break;
      }
      case 'repeat':
        this.addRepeat(steps, node.body, node.min, node.max, node.greedy);
        break;
      case 'look':
      case 'atomic':
        push({ op: node.kind === 'look' ? LOOK : ATOMIC, x: mostLetters(node.body), node, inner: this.build(node.body) });
        break;
      case 'again':
        push({ op: GROUP_AGAIN, x: 2 + 2 * node.index });
        break;
      case 'place':
        push({ op: PLACE, node });
        break;
    }
  }

  private addRepeat(steps: Step[], body: PatternNode, min: number, max: number, greedy: boolean): void {
    if (body.kind === 'char' || body.kind === 'set') {
      // One without an end stands alone, so that it is the same wherever it is entered.
      for (const [x, y] of min && max === Infinity ? [[min, min], [0, max]] : [[min, max]]) {
        this.add(steps, body);
        const one = steps[steps.length - 1]!;
        Object.assign(one, { op: LOOP, code: body.kind === 'char' ? one.code : -1, x, y, greedy });
      }
      return;
    }
    for (let i = 0; i < min; i++) this.add(steps, body);
    if (max !== Infinity) {
      const skips: number[] = [];
      for (let i = min; i < max; i++) {
        skips.push(steps.length);
        steps.push({ ...blank, rounds: this.around, op: SPLIT, greedy });
        this.add(steps, body);
      }
      for (const at of skips) Object.assign(steps[at]!, { x: at + 1, y: steps.length });
      return;
    }
    const slot = this.slots++;
    const top = steps.length;
    const { around } = this;
    steps.push({ ...blank, rounds: around, op: SPLIT, x: top + 1, greedy }, { ...blank, rounds: around, op: ROUND, x: slot });
    if (sets(body) && this.addFirst(body, null)) this.around = [...around, slot];
    this.add(steps, body);
    // A round that matched nothing is the last.
    steps.push({ ...blank, rounds: this.around, op: AGAIN, code: slot, x: top, y: steps.length + 1 });
    this.around = around;
    steps[top]!.y = steps.length;
  }

  /** Adds what a node can begin with, if that is asked for, and tells whether it can match nothing. */
  private addFirst(node: PatternNode, to: FirstChars | null): boolean {
    const add = (code: number) => {
      if (code < 128) to!.ascii[code] = 1;
      else to!.other = true;
    };
    const any = () => {
      if (!to) return;
      to.ascii.fill(1);
      to.other = true;
    };
    switch (node.kind) {
      case 'char':
      case 'marked':
        if (!to || node.code === null) any();
        else if (this.parsed.ignoreCase) {
          to.other = true;
          for (let code = 0; code < 128; code++) if (foldOf(code) === foldOf(node.code)) add(code);
        } else add(node.code);
        return false;
      case 'set':
        if (!to) return false;
        node.set.ascii.forEach((has, code) => has && add(code));
        to.other = true;
        return false;
      case 'seq':
        return node.parts.every((part) => this.addFirst(part, to));
      case 'either':
        return node.parts.map((part) => this.addFirst(part, to)).some(Boolean);
      case 'some':
        for (const part of node.parts) this.addFirst(part, to);
        return true;
      case 'group':
      case 'atomic':
        return this.addFirst(node.body, to);
      case 'repeat':
        return node.max === 0 || this.addFirst(node.body, to) || node.min === 0;
      default:
        return true;
    }
  }
}

/** How many characters a node can take at most: so far back what it looks for before a place can begin. */
function mostLetters(node: PatternNode): number {
  switch (node.kind) {
    case 'char':
    case 'marked':
    case 'set':
      return 1;
    case 'seq':
    case 'some':
      return node.parts.reduce((sum, part) => sum + mostLetters(part), 0);
    case 'either':
      return node.parts.reduce((most, part) => Math.max(most, mostLetters(part)), 0);
    case 'group':
    case 'atomic':
      return mostLetters(node.body);
    case 'repeat':
      return (node.max && mostLetters(node.body) * node.max) || 0;
    case 'again':
      return Infinity;
    default:
      return 0;
  }
}

/** Looks for one pattern in one text, which begins at `base` of the note. */
export class PatternScan {
  private slots: number[] = [];
  /** Where nothing was found, for the next time. */
  private seen: SeenStates | null = null;
  /** The line asked about last: a look behind asks at every place in it. */
  private line = { from: 0, to: -1 };
  /** Where a loop found too few of its characters: `rounds` of them from `from` on, and none at `to`. */
  private readonly tooFew = new Map<Step, { from: number; to: number; rounds: number }>();
  /** It has come to the end of the text, and might match more with more of it. */
  sawEnd = false;

  constructor(
    private readonly program: PatternProgram,
    readonly text: string,
    readonly base: number,
    readonly scene: PatternScene,
  ) {}

  startsLine(pos: number): boolean {
    return pos === 0 || (!this.scene.flat && this.text.charCodeAt(pos - 1) === 10);
  }

  /** The start of the line of `pos`. */
  private lineStart(pos: number): number {
    if (this.scene.flat || pos === 0) return 0;
    if (pos < this.line.from || pos > this.line.to) {
      const end = this.text.indexOf('\n', pos);
      this.line = { from: this.text.lastIndexOf('\n', pos - 1) + 1, to: end < 0 ? this.text.length : end };
    }
    return this.line.from;
  }

  /** The start of the character before `pos`, marks and all, but not before `least`. */
  private stepBack(pos: number, least: number, marks: boolean): number {
    const { text } = this;
    const end = pos;
    do {
      pos--;
      const low = text.charCodeAt(pos);
      if (low >= 0xdc00 && low < 0xe000 && pos > least && (text.charCodeAt(pos - 1) & 0xfc00) === 0xd800) pos--;
    } while (marks && pos > least && isMark(text.codePointAt(pos)!) && text[pos - 1] !== '\n');
    this.scene.fuel.left -= (end - pos) >> 3;
    return pos;
  }

  endsLine(pos: number): boolean {
    if (pos >= this.text.length) this.sawEnd = true;
    return pos >= this.text.length || (!this.scene.flat && this.text.charCodeAt(pos) === 10);
  }

  private classAt(pos: number): number {
    return this.endsLine(pos) ? 0 : charClass(this.text.codePointAt(pos)!);
  }

  private classBefore(pos: number): number {
    return this.startsLine(pos) ? 0 : charClass(this.text.codePointAt(this.stepBack(pos, 0, true))!);
  }

  wordStarts(pos: number): boolean {
    const here = this.classAt(pos);
    return here > 1 && here !== this.classBefore(pos);
  }

  wordEnds(pos: number): boolean {
    const before = this.classBefore(pos);
    return before > 1 && before !== this.classAt(pos);
  }

  /** The first match that begins from `pos` to `last`. */
  find(pos: number, last: number): PatternMatch | null {
    const { program, text, scene: { flat = false } } = this;
    const { first, steps } = program;
    const seen: SeenStates = this.seen ?? { from: 0, span: text.length, bits: null, work: 0 };
    this.seen = null;
    this.slots = Array.from<number>({ length: program.slots }).fill(-1);
    for (let at = pos; at <= last; at++) {
      if (program.fromLineStart && !this.startsLine(at)) {
        const end = flat ? -1 : text.indexOf('\n', at);
        if (end < 0 || end + 1 > last) break;
        at = end + 1;
      }
      const unit = text.charCodeAt(at);
      if (first && !(flat && unit === 10) && !(unit < 128 ? first.ascii[unit] === 1 : first.other && at < text.length)) continue;
      if (unit >= 0x300 && at > pos && ((unit & 0xfc00) === 0xdc00 || (isMark(text.codePointAt(at)!) && !this.startsLine(at)))) continue;
      const end = this.run(steps, at, -1, seen);
      if (end >= 0) return this.matchOf(at, end);
    }
    if (!program.parsed.asksPlace) this.seen = seen;
    return null;
  }

  private matchOf(at: number, end: number): PatternMatch {
    const { text, base, slots } = this;
    const from = slots[0]! >= 0 ? slots[0]! : at;
    const to = Math.max(from, slots[1]! >= 0 ? slots[1]! : end);
    const group = (n: number) => {
      if (n === 0) return text.slice(from, to);
      // Behind the groups stand the loops.
      if (n > this.program.parsed.groups) return '';
      const [start = -1, stop = -1] = [slots[2 + 2 * n], slots[3 + 2 * n]];
      // Vim has nothing of a group that began on a line before the match.
      return stop < 0 || (start < at && start < this.lineStart(at)) ? '' : text.slice(start, stop);
    };
    return { begin: base + at, from: base + from, to: base + to, group };
  }

  private behindMarks(pos: number): number {
    const { text } = this;
    const from = pos;
    while (text.charCodeAt(pos) >= 0x300 && isMark(text.codePointAt(pos)!)) pos += text.codePointAt(pos)! > 0xffff ? 2 : 1;
    this.scene.fuel.left -= (pos - from) >> 3;
    return pos;
  }

  /** Behind the one character a step or a loop takes at `pos`, or -1. */
  private take(step: Step, pos: number): number {
    const { text } = this;
    if (pos >= text.length) this.sawEnd = true;
    if (pos >= text.length) return -1;
    const unit = text.charCodeAt(pos);
    const code = unit >= 0xd800 && unit < 0xdc00 ? text.codePointAt(pos)! : unit;
    const next = code > 0xffff ? pos + 2 : pos + 1;
    if (step.set) {
      if (!(code < 128 ? step.set.ascii[code] === 1 : step.set.other(code)) && !(code === 10 && this.scene.flat && step.set.other(code))) return -1;
      return code === 10 ? next : this.behindMarks(next);
    }
    if (code !== step.code && !(this.program.parsed.ignoreCase && foldOf(code) === step.code)) return -1;
    return this.program.parsed.ignoreMarks ? this.behindMarks(next) : next;
  }

  private takeMarked(step: Step, pos: number): number {
    const { text } = this;
    if (this.endsLine(pos)) return -1;
    const code = text.codePointAt(pos)!;
    // Marks without a letter ask for a whole character that has them, not for the rest of one.
    if (step.code < 0 && isMark(code) && !this.startsLine(pos)) return -1;
    const from = pos + (code > 0xffff ? 2 : 1);
    if (step.code >= 0 && code !== step.code) return -1;
    const end = this.behindMarks(from);
    this.scene.fuel.left -= end - from;
    const marks = Array.from(text.slice(isMark(code) ? pos : from, end), (mark) => mark.codePointAt(0)!);
    return step.marks.every((mark) => marks.includes(mark)) ? end : -1;
  }

  /** Behind the least rounds of a loop, or -1. Where one place has too few, all up to where they end have. */
  private takeLeast(step: Step, pos: number, limit: number): number {
    const few = step.x > 1 ? this.tooFew.get(step) : undefined;
    let next = pos;
    let rounds = 0;
    for (; next >= 0 && rounds < step.x; rounds++) {
      if (few && next >= few.from && next <= few.to && rounds + few.rounds < step.x) {
        if (next === few.from) Object.assign(few, { from: pos, rounds: rounds + few.rounds });
        next = -1;
        break;
      }
      const to = this.take(step, next);
      if (to < 0 && step.x > 1) this.tooFew.set(step, { from: pos, to: next, rounds });
      next = to > limit ? -1 : to;
    }
    this.scene.fuel.left -= rounds >> 1;
    return next;
  }

  /** Runs the steps from `pos`: where they end, or -1. A match may have to end at `endAt`. */
  private run(steps: Step[], pos: number, endAt: number, seen: SeenStates): number {
    const { text, slots } = this;
    const { ignoreMarks } = this.program.parsed;
    /** A part that has to end at a place takes nothing behind it. */
    const limit = endAt >= 0 ? endAt : text.length;
    // Where else to go: a step, a place, and for a loop how far back or how often still.
    const stack: number[] = [];
    let at = 0;
    for (;;) {
      if (--this.scene.fuel.left < 0) throw new PatternError('E363: Pattern takes too long');
      const step = steps[at]!;
      let next = pos;
      switch (step.op) {
        case CHAR:
        case SET:
          next = this.take(step, pos);
          at++;
          break;
        case MARKED:
          next = this.takeMarked(step, pos);
          at++;
          break;
        case LOOP: {
          next = this.takeLeast(step, pos, limit);
          if (next < 0) {
            at++;
            break;
          }
          let rounds = step.x;
          const endless = step.y === Infinity;
          if (step.greedy) {
            const least = next;
            for (; rounds < step.y; rounds++) {
              const to = this.take(step, next);
              // From there on an earlier round of this loop has tried everything.
              if (to < 0 || to > limit || (endless && !this.isNew(seen, steps, at, to))) break;
              next = to;
            }
            if (next > least) stack.push(at, next, least);
          } else if (rounds < step.y) stack.push(at, next, step.y - rounds);
          this.scene.fuel.left -= (rounds - step.x) >> 1;
          at++;
          break;
        }
        case SPLIT:
          stack.push(step.greedy ? step.y : step.x, pos, -1);
          at = step.greedy ? step.x : step.y;
          break;
        case JUMP:
          at = step.x;
          break;
        case SAVE:
        case ROUND:
          stack.push(-1 - step.x, slots[step.x]!, 0);
          slots[step.x] = pos;
          at++;
          break;
        case AGAIN:
          at = slots[step.code] === pos ? step.y : step.x;
          if (at === step.x && !this.isNew(seen, steps, at, pos)) next = -1;
          break;
        case PLACE:
          if (step.node!.kind === 'place' && !step.node!.holds(this, pos)) next = -1;
          at++;
          break;
        case GROUP_AGAIN:
          next = this.repeatOf(slots[step.x]!, slots[step.x + 1]!, pos);
          at++;
          break;
        case LOOK:
        case ATOMIC:
          next = this.inner(step, pos, stack);
          at++;
          break;
        default:
          // A match cannot end between a letter and its mark.
          if (endAt >= 0 ? pos === endAt : endAt === -2 || ignoreMarks || !(text.charCodeAt(pos) >= 0x300) || !isMark(text.codePointAt(pos)!) || this.startsLine(pos)) return pos;
          next = -1;
      }
      if (next >= 0 && next <= limit) {
        pos = next;
        continue;
      }
      // Back to the last choice.
      for (;;) {
        if (!stack.length) return -1;
        if (--this.scene.fuel.left < 0) throw new PatternError('E363: Pattern takes too long');
        const left = stack.pop()!;
        const place = stack.pop()!;
        at = stack.pop()!;
        if (at < 0) {
          slots[-1 - at] = place;
          continue;
        }
        pos = place;
        if (left >= 0) {
          const loop = steps[at]!;
          if (loop.greedy) {
            do pos = this.stepBack(pos, left, loop.set !== null || ignoreMarks);
            while (pos > left && loop.follow >= 0 && text.charCodeAt(pos) !== loop.follow);
            this.scene.fuel.left -= (place - pos) >> 3;
            if (pos > left) stack.push(at, pos, left);
          } else {
            pos = this.take(loop, pos);
            if (pos < 0 || pos > limit || (left === Infinity && !this.isNew(seen, steps, at, pos))) continue;
            if (left > 1) stack.push(at, pos, left - 1);
          }
          at++;
        }
        if (this.isNew(seen, steps, at, pos)) break;
      }
    }
  }

  /**
   * After much work it writes down where it has been: from the same step and place it would only fail
   * again. So no pattern can take forever, unless what `\1` holds makes a difference. In a loop it also
   * counts whether its round has matched anything yet: an empty one is the last, and empties its groups.
   */
  private isNew(seen: SeenStates, steps: Step[], at: number, pos: number): boolean {
    if (!this.program.remembers) return true;
    const size = (steps[steps.length - 1]!.state + 1) * (seen.span + 1);
    if (++seen.work < 500 + (size >> 7) || size > 2 ** 28) return true;
    if (!seen.bits) this.scene.fuel.left -= size >> 9;
    seen.bits ??= new Uint32Array((size >> 5) + 1);
    const { rounds, state } = steps[at]!;
    let empty = 0;
    // An inner round never began before the one around it.
    while (empty < rounds.length && this.slots[rounds[rounds.length - 1 - empty]!] === pos) empty++;
    const key = (state + empty) * (seen.span + 1) + pos - seen.from;
    if ((seen.bits[key >> 5]! >>> (key & 31)) & 1) return false;
    seen.bits[key >> 5]! |= 1 << (key & 31);
    return true;
  }

  private repeatOf(from: number, to: number, pos: number): number {
    if (from < 0 || to < 0) return pos;
    const { text } = this;
    const wanted = text.slice(from, to);
    this.scene.fuel.left -= wanted.length >> (this.program.parsed.ignoreCase ? 1 : 6);
    if (text.startsWith(wanted, pos)) return pos + wanted.length;
    if (pos + wanted.length > text.length) this.sawEnd = true;
    if (!this.program.parsed.ignoreCase) return -1;
    for (const ch of wanted) {
      const code = pos < text.length ? text.codePointAt(pos)! : -1;
      if (code < 0 || foldOf(code) !== foldOf(ch.codePointAt(0)!)) return -1;
      pos += code > 0xffff ? 2 : 1;
    }
    return pos;
  }

  /** A part that is matched on its own: where to go on, or -1. What its groups hold stays. */
  private inner(step: Step, pos: number, stack: number[]): number {
    const node = step.node!;
    const before = this.slots.slice();
    this.scene.fuel.left -= before.length >> 3;
    const isLook = node.kind === 'look';
    const end = isLook && node.behind ? this.behind(step, pos, node.reach) : this.run(step.inner!, pos, -2, { from: pos, span: this.text.length - pos, bits: null, work: 0 });
    const matched = end >= 0;
    if (matched !== (isLook ? node.wanted : true)) {
      this.restore(before);
      return -1;
    }
    // `\zs` and `\ze` count for nothing in there.
    [this.slots[0], this.slots[1]] = [before[0]!, before[1]!];
    if (matched) before.forEach((old, slot) => old !== this.slots[slot] && stack.push(-1 - slot, old, 0));
    return isLook ? pos : end;
  }

  /** The start of the character `reach` bytes before `pos`, if the line goes back that far. */
  private bytesBack(pos: number, line: number, reach: number): number | null {
    const { text } = this;
    while (pos > line && reach > 0) {
      const from = this.stepBack(pos, line, true);
      for (let at = from; at < pos; at++) reach -= text.charCodeAt(at) < 0x80 ? 1 : text.charCodeAt(at) < 0x800 ? 2 : (text.charCodeAt(at) & 0xf800) === 0xd800 ? 2 : 3;
      pos = from;
    }
    return reach > 0 ? null : pos;
  }

  private restore(slots: number[]): void {
    slots.forEach((value, slot) => (this.slots[slot] = value));
  }

  /** Whether a part ends at `pos` that begins on the same line or the one above, the first of them. */
  private behind(step: Step, pos: number, reach: number): number {
    const { text } = this;
    let from = pos;
    /** Where the line of `pos` starts, once it is left. */
    let line = -1;
    // A character has a byte or more.
    const isNear = () => (line < 0 ? pos : line - 1) - from < reach;
    for (let left = step.x; left > 0 && from > 0 && isNear(); left--) {
      const back = this.stepBack(from, 0, true);
      if (text.charCodeAt(back) === 10 && !this.scene.flat) {
        if (line >= 0) break;
        line = back + 1;
      }
      from = back;
    }
    if (reach !== Infinity) from = this.bytesBack(pos, Math.max(line, from), reach) ?? (line < 0 ? from : this.bytesBack(line - 1, from, reach) ?? from);
    const seen: SeenStates = { from, span: pos - from, bits: null, work: 0 };
    for (let at = from; at <= pos; at++) {
      const unit = text.charCodeAt(at);
      if ((unit & 0xfc00) === 0xdc00 || (unit >= 0x300 && at < pos && isMark(text.codePointAt(at)!) && !this.startsLine(at))) continue;
      const end = this.run(step.inner!, at, pos, seen);
      if (end >= 0) return end;
    }
    return -1;
  }
}

interface SeenStates {
  /** The part of the text: where it begins, and how long it is. */
  from: number;
  span: number;
  bits: Uint32Array | null;
  work: number;
}
