import { escapeHtml as esc } from '../../src/escapeHtml.ts';
import { bindSwitcher, frame, icon, switcher, swapPath, type Controls, type Translate } from '../widgetParts.ts';

export const symbol = icon('M7 6l-5 6 5 6M17 6l5 6-5 6M14 3l-4 18');

const samples = [
  ['route.ts', `// km
const route = ["Bern", "Spiez", "Frutigen", "Kandersteg", "Lötschberg", "Brig"];
const distance: number = 121;`],
  ['route.py', `# km
def trip():
    stops = ["Bern", "Spiez", "Frutigen", "Kandersteg", "Lötschberg", "Brig"]
    return stops, 121`],
  ['route.json', `{
  "stops": ["Bern", "Spiez", "Frutigen", "Kandersteg", "Lötschberg", "Brig"],
  "km": 121
}`],
] as const;
const formulas = [String.raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`, String.raw`e^{i\pi} + 1 = 0`, 'a^2 + b^2 = c^2'];

export function render(t: Translate, _locale: string) {
  const title = esc(t('editor:codeBlock.titlePlaceholder'));
  return frame(t, {
    symbol, title: t('alpineFeatures.name.code-and-math'), subtitle: 'TypeScript',
    hint: t('common:quickSwitcher.math'), action: t('common:actions.next'), actionIcon: icon(swapPath),
    body: `<div class="ex-codemath-code">
      ${switcher(t('notes:settings.languageLabel'), ['TypeScript', 'Python', t('notes:share.formatJson')])}
      <div class="ex-note">
        <label class="ex-text"><input dir="auto" aria-label="${title}" placeholder="${title}" maxlength="60" spellcheck="false"></label>
        <pre dir="ltr"></pre>
        <div class="ex-chips">
          <button type="button" aria-pressed="false">${esc(t('editor:codeBlock.wrap'))}</button>
          <button type="button" aria-expanded="true" data-expand="${esc(t('editor:codeBlock.expand'))}">${esc(t('editor:codeBlock.collapse'))}</button>
        </div>
      </div>
    </div>
    <div class="ex-codemath-math">
      ${switcher(t('common:quickSwitcher.math'), ['x₁, x₂', 'e^(iπ)', 'a² + b²'])}
      <div class="ex-note">
        <label class="ex-text">${esc(t('editor:math.sourceLabel'))}<input dir="ltr" maxlength="160" spellcheck="false"></label>
        <div dir="ltr"><math display="block"></math></div>
      </div>
    </div>`,
  });
}

function highlight(pre: HTMLElement, code: string) {
  const tokens = /(\/\/.*|#.*)|("[^"]*")|\b(const|number|def|return)\b|\b(\d+)\b/g;
  pre.replaceChildren();
  let start = 0;
  for (const match of code.matchAll(tokens)) {
    const [value, comment, string, keyword] = match;
    const span = document.createElement('span');
    span.className = `ex-codemath-${comment ? 'comment' : string ? 'string' : keyword ? 'keyword' : 'number'}`;
    span.textContent = value;
    pre.append(code.slice(start, match.index), span);
    start = match.index + value.length;
  }
  pre.append(code.slice(start));
}

// Only the small TeX subset used by these examples. Incomplete groups stay editable as source.
function parse(source: string) {
  const tokens = source.match(/\\[a-zA-Z]+|\d+(?:\.\d+)?|\S/gu) ?? [];
  let i = 0;
  function node(tag: string, ...children: (Element | string)[]) {
    const el = document.createElementNS('http://www.w3.org/1998/Math/MathML', tag);
    el.append(...children);
    return el;
  }
  function atom(): Element {
    const token = tokens[i++];
    if (token === '{') {
      const group = row();
      if (tokens[i++] !== '}') throw new SyntaxError();
      return group;
    }
    if (token === '\\frac') return node('mfrac', atom(), atom());
    if (token === '\\sqrt') return node('msqrt', atom());
    if (token === '\\pi') return node('mi', 'π');
    if (token === '\\pm') return node('mo', '±');
    if (!token || /^[}^_\\]/.test(token)) throw new SyntaxError();
    if (/^\d/.test(token)) return node('mn', token);
    if (/^\p{L}/u.test(token)) return node('mi', token);
    return node('mo', token === '-' ? '−' : token);
  }
  function row(): Element {
    const result = node('mrow');
    while (i < tokens.length && tokens[i] !== '}') {
      let base = atom();
      while (tokens[i] === '^' || tokens[i] === '_') {
        base = node(tokens[i++] === '^' ? 'msup' : 'msub', base, atom());
      }
      result.append(base);
    }
    return result;
  }
  try {
    const result = row();
    if (i === tokens.length) return result;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return node('mtext', source);
}

export function mount({ root, action }: Controls) {
  const [title, source] = root.querySelectorAll('input');
  const code = root.querySelector('pre')!;
  const [wrap, fold] = root.querySelectorAll<HTMLButtonElement>('.ex-chips button');
  const collapse = fold!.textContent;
  const titles: string[] = samples.map(([file]) => file);
  let language = 0;
  const selectLanguage = bindSwitcher(root.querySelector<HTMLElement>('.ex-codemath-code')!, index => {
    language = index;
    title!.value = titles[index]!;
    highlight(code, samples[index]![1]);
    root.querySelector('.ex-subtitle')!.textContent = root.querySelectorAll('.ex-choices button')[index]!.textContent;
  });
  title!.oninput = () => { titles[language] = title!.value; };
  wrap!.onclick = () => wrap!.setAttribute('aria-pressed', String(code.classList.toggle('ex-codemath-wrap')));
  fold!.onclick = () => {
    code.hidden = !code.hidden;
    fold!.setAttribute('aria-expanded', String(!code.hidden));
    fold!.textContent = code.hidden ? fold!.dataset.expand! : collapse;
  };
  const math = root.querySelector('math')!;
  const draw = () => math.replaceChildren(parse(source!.value));
  let current = 0;
  const selectFormula = bindSwitcher(root.querySelector<HTMLElement>('.ex-codemath-math')!, index => {
    current = index;
    source!.value = formulas[index]!;
    draw();
  });
  source!.oninput = draw;
  action.onclick = () => selectFormula((current + 1) % formulas.length);
  selectLanguage(0);
  selectFormula(0);
}
