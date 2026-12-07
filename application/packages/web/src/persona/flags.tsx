/**
 * The small flags beside the countries in the persona Country dropdown. Drawn as SVG, since Windows has no flag
 * emoji (house rule 10); every flag on one 24 by 16 grid, shown 16 px wide to sit in a menu row's icon slot.
 * Flags with a coat of arms or an emblem keep their colours and a plain shape in its place (Croatia, Mexico,
 * Slovenia, Slovakia), and Australia and New Zealand a simplified Union mark and stars. No ids, so any number of
 * flags share a page. Loaded with the persona form only.
 * Spec: docs/contrib/personas.md (sections 15.1, 16)
 */
import type { ReactNode } from 'react';

const H = (y: number, h: number, fill: string, key?: number) => <rect key={key} y={y} width="24" height={h} fill={fill} />;
const V = (x: number, w: number, fill: string) => <rect x={x} width={w} height="16" fill={fill} />;
const three = (a: string, b: string, c: string, across = true) => across
  ? <>{H(0, 16 / 3, a)}{H(16 / 3, 16 / 3, b)}{H(32 / 3, 16 / 3 + .01, c)}</>
  : <>{V(0, 8, a)}{V(8, 8, b)}{V(16, 8, c)}</>;
/** A Nordic cross: the field, the cross, an optional inner cross. */
const nordic = (field: string, cross: string, inner?: string) => (
  <>
    <rect width="24" height="16" fill={field} />
    <rect x="6.5" width="3.5" height="16" fill={cross} />
    <rect y="6.25" width="24" height="3.5" fill={cross} />
    {inner && <><rect x="7.4" width="1.7" height="16" fill={inner} /><rect y="7.15" width="24" height="1.7" fill={inner} /></>}
  </>
);
/** A five-pointed star of outer radius r at (cx, cy). */
const star = (cx: number, cy: number, r: number, fill: string) => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * .42 : r;
    return `${(cx + Math.cos(a) * rr).toFixed(2)},${(cy + Math.sin(a) * rr).toFixed(2)}`;
  }).join(' ');
  return <polygon points={pts} fill={fill} />;
};
/** The Union mark in the 12 by 8 canton, simplified for 16 px. */
const union = (
  <>
    <rect width="12" height="8" fill="#012169" />
    <path d="M0 0 L12 8 M12 0 L0 8" stroke="#fff" strokeWidth="1.6" />
    <path d="M0 0 L12 8 M12 0 L0 8" stroke="#c8102e" strokeWidth=".6" />
    <path d="M6 0 V8 M0 4 H12" stroke="#fff" strokeWidth="2.6" />
    <path d="M6 0 V8 M0 4 H12" stroke="#c8102e" strokeWidth="1.4" />
  </>
);

