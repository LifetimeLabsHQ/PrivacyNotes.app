import { readExpression, type ExpressionScope } from './expression';
import { withRoom } from './exprFunctions';
import { DONE, setExMessage, type ExCall, type ExResult } from './exCall';
import { errorNote } from './lineNotes';
import { RegisterBank } from './registers';
import { NO_OFFSET } from './search';
import { vimStateEffect, vimStateField } from './state';

type SetOption = (c: ExCall) => ExResult;

/** `:let @a = …` and `:let &option = …`, with `.=`, `+=` and their like. There are no variables. */
export function assign(c: ExCall, setOption: SetOption): ExResult {
  const fail = (text: string) => setExMessage(c.view, text, true);
  const [all, name] = /^(@.|&(?:[gl]:)?[a-z]+)[ \t]*/su.exec(c.args) ?? [];
  if (c.args === '') return DONE;
  if (all === undefined || !name) return fail(`Only registers and options can be set: ${c.args}`);
  const [sign, op] = /^(\.\.|[-+*/%.])?=/.exec(c.args.slice(all.length)) ?? [];
  const isRegister = name.startsWith('@');
  const option = name.replace(/^&(?:[gl]:)?/, '');
  if (sign === undefined) return fail(`E15: Invalid expression: "${c.args}"`);
  const scope = c.registers.scope?.();
  if (!scope) return DONE;
  const text = c.args.slice(all.length + sign.length);
  let result: ExResult;
  let rest: string;
  try {
    const { value, end } = readExpression(text, scope);
    rest = text.slice(end);
    if (rest && !/^[|"]/.test(rest)) return fail(`E488: Trailing characters: ${rest}`);
    result = isRegister ? setRegister(c, name[1]!, value, op) : setValue(c, option, op, text.slice(0, end), scope, setOption);
  } catch (e) {
    return fail((e as Error).message);
  }
  if (!rest.startsWith('|')) return result;
  if (result.ok) return c.run.runLine(rest.slice(1), c.run, c.inGlobal);
  c.run.unfinished = true;
  return result;
}

function setValue(c: ExCall, name: string, op: string | undefined, source: string, scope: ExpressionScope, setOption: SetOption): ExResult {
  const before = scope.option(name);
  if (before === undefined) return setExMessage(c.view, `E355: Unknown option: ${name}`, true);
  const isText = typeof before === 'string';
  if (op !== undefined && op.startsWith('.') !== isText) return setExMessage(c.view, `E734: Wrong variable type for ${op}=`, true);
  // `:let &ts += 2` is `&ts + (2)`.
  const read = readExpression(op === undefined ? source : `&${name}${op}(${source})`, scope);
  if (read.isFloat && !isText) throw new Error('E805: Using a Float as a Number');
  const value = read.value.join('');
  const set = (args: string): ExResult => {
    const result = setOption({ ...c, args });
    const told = c.view.state.field(vimStateField).message;
    // `:let` says what is wrong without the option, which `:set` names behind it.
    const named = errorNote(`: ${args}`).text;
    return result.ok || !told?.text.endsWith(named) ? result : setExMessage(c.view, told.text.slice(0, -named.length), true);
  };
  if (isText) return set(`${name}=${value.replace(/[\\\s|"]/g, '\\$&')}`);
  if (!/^-?\d+$/.test(value)) return setExMessage(c.view, `E521: Number required: &${name} = '${value}'`, true);
  return set(typeof before === 'number' ? `${name}=${value}` : `${value === '0' ? 'no' : ''}${name}`);
}

function setRegister({ view, registers }: ExCall, name: string, value: readonly string[], op: string | undefined): ExResult {
  if (op !== undefined && !op.startsWith('.')) return setExMessage(view, `E734: Wrong variable type for ${op}=`, true);
  const joins = op !== undefined;
  const text = value.join('');
  if (joins) withRoom((registers.get(name)?.text.length ?? 0) + text.length);
  if (name === '=') registers.setLastExpression((joins ? registers.expressionSource : '') + text);
  else if (name === '/') {
    const pattern = (joins ? registers.get('/')?.text ?? '' : '') + text;
    registers.setLastSearch(pattern);
    const { search } = view.state.field(vimStateField);
    view.dispatch({ effects: vimStateEffect.of({ search: { ...search, pattern, direction: 1, offset: NO_OFFSET, byWord: false, own: undefined } }) });
  } else if (name !== '@' && !RegisterBank.isWritable(name)) return setExMessage(view, `E354: Invalid register name: '${name}'`, true);
  else registers.assign(name === '@' ? '"' : name, value, joins);
  return DONE;
}
