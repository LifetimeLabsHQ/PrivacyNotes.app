import type { EditorView } from '@codemirror/view';
import { Pause } from './pause';

/**
 * Keys a mapping ends with that wait, since they could begin another one. What they do belongs to the undo step
 * of the mapping: vim ends a step only when it reads a typed key.
 */
export class HeldKeys {
  private step: Pause | null = null;
  private keys = 0;

  /** At the end of a mapping, while its step is open: the last `keys` of it wait. */
  hold(view: EditorView, keys: number): void {
    if (keys === 0) return;
    this.step = new Pause(view);
    this.keys = keys;
  }

  /** How many of so many keys behind the first `count` were typed. */
  typed(count: number, rest: number): number { return Math.min(rest, rest + count - this.keys); }

  drop(): void {
    this.step = null;
    this.keys = 0;
  }

  /** Does what the first `count` of the keys that wait stand for. With a typed one among them it is a step of its own. */
  run<T>(count: number, work: () => T): T {
    const { step, keys } = this;
    this.drop();
    if (!step || count > keys) return work();
    let result: T;
    step.end(() => { result = work(); }, false);
    // What a mapping among them left waiting comes before the others.
    if (keys + this.keys > count) [this.step, this.keys] = [this.step ?? step, keys + this.keys - count];
    return result!;
  }
}
