import { Transaction, type EditorState, type TransactionSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { VimHostCallbacks } from './types';

/** Each step held back keeps a whole state alive, so a long run is drawn now and then. */
const MOST_HELD = 2000;

/**
 * The editor as the engine's own code has it. While a command runs, its steps
 * change the state alone and are drawn together when it ends: a macro has
 * hundreds, and each one drawn would lay the page out again. Whoever asks the
 * view for more than its state (a place on screen, say) gets it drawn first.
 */
export class BatchedView {
  readonly view: EditorView;
  private held: Transaction[] = [];
  private depth = 0;

  constructor(readonly real: EditorView) {
    this.view = new Proxy(real, {
      get: (_, name) => {
        if (name === 'state') return this.state;
        if (name === 'dispatch') return this.dispatch;
        // How wide the text may be is the same before and after.
        if (name !== 'contentDOM' && name !== 'defaultCharacterWidth') this.draw();
        const value: unknown = Reflect.get(real, name, real);
        return typeof value === 'function' ? value.bind(real) : value;
      },
    });
  }

  private get state(): EditorState {
    return this.held.at(-1)?.state ?? this.real.state;
  }

  private readonly dispatch = (...specs: (Transaction | TransactionSpec)[]): void => {
    const [first] = specs;
    const tr = first instanceof Transaction ? first : this.state.update(...specs);
    if (this.depth === 0) return this.real.dispatch(tr);
    // Worked out now: a step that fails must not stay, for the editor would be left with half a state.
    void tr.state;
    this.held.push(tr);
    if (this.held.length >= MOST_HELD) this.draw();
  };

  /** Runs a command, or part of one. */
  run<T>(command: () => T): T {
    this.depth++;
    try {
      return command();
    } finally {
      if (--this.depth === 0) this.draw();
    }
  }

  draw(): void {
    const { held } = this;
    if (held.length === 0) return;
    this.held = [];
    this.real.dispatch(held);
  }

  /** The app's side gets the editor itself, with everything drawn. */
  forApp<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    const own = (arg: unknown): unknown => {
      if (arg === this.view) return this.real;
      return typeof arg === 'object' && arg !== null && 'view' in arg && arg.view === this.view ? { ...arg, view: this.real } : arg;
    };
    return (...args) => {
      this.draw();
      return fn(...(args.map(own) as A));
    };
  }

  callbacks(given: VimHostCallbacks | undefined): VimHostCallbacks | undefined {
    if (!given) return undefined;
    const wrapped = <T extends object>(from: T): T =>
      Object.fromEntries(Object.entries(from).map(([name, fn]) => [name, typeof fn === 'function' ? this.forApp(fn as (...args: unknown[]) => unknown) : fn])) as T;
    // These look at no page, and a `:g` or a macro calls them for every line.
    const { onNormalRunning, headingLines, onFormatRange } = given;
    return { ...wrapped(given), onNormalRunning, headingLines, onFormatRange, viewport: given.viewport && wrapped(given.viewport) };
  }
}
