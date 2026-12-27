export const MATH_RENDER_OPTIONS = { maxSize: 10, maxExpand: 100, trust: false } as const;

export function withinMathRenderBudget(latex: string): boolean {
  if (latex.length > 10_000) return false;
  return [...latex.matchAll(/\\(?:def|gdef|edef|xdef)\b/g)].length <= 8;
}