const FLAGS: Record<string, ReactNode> = {
  US: (
    <>
      {Array.from({ length: 13 }, (_, i) => H(i * 16 / 13, 16 / 13 + .01, i % 2 ? '#fff' : '#b22234', i))}
      <rect width="10" height={16 * 7 / 13} fill="#3c3b6e" />
      {[[2, 2], [5, 2], [8, 2], [3.5, 4.3], [6.5, 4.3], [2, 6.6], [5, 6.6], [8, 6.6]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r=".55" fill="#fff" />)}
    </>
  ),
  AT: three('#ed2939', '#fff', '#ed2939'),
  AU: (
    <>
      <rect width="24" height="16" fill="#012169" />
      {union}
      {star(6, 12.2, 2.1, '#fff')}
      {star(18.5, 3.2, 1, '#fff')}{star(21.2, 7, 1, '#fff')}{star(16.2, 8.2, 1, '#fff')}{star(18.5, 13, 1.1, '#fff')}
    </>
  ),
  BE: three('#000', '#fdda24', '#ef3340', false),
  CH: (
    <>
      <rect width="24" height="16" fill="#d52b1e" />
      <rect x="10.4" y="3" width="3.2" height="10" fill="#fff" />
      <rect x="7" y="6.4" width="10" height="3.2" fill="#fff" />
    </>
  ),
  CL: (
    <>
      {H(0, 8, '#fff')}{H(8, 8, '#d52b1e')}
      <rect width="8" height="8" fill="#0039a6" />
      {star(4, 4, 2.3, '#fff')}
    </>
  ),
  CZ: (
    <>
      {H(0, 8, '#fff')}{H(8, 8, '#d7141a')}
      <path d="M0 0 L12 8 L0 16Z" fill="#11457e" />
    </>
  ),
  DE: three('#000', '#dd0000', '#ffce00'),
  DK: nordic('#c8102e', '#fff'),
  ES: (
    <>
      {H(0, 4, '#c60b1e')}{H(4, 8, '#ffc400')}{H(12, 4, '#c60b1e')}
    </>
  ),
  FI: nordic('#fff', '#002f6c'),
  FR: three('#0055a4', '#fff', '#ef4135', false),
  HR: (
    <>
      {three('#ff0000', '#fff', '#171796')}
      {/* The chequered shield: two squares across, three down, red first, edged in red. */}
      {[0, 1, 2].flatMap((r) => [0, 1].map((c) => (
        <rect key={`${r}${c}`} x={9.8 + c * 2.2} y={3.9 + r * 2.2} width="2.2" height="2.2" fill={(r + c) % 2 ? '#fff' : '#ff0000'} />
      )))}
      <rect x="9.8" y="3.9" width="4.4" height="6.6" fill="none" stroke="#ff0000" strokeWidth=".4" />
    </>
  ),
  HU: three('#ce2939', '#fff', '#477050'),
  IT: three('#009246', '#fff', '#ce2b37', false),
  MX: (
    <>
      {three('#006847', '#fff', '#ce1126', false)}
      {/* The emblem as a plain disc. */}
      <circle cx="12" cy="8" r="2.4" fill="#8c6a3c" />
      <path d="M9.8 9.4 Q12 11.6 14.2 9.4" stroke="#006847" strokeWidth=".8" fill="none" />
    </>
  ),
  NO: nordic('#ba0c2f', '#fff', '#00205b'),
  NZ: (
    <>
      <rect width="24" height="16" fill="#012169" />
      {union}
      {[[18.5, 3.4, 1.2], [21.3, 7, 1.1], [16.4, 7.8, 1], [18.5, 12.6, 1.3]].map(([x, y, r]) => (
        <g key={`${x}-${y}`}>{star(x!, y!, r! + .45, '#fff')}{star(x!, y!, r!, '#c8102e')}</g>
      ))}
    </>
  ),
  PL: <>{H(0, 8, '#fff')}{H(8, 8, '#dc143c')}</>,
  SE: nordic('#006aa7', '#fecc00'),
  SI: (
    <>
      {three('#fff', '#005da4', '#ed1c24')}
      {/* The shield, blue edged in red, with its white peak. */}
      <path d="M4.4 2.6 h4 v3.2 q0 2.4 -2 3.2 q-2 -.8 -2 -3.2z" fill="#005da4" stroke="#ed1c24" strokeWidth=".45" />
      <path d="M4.8 7 l1.6 -2 l1.6 2" stroke="#fff" strokeWidth=".6" fill="none" />
    </>
  ),
  SK: (
    <>
      {three('#fff', '#0b4ea2', '#ee1c25')}
      {/* The shield, red edged in white, with its white double cross. */}
      <path d="M4.6 3.4 h5.2 v4.4 q0 3 -2.6 4 q-2.6 -1 -2.6 -4z" fill="#ee1c25" stroke="#fff" strokeWidth=".55" />
      <path d="M7.2 4.4 v6 M5.9 6 h2.6 M5.5 7.6 h3.4" stroke="#fff" strokeWidth=".7" />
    </>
  ),
  ZA: (
    <>
      {H(0, 8, '#e03c31')}{H(8, 8, '#001489')}
      <path d="M0 0 L9 8 L0 16Z" fill="#fff" />
      <path d="M0 0 L9 8 H24 M0 16 L9 8" stroke="#fff" strokeWidth="5" fill="none" />
      <path d="M0 0 L9 8 H24 M0 16 L9 8" stroke="#007749" strokeWidth="3" fill="none" />
      <path d="M0 2.4 L6.4 8 L0 13.6Z" fill="#ffb81c" />
      <path d="M0 3.7 L4.9 8 L0 12.3Z" fill="#000" />
    </>
  ),
};

/** A country's flag, 16 px wide, hidden from screen readers (the country's name is beside it). */
export function CountryFlag({ code }: { code: string }) {
  const upper = code.toUpperCase();
  const flag = Object.hasOwn(FLAGS, upper) ? FLAGS[upper] : undefined;
  return (
    <svg
      viewBox="0 0 24 16"
      width="16"
      height="11"
      preserveAspectRatio="none"
      aria-hidden="true"
      data-flag={flag ? upper : 'unknown'}
      // The theme's divider colour round it: a dark band on a dark menu and a white one on a light menu keep their edge.
      className="shrink-0 rounded-[2px] overflow-hidden ring-1 ring-divider"
    >
      {flag ?? <rect width="24" height="16" fill="#9a9a9a" />}
    </svg>
  );
}
