/**
 * Studio persona pictures. Paths use the same 48-unit square as the picker and PNG.
 * Style IDs, seed transforms and draw order are permanent.
 */
import {
  type AvatarShape, type Look, type Painted, type Rand,
  backdrop, circle, detail, ellipse, filled, initialsOf, linear, path, pick, radial, rect, rotate, shade,
} from './avatarShapes';

const ink = '#101328';
const paper = '#FFFAE9';
const disc = (cx: number, cy: number, r: number, fill: string) => circle({ cx, cy, r, fill });
const oval = (cx: number, cy: number, rx: number, ry: number, fill: string) => ellipse({ cx, cy, rx, ry, fill });
const stroke = (d: string, color: string, width: number) =>
  path(d, { fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
const rim = (cx: number, cy: number, r: number, color: string, width: number) =>
  circle({ cx, cy, r, stroke: color, 'stroke-width': width, fill: 'none' });
const glint = (x: number, y: number, r: number, fill = paper) =>
  path('M0 -1Q0 0 1 0Q0 0 0 1Q0 0 -1 0Q0 0 0 -1', { fill, transform: `translate(${x} ${y}) scale(${r})` });

/** Dark, middle, light and contrasting inks. Each set works on both pale and dark backgrounds. */
const inks = [
  ['#171338', '#643BD4', '#BA95FF', '#5DF8E1'],
  ['#0A2740', '#086BA8', '#53E8FB', '#FFD36A'],
  ['#451335', '#C63067', '#FF8297', '#FFE177'],
  ['#122845', '#3856C4', '#80BAFF', '#FF936A'],
  ['#0A2731', '#0D8078', '#72E5AC', '#FFBB6E'],
  ['#381D38', '#DD4D29', '#FFAC58', '#78EADB'],
  ['#251242', '#9933B6', '#FF8BE0', '#FFBE69'],
  ['#222141', '#4A56A0', '#99D9F8', '#FB87B4'],
] as const;

// Arcade sprites use two-unit steps. Group cells of the same color into paths for the 16 px row.
export function arcade(rand: Rand, _name: string, look: Look): Painted {
  const sprite = pick(rand, ['ghost', 'potion', 'whale', 'mushroom', 'cherries', 'dragon', 'camp', 'rocket'] as const);
  look.sprite = sprite;
  const [night, shadow, tint, pop] = pick(rand, inks);
  const shapes: AvatarShape[] = [
    backdrop(),
    filled('M4 8H6V6H8V8H10V10H8V12H6V10H4ZM34 4H36V6H34ZM40 40H42V42H40Z', pop),
    filled('M38 8H40V6H42V8H44V10H42V12H40V10H38ZM6 40H8V42H6Z', paper),
    filled('M2 18H4V20H2ZM44 26H46V28H44Z', tint, 0.6),
  ];
  const low = shade(tint, -0.39);
  const shine = shade(tint, 0.62);
  if (sprite !== 'rocket' && sprite !== 'camp') shapes.push(filled('M10 40H38V42H10Z', shade(night, -0.52)));
  switch (sprite) {
    case 'ghost':
      shapes.push(
        filled('M10 38V18H12V14H16V10H20V8H28V10H32V14H36V18H38V38H32V34H28V38H20V34H16V38Z', tint),
        filled('M10 30V18H12V14H16V10H20V8H28V10H32V14H34V30H30V26H26V30H20V26H16V30Z', paper),
        filled('M10 30H14V34H12V36H10ZM20 34H26V36H20ZM34 18H36V24H38V38H34V36H36V28H34Z', low),
        filled('M16 16H20V22H16ZM26 16H30V22H26ZM22 22H24V24H22Z', ink),
        filled('M12 22H16V24H12ZM30 22H34V24H30Z', '#FF7890'),
      );
      break;
    case 'potion':
      shapes.push(
        filled('M18 6H30V16H34V20H38V24H40V32H38V36H34V38H14V36H10V32H8V24H10V20H14V16H18Z', paper),
        filled('M20 10H28V18H32V22H36V26H38V32H36V34H32V36H16V34H12V32H10V26H12V22H16V18H20Z', tint),
        filled('M12 26H18V24H26V22H36V26H38V32H36V34H32V36H16V34H12V32H10V26Z', shadow),
        filled('M12 26H18V24H26V22H36V24H28V26H20V28H12ZM30 28H34V32H30Z', paper),
        filled('M12 32H16V34H30V32H36V34H32V36H16V34H12Z', shade(shadow, -0.44)),
        filled('M16 6H32V12H16ZM20 28H24V32H20ZM28 24H30V26H28Z', pop),
        filled('M18 6H26V8H18ZM20 16H22V20H20ZM14 22H18V26H14V30H12V24H14ZM30 30H32V32H30Z', paper),
      );
      break;
    case 'whale':
      shapes.push(
        filled('M6 30V20H8V16H12V14H24V16H28V20H30V24H34V22H32V16H36V18H38V20H40V18H44V24H42V26H38V30H34V34H30V36H12V34H8V30Z', tint),
        filled('M10 18H14V16H22V18H16V20H10ZM34 18H36V20H34Z', shine),
        filled('M28 22H30V26H34V24H38V22H42V24H40V26H38V30H34V32H28V34H24V32H26V26H28Z', low),
        filled('M6 28H26V26H32V28H30V32H26V34H12V32H8V30H6ZM14 12V8H12V6H16V8H18V12ZM20 10V6H22V4H26V8H22V10Z', paper),
        filled('M12 20H16V24H12ZM6 26H12V28H6ZM12 24H14V26H12Z', night),
        filled('M20 26H28V30H26V32H22V30H20Z', shadow),
        filled('M16 24H20V26H16Z', pop),
      );
      break;
    case 'mushroom':
      shapes.push(
        filled('M14 36V24H34V36H30V38H16V36Z', pop),
        filled('M14 34V26H30V36H16V34Z', paper),
        filled('M18 30H20V34H18ZM26 30H28V34H26ZM6 26H42V28H6Z', night),
        filled('M6 26V18H8V14H12V10H16V8H32V10H36V14H40V18H42V26Z', tint),
        filled('M6 24H32V22H36V18H38V14H40V18H42V26H6Z', shadow),
        filled('M12 12H16V10H22V12H18V14H12ZM8 18H10V22H8Z', shine),
        filled('M18 28H30V30H18Z', '#FFDEAC'),
        filled('M10 18H12V16H16V22H10ZM20 10H26V12H28V16H20ZM28 20H34V24H28Z', paper),
      );
      break;
    case 'cherries':
      shapes.push(
        filled('M12 24V18H14V14H18V10H24V8H32V12H30V16H32V22H34V28H30V22H28V16H26V12H24V14H20V16H18V20H16V24Z', paper),
        filled('M24 10H20V6H12V10H14V14H22Z', tint),
        filled('M6 24H10V20H18V22H22V26H24V34H20V36H10V34H6ZM26 26H28V22H38V24H40V28H42V34H38V38H30V36H26Z', '#F63E65'),
        filled('M6 32H16V30H20V26H24V34H20V36H10V34H6ZM26 34H36V32H38V28H42V34H38V38H30V36H26Z', '#D12151'),
        filled('M8 26H10V24H12V22H18V24H16V26H12V30H8ZM28 26H30V24H36V26H32V30H28Z', '#FF929B'),
        filled('M14 8H18V10H22V12H18V10H14Z', shine),
        filled('M10 24H16V26H12V28H10ZM30 26H36V28H32V30H30Z', paper),
      );
      break;
    case 'dragon':
      shapes.push(
        filled('M10 30V12H14V8H18V12H24V8H28V14H32V18H40V28H34V30H24V36H28V40H10V38H6V34H4V28H8V30Z', tint),
        filled('M10 28H6V24H8V20H6V16H10ZM14 10V6H18V12H14ZM24 8V4H28V10H24Z', pop),
        filled('M16 12H24V14H18V16H14V20H12V16H14V14H16ZM32 18H40V20H32Z', shine),
        filled('M10 22H12V32H8V30H10ZM16 34H24V38H28V40H10V38H16ZM28 28H34V30H28Z', low),
        filled('M20 16H26V22H20ZM34 20H38V22H34ZM28 24H40V26H28Z', night),
        filled('M20 16H22V18H20ZM30 26H34V28H30ZM18 30H24V36H26V38H18Z', paper),
        filled('M12 24H16V34H12V36H8V32H12Z', shadow),
      );
      break;
    case 'camp':
      shapes.push(
        filled('M26 6H32V8H34V10H36V16H34V18H32V20H26V18H24V16H22V10H24V8H26Z', pop),
        filled('M0 30H6V26H10V22H14V18H18V22H24V26H30V30H32V26H36V22H40V26H44V28H48V48H0Z', shadow),
        filled('M0 34H48V48H0ZM34 36V30H30V28H32V24H34V20H36V24H38V28H40V30H36V36Z', night),
        filled('M8 38V34H10V30H12V26H14V22H16V20H26V24H28V28H30V32H32V36H34V38Z', tint),
        filled('M0 32H4V30H6V24H8V28H10V30H12V34H0ZM38 32H40V28H42V30H44V32H48V36H38Z', night),
        filled('M8 38V34H10V30H12V26H14V22H16V20H18V24H20V28H22V32H24V36H26V38Z', paper),
        filled('M12 38V34H14V30H16V28H18V32H20V36H22V38Z', pop),
        filled('M26 36H34V38H22V34H26ZM24 30H30V32H24Z', low),
        filled('M12 40H20V42H12ZM20 42H24V44H20ZM18 44H22V46H18ZM36 36H38V38H36Z', pop),
        filled('M14 34H16V32H18V36H20V38H14Z', paper),
      );
      break;
    case 'rocket':
      shapes.push(
        filled('M16 18V16H18V14H20V10H22V6H26V10H28V14H30V16H32V30H16Z', paper),
        filled('M16 22H12V26H10V34H14V30H16ZM32 22H36V26H38V34H34V30H32ZM20 14V10H22V6H26V10H28V14Z', tint),
        filled('M28 14H30V16H32V30H28V28H18V26H28ZM14 22H16V30H14ZM32 22H34V30H32Z', low),
        filled('M20 18H28V24H20ZM18 30H30V32H18Z', '#28336C'),
        filled('M20 32H28V38H26V42H22V38H20Z', pop),
        filled('M22 18H24V20H22ZM22 32H26V38H22ZM22 8H24V12H22Z', paper),
      );
  }
  return { shapes, gradients: [radial('bg', 0.47, 0.46, 0.68, [
    [0, shade(shadow, -0.22)], [0.72, night], [1, shade(night, -0.5)],
  ])] };
}

// Wildlife portraits have species-specific silhouettes, markings and eye placement.
export function wildlife(rand: Rand, _name: string, look: Look): Painted {
  const animal = pick(rand, ['redPanda', 'frog', 'otter', 'hare', 'tiger', 'penguin', 'tabby', 'koala', 'toucan', 'bear', 'fennec', 'owl'] as const);
  look.animal = animal;
  const [night, shadow, tint, pop] = pick(rand, inks);
  const [fur, dark, pale] = ({
    redPanda: ['#FA7936', '#A63D28', '#FFF0CB'], frog: ['#CAEE65', '#36AB75', '#FFF7B2'],
    otter: ['#C47C53', '#754531', '#FFE0B1'], hare: ['#FFF1DF', '#C39394', '#FFFFFF'],
    tiger: ['#FFB62F', '#EC6B1C', '#FFF2CB'], penguin: ['#36405E', '#12192D', '#FFFBEF'],
    tabby: ['#FFCB78', '#CF6540', '#FFF5D9'], koala: ['#B6C6E6', '#607999', '#EDF2FB'],
    toucan: ['#273B54', '#091632', '#FFF2AB'], bear: ['#A56645', '#63352D', '#FFDA95'],
    fennec: ['#F8C472', '#C76B38', '#FFF1CE'], owl: ['#AC7D6D', '#623E47', '#FFE9AD'],
  } as const)[animal];
  const chest = 'url(#cream)';
  const shapes: AvatarShape[] = [
    backdrop(), disc(24, 25, 21, 'url(#sky)'),
  ];
  if (animal !== 'toucan' && animal !== 'penguin') {
    shapes.push(oval(24, 51, 17, 15, 'url(#fur)'), oval(24, 52, 10, 13, chest),
      ellipse({ cx: 24, cy: 39, rx: 12, ry: 3.9, fill: shade(dark, -0.22), opacity: 0.35 }));
  }
  const coat = 'url(#fur)';
  const eyes = (x: number, y: number, r = 2.5) => {
    for (const cx of [x, 48 - x]) {
      shapes.push(
        disc(cx, y, r + 0.38, ink), disc(cx, y, r, 'url(#iris)'),
        disc(cx - r * 0.27, y - r * 0.34, r * 0.34, '#FFFFFF'),
        detail(disc(cx + r * 0.45, y + r * 0.34, 0.43, paper)),
      );
    }
  };
  const muzzle = (y: number, r = 5) => {
    const transform = `translate(24 ${y})`;
    shapes.push(
      oval(21, y, r, r - 0.5, pale), oval(27, y, r, r - 0.5, pale),
      path('M-3.2 -1Q-3.2 -3 0 -3T3.2 -1Q0 4 -3.2 -1', { fill: ink, transform }),
      path('M-1.9 -1.7Q-1.1 -2.4 0 -1.9', { fill: 'none', stroke: '#B5A3A9', 'stroke-width': 0.65, transform }),
      path('M0 0V2Q-1.8 4 -3 2.4M0 2Q1.8 4 3 2.4', {
        fill: 'none', stroke: '#59302C', 'stroke-width': 0.95, 'stroke-linecap': 'round', transform,
      }),
    );
  };
  const ears = (x: number, y: number, r: number, inner: string) => {
    for (const cx of [x, 48 - x]) shapes.push(disc(cx, y, r, 'url(#fur)'), disc(cx, y, r * 0.64, inner));
  };
  switch (animal) {
    case 'redPanda':
      shapes.push(
        filled('M5 22Q0 1 9 6L19 14H29L39 6Q48 1 43 22Z', pale),
        filled('M8 21L7 10L16 16H32L41 10L40 21Z', ink),
        filled('M3 28L6 20Q9 11 24 11T42 20L45 28L43 27L44 31Q24 49 4 31L5 27Z', coat),
        filled('M5 27L12 24L18 29L19 35L14 30L11 34ZM43 27L36 24L30 29L29 35L34 30L37 34Z', pale),
        filled('M11 20Q14 14 19 18L18 20ZM37 20Q34 14 29 18L30 20Z', pale),
      );
      shapes.push(filled('M4 25Q7 17 12 16L7 22L11 21L5 28ZM44 25Q41 17 36 16L41 22L37 21L43 28Z', dark),
        filled('M19 12L24 17L29 12Q24 11 19 12', fur), filled('M20 31L24 22L28 31Z', pale));
      eyes(15, 25, 2.8);
      muzzle(32);
      shapes.push(filled('M10 43L17 39L24 43L31 39L38 43L32 48L24 46L16 48Z', night), disc(24, 44, 2.2, pop));
      break;
    case 'frog':
      shapes.push(oval(24, 28, 21, 13, coat), oval(24, 33, 17, 8, chest));
      for (const x of [13, 35]) shapes.push(disc(x, 18, 10, fur), disc(x, 18, 7, paper));
      shapes.push(filled('M5 15Q7 9 13 10L9 12ZM27 15Q29 9 35 10L31 12Z', paper),
        disc(24, 21, 1.2, dark), disc(21, 19, 0.8, dark), disc(27, 19, 0.8, dark));
      eyes(13, 18, 4.6);
      shapes.push(stroke('M15 29Q24 37 33 29', ink, 1.8), oval(10, 28, 3, 1.5, '#FF8D73'), oval(38, 28, 3, 1.5, '#FF8D73'),
        disc(22, 25, 0.85, dark), disc(26, 25, 0.85, dark));
      break;
    case 'otter':
      ears(9, 19, 5, ink);
      shapes.push(oval(24, 26, 19, 16, coat), oval(24, 32, 15, 10, chest),
        filled('M6 24Q10 16 18 15Q9 21 6 28Z', '#F3B96D'));
      eyes(15, 24);
      muzzle(31, 5.4);
      shapes.push(oval(24, 29, 4, 2.6, ink), oval(23, 28, 1.4, 0.52, '#97828A'), detail(stroke('M16 31Q10 30 4 31M16 34Q9 34 5 37M32 31Q38 30 44 31M32 34Q39 34 43 37', paper, 0.9)));
      break;
    case 'hare':
      shapes.push(
        filled('M14 26C4 15 6 1 11 2Q18 3 22 23H26Q30 3 37 2C42 1 44 15 34 26Z', fur),
        filled('M15 21C7 6 12 1 16 12L19 20ZM33 21C41 6 36 1 32 12L29 20Z', '#F1928F'),
        oval(24, 30, 16, 13, coat), oval(24, 35, 14, 8, chest),
        oval(14, 34, 3, 1.6, '#F9AB9B'), oval(34, 34, 3, 1.6, '#F9AB9B'),
        filled('M21 32H27L24 35Z', '#A34F56'), stroke('M21 36Q23 37 24 35Q25 37 27 36', ink, 1.1),
      );
      shapes.push(filled('M19 20L17 16L22 18Q22 16 26 14L25 18L29 16L28 20L24 22Z', fur));
      eyes(17, 29, 2.7);
      break;
    case 'tiger':
      ears(10, 14, 7, ink);
      shapes.push(
        filled('M5 24Q6 9 24 9T43 24L45 31L39 30L40 35L28 41H20L8 35L9 30L3 31Z', coat),
        filled('M5 27L16 32L24 27L32 32L43 27Q39 41 24 42Q9 41 5 27Z', chest),
        filled('M20 9H28L24 20ZM12 12L16 10L18 18ZM36 12L32 10L30 18ZM5 20L13 24H5ZM43 20L35 24H43ZM5 27L14 29L8 32ZM43 27L34 29L40 32Z', ink),
      );
      shapes.push(filled('M11 19Q15 17 20 22L15 21ZM37 19Q33 17 28 22L33 21Z', pale));
      eyes(16.5, 24.5);
      muzzle(33, 6);
      for (const x of [16, 32]) shapes.push(disc(x, 32, 0.7, dark), detail(disc(x, 34, 0.45, dark)));
      break;
    case 'penguin':
      shapes.push(
        oval(24, 31, 18, 24, coat), filled('M10 42V26C10 15 20 13 24 21C28 13 38 15 38 26V42L36 48H12Z', chest),
        filled('M18 30L24 27L30 30L24 35Z', '#F59922'), filled('M18 30L24 27L30 30Z', '#FFCE44'),
        filled('M7 35Q24 42 41 35L42 41Q24 48 6 41ZM32 41H38V48H30Z', pop),
      );
      shapes.push(oval(14, 30, 2.5, 1.2, '#FFA786'), oval(34, 30, 2.5, 1.2, '#FFA786'),
        filled('M7 36Q23 43 41 36L40 39Q25 45 7 39ZM31 44H38V46H31Z', paper, 0.55),
        stroke('M13 15Q16 10 22 10', '#627395', 1.25));
      eyes(16, 25);
      break;
    case 'tabby':
      shapes.push(
        filled('M6 22L5 6Q6 4 17 13Q24 11 31 13Q42 4 43 6L42 22Q49 41 24 41T6 22', coat),
        filled('M9 17L8 10L15 14ZM39 17L40 10L33 14Z', '#C35355'),
        filled('M16 13Q16 17 20 19L19 12ZM22 12L24 20L26 12ZM29 12L28 19Q32 17 32 13ZM5 27L11 29L5 31ZM43 27L37 29L43 31Z', dark),
        filled('M8 34Q17 35 24 25Q31 35 40 34Q24 48 8 34', pale),
      );
      shapes.push(oval(15.5, 25, 4.4, 4.8, '#B8DE89'), oval(32.5, 25, 4.4, 4.8, '#B8DE89'));
      eyes(15.5, 25, 3.2);
      muzzle(33);
      shapes.push(detail(stroke('M14 32L3 31M14 34L5 37M34 32L45 31M34 34L43 37', ink, 0.8)));
      break;
    case 'koala':
      ears(10, 18, 9.7, '#F3AC9F');
      shapes.push(oval(24, 26, 16, 16, coat), oval(24, 34, 10, 7, pale),
        filled('M19 32Q19 23 24 23T29 32Q29 36 24 36T19 32', ink), oval(22.5, 27.5, 1, 1.6, '#747285'));
      shapes.push(filled('M18 14L16 10L22 12L23 7L26 11L31 9L29 14Z', fur),
        stroke('M22 37Q24 39 26 37', ink, 1.1), oval(13.5, 30, 2.2, 1.2, '#E59092'), oval(34.5, 30, 2.2, 1.2, '#E59092'));
      eyes(15, 25, 2.4);
      break;
    case 'toucan':
      shapes.push(
        filled('M7 48L8 23Q8 10 20 10Q32 10 34 22L33 48Z', coat),
        filled('M33 20Q25 11 18 18Q12 28 22 35L24 48H35Z', chest),
        filled('M22 25Q28 9 42 17Q47 20 46 31Q42 28 32 29Z', '#FFA423'),
        filled('M22 25Q32 26 42 22L45 29Q32 34 22 25', '#FA5436'),
        filled('M40 16Q48 18 46 32L40 28Z', ink), disc(19, 21, 5, '#61E6CF'), disc(19, 21, 3.1, 'url(#iris)'), disc(18, 20, 1, paper),
        filled('M1 48Q5 33 17 33L11 38L17 37L12 48Z', shadow),
        filled('M26 21Q30 15 38 17Q30 18 26 21ZM5 45Q7 38 13 36Z', paper, 0.75),
        filled('M21 34L32 32L26 36L33 34L25 41Z', '#FFB53C'),
      );
      break;
    case 'bear':
      ears(11, 14, 7, dark);
      shapes.push(oval(24, 26, 19, 17, coat), oval(24, 32, 9, 9, chest),
        oval(24, 29, 4.8, 3.1, ink), stroke('M24 31V34M20 35Q23 37 24 34Q25 37 28 35', ink, 1.25),
        oval(14, 18, 2.7, 1, pale), oval(34, 18, 2.7, 1, pale));
      shapes.push(oval(22.8, 27.8, 1.7, 0.7, '#887A89'), filled('M9 18Q11 13 18 12L13 15Z', '#F4BC79'));
      eyes(14, 24, 2.75);
      break;
    case 'fennec':
      shapes.push(
        filled('M7 27Q1 21 3 3Q15 6 20 18H28Q33 6 45 3Q47 21 41 27Z', fur),
        filled('M10 24Q6 20 6 8Q15 12 18 22L14 18L14 22L10 19ZM38 24Q42 20 42 8Q33 12 30 22L34 18L34 22L38 19Z', '#C0544D'),
        filled('M5 31Q10 16 24 16T43 31Q37 41 24 42Q11 41 5 31', coat),
        filled('M5 31L16 28L24 37L32 28L43 31Q36 42 24 42Q12 42 5 31', pale),
        filled('M20 36Q24 34 28 36L24 40Z', ink),
      );
      shapes.push(filled('M15 22L20 21L18 24ZM33 22L28 21L30 24ZM23 35L24 28L25 35Z', pale));
      eyes(15, 28, 3.3);
      break;
    case 'owl':
      shapes.push(
        filled('M6 21L4 7L16 13Q24 9 32 13L44 7L42 21Q46 40 24 45Q2 40 6 21', coat),
        disc(15.5, 25, 9.5, pale), disc(32.5, 25, 9.5, pale),
        disc(15.5, 25, 7.3, '#FFBC4B'), disc(32.5, 25, 7.3, '#FFBC4B'),
        filled('M20 32L24 29L28 32L24 38Z', '#F77723'), filled('M6 13L24 19L42 13L24 24Z', dark),
      );
      shapes.push(filled('M20 32L24 29V38ZM19 38L22 40L19 41ZM29 38L26 40L29 41Z', '#FFBE4F'),
        filled('M19 14L24 17L29 14L24 21Z', pale));
      eyes(15.5, 25, 5.2);
  }
  return { shapes, gradients: [
    linear('bg', [[0, shadow], [1, night]], 0, 0, 0.42, 1),
    linear('sky', [[0, pop], [1, tint]], 0.15, 0, 0.85, 1),
    radial('fur', 0.36, 0.16, 0.89, [[0, shade(fur, 0.32)], [0.43, fur], [0.91, dark], [1, shade(dark, -0.14)]]),
    linear('cream', [[0, pale], [0.58, pale], [1, shade(pale, -0.12)]]),
    radial('iris', 0.52, 0.12, 0.9, [[0, '#474261'], [0.38, ink], [0.7, ink], [1, '#714356']]),
  ] };
}

// The two sides of each festival mask share their inlay and eye cuts.
export function carnival(rand: Rand, _name: string, look: Look): Painted {
  const mask = pick(rand, ['moth', 'harlequin', 'sunbird', 'jackal', 'lotus', 'tide', 'ember', 'moon'] as const);
  look.mask = mask;
  const [night, mid, tint, pop] = pick(rand, inks);
  const enamel = 'url(#enamel)';
  const gold = 'url(#gold)';
  const shapes = [backdrop(), rim(24, 24, 20, mid, 0.6),
    glint(6, 35, 2.5, tint), glint(42, 35, 2.5, tint)];
  const pair = (d: string, fill: string) => shapes.push(filled(d, fill), path(d, { fill, transform: 'translate(48 0) scale(-1 1)' }));
  switch (mask) {
    case 'moth':
      pair('M24 22Q14 6 2 7Q3 21 9 26Q1 37 14 42L24 34Z', gold);
      pair('M24 24Q13 10 5 10L12 26Q6 33 14 39L24 32Z', enamel);
      pair('M10 15L18 20L13 19ZM14 30L20 32L13 36Z', night);
      pair('M5 10L11 13L18 19L10 16ZM10 30L15 38L11 36Z', paper);
      pair('M4 12L7 14L8 18L6 17Z', night);
      shapes.push(filled('M19 18L24 8L29 18L24 38Z', pop), filled('M24 8V38L29 18Z', gold),
        disc(24, 17, 3.5, night), glint(24, 17, 3.3));
      break;
    case 'harlequin':
      pair('M24 5L13 16L4 11L7 30L24 44Z', gold);
      pair('M24 7L14 18L6 14L9 29L24 42Z', paper);
      pair('M7 17L24 23V42L12 32L12 28Z', enamel);
      pair('M15 16L20 22L15 31L10 22Z', night);
      pair('M12 29L15 32L13 32ZM16 33L19 35L19 36Z', gold);
      shapes.push(filled('M18 14L24 5L30 14L24 22ZM20 34L24 31L28 34L24 36Z', mid),
        filled('M18 14L24 5V22ZM20 34L24 31H24V36Z', pop), glint(23.5, 13, 3.2));
      break;
    case 'sunbird':
      for (let i = 0; i < 12; i++) shapes.push(path('M20 11L24 2L28 11L24 20Z', { fill: i % 2 ? gold : tint, transform: rotate(i * 30, 24, 24) }));
      shapes.push(disc(24, 24, 16, gold), disc(24, 24, 14, enamel));
      pair('M4 17L20 19L24 25L17 31L10 28Z', night);
      pair('M12 29L19 30L22 36L17 33Z', pop);
      shapes.push(filled('M19 26L24 18L29 26L24 39Z', gold), filled('M24 18L29 26L24 39Z', '#A13A29', 0.65),
        disc(24, 14, 3.4, gold), disc(24, 14, 2.1, night), glint(24, 14, 1.7));
      break;
    case 'jackal':
      pair('M24 14L18 15L7 3L5 19L10 31L24 43Z', gold);
      pair('M24 16L17 18L9 9L8 19L12 30L24 41Z', night);
      pair('M10 19L17 21L21 26L16 33L12 29L18 26L12 24Z', tint);
      pair('M9 9L16 17L11 15ZM17 32L21 28L20 33Z', gold);
      shapes.push(filled('M18 18L24 8L30 18L24 24ZM20 35H28L24 39Z', gold),
        filled('M24 11L27 17L24 21L21 17Z', enamel), stroke('M24 25V32', tint, 1.4), glint(23, 16, 2.2));
      break;
    case 'lotus':
      pair('M24 26Q6 22 10 6Q23 9 24 26M24 29Q5 32 2 16Q20 15 24 29', pop);
      shapes.push(filled('M24 3Q34 14 24 24Q14 14 24 3', gold));
      pair('M24 24L6 18L10 30L24 41Z', enamel);
      pair('M10 29L16 31L20 36Z', paper);
      pair('M12 9L19 19L14 17ZM4 18L12 19L11 22Z', paper);
      pair('M14 28L24 32V39Z', gold);
      shapes.push(disc(24, 17, 3.3, night), disc(24, 17, 2.3, tint), glint(23, 16, 1.5),
        filled('M20 30L24 26L28 30L24 36Z', pop), glint(24, 30, 2.6));
      break;
    case 'tide':
      pair('M24 12Q17 5 6 9Q13 13 7 18L2 17Q6 33 24 41Z', enamel);
      pair('M24 18Q14 8 9 22Q4 31 15 32L24 39L24 33Q13 28 12 22Q15 18 24 23Z', gold);
      pair('M6 9Q16 5 20 11L14 10Q13 16 8 16Q11 12 6 9ZM10 28L19 32Q10 32 10 28', paper);
      shapes.push(filled('M24 4L29 14L24 22L19 14Z', gold), filled('M24 8L27 14L24 18L21 14Z', mid),
        glint(24, 14, 2.2), disc(24, 32, 2.5, pop), disc(23.5, 31.4, 0.9, paper));
      break;
    case 'ember':
      pair('M24 17Q14 14 9 3Q5 12 9 19L4 16L10 34L24 43Z', gold);
      pair('M24 18L10 13L14 22L7 20L14 33L24 40Z', enamel);
      pair('M10 29L19 31L17 38Z', paper);
      pair('M9 6Q12 13 17 14L10 12ZM11 29L17 31L17 35Z', '#FF9747');
      shapes.push(filled('M24 4L29 18L24 25L19 18ZM19 33L24 30L29 33L24 38Z', pop),
        filled('M24 9L26 18L24 21L22 18ZM24 30L29 33L24 38Z', gold), glint(24, 17, 3));
      break;
    case 'moon':
      shapes.push(filled('M5 8Q24 25 43 8L40 29Q24 55 8 29Z', paper));
      shapes.push(filled('M24 16Q34 15 43 8L40 29Q32 42 24 42Z', enamel));
      shapes.push(filled('M25 2A9 9 0 1 0 34 15Q21 17 25 2', gold), glint(31, 8, 4, pop));
      pair('M13 27L17 30L15 34Z', mid);
      shapes.push(stroke('M20 35Q24 37 28 35', night, 1.5), glint(34, 16, 2.7),
        filled('M8 13L15 17L10 16ZM23 24L20 31L24 32L27 31L25 30Z', gold), disc(15, 34, 1.1, gold));
  }
  pair('M9 19Q17 18 22 25Q14 22 11 23Z', gold);
  pair('M9 20Q17 20 22 26Q12 30 9 20', ink);
  pair('M12 23Q17 23 19 25Q14 27 12 23', mask === 'jackal' || mask === 'sunbird' ? pop : paper);
  return { shapes, gradients: [
    radial('bg', 0.5, 0.38, 0.7, [[0, mid], [0.68, night], [1, shade(night, -0.6)]]),
    linear('enamel', [[0, shade(tint, 0.4)], [0.22, tint], [0.58, mid], [0.92, night], [1, mid]]),
    linear('gold', [[0, '#FFFAC9'], [0.34, '#FFCA52'], [0.53, '#FFF2B1'], [0.77, '#F7A130'], [1, '#A64221']]),
  ] };
}

export function droid(rand: Rand, _name: string, look: Look): Painted {
  const shell = pick(rand, ['radio', 'diver', 'courier', 'tv', 'panda', 'orb', 'scout', 'arc'] as const);
  const face = pick(rand, ['smile', 'sleep', 'blink', 'lens', 'pulse'] as const);
  look.shell = shell;
  look.face = face;
  const [night, mid, tint, pop] = pick(rand, inks);
  const metal = 'url(#metal)';
  const paint = 'url(#paint)';
  const led = 'url(#led)';
  const shapes = [
    backdrop(), disc(24, 23, 21.5, 'url(#halo)'), rim(24, 23, 21.5, shade(tint, 0.55), 0.45),
    filled('M8 48Q9 36 24 36T40 48Z', metal), rect({ x: 17, y: 35, width: 14, height: 8, rx: 3, fill: night }),
    rect({ x: 20, y: 40, width: 8, height: 2, rx: 1, fill: pop }),
    filled('M9 45L14 42L18 48H8ZM39 45L34 42L30 48H40Z', mid),
    stroke('M22 46H26', night, 1.5),
  ];
  const box = (x: number, y: number, width: number, height: number, rx: number, fill: string) =>
    rect({ x, y, width, height, rx, fill });
  switch (shell) {
    case 'radio':
      shapes.push(stroke('M12 16L8 5', night, 2.6), disc(8, 5, 2.9, paint), disc(7, 4, 0.85, paper), box(2, 17, 44, 14, 3, night),
        box(6, 10, 36, 28, 6, metal), box(10, 13, 9, 2, 1, mid), disc(36, 14, 1.7, paint),
        stroke('M4 21V26M44 21V26', tint, 1.1), stroke('M17 35H31', night, 1.5), stroke('M19 35H22', pop, 1.5));
      break;
    case 'diver':
      shapes.push(box(15, 3, 18, 8, 3, night), box(17, 5, 14, 3, 1, tint), disc(24, 24, 18, paint),
        box(3, 17, 42, 14, 4, night), disc(24, 23, 15, night), disc(24, 23, 13.5, metal),
        disc(6, 24, 1.6, pop), disc(42, 24, 1.6, pop),
        stroke('M17 14Q24 10 31 14', tint, 1.8), box(16, 33, 16, 6, 2, night), stroke('M20 35V37M24 35V37M28 35V37', tint, 1.8));
      break;
    case 'courier':
      shapes.push(box(7, 13, 34, 25, 10, metal), filled('M6 18Q9 6 24 6Q38 6 40 17Z', paint),
        box(5, 14, 39, 4, 2, night), filled('M21 8H27L25 13H19Z', paper), disc(24, 35, 1.5, mid),
        stroke('M12 12Q14 9 18 9M12 32L15 34M36 32L33 34', paper, 1.4));
      break;
    case 'tv':
      shapes.push(stroke('M16 4L24 13L33 3', night, 2.5), disc(16, 4, 1.8, paper), disc(33, 3, 1.8, paper),
        box(4, 11, 40, 27, 5, paint), box(7, 14, 34, 20, 4, night), box(13, 35, 14, 1.5, 0.7, night), disc(36, 35.7, 1, paper),
        stroke('M9 12.5H32', paper, 0.85), disc(32, 35.7, 1, mid));
      break;
    case 'panda':
      for (const x of [11, 37]) shapes.push(disc(x, 12, 7, night), disc(x, 12, 4, paint), disc(x - 1, 10, 1, paper));
      shapes.push(box(5, 10, 38, 28, 13, metal), oval(24, 34.7, 3, 1.7, night),
        filled('M11 18L15 13L19 16L16 21ZM37 18L33 13L29 16L32 21Z', night),
        stroke('M10 30L13 32M38 30L35 32', mid, 1.6));
      break;
    case 'orb':
      shapes.push(disc(24, 23, 18, metal), box(3, 18, 42, 12, 6, night), disc(24, 23, 14, 'url(#halo)'),
        stroke('M15 11Q21 7 27 8', paper, 2), disc(24, 35, 2, paint),
        stroke('M6 22V26M42 22V26', tint, 1.7), stroke('M19 14Q24 11 29 14', tint, 0.9));
      break;
    case 'scout':
      shapes.push(filled('M9 23L4 4L20 14H28L44 4L39 23Z', night), filled('M10 17L8 10L16 15H32L40 10L38 17Z', paint),
        filled('M15 11H33L43 20L40 31L30 39H18L8 31L5 20Z', metal), filled('M19 34H29L24 38Z', mid),
        filled('M6 20L10 18L9 28L13 33L9 31ZM42 20L38 18L39 28L35 33L39 31Z', mid),
        filled('M20 11H28L24 16Z', paint));
      break;
    case 'arc':
      shapes.push(stroke('M6 24Q6 6 24 6T42 24', night, 4), box(7, 11, 34, 28, 9, metal),
        box(2, 18, 7, 14, 3, paint), box(39, 18, 7, 14, 3, paint), stroke('M41 29Q41 36 29 36', night, 2), box(24, 34, 7, 4, 2, night),
        stroke('M11 11Q24 1 37 11', tint, 0.9), stroke('M5 22V28M43 22V28', mid, 1.4), disc(26, 36, 0.8, pop));
  }
  const radius = shell === 'tv' || shell === 'scout' ? 3.5 : 7;
  shapes.push(
    box(9.3, 16.3, 29.4, 16.4, radius + 0.7, 'url(#bezel)'), box(10, 17, 28, 15, radius, 'url(#screen)'),
    filled('M11 24Q11 18 18 18H29L25 21L14 23Z', '#A7E2FF', 0.12),
  );
  if (face === 'lens') {
    shapes.push(disc(24, 24.5, 6.2, mid), disc(24, 24.5, 4.4, led), disc(24, 24.5, 2.8, ink), disc(22.5, 23, 1.6, paper),
      stroke('M14 24.5H16M32 24.5H34', tint, 1.3));
  } else if (face === 'pulse') {
    shapes.push(stroke('M14 25H19L22 20L26 29L29 24H34', led, 2.4));
  } else if (face === 'sleep') {
    shapes.push(stroke('M15 24Q18 28 21 24M27 24Q30 28 33 24', led, 2.4));
  } else {
    shapes.push(box(16, 21, 4, 6, 2, led), face === 'blink' ? box(27, 23, 6, 2.7, 1.3, tint) : box(28, 21, 4, 6, 2, led),
      stroke('M22 27Q24 29.5 26 27', pop, 1.4));
  }
  return { shapes, gradients: [
    linear('bg', [[0, shade(tint, 0.7)], [1, tint]], 0.2, 0, 0.7, 1),
    radial('halo', 0.35, 0.06, 0.94, [[0, tint], [0.6, mid], [1, night]]),
    linear('metal', [[0, '#FFFFFF'], [0.24, '#F8FBFF'], [0.7, '#D7E6FA'], [0.94, '#899BB9'], [1, '#B7C9E2']], 0.4, 0, 0.55, 1),
    linear('paint', [[0, shade(pop, 0.48)], [0.33, pop], [1, shade(pop, -0.27)]], 0, 0, 0.6, 1),
    linear('bezel', [[0, '#394260'], [0.5, night], [1, '#F3FFFF']]),
    radial('screen', 0.5, 1, 1, [[0, shade(mid, -0.48)], [0.87, '#070D21']]),
    linear('led', [[0, shade(tint, 0.78)], [0.46, tint], [1, tint]]),
  ] };
}

// Each landscape uses one of eight times of day. Alternate the light source to suit the horizon.
export function vista(rand: Rand, _name: string, look: Look): Painted {
  const scene = pick(rand, ['alpine', 'bridge', 'balloon', 'falls', 'tram', 'regatta', 'pagoda', 'grove'] as const);
  look.scene = scene;
  const [night, mid, tint, pop] = pick(rand, inks);
  const light = '#FFF6CD';
  const sunX = ({ alpine: 33, bridge: 30, balloon: 35, falls: 24, tram: 13, regatta: 12, pagoda: 15, grove: 16 })[scene];
  const sky = shade(pop, 0.14);
  const far = shade(mid, 0.23);
  const near = shade(mid, -0.37);
  const shapes = [
    backdrop(), disc(sunX, 15, scene === 'pagoda' ? 11 : 7.6, 'url(#sun)'),
    filled('M0 10L5 9L19 10L9 11H0ZM48 7L29 9H48ZM48 18H30L42 16H48Z', light, 0.54),
    filled('M0 15H17L7 16H0ZM48 12H31L45 11Z', paper, 0.74),
  ];
  switch (scene) {
    case 'alpine':
      shapes.push(
        filled('M0 20L6 16L24 23L32 17L48 21V30H0Z', far),
        filled('M0 24L18 6L31 21L40 13L48 23V48H0Z', mid),
        filled('M18 6L19 18L14 25L19 23L16 30L31 21ZM40 13L40 19L35 25L48 23Z', near),
        filled('M18 6L27 22L20 17L21 21L16 15L10 20L12 16L6 18ZM40 13L46 21L40 18L35 21Z', paper),
        filled('M0 24L18 31L35 24L48 22V48H0Z', night),
        filled('M48 26L21 30H48ZM0 25L17 29L9 30Z', far),
        filled('M0 30H48V48H0Z', 'url(#water)'), filled('M12 30H32L17 41ZM34 30H46L41 35Z', mid, 0.7),
        filled('M0 44L14 39L9 48H0ZM4 43L5 35H2L6 27H4L8 19L12 27H10L14 35H10V43ZM48 37L32 43L27 48H48Z', night),
        filled('M19 34H39L27 35ZM15 38H31L21 39ZM26 31H44L35 32Z', light),
        filled('M0 42L4 32L10 35L11 38L13 41L6 48H0ZM39 42L42 35H40L44 27L48 35H46L48 42ZM8 41L14 32L18 41Z', night),
        filled('M8 21L8 28L10 26ZM8 27L9 34L12 34ZM44 29L43 35L41 35Z', mid),
      );
      break;
    case 'bridge':
      shapes.push(
        filled('M0 19L6 15L13 21L24 24L39 19L48 20V30H0Z', far),
        filled('M20 25V21H22V22H24V20H26V17H28V20H30V22H32V19H34V24L41 22L48 18V26Z', near),
        filled('M0 25H48V48H0Z', 'url(#water)'), filled('M14 29L44 27L32 30ZM26 33L40 32L31 35ZM24 38H36L27 40Z', light),
        detail(stroke('M4 17V23M9 13V23M20 13V24M25 16.5V24M30 17V24M34 16V24M43 17V24', night, 0.65)),
        stroke('M0 19Q8 17 14 6.8Q25 24 38 14L48 21', night, 1.4),
        filled('M10 35V6H18V35H15.5V11H12.5V35ZM36 30V13H40V30H38.6V17H37.4V30ZM0 21L48 24V26L0 25Z', night),
        stroke('M12 15H16M12 20H16', night, 1.5),
        filled('M17 6H18V22H17ZM39.5 13H40V23H39.5ZM0 21L48 24L0 22Z', pop),
        filled('M0 26L11 28L16 33L20 34L27 41L31 45L38 38L44 35L48 30V48H0Z', night),
        filled('M0 28L11 31L18 37L8 34ZM48 34L39 39L35 45Z', near),
      );
      break;
    case 'balloon':
      shapes.push(
        filled('M0 28Q11 17 33 27L48 21V48H0Z', mid), filled('M0 29Q14 36 35 28L48 27V48H0Z', tint),
        filled('M0 32Q19 29 43 43L48 48H0Z', night), filled('M8 48Q23 37 48 35V48Z', mid),
        filled('M17 25C12 20 8 16 8 12A11 9 0 0 1 30 12C30 16 26 20 21 25Z', night),
        filled('M18 24C9 11 14 4 19 4S29 11 20 24Z', pop),
        filled('M19 24Q14 8 19 4Q24 8 19 24M11 12Q12 6 16 5Q12 9 13 13Z', light),
        filled('M10 17Q19 21 28 17L21 25H17Z', night, 0.26),
        filled('M16.5 26H21.5L20.5 29.5H17.5Z', night),
        filled('M13 48Q25 39 48 36Q28 42 26 48Z', pop),
        filled('M0 34Q18 33 27 39L24 40Q18 36 0 34M29 48Q38 42 48 41V48Z', near),
        detail(stroke('M31 15Q33 15 34 16Q35 14 37 14M36 19L38 20L40 18', near, 0.75)),
      );
      break;
    case 'falls':
      shapes.push(
        filled('M0 18L13 16L22 19L30 16L48 20V28H0Z', far),
        filled('M0 10L10 13L17 23H31L39 12L48 9V48H0Z', mid),
        filled('M0 14L6 20L8 17L12 23L18 22L14 33L0 40ZM48 11L43 18L41 16L38 22H31L35 34L48 38Z', night),
        filled('M0 16L8 24L3 22L10 29L0 24ZM48 16L40 24L44 22L39 28L48 24Z', near),
        filled('M15 21H33Q30 31 35 40H12Q17 31 15 21', 'url(#water)'),
        filled('M15 21H33V22H25L24 25H22L21 33L20 24H16Z', paper),
        filled('M15 22H19Q20 29 17 37L14 38ZM24 22H33L32 34L29 31L28 24ZM24 26L23 36L22 31Z', paper),
        filled('M0 35Q24 39 48 35V48H0Z', tint), filled('M9 40L12 37Q15 31 19 36Q22 34 24 37Q29 30 33 36Q36 35 39 40Q24 43 9 40', paper),
        filled('M0 32L7 34L10 42L17 48H0ZM48 32L41 38L39 44L34 48H48Z', night),
        filled('M0 24L9 29L6 29L12 34L0 31ZM48 23L36 30L41 30L35 36L48 31Z', mid),
        filled('M16 44H34L22 46ZM6 39H43L26 41Z', paper),
        detail(stroke('M16 31V32M25 26L25 30M31 29L32 33M12 35L11 34M36 33L37 32', paper, 0.8)),
        detail(stroke('M20 11L23 12L26 10M26 14L28 15L30 13', near, 0.75)),
      );
      break;
    case 'tram':
      shapes.push(
        filled('M0 19L13 23L27 30L48 13V48H0Z', mid), filled('M0 30L14 29L29 38L48 25V48H0Z', tint),
        filled('M0 31Q17 30 30 44L48 34V48H0Z', night),
        filled('M0 31L5 23L10 32H8L11 37H0ZM7 36L12 26L16 34H14L18 40ZM40 43L44 34L48 42V48Z', night),
        filled('M0 36Q17 37 26 48H20Q14 41 0 36Z', near),
        filled('M33 48L48 41V48Z', near),
        stroke('M0 20L48 3M28 10V14H32V18', night, 1.7),
        stroke('M24 11L32 8M25 17H39', night, 2.5),
        rect({ x: 23, y: 17, width: 18, height: 14, rx: 4, fill: night }),
        filled('M25 20H31V25H25ZM33 20H39V25H33Z', paper), filled('M24 26H40Q40 30 37 30H27Q24 30 24 26', pop),
        filled('M26 25L30 20H31L29 25ZM34 25L38 20H39L37 25Z', tint),
        detail(stroke('M26 27H32', paper, 0.85)),
      );
      break;
    case 'regatta':
      shapes.push(
        filled('M0 20L9 23L16 20L28 24L43 16L48 18V48H0Z', mid),
        filled('M0 25H48V48H0Z', 'url(#water)'), filled('M2 27H21L11 29ZM0 31H16L8 33ZM7 36H23L15 38Z', light),
        filled('M12 31L43 28L37 34H18Z', night), stroke('M29 9V30', night, 1.5),
        filled('M27 8L15 29L27 27Z', paper), filled('M31 12Q40 19 42 26L31 27Z', pop),
        filled('M27 10Q26 22 18 28L27 27ZM31 13V27L34 26Z', near, 0.42),
        filled('M29.8 8L37 10L29.8 12Z', night),
        filled('M15 31L41 29L40 30L18 32ZM31 26L41 24L40 22Z', paper),
        detail(stroke('M4 14L7 15L10 13M10 17L12 18L14 16', near, 0.75)),
        filled('M8 34H41L32 35ZM24 36H44L34 37Z', paper),
        filled('M0 42L24 37L14 43L48 36V48H0Z', night), filled('M26 44L48 39L37 44Z', tint),
      );
      break;
    case 'pagoda':
      shapes.push(
        filled('M0 28L11 22L25 30L33 27L48 28V48H0Z', mid), filled('M0 32H48V48H0Z', 'url(#water)'),
        filled('M0 28L6 26L14 31L25 28L32 32H0Z', near),
        filled('M0 35H23L12 36ZM5 38H20L11 39Z', light),
        filled('M15 38L37 31L48 30V48H0V44Z', night),
        filled('M17 41L38 35L48 35L34 38ZM26 45L48 39V43Z', near),
        filled('M32 5L33 11Q35 15 41 16L38 18H36V21L43 23L39 25H37V28L45 30H19L26 28V25H24L21 23L27 21V18H25L23 16Q29 14 31 11Z', night),
        filled('M26 29H38V35H26Z', night), filled('M30 18H34V20H30ZM29 25H35V27H29ZM30 31H34V35H30Z', pop),
        detail(stroke('M32 18V20M31 25V27M33 25V27M32 31V35', night, 0.65)),
        filled('M21 23L32 21L28 23ZM23 16L31 12L28 15ZM19 30L32 28L27 30Z', pop),
        stroke('M7 13L10 14L13 12M15 17L18 18L21 16', night, 1.2),
      );
      break;
    case 'grove':
      shapes.push(
        filled('M0 17Q15 30 48 16V48H0Z', mid), filled('M0 32Q28 20 48 26V48H0Z', tint),
        filled('M0 26Q31 28 44 48H0Z', night), filled('M8 48Q19 35 48 32V48Z', mid),
        filled('M13 48Q44 35 18 29Q51 37 29 48Z', light),
        filled('M28 26Q24 22 29 10Q34 22 30 26ZM35 26Q31 22 36 14Q40 22 37 26ZM7 36Q0 30 8 18Q15 30 9 36Z', night),
        filled('M8 48Q20 40 23 37Q20 43 15 48ZM35 48L48 37L47 43Z', near),
        filled('M13 29V23L19 19L25 23V29Z', paper), filled('M11 23L19 17L27 23ZM18 29V25H21V29ZM22 21V17H24V22Z', night),
        filled('M14 25H16V27H14ZM22 25H24V27H22Z', mid),
        detail(stroke('M29 23V27M36 23V26M8 33V38', night, 1.15)),
        detail(stroke('M11 10L14 11L17 9M17 14L19 15L21 13', near, 0.75)),
      );
  }
  return { shapes, gradients: [
    linear('bg', [[0, near], [0.21, mid], [0.4, sky], [0.6, light]]),
    linear('sun', [[0, paper], [0.65, light], [1, pop]]),
    ...(['tram', 'balloon', 'grove'].includes(scene) ? [] : [linear('water', [[0, shade(tint, 0.48)], [0.28, tint], [0.78, mid], [1, near]])]),
  ] };
}

export function cosmos(rand: Rand, _name: string, look: Look): Painted {
  const subject = pick(rand, ['nebula', 'traveler', 'comet', 'satellite', 'crescent', 'giant'] as const);
  look.subject = subject;
  const [night, mid, tint, pop] = pick(rand, inks);
  const field = shade(night, -0.46);
  const shapes = [backdrop(), glint(7, 10, 2.6)];
  if (subject !== 'satellite' && subject !== 'comet') shapes.push(glint(34, 5, 2.3, tint));
  if (subject !== 'giant') shapes.push(glint(40, 39, 2.4, pop));
  for (let i = 0; i < 16; i++) {
    const x = (20 + Math.floor(rand() * 440)) / 10;
    const y = (20 + Math.floor(rand() * 440)) / 10;
    if (Math.abs(x - 7) + Math.abs(y - 10) < 4) continue;
    shapes.push(detail(disc(x, y, i % 4 === 0 ? 0.5 : 0.32, i % 3 === 0 ? tint : paper)));
  }
  switch (subject) {
    case 'nebula':
      shapes.push(
        filled('M0 37Q7 7 35 9Q15 12 0 37M48 11Q41 41 13 39Q33 36 48 11', tint, 0.25),
        filled('M1 33C8 4 42 4 27 25Q25 29 18 30C42 7 9 22 1 33', 'url(#fire)'),
        filled('M47 15C40 44 6 44 21 23Q23 19 30 18C6 41 39 26 47 15', 'url(#ice)'),
        stroke('M9 37Q27 50 43 27M39 11Q21 -2 5 21', tint, 1.1),
        filled('M2 32Q12 15 24 17Q12 13 2 32M46 16Q36 33 24 31Q36 35 46 16', paper),
        detail(stroke('M10 13Q21 2 33 7M38 35Q27 46 15 41', mid, 0.65)),
        disc(24, 24, 9, 'url(#aura)'), disc(24, 24, 5, 'url(#fire)'), glint(24, 24, 10),
        glint(14, 12, 3, pop), glint(36, 35, 3.6), disc(24, 24, 2.8, paper),
      );
      break;
    case 'traveler':
      shapes.push(
        filled('M1 48Q4 32 23 32T47 48Z', 'url(#ice)'), oval(24, 36, 16, 5, night),
        rect({ x: 3.5, y: 17, width: 41, height: 12, rx: 4, fill: 'url(#ice)' }),
        filled('M4 21H44V24H4Z', mid), disc(24, 22, 17.5, night), disc(24, 22, 16.7, 'url(#ice)'),
        rim(24, 22, 15.9, paper, 0.8), disc(24, 22, 14.4, field),
        disc(24, 22, 12.9, 'url(#sky)'), disc(28, 19, 4, pop), disc(28, 19, 3, 'url(#fire)'),
        filled('M12 26L18 21L24 26L31 21L36 26Q24 41 12 26', mid),
        filled('M12 27L20 23L26 28L30 25L36 27Q24 43 12 27', field),
        filled('M15 27L20 23L22 25L20 24ZM21 29L31 28L24 30L28 31L21 33L24 31Z', tint),
        rim(24, 22, 12.9, field, 0.9), stroke('M14 20Q15 15 20 13', paper, 1.8),
        detail(stroke('M31 13.5Q34 15 34.5 19M31 29L33 27', tint, 0.75)),
        rect({ x: 16, y: 41.5, width: 16, height: 8, rx: 2, fill: night }),
        filled('M19 44H23V46H19ZM25 44H27V46H25Z', pop), disc(29.5, 45, 1, tint),
      );
      break;
    case 'comet':
      shapes.push(
        filled('M6 30Q11 7 48 1Q32 9 24 30L17 37Z', mid),
        filled('M7 29Q16 11 47 2Q23 17 15 32Z', tint),
        filled('M12 31Q19 18 44 10Q29 19 23 32Z', pop),
        filled('M13 28Q24 15 39 11Q21 22 18 32Z', paper),
        disc(15.5, 29, 14, 'url(#aura)'), disc(15.5, 29, 8.5, 'url(#fire)'),
        disc(15.5, 29, 6.3, paper), glint(15.5, 29, 10, '#FFFFFF'),
        stroke('M7 16L17 10M29 32L40 22', tint, 1),
        detail(stroke('M30 25L40 17M12 16L14 14.5M22 11L28 8', paper, 0.65)),
        filled('M0 48Q32 25 48 36V48Z', 'url(#fire)'), filled('M2 48Q33 27 48 37V48Z', night),
        filled('M10 48Q36 33 48 40V48Z', field), glint(31, 35, 3.6),
      );
      break;
    case 'satellite':
      shapes.push(
        filled('M0 31Q25 26 48 43V48H0Z', paper),
        filled('M0 32Q25 27 48 44V48H0Z', 'url(#ice)'), filled('M0 38L9 34L17 35L21 38L16 41L23 46H12Z', mid),
        path('M4 16H16V28H4ZM32 16H44V28H32Z', { fill: tint, transform: rotate(-28, 24, 22) }),
        path('M6 18H10V21H6ZM11 18H14V21H11ZM6 22H10V26H6ZM11 22H14V26H11ZM34 18H38V21H34ZM39 18H42V21H39ZM34 22H38V26H34ZM39 22H42V26H39Z', { fill: 'url(#panel)', transform: rotate(-28, 24, 22) }),
        stroke('M16 26L32 18', paper, 2.6), rect({ x: 18, y: 15, width: 12, height: 14, rx: 2, fill: 'url(#fire)', transform: rotate(-28, 24, 22) }),
        path('M18 17H30V19H18ZM19 21H23V24H19Z', { fill: night, transform: rotate(-28, 24, 22) }),
        path('M6 18H13L6 24ZM34 18H41L34 24Z', { fill: paper, opacity: 0.4, transform: rotate(-28, 24, 22) }),
        glint(35, 9, 3.5),
        filled('M17 29L35 20Q34 35 17 29', 'url(#ice)'), stroke('M17 29L35 20', paper, 1.1), stroke('M27 27L31 34', paper, 1.7), disc(31, 34, 2, pop),
      );
      break;
    case 'crescent':
      shapes.push(
        filled('M29 7A18 18 0 1 0 40 32Q15 31 29 7', 'url(#fire)'),
        filled('M29 7Q12 8 7 24Q10 6 29 7M29 7Q17 30 40 32Q12 33 29 7', paper),
        disc(13.5, 28.5, 3.4, shade(pop, 0.48)), disc(14, 28, 3.3, 'url(#crater)'),
        disc(18.5, 34, 1.8, 'url(#crater)'), disc(18, 16, 1.6, 'url(#crater)'),
        disc(33, 20, 10, 'url(#aura)'), glint(33, 20, 9, tint), glint(33, 20, 6),
        stroke('M3 37Q22 48 43 14', paper, 0.8), disc(37, 22.6, 2.2, 'url(#ice)'),
        glint(15, 37, 2.7), glint(43, 14, 2.2),
      );
      break;
    case 'giant':
      shapes.push(
        path('M2 24A22 6 0 0 1 46 24', { transform: rotate(-26, 24, 24), fill: 'none', stroke: pop, 'stroke-width': 3 }),
        disc(24, 24, 15.8, 'url(#ice)'),
        path('M6 16Q25 22 35 7L38 13Q24 24 6 19ZM9 23Q26 27 42 13L41 16Q21 30 9 23M10 36Q29 40 41 20L42 24Q29 44 13 39Z',
          { fill: night, opacity: 0.34, 'clip-path': 'url(#sphere)' }),
        detail(path('M8 16Q27 21 35 7M16 37Q29 38 41 22', { fill: 'none', stroke: tint, 'stroke-width': 0.7, 'clip-path': 'url(#sphere)' })),
        path('M2 24A22 6 0 0 0 46 24', { transform: rotate(-26, 24, 24), fill: 'none', stroke: pop, 'stroke-width': 3.1 }),
        path('M2 24A22 5 0 0 0 46 24', { transform: rotate(-26, 24, 24), fill: 'none', stroke: paper, 'stroke-width': 0.9 }),
        disc(36, 34, 4.6, 'url(#fire)'), disc(12, 10, 2.8, 'url(#fire)'), glint(12, 34, 3.5),
      );
  }
  const gradients = [
    radial('bg', 0.52, 0.48, 0.68, [[0, mid], [0.64, night], [1, field]]),
    radial('fire', 0.32, 0.2, 0.92, [[0, paper], [0.46, pop], [0.84, mid], [1, night]]),
  ];
  if (subject !== 'comet') gradients.push(
    radial('ice', 0.28, 0.2, 0.86, [[0, paper], [0.32, tint], [0.7, mid], [0.94, night], [1, tint]]),
  );
  if (subject === 'traveler') gradients.push(linear('sky', [[0, field], [0.42, mid], [0.62, tint], [1, night]]));
  if (subject === 'satellite') gradients.push(linear('panel', [[0, mid], [1, night]]));
  if (subject === 'crescent') gradients.push(linear('crater', [[0, mid], [1, pop]]));
  if (subject === 'comet' || subject === 'crescent' || subject === 'nebula') {
    gradients.push(radial('aura', 0.5, 0.5, 0.5, [[0, paper], [0.4, pop, 0.8], [1, pop, 0]]));
  }
  if (subject === 'giant') return { shapes, gradients, clips: [{ id: 'sphere', shape: disc(24, 24, 15.8, paper) }] };
  return { shapes, gradients };
}

// Hard facets and soft refractions share the same light direction.
export function facet(rand: Rand, _name: string, look: Look): Painted {
  const form = pick(rand, ['bloom', 'helix', 'kite', 'portal', 'fold', 'opals', 'cube', 'wave'] as const);
  look.form = form;
  const [night, mid, tint, pop] = pick(rand, inks);
  const glass = 'url(#glass)';
  const silk = 'url(#silk)';
  const opal = 'url(#opal)';
  const shapes = [backdrop(), oval(24, 42, 19, 3.2, 'url(#shadow)')];
  switch (form) {
    case 'bloom':
      for (let i = 0; i < 8; i++) {
        const transform = rotate(i * 45, 24, 24);
        shapes.push(
          path('M24 24Q6 12 24 4Q36 8 24 24Z', { fill: i % 2 ? glass : silk, transform }),
          path('M24 4Q16 12 24 24Q13 12 24 4', { fill: paper, opacity: 0.7, transform }),
          path('M24 4Q34 9 23 19L24 24Q36 8 24 4', { fill: night, opacity: 0.32, transform }),
        );
      }
      shapes.push(disc(24, 24, 8.5, night), disc(24, 24, 8, opal), glint(21, 21, 3.6), stroke('M25 30Q29 29 30 25', paper, 0.6));
      break;
    case 'helix':
      shapes.push(
        filled('M9 11C17 25 43 20 39 34L33 39C37 25 4 31 9 11', silk),
        filled('M33 9Q34 2 14 14L9 11Q25 -1 38 6Z', glass),
        filled('M38 6C47 24 3 25 16 40L9 38C-4 25 37 18 38 6', glass),
        filled('M9 38Q23 43 39 30L39 35Q25 49 9 38', silk),
        filled('M9 11Q14 16 21 18L17 20Q12 18 9 11M12 38Q13 33 21 29Q12 32 12 38', night, 0.31),
        filled('M38 6C38 19 1 25 9 38C-4 25 37 18 38 6M10 11Q24 1 36 6Q25 3 14 12Z', paper, 0.83),
        detail(stroke('M13 39Q26 42 38 32M29 25Q37 27 37 31', tint, 0.7)),
        glint(18, 24, 4.8),
      );
      break;
    case 'kite':
      shapes.push(
        filled('M24 3L41 19L24 42L7 19Z', glass), filled('M24 3L19 18L7 19Z', shade(tint, 0.49)),
        filled('M24 3L41 19L29 18Z', pop), filled('M19 18H29L24 42Z', silk),
        filled('M29 18L41 19L24 42Z', mid), filled('M24 42L13 24L19 18Z', tint),
        filled('M24 3L19 18L24 12L29 18ZM13 24L7 19L19 18ZM24 42L32 25L41 19Z', night, 0.29),
        filled('M24 3L35 18H29ZM24 12L19 18H29ZM24 42L19 18L24 27ZM24 3L15 12L20 12Z', paper, 0.46),
        stroke('M7 19L19 18H29L41 19M24 3L29 18L24 41', paper, 0.5),
        glint(17, 18, 5.5), glint(36, 31, 2.8, pop),
      );
      break;
    case 'portal':
      for (let i = 0; i < 5; i++) {
        shapes.push(rect({ x: 6 + i * 2.6, y: 6 + i * 2.6, width: 36 - 5.2 * i, height: 36 - 5.2 * i, rx: 5 - i * 0.6,
          transform: rotate(12 * i, 24, 24), fill: night, stroke: i % 2 ? silk : glass, 'stroke-width': 2.2 }));
      }
      shapes.push(disc(24, 24, 4.2, glass), glint(24, 24, 5.2), glint(38, 6, 3.5), glint(8, 37, 2.8, pop));
      break;
    case 'fold':
      shapes.push(
        filled('M3 9L24 17L40 7L31 34L14 41L17 26Z', glass),
        filled('M3 9L25 24L17 26Z', paper), filled('M25 24L40 7L31 34L14 41Z', silk),
        filled('M14 41L17 26L25 24Z', mid), filled('M17 26L46 17L31 34Z', glass),
        filled('M24 17L40 7L25 24Z', tint), filled('M31 34L46 17L40 30Z', pop),
        filled('M3 9L24 17L25 24M25 24L14 41L30 33ZM31 34L46 17L38 26Z', night, 0.32),
        filled('M17 26L30 28L46 17ZM14 41L21 28L17 26Z', paper, 0.48),
        stroke('M4 9.5L17 26L46 17M14 41L31 34L46 17M24 17L40 7', paper, 0.6), glint(25, 23.5, 3.7),
      );
      break;
    case 'opals':
      shapes.push(disc(28, 18, 14, opal), disc(14, 30, 10, opal), disc(33, 33, 7, opal),
        filled('M16 14Q22 1 35 10Q22 8 16 14ZM6 27Q10 18 18 24Q12 23 6 27ZM28 31Q32 25 37 30Q32 28 28 31Z', paper, 0.8),
        stroke('M39 16Q41 21 37 24M17 37Q21 35 21 31M35 38Q38 37 38 34', tint, 0.85),
        detail(stroke('M25 9L27 9M11 23L12 23M36 12L37 13', paper, 0.85)),
        glint(23, 12, 5), glint(10, 26, 3), glint(31, 31, 2), glint(9, 12, 3.3, pop));
      break;
    case 'cube':
      shapes.push(
        filled('M24 4L41 14V33L24 43L7 33V14Z', glass),
        filled('M7 14L24 24L41 14L24 4Z', silk), filled('M24 24L41 14V33L24 43Z', night, 0.46),
        filled('M24 12L34 18L24 24L14 18Z', night), filled('M14 18L24 24V35L14 29Z', mid),
        filled('M24 24L34 18V29L24 35Z', pop),
        filled('M7 14L24 4L41 14L24 8ZM7 14L24 24V28L7 16ZM24 43L41 33V30Z', paper, 0.42),
        filled('M14 18L24 12V24ZM14 29L24 24V35ZM24 35L34 18V29Z', night, 0.27),
        detail(stroke('M14 18L24 12L34 18V29L24 35L14 29Z', tint, 0.65)),
        stroke('M7 14V33L24 43L41 33V14', tint, 0.6),
        stroke('M7 14L24 24L41 14M24 24V42', paper, 0.8), glint(14, 18, 4),
      );
      break;
    case 'wave':
      shapes.push(
        filled('M1 29Q10 31 15 14C20 -3 38 11 28 29L23 35Q25 11 20 22Q9 45 1 29', glass),
        filled('M6 18Q14 14 19 28C27 49 41 36 44 23Q37 35 31 27C25 19 14 6 6 18', silk),
        filled('M13 37C26 43 26 7 45 11Q38 13 34 28Q28 46 13 37', glass),
        filled('M6 18Q15 10 24 26Q15 7 6 18M13 37Q22 45 33 22Q23 42 13 37', paper, 0.56),
        filled('M17 13Q25 4 29 21Q27 0 17 13M33 34Q40 34 44 23Q39 31 34 29Z', night, 0.32),
        detail(stroke('M3 30Q9 30 13 21M17 14Q19 7 25 10M17 38C27 38 29 12 43 11', paper, 0.65)),
        glint(33, 19, 4.5),
      );
  }
  return { shapes, gradients: [
    radial('bg', 0.39, 0.28, 0.82, [[0, mid], [0.63, night], [1, shade(night, -0.38)]]),
    radial('shadow', 0.5, 0.5, 0.5, [[0, shade(night, -0.77), 0.85], [1, night, 0]]),
    ...(form === 'opals' ? [] : [
      linear('glass', [[0, paper], [0.29, tint], [0.57, mid], [0.75, shade(mid, -0.39)], [0.96, pop], [1, paper]], 0, 0, 0.75, 1),
      linear('silk', [[0, paper], [0.38, pop], [0.76, mid], [0.9, shade(mid, -0.49)], [1, tint]], 1, 0, 0.25, 1),
    ]),
    ...(form === 'opals' || form === 'bloom' ? [
      radial('opal', 0.3, 0.25, 0.85, [[0, paper], [0.29, tint], [0.64, mid], [0.77, shade(mid, -0.44)], [0.94, pop], [1, paper]]),
    ] : []),
  ] };
}

export function monogram(rand: Rand, name: string, look: Look): Painted {
  const frame = pick(rand, ['seal', 'varsity', 'deco', 'ribbon'] as const);
  look.frame = frame;
  const [night, mid, tint, pop] = pick(rand, inks);
  const foil = 'url(#foil)';
  const enamel = 'url(#enamel)';
  const shapes = [backdrop()];
  const letters = initialsOf(name);
  switch (frame) {
    case 'seal':
      shapes.push(
        disc(24, 24, 21.6, night), disc(24, 24, 20.8, foil), disc(24, 24, 19.3, enamel),
        rim(24, 24, 17.3, foil, 0.65),
        filled('M15 11Q19 8 21 10Q19 12 15 11M33 11Q29 8 27 10Q29 12 33 11M15 37Q19 40 21 38Q19 36 15 37M33 37Q29 40 27 38Q29 36 33 37', foil),
        glint(24, 8, 3.8, paper), glint(24, 40, 3.8, pop),
        rim(24, 24, 18.4, tint, 0.25),
      );
      break;
    case 'varsity':
      shapes.push(
        filled('M0 14L48 2V33L0 45Z', paper), filled('M0 16L48 4V31L0 43Z', foil),
        filled('M0 18L48 6V29L0 41Z', mid),
        filled('M5 9L24 4L43 9V30Q40 39 24 45Q8 39 5 30Z', night),
        filled('M6.5 10L24 5.5L41.5 10V30Q38 38 24 43.5Q10 38 6.5 30Z', foil),
        filled('M8 11L24 7L40 11V30Q37 37 24 42Q11 37 8 30Z', enamel),
        filled('M16 33L24 36L32 33L24 40Z', foil), glint(24, 11, 3.5, pop),
        detail(stroke('M15 12H19M29 12H33', tint, 0.75)),
      );
      break;
    case 'deco':
      shapes.push(
        filled('M0 0H48L24 26ZM0 48H48L24 22Z', foil),
        filled('M0 3L24 14L48 3V45L24 34L0 45Z', night),
        filled('M3 36V12L24 4L45 12V36L24 44Z', foil), filled('M4.5 35V13L24 5.7L43.5 13V35L24 42.3Z', enamel),
        detail(stroke('M7 18V14L24 8L41 14V18M7 30V34L24 40L41 34V30', pop, 0.65)),
        filled('M12 14L21 12V14ZM36 14L27 12V14ZM12 34L21 36V34ZM36 34L27 36V34ZM24 9L26 13L24 15L22 13ZM24 39L26 35L24 33L22 35Z', foil),
      );
      break;
    case 'ribbon':
      shapes.push(
        disc(24, 24, 20, foil), disc(24, 24, 18.5, mid), disc(24, 24, 16.7, tint),
        filled('M3 17L40 6L45 30L8 42Z', foil),
        filled('M3 35L8 42V35ZM45 13L40 6V13Z', shade(mid, -0.46)),
        filled('M3 13H45V35H3Z', enamel),
        filled('M3 13H45V14H3ZM3 35H45V34H3Z', foil),
        filled('M5 16H12L5 17ZM43 32H36L43 31ZM5 32V29L6 32ZM43 16V19L42 16Z', tint),
      );
  }
  const serif = frame === 'seal' || frame === 'deco';
  // Count code points after case expansion. Allow extra room for wide capitals and full-width scripts.
  const units = Array.from(letters).reduce((width, ch) => width + (/[MW]|[^A-Z0-9?]/u.test(ch) ? 1.15 : 0.9), 0);
  const fontSize = Math.min(18, Math.round(29 / units));
  const baseline = 24 + Math.round(fontSize * (serif ? 0.66 : 0.7)) / 2;
  shapes.push({
    tag: 'text',
    attrs: {
      x: 24, y: baseline, 'text-anchor': 'middle', fill: paper,
      'font-family': serif ? 'Georgia, "Times New Roman", serif' : 'system-ui, sans-serif',
      'font-weight': serif ? 700 : 800, 'font-size': fontSize,
      'letter-spacing': '-0.025em',
    },
    text: letters,
  });
  return { shapes, gradients: [
    linear('bg', [[0, tint], [0.34, mid], [1, night]], 0, 0, 0.7, 1),
    linear('foil', [[0, pop], [0.23, paper], [0.44, pop], [0.69, shade(pop, -0.27)], [0.91, pop], [1, paper]], 0, 0, 0.76, 1),
    radial('enamel', 0.46, 0.18, 0.81, [[0, shade(mid, -0.37)], [0.72, night], [1, shade(night, -0.24)]]),
  ] };
}
