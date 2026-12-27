// JSON.parse silently drops earlier values. Walk strings before decoding the
// object, so escaped property names compare equal and prose never counts.
export function strictJson(body: string): unknown {
  const value: unknown = JSON.parse(body);
  const stack: Set<string>[] = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '{') stack.push(new Set());
    else if (body[i] === '}') stack.pop();
    else if (body[i] === '"') {
      const start = i;
      while (++i < body.length && body[i] !== '"') if (body[i] === '\\') i++;
      let j = i + 1;
      while (j < body.length && /\s/.test(body[j]!)) j++;
      if (body[j] !== ':') continue;
      const keys = stack.at(-1);
      const key: string = JSON.parse(body.slice(start, i + 1));
      if (!keys || keys.has(key)) throw new SyntaxError('Duplicate JSON key');
      keys.add(key);
    }
  }
  return value;
}
