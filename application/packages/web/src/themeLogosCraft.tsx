import { useId, type ComponentType } from 'react';
import { ThemeTile } from './themeIconTile.tsx';
import type { CraftThemeLogoId } from './themeLogoResolver';
import type { ThemeLogoProps } from './themeLogos';

function JackOLanternMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const pumpkin = `pn-jackolantern-pumpkin-${uid}`;
  const ember = `pn-jackolantern-ember-${uid}`;

  return (
    <ThemeTile
      className={className} top="#211630" mid="#563259" bottom="#FF8B37" dir="v"
      glow="#FF6724" glowOpacity={0.44} glowY="59%"
      rim="#FFAC43" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <>
          <radialGradient id={pumpkin} cx="35%" cy="26%" r="78%">
            <stop stopColor="#FFB832" />
            <stop offset="0.5" stopColor="#EF5C12" />
            <stop offset="1" stopColor="#A32A17" />
          </radialGradient>
          <linearGradient id={ember} x2="0.25" y2="1">
            <stop stopColor="#FFFBB5" />
            <stop offset="1" stopColor="#FFBD23" />
          </linearGradient>
        </>
      }
    >
      <circle cx="69" cy="26" r="17" fill="#FFCE7F" />
      <path d="M7 21Q15 19 20 24L21 21L23 24Q28 18 36 20Q32 22 32 27Q26 26 22 32Q18 27 13 28Q12 23 7 21ZM69 15L74 16L79 13L75 20Z" fill="#1B132D" />
      <path d="M0 66L14 51L22 64L86 61L96 48L100 57V100H0Z" fill="#2C1736" />
      <path d="M36 18L37 12L39 17L44 18L39 19L37 24L36 19L31 18ZM84 40L86 34L88 40L92 42L88 43L86 48L84 43L80 42Z" fill="#F7B55A" />
      <path d="M40 37Q45 18 65 15L66 22Q53 20 53 36Z" fill="#A57234" />
      <ellipse cx="50" cy="82" rx="42" ry="9" fill="#301525" />
      <path d="M51 33C15 15 0 59 21 79Q29 87 41 84Q54 90 64 84C103 86 97 17 51 33Z" fill={`url(#${pumpkin})`} />
      <path d="M43 32Q19 45 34 79Q11 48 43 32M57 32Q84 46 67 81Q92 47 57 32" fill="#AC2A15" />
      <path d="M11 54Q15 82 43 84Q22 91 11 68ZM90 47Q87 73 63 84Q87 81 90 47" fill="#921936" opacity={0.55} />
      <path d="M53 34Q69 27 76 38Q68 33 61 34L57 38ZM47 36L50 33L49 45Z" fill="#FFC64C" />
      <path d="M19 46L44 53Q29 69 19 46M81 46L56 53Q71 69 81 46M19 62L33 67L35 63L45 68V73L55 72L56 67L68 64L70 68L81 61Q56 103 19 62" fill="#441529" />
      <path d="M24 50L40 55Q30 62 24 50M76 50L60 55Q70 62 76 50M26 68L34 71L37 67L42 70V75H58L59 70L66 68L69 72L75 68Q52 94 26 68M50 54L55 63H45Z" fill={`url(#${ember})`} />
      <path d="M25 40Q33 30 44 34Z" fill="#FFC862" />
      <path d="M42 79L58 78Q51 84 42 79M29 53L35 55L31 56ZM71 53L65 55L69 56Z" fill="#FFFFBB" />
    </ThemeTile>
  );
}

function CandyCaneMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const holly = `pn-candycane-holly-${useId().replace(/:/g, '')}`;

  return (
    <ThemeTile
      className={className} top="#FFF9E9" mid="#FFDADF" bottom="#F496A0" dir="v"
      rim="#B62341" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={holly} x2="0.24" y2="1">
          <stop stopColor="#36976A" />
          <stop offset="0.52" stopColor="#125344" />
          <stop offset="1" stopColor="#093438" />
        </linearGradient>
      }
    >
      <g transform="rotate(27 50 50)">
        <path d="M44 88V37C44 11 78 12 78 35" fill="none" stroke="#9C1936" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round" opacity="0.23" />
        <path d="M40 86V34C40 7 74 8 74 32" fill="none" stroke="#C70C31" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M31 79L49 66V77L32 90ZM31 55L49 42V54L31 67ZM31 32L51 25L49 33L31 43ZM40 13Q44 8 53 6L58 24L52 26ZM68 9L77 16L63 27L59 24ZM65 32L82 26Q86 38 75 41Z" fill="#FFF9EB" />
        <path d="M35 84V35Q35 12 58 12" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" opacity="0.44" />
        <path d="M46 37L48 33L49 86Q47 94 41 95Q45 91 45 80ZM71 19L77 17Q90 35 75 41L79 31Z" fill="#870E3D" opacity={0.32} />
        <path d="M39 20Q44 13 49 13M65 14L69 16" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity={0.8} />
      </g>
      <path d="M45 60Q27 44 9 49Q17 54 12 60Q22 59 22 69Q38 71 45 60Q62 45 81 56Q71 59 75 68Q64 66 63 76Q48 73 45 60" fill={`url(#${holly})`} />
      <path d="M18 53L43 60L24 60ZM48 61L73 58L59 64Z" fill="#5BA765" />
      <circle cx="44" cy="62" r="8" fill="#A7082E" />
      <circle cx="52" cy="56" r="7" fill="#F23A3D" />
      <circle cx="50" cy="54" r="2" fill="#FFFFFF" />
      <path d="M16 53L37 59L24 58ZM54 61L73 56L61 61Z" fill="#78BC78" />
      <path d="M38 60Q38 54 45 55Z" fill="#FF7D76" />
      <circle cx="42" cy="60" r="1.5" fill="#FFF2EE" />
    </ThemeTile>
  );
}

function MarmaladeSandwichMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const jam = `pn-marmaladesandwich-jam-${uid}`;

  return (
    <ThemeTile
      className={className} top="#D6EDFF" mid="#95BAD8" bottom="#244C7C" dir="v"
      rim="#264A70" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={jam} x2="0.25" y2="1">
          <stop stopColor="#FFAA14" />
          <stop offset="0.5" stopColor="#EC4A06" />
          <stop offset="1" stopColor="#A33214" />
        </linearGradient>
      }
    >
      <path d="M0 50H100V100H0Z" fill="#FFFAE4" />
      <path d="M0 59H100V72H0ZM0 85H100V98H0ZM6 50H19V100H6ZM32 50H45V100H32ZM58 50H71V100H58ZM84 50H97V100H84Z" fill="#5889BE" opacity="0.65" />
      <ellipse cx="52" cy="83" rx="41" ry="8" fill="#16355B" opacity="0.42" />
      <path d="M11 57L58 24L94 57L90 75L37 89L11 74Z" fill="#672114" />
      <path d="M11 56L94 53V68L76 73V82Q72 88 68 82L67 75L36 83L11 69Z" fill={`url(#${jam})`} />
      <path d="M10 47L54 16L95 47L92 59L35 75L10 60Z" fill="#D6842E" />
      <path d="M10 48L36 59L35 75L10 60Z" fill="#A74616" />
      <path d="M38 67L86 52L84 55Z" fill="#FFCE76" />
      <path d="M10 47L46 14Q52 10 60 16L95 47L36 64Z" fill="#FFF0BF" />
      <path d="M22 46L51 21Q56 18 61 24L83 44L37 57Z" fill={`url(#${jam})`} />
      <path d="M37 42Q55 52 66 32M44 36L50 31" fill="none" stroke="#FFE16C" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M17 27Q17 13 33 12Q34 25 17 27" fill="#E57816" />
      <path d="M17 27Q7 26 9 13Q20 15 17 27" fill="#285D44" />
      <path d="M12 46L46 14Q52 10 60 16L50 15ZM26 46L38 37L30 45ZM48 50L68 46L53 51Z" fill="#FFF9DA" />
      <path d="M39 76L65 69L61 73L44 76ZM70 76Q75 78 72 83L70 82Z" fill="#FFBD4E" />
      <circle cx="54" cy="29" r="2" fill="#FFFEC2" />
    </ThemeTile>
  );
}

function HoneycombMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const cell = `pn-honeycomb-cell-${uid}`;

  return (
    <ThemeTile
      className={className} top="#FFF6CA" mid="#FFD676" bottom="#E69026" dir="v"
      rim="#995614" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <radialGradient id={cell} cx="35%" cy="26%" r="78%">
          <stop stopColor="#FFCA42" />
          <stop offset="0.5" stopColor="#E9970C" />
          <stop offset="1" stopColor="#A95008" />
        </radialGradient>
      }
    >
      <path d="M0 9L17 0L34 10V30L17 40L0 30ZM39 9L56 0L73 10V30L56 40L39 30ZM78 9L95 0L112 10V30L95 40L78 30ZM-18 44L0 34L17 44V64L0 74L-18 64ZM83 44L100 34L118 44V64L100 74L83 64ZM0 79L17 69L34 79V99L17 109L0 99ZM39 79L56 69L73 79V99L56 109L39 99ZM78 79L95 69L112 79V99L95 109L78 99Z" fill={`url(#${cell})`} />
      <path d="M0 9L17 0L34 10L17 4ZM40 10L56 0L72 10L56 4ZM1 79L17 69L34 79L17 73ZM81 10L95 1L99 4L95 4Z" fill="#FFF3B7" />
      <g transform="rotate(-28 50 50)">
        <path d="M67 50Q74 28 84 35M67 50Q63 29 72 26" fill="none" stroke="#43251A" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M45 52C-1 21 48 -4 50 39C65 -5 96 30 54 52Z" fill="#FFFDF3" />
        <path d="M46 47L25 24Q43 36 46 47M54 47L71 20Q68 37 54 47" fill="#B8DDDD" />
        <path d="M10 57C27 38 59 30 70 53C64 78 29 76 10 57Z" fill="#302027" />
        <path d="M20 49Q25 45 31 44Q24 56 30 67L22 64ZM42 41L52 42Q43 57 51 71L41 71Q33 58 42 41" fill="#FFCE29" />
        <circle cx="67" cy="54" r="14" fill="#302027" />
        <circle cx="71" cy="50" r="3" fill="#FFFFFF" />
        <path d="M14 59Q37 75 61 63L55 69Q34 77 14 59" fill="#FAC188" opacity={0.72} />
        <path d="M55 51Q60 39 72 43Q63 41 55 51" fill="#684337" />
        <path d="M23 48L28 46L25 51L21 53ZM44 43L50 41L46 46L40 47Z" fill="#FFF5B8" />
      </g>
      <path d="M79 67Q97 90 79 92Q60 91 79 67" fill="#96500B" />
      <circle cx="76" cy="83" r="2" fill="#FFE28A" />
      <path d="M79 70Q91 82 84 89Q87 83 79 70Z" fill="#FFDE6D" />
    </ThemeTile>
  );
}

function HazardMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  return (
    <ThemeTile
      className={className} top="#161616" mid="#080808" bottom="#000000" dir="v"
      rim="#FFD400" rimOpacity={0.46} bevel={0.12} shade={0.1}
    >
      <path d="M0 15L15 0H26L0 26ZM0 35L35 0H46L0 46ZM100 15L85 0H74L100 26ZM100 35L65 0H54L100 46Z" fill="#FFD400" />
      <path d="M50 12L91 84H9Z" fill="none" stroke="#FFD400" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M55 29L34 59H48L42 76L67 46H53Z" fill="#FFD400" />
      <path d="M20 91H28V94H20ZM32 91H47V94H32ZM53 91H68V94H53ZM72 91H80V94H72Z" fill="#FFD400" />
    </ThemeTile>
  );
}

function VoidAmethystMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const crystal = `pn-voidamethyst-crystal-${uid}`;

  return (
    <ThemeTile
      className={className} top="#131326" mid="#42266F" bottom="#0B0821" dir="v"
      glow="#8A52FF" glowOpacity={0.6} glowY="44%"
      rim="#C1A4FF" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={crystal} x2="0.25" y2="1">
          <stop stopColor="#FCE4FF" />
          <stop offset="0.5" stopColor="#B47AFF" />
          <stop offset="1" stopColor="#5022A8" />
        </linearGradient>
      }
    >
      <circle cx="65" cy="41" r="28" fill="#9A72FF" />
      <path d="M0 65L18 52L28 60L60 50L100 45V100H0Z" fill="#211544" />
      <path d="M0 0H40L24 8L19 24L13 15L0 54ZM100 0H72L84 14L88 28L100 40Z" fill="#0E0A26" />
      <path d="M9 49L20 41L39 60L44 85L22 79ZM28 40L52 11L68 33L59 86L39 90ZM62 66L80 39L92 44L87 68L61 88Z" fill={`url(#${crystal})`} />
      <path d="M28 40L45 45L39 90ZM68 33L58 42L59 86ZM80 39L79 57L61 88L87 68L92 44L79 57Z" fill="#6936BA" />
      <path d="M52 11L45 45L28 40ZM9 49L20 41L23 53ZM80 39L79 57L70 54Z" fill="#EDE0FF" />
      <path d="M52 11L68 33L58 42L45 45Z" fill="#965DFA" />
      <path d="M28 40L52 11L34 39L45 45ZM9 49L20 41L13 49L22 77ZM80 39L84 54L92 44L80 58Z" fill="#EFDFFF" />
      <path d="M45 45L52 61L58 42L51 78ZM65 66L78 55L63 81Z" fill="#592AAF" />
      <path d="M0 72L33 88L47 82L72 88L100 66V100H0Z" fill="#140D32" />
      <path d="M74 16L76 24L83 26L76 28L74 36L72 28L65 26L72 24ZM24 63L25 68L30 69L25 70L24 75L23 70L18 69L23 68Z" fill="#FFFFFF" />
      <path d="M0 78L20 86L33 88L18 92ZM56 90L75 93L100 73L79 83Z" fill="#5C418B" />
      <path d="M45 46L42 69M79 59L71 73M65 30L67 33L62 38" fill="none" stroke="#FFF6FF" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </ThemeTile>
  );
}

function TerminalMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const screen = `pn-terminal-screen-${useId().replace(/:/g, '')}`;

  return (
    <ThemeTile
      className={className} top="#254742" mid="#102725" bottom="#090E14" dir="v"
      rim="#63F2AB" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={screen} x2="0.24" y2="1">
          <stop stopColor="#122E2A" />
          <stop offset="0.52" stopColor="#061817" />
          <stop offset="1" stopColor="#030D12" />
        </linearGradient>
      }
    >
      <path d="M5 29L79 6Q85 5 87 12L96 54L21 83Z" fill="#4DBCA0" />
      <path d="M10 27L89 14L96 57L18 85Z" fill="#599480" />
      <rect x="9" y="23" width="82" height="63" rx="8" fill={`url(#${screen})`} />
      <rect x="9" y="23" width="82" height="63" rx="8" fill="none" stroke="#65F2B1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10 40V31Q10 24 18 24H82Q90 24 90 32V40Z" fill="#214136" />
      <circle cx="20" cy="32" r="3" fill="#FF7860" />
      <circle cx="30" cy="32" r="3" fill="#FFCE73" />
      <circle cx="40" cy="32" r="3" fill="#62DEAE" />
      <path d="M12 41H88V44H12Z" fill="#395E51" opacity={0.5} />
      <path d="M56 49H82V51H56ZM68 55H82V57H68Z" fill="#1A4034" />
      <path d="M25 50L42 62L25 74M53 74H72" fill="none" stroke="#2EF0A0" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" opacity="0.2" />
      <path d="M25 50L42 62L25 74M53 74H72" fill="none" stroke="#9AFFC3" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 100L35 92H94L100 100Z" fill="#4AA786" />
      <path d="M12 29Q13 25 19 25H68M75 25H81M89 72V78" fill="none" stroke="#CCFFE2" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity={0.7} />
      <path d="M14 88H88L80 91H27Z" fill="#59B892" opacity={0.55} />
    </ThemeTile>
  );
}

function OutrunMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const sun = `pn-outrun-sun-${uid}`;
  const vein = `pn-outrun-vein-${uid}`;

  return (
    <ThemeTile
      className={className} top="#170D40" mid="#AE2D9D" bottom="#200644" dir="v"
      glow="#FF338C" glowOpacity={0.4} glowY="48%"
      rim="#52E5FF" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <>
          <linearGradient id={sun} x2="0.25" y2="1">
            <stop stopColor="#FFEE78" />
            <stop offset="1" stopColor="#FF347D" />
          </linearGradient>
          <linearGradient id={vein} x2="0.25" y2="1">
            <stop stopColor="#332372" />
            <stop offset="1" stopColor="#110824" />
          </linearGradient>
        </>
      }
    >
      <path d="M0 51H100V100H0Z" fill={`url(#${vein})`} />
      <circle cx="50" cy="39" r="29" fill={`url(#${sun})`} />
      <path d="M21 34H79M21 40H79M22 46H78M24 52H76" fill="none" stroke="#982084" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M24 29Q31 12 51 10L39 14Z" fill="#FCE394" />
      <path d="M11 20L12 14L14 20L19 22L14 23L12 28L11 23L6 22ZM81 16L82 13L83 16L86 17L83 18L82 21L81 18L78 17Z" fill="#DC97FF" />
      <path d="M0 22L22 47L34 39L52 56L79 37L88 41L100 28V62H0Z" fill="#52209A" />
      <path d="M0 33L29 49L38 44L53 57L83 43L87 51L100 39V61H0Z" fill="#1C124B" />
      <path d="M0 62L43 58L0 66ZM100 63L57 58L100 67ZM30 77L0 94V84ZM70 77L100 94V84Z" fill="#3FEBFF" />
      <path d="M19 100L36 81L27 100ZM81 100L64 81L73 100ZM12 75L0 79V76ZM88 75L100 79V76Z" fill="#F934AF" />
      <path d="M36 85L46 84H54L64 85L76 100H73L63 90H37L27 100H24Z" fill="#522C98" />
      <path d="M16 68L23 65L31 52H69L77 65L84 68L81 85H70V81H30V85H19Z" fill="#100923" />
      <path d="M23 66L31 52H69L77 66L66 55H34Z" fill="#DD3CAF" />
      <path d="M30 64L36 57H64L70 64Z" fill="#8234DD" />
      <path d="M19 68H43V75H23ZM57 68H81L77 75H57Z" fill="#FD3757" />
      <path d="M24 71H39M61 71H76" fill="none" stroke="#FFCE83" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M40 79H60" fill="none" stroke="#54FFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19 77H33L27 79H20ZM68 77H81L80 79H72Z" fill="#F5479C" />
      <path d="M22 66L31 52H44L32 54ZM60 52H69L74 61L68 54Z" fill="#FC94E0" />
      <path d="M38 58H47L41 63H33ZM53 58H57L51 63H47Z" fill="#56F8FE" />
    </ThemeTile>
  );
}

function SailclothMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const sail = `pn-sc-s-${uid}`;
  const sea = `pn-sc-w-${uid}`;

  return (
    <ThemeTile
      className={className} top="#FFFBE8" mid="#FFEAC3" bottom="#FFB977" dir="v"
      rim="#1F6F78" rimOpacity={0.42} bevel={0.34} shade={0.06}
      defs={
        <>
          <linearGradient id={sail} x2="0.8" y2="1">
            <stop stopColor="#37B3AA" />
            <stop offset="0.6" stopColor="#086977" />
            <stop offset="1" stopColor="#053248" />
          </linearGradient>
          <linearGradient id={sea} x2="0.22" y2="1">
            <stop stopColor="#27B4AC" />
            <stop offset="1" stopColor="#09526D" />
          </linearGradient>
        </>
      }
    >
      <circle cx="76" cy="33" r="16.5" fill="#FF9047" />
      <path d="M7 29Q12 26 16 30Q18 24 25 24Q19 26 17 34Q13 29 7 29M72 12Q76 10 79 12Q81 8 87 9Q82 10 80 15Z" fill="#134558" />
      <path d="M54 8Q44 8 33 14L54 14Z" fill="#E6512D" />
      <path d="M54 10V70" stroke="#0B4053" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M49 19Q30 29 19 45Q31 41 44.5 42Q44 29 49 19ZM16 51Q13 56 12 64Q29 59 49 65Q46 57 45 48Q30 46 16 51Z" fill={`url(#${sail})`} />
      <path d="M49 19Q36 30 31 42.4Q38 41.5 44.5 42Q44 29 49 19M29 48Q27 55 27 61.8Q39 61.5 49 65Q46 57 45 48Q37 47 29 48" fill="#063B50" opacity=".44" />
      <path d="M58 20Q79 36 88 56L59 62Q72 46 58 20" fill={`url(#${sail})`} />
      <path d="M61 24Q70 46 62 58Q75 49 61 24M22 42Q31 30 45 22L33 32ZM14 56L17 51L38 48L20 53Z" fill="#FFF8D3" opacity={0.7} />
      <path d="M58 20Q73 30 84 47L72 34Z" fill="#FFB152" />
      <path d="M6 67Q48 73 94 59L76 79H23Z" fill="#092E42" />
      <path d="M14 70Q47 75 86 64Q52 78 14 70" fill="#E99B56" />
      <path d="M12 68L49 70L28 71ZM44 77L81 69L75 73Z" fill="#FFFDCE" />
      <path d="M0 68C31 97 69 64 100 69V100H0Z" fill="#FFFAE8" />
      <path d="M0 72C34 98 66 65 100 73V100H0Z" fill={`url(#${sea})`} />
      <path d="M0 83Q18 97 61 82T100 79V100H0Z" fill="#06364F" />
      <path d="M19 88Q31 87 50 81Q35 90 19 88M58 91Q77 80 100 85Q84 85 58 91" fill="#74E0CD" />
      <path d="M1 75Q18 87 41 84Q19 91 1 75M65 78Q86 71 100 74L93 76Z" fill="#92F8E5" />
    </ThemeTile>
  );
}

function RisographMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  return (
    <ThemeTile
      className={className} top="#FFF8DC" mid="#F6EBCF" bottom="#EDD8A9" dir="v"
      rim="#CF0074" rimOpacity={0.46} bevel={0.12} shade={0.1}
    >
      <circle cx="65" cy="33" r="24" fill="#FF3977" />
      <path d="M48 15L80 15M42 20H87M40 25H88M40 30H88" fill="none" stroke="#E61861" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 59Q13 62 21 43Q43 0 83 32Q45 24 47 56Q48 73 100 63V100H0Z" fill="#1E9E98" />
      <path d="M4 72Q20 68 31 38Q21 75 4 72" fill="#FFE5B7" />
      <path d="M42 26Q62 13 83 32Q48 25 47 49Q36 40 42 26" fill="#492563" />
      <path d="M0 82C32 82 22 32 60 32C26 43 54 97 100 67V100H0Z" fill="#143F6D" />
      <path d="M0 80Q21 74 31 45Q23 91 0 88ZM41 54Q52 85 100 61L100 74Q55 94 41 54" fill="#FFEBCB" />
      <path d="M3 99L36 76Q62 96 100 76V100ZM10 10H24V13H10ZM16 5H19V19H16Z" fill="#FF367B" />
      <circle cx="24" cy="25" r="3" fill="#092E59" />
      <circle cx="16" cy="33" r="2" fill="#159698" />
      <path d="M8 100L35 80L42 84L20 100Z" fill="#E52667" />
      <path d="M63 35Q70 34 77 36L65 37ZM44 69Q60 84 92 72Q68 87 44 69" fill="#161C51" />
      <circle cx="30" cy="14" r="1.7" fill="#02A0A0" />
      <circle cx="86" cy="56" r="2.5" fill="#062C60" />
    </ThemeTile>
  );
}

function ZenGardenMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const stone = `pn-zg-s-${uid}`;
  const leaf = `pn-zg-l-${uid}`;

  return (
    <ThemeTile
      className={className} top="#32373D" mid="#222529" bottom="#141619" dir="v" glow="#6BBF45" glowOpacity={0.28} glowY="46%" rim="#6BBF45" rimOpacity={0.52} bevel={0.18} shade={0.34} scale={0.96} dx={-1.5} dy={-5}
      defs={
        <>
        <radialGradient id={stone} cx="35%" cy="28%" r="70%">
          <stop offset="0%" stopColor="#B8C0C4" />
          <stop offset="52%" stopColor="#6E767C" />
          <stop offset="100%" stopColor="#383D42" />
        </radialGradient>
        <linearGradient id={leaf} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#A6ED7E" />
          <stop offset="100%" stopColor="#468C2A" />
        </linearGradient>
              </>
      }
    >
{/* Subtle raked Zen garden gravel ripple arcs at base */}
      <path d="M12 84 Q50 93 88 84" fill="none" stroke="#7A8288" strokeWidth="2.4" strokeLinecap="round" opacity="0.65" />
      <path d="M22 91 Q50 97 78 91" fill="none" stroke="#5D646B" strokeWidth="2" strokeLinecap="round" opacity="0.55" />
      {/* Balanced stack of 3 sculpted river stones */}
      <ellipse cx="48" cy="72" rx="31" ry="13" fill={`url(#${stone})`} stroke="#25282C" strokeWidth="1.8" />
      <ellipse cx="46" cy="51" rx="22" ry="11" fill={`url(#${stone})`} stroke="#25282C" strokeWidth="1.8" />
      <ellipse cx="49" cy="33" rx="14" ry="8.5" fill={`url(#${stone})`} stroke="#25282C" strokeWidth="1.8" />
      {/* Soft top catchlights on each stone */}
      <path d="M31 66 Q44 62 57 65" fill="none" stroke="#DCE2E5" strokeWidth="2" strokeLinecap="round" opacity="0.45" />
      <path d="M34 46 Q45 43 55 46" fill="none" stroke="#DCE2E5" strokeWidth="1.8" strokeLinecap="round" opacity="0.45" />
      {/* Fresh moss-green bamboo/bonsai sprig sprouting beside the cairn */}
      <path d="M67 60 C72 47 75 34 83 22" fill="none" stroke="#6BBF45" strokeWidth="2.8" strokeLinecap="round" />
      <path d="M74 44 C77 32 86 25 93 26 C90 36 82 43 74 44 Z" fill={`url(#${leaf})`} stroke="#2B591A" strokeWidth="1.3" />
      <path d="M71 52 C64 43 63 32 69 25 C75 33 76 44 71 52 Z" fill={`url(#${leaf})`} stroke="#2B591A" strokeWidth="1.3" />
    </ThemeTile>
  );
}

function CityPopMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const pool = `pn-cp-p-${uid}`;
  const sun = `pn-cp-s-${uid}`;

  return (
    <ThemeTile
      className={className} top="#6855BD" mid="#FF98B1" bottom="#FFD9A0" dir="v"
      rim="#291B66" rimOpacity={0.36} bevel={0.12} shade={0.06}
      defs={
        <>
          <linearGradient id={pool} x2="0" y2="1">
            <stop stopColor="#6BF6FC" />
            <stop offset="0.45" stopColor="#118FDB" />
            <stop offset="1" stopColor="#124099" />
          </linearGradient>
          <linearGradient id={sun} x2="0" y2="1">
            <stop stopColor="#FFFCE6" />
            <stop offset="1" stopColor="#FFCD79" />
          </linearGradient>
        </>
      }
    >
      <circle cx="65" cy="42" r="20" fill={`url(#${sun})`} />
      <path d="M66 15L89 11L73 15ZM39 45H69L46 48ZM100 28L74 32H100" fill="#FFDFED" opacity=".8" />
      <path d="M0 51H14V44H25V52H36V50H40V54H68V46H76V51H80V37H88V46H93V41H100V63H0Z" fill="#7655A9" />
      <path d="M18 47H21V50H18ZM39 52H40V54H39ZM60 49H69V51H60ZM92 46H96V49H92Z" fill="#FFB995" />
      <path d="M0 58H35L45 54H53V58H78V54H86V50H100V64H0Z" fill="#413886" />
      <path d="M82 40H86M82 44H86M88 53H98" stroke="#FFCDAD" strokeWidth="1.7" />
      <path d="M0 62H100V100H0Z" fill="#FF9CB5" />
      <path d="M0 65H100M0 87L47 62M67 62L45 100M17 62L0 68" stroke="#DE6992" strokeWidth="1.2" />
      <path d="M48 69H103V102H-8Z" fill={`url(#${pool})`} stroke="#FFF3E7" strokeWidth="2.5" />
      <path d="M53 74H80L62 76ZM34 88L68 84L55 88ZM63 94L100 87V90Z" fill="#94F2FF" />
      <path d="M0 72L39 70L15 78L0 81Z" fill="#B34C89" />
      <path d="M2 93L48 69H56ZM58 66L90 65L87 66Z" fill="#FFCCE6" />
      <path d="M33 91L44 90L38 92ZM70 80L94 75L85 79Z" fill="#B8FCFE" />
      <g fill="#171B54">
        <path d="M7 75Q12 43 33 28L36 29Q18 51 17 74Z" />
        <path d="M33 31Q21 41 4 39Q12 27 28 28Q18 24 7 22Q17 14 30 23Q22 16 24 7Q35 10 35 23Q43 8 57 12Q43 18 39 26Q54 20 62 33Q50 30 40 31Q53 37 48 49Q41 37 35 35Q39 45 30 51Q33 40 30 36Z" />
        <path d="M0 84V66Q5 66 9 74L6 63Q11 64 14 71Q20 64 25 64L18 73Q25 70 30 71Z" />
      </g>
      <path d="M85 57L86 61L90 62L86 63L85 67L84 63L80 62L84 61ZM36 74L37 78L41 79L37 80L36 84L35 80L31 79L35 78Z" fill="#FFFEF5" />
      <path d="M18 43Q22 32 30 32Q22 36 18 43M39 30Q54 24 59 31Q53 27 39 30M19 51L25 44L18 56Z" fill="#635797" />
      <circle cx="68" cy="60" r="1.5" fill="#FFF1C4" />
    </ThemeTile>
  );
}

function GraveyardFogMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const stone = `pn-graveyardfog-stone-${useId().replace(/:/g, '')}`;

  return (
    <ThemeTile
      className={className} top="#12251F" mid="#839F83" bottom="#132522" dir="v"
      rim="#B7D88C" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={stone} x2="0.24" y2="1">
          <stop stopColor="#69857A" />
          <stop offset="0.52" stopColor="#425E57" />
          <stop offset="1" stopColor="#253E3A" />
        </linearGradient>
      }
    >
      <circle cx="65" cy="31" r="21" fill="#DFF6B9" />
      <path d="M0 33L19 55L46 43L73 58L100 40V91H0Z" fill="#506758" />
      <path d="M0 16L8 24L6 5L13 2L17 27L30 15L24 28L42 23L18 38L13 76H0ZM100 10L92 33L81 21L91 44L89 67H100Z" fill="#162D29" />
      <path d="M43 30H58L51 32ZM68 17L90 15L85 17Z" fill="#96B78A" />
      <path d="M53 27L60 29L65 24L63 32ZM72 36L78 38L83 35L80 42Z" fill="#1C2828" />
      <path d="M0 58Q37 44 100 57Q54 53 17 64ZM30 68Q64 58 100 64Z" fill="#A7BFA7" opacity="0.8" />
      <g transform="rotate(-8 42 62)">
        <path d="M21 84V49C21 21 62 21 62 49V84Z" fill="#15292B" />
        <path d="M26 82V50Q26 30 46 33Q59 35 59 50V81Z" fill={`url(#${stone})`} />
        <path d="M26 69V49Q26 32 44 33Q29 36 30 53Z" fill="#77988B" />
        <path d="M40 44H44V69H40ZM32 51H52V55H32Z" fill="#263F39" />
        <path d="M43 43V67M34 51H52" fill="none" stroke="#DAF5BC" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <path d="M27 81L21 64L28 71L33 62L34 76Z" fill="#485F4C" />
      <path d="M0 72Q42 83 100 69V100H0Z" fill="#0F201F" />
      <path d="M67 73V57L75 51L83 57V73ZM65 73H85V77H65Z" fill="#15292B" />
      <rect x="70" y="59" width="10" height="13" rx="1" fill="#FFE496" />
      <path d="M73 72L75 62L78 72Z" fill="#FA8A43" />
      <path d="M0 87Q31 73 80 88Q25 81 0 95ZM57 94Q74 86 100 89Z" fill="#8CAA99" />
      <path d="M66 57L75 51L83 57" fill="none" stroke="#FFD782" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 89L46 85L31 89ZM71 42L96 40L89 43Z" fill="#91B1A5" />
    </ThemeTile>
  );
}

function CranberryMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const berry = `pn-cranberry-berry-${uid}`;

  return (
    <ThemeTile
      className={className} top="#432138" mid="#310F21" bottom="#130A18" dir="v"
      rim="#E77485" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <radialGradient id={berry} cx="35%" cy="26%" r="78%">
          <stop stopColor="#FFAC99" />
          <stop offset="0.5" stopColor="#E53155" />
          <stop offset="1" stopColor="#750728" />
        </radialGradient>
      }
    >
      <path d="M31 56Q52 42 77 9M61 69Q60 39 64 26" fill="none" stroke="#FFDAC5" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M55 36Q9 41 12 8Q46 3 55 36M62 33Q74 12 97 25Q83 50 62 33" fill="#387052" />
      <path d="M13 9Q42 6 55 36ZM62 33Q75 13 97 25Z" fill="#83AF61" />
      <path d="M14 11L45 27L26 22ZM70 31L94 25L86 30Z" fill="#A3D57D" />
      <ellipse cx="50" cy="83" rx="37" ry="8" fill="#140A1C" />
      <circle cx="30" cy="51" r="21" fill={`url(#${berry})`} />
      <circle cx="69" cy="55" r="22" fill={`url(#${berry})`} />
      <path d="M22 69Q40 34 64 49L75 70L55 80Z" fill="#490C35" opacity={0.48} />
      <circle cx="45" cy="70" r="24" fill={`url(#${berry})`} />
      <path d="M15 41L21 42L25 36L26 43L32 46L25 47L22 53L21 46ZM70 39L75 44L82 42L78 48L82 53L75 51L69 55L71 48L65 44ZM36 74L43 72L46 65L48 73L55 74L49 78L49 84L43 79L36 81L40 77Z" fill="#721536" />
      <path d="M32 63Q36 50 48 53Q38 56 32 63M53 51Q54 41 63 41Z" fill="#FFD6BD" />
      <circle cx="18" cy="72" r="2" fill="#FFFFFF" />
      <circle cx="88" cy="21" r="2" fill="#FFFFFF" />
      <circle cx="80" cy="84" r="3" fill="#FFFFFF" />
      <path d="M28 36Q37 30 45 41L39 37ZM63 75Q60 87 50 90Q62 85 63 75M82 63L89 54L86 63Z" fill="#FFCECE" />
      <circle cx="36" cy="57" r="2" fill="#FFFDD6" />
      <circle cx="59" cy="45" r="1.5" fill="#FFE4D9" />
    </ThemeTile>
  );
}

function CyberGridOledMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const gate = `pn-cybergridoled-gate-${uid}`;

  return (
    <ThemeTile
      className={className} top="#080016" mid="#18002E" bottom="#000000" dir="v"
      glow="#790DDA" glowOpacity={0.32} glowY="43%"
      rim="#A843FF" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={gate} x2="0.25" y2="1">
          <stop stopColor="#F6CDFF" />
          <stop offset="0.5" stopColor="#B451FF" />
          <stop offset="1" stopColor="#4414C8" />
        </linearGradient>
      }
    >
      <path d="M8 44A42 42 0 0 1 92 44V76H8Z" fill={`url(#${gate})`} />
      <path d="M16 44A34 34 0 0 1 84 44V73H16Z" fill="#0D0426" />
      <path d="M24 45A26 26 0 0 1 76 45V67H24Z" fill="#7B2BDD" />
      <path d="M29 45A21 21 0 0 1 71 45V67H29Z" fill="#050016" />
      <path d="M50 24L63 46L50 59L37 46Z" fill="#E8ABFF" />
      <path d="M50 24V59L37 46Z" fill="#9F36FF" />
      <path d="M37 46L50 42L63 46L50 59Z" fill="#5003AE" />
      <path d="M37 46L50 24L43 42L50 42ZM50 24L63 46L56 39Z" fill="#EAA9FF" />
      <path d="M11 41Q11 18 36 9M67 11Q81 17 87 34M27 45Q28 28 41 25" fill="none" stroke="#C872FF" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" opacity={0.75} />
      <path d="M0 64H100V100H0Z" fill="#000000" />
      <path d="M0 64H100M0 72H100M0 84H100M50 64V100M42 64L13 100M58 64L87 100M33 64L0 80M67 64L100 80" fill="none" stroke="#A33CF5" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M26 64H74" fill="none" stroke="#E8AAFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M25 62H76V65H25ZM44 74L50 66L56 74L50 72Z" fill="#F7CCFF" />
      <path d="M41 77L50 83L59 77L50 80Z" fill="#B53EFF" />
    </ThemeTile>
  );
}

function RgbMadnessMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  return (
    <ThemeTile
      className={className} top="#000000" mid="#000000" bottom="#000000" dir="v"
      rim="#FFFFFF" rimOpacity={0.46} bevel={0.12} shade={0.1}
    >
      <path d="M9 11L68 53H40L53 79L38 86L25 60L9 76Z" fill="#FF0000" />
      <path d="M37 11L96 53H68L81 79L66 86L53 60L37 76Z" fill="#0000FF" />
      <path d="M23 11L82 53H54L67 79L52 86L39 60L23 76Z" fill="#00FF00" />
      <path d="M23 21L68 53H40L53 79L49 81L39 60L26 72L23 66Z" fill="#FFFF00" />
      <path d="M37 21L82 53H54L67 79L63 81L53 60L37 76Z" fill="#00FFFF" />
      <path d="M37 31L68 53H40L49 72L43 68L39 60L37 62Z" fill="#FFFFFF" />
      <path d="M68 13H75V20H68ZM82 13H89V20H82ZM75 20H82V27H75ZM68 27H75V34H68ZM82 27H89V34H82Z" fill="#FF03E7" />
      <path d="M12 84H18V90H12ZM18 78H24V84H18Z" fill="#00F7FF" />
      <path d="M80 80H86V86H80ZM86 74H92V80H86Z" fill="#FF1B33" />
    </ThemeTile>
  );
}

function Bauhaus1919Mark({ className = 'w-full h-full' }: ThemeLogoProps) {
  return (
    <ThemeTile
      className={className} top="#FFF9E9" mid="#F4E8CC" bottom="#E1CBA4" dir="v"
      rim="#222333" rimOpacity={0.46} bevel={0.12} shade={0.1}
    >
      <circle cx="32" cy="34" r="24" fill="#E13723" />
      <path d="M41 81V38A24 24 0 0 1 89 38V81H76V38A11 11 0 0 0 54 38V81Z" fill="#153E94" />
      <path d="M16 49H41V58H31Q21 58 16 49" fill="#A3291A" />
      <path d="M9 79H22V66H35V53H48V40H61V90H9Z" fill="#131F33" />
      <path d="M61 50A20 20 0 0 1 61 90Z" fill="#F7B526" />
      <path d="M64 57H75V60H64ZM64 65H79V68H64Z" fill="#F4E4C8" />
      <path d="M8 41H94M15 8V94M74 8V92" fill="none" stroke="#122137" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15 84H53M41 65H53M28 74H53" fill="none" stroke="#FFEBCE" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="15" cy="41" r="3.6" fill="#141C2C" />
      <circle cx="74" cy="41" r="3.6" fill="#141C2C" />
      <path d="M22 16H36V21H22Z" fill="#203D76" />
    </ThemeTile>
  );
}

function TerracottaMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const field = `pn-tc-f-${uid}`;
  const tree = `pn-tc-t-${uid}`;

  return (
    <ThemeTile
      className={className} top="#EA7650" mid="#FFCF90" bottom="#FFEFCF" dir="v"
      rim="#97381E" rimOpacity={0.44} bevel={0.14} shade={0.05}
      defs={
        <>
          <linearGradient id={field} x2="0.25" y2="1">
            <stop stopColor="#FFBB55" />
            <stop offset="1" stopColor="#C7421C" />
          </linearGradient>
          <linearGradient id={tree} x2="1" y2="0">
            <stop stopColor="#728038" />
            <stop offset="0.5" stopColor="#294D31" />
            <stop offset="1" stopColor="#103730" />
          </linearGradient>
        </>
      }
    >
      <circle cx="27" cy="29" r="19" fill="#FFF2C8" />
      <path d="M0 42L35 38H0ZM100 23L46 27H100Z" fill="#FFF4D1" opacity=".72" />
      <path d="M0 41Q22 42 58 57Q85 42 100 41V72H0Z" fill="#DB7847" />
      <path d="M0 61Q37 54 100 46V71H0Z" fill="#B5512D" />
      <path d="M0 53Q30 59 100 53V76H0Z" fill="#7B853E" />
      <g fill={`url(#${tree})`}>
        <path d="M68 65C60 58 65 24 71 10C76 24 80 56 70 65Z" />
        <path d="M81 62C74 52 80 31 85 19C89 34 93 56 83 62Z" />
        <path d="M11 62Q5 56 13 30Q21 54 14 62Z" />
      </g>
      <path d="M65 50L71 15L69 45ZM79 53L85 25L83 45ZM10 53L13 35L12 51Z" fill="#B4C35A" />
      <path d="M21 67V46L36 34L52 46V67Z" fill="#FFFADE" />
      <path d="M50 46H66V65H50Z" fill="#EF9559" />
      <path d="M35 33H54L71 48H51Z" fill="#D3431C" />
      <path d="M17 48L35 32H54L57 35H39L54 48H48L35 38L23 48Z" fill="#8E2C19" />
      <path d="M50 48H66V52L50 50Z" fill="#BB4D22" />
      <path d="M30 67V56A5 5 0 0 1 40 56V67ZM54 52H58V59H54ZM61 52H64V59H61Z" fill="#352A20" />
      <circle cx="35" cy="45" r="2.4" fill="#AD4929" />
      <path d="M22 49L35 39L50 49L35 42ZM23 51H26V64H23Z" fill="#FFC47B" />
      <path d="M46 35L58 45M52 35L63 45" fill="none" stroke="#FFA468" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 68Q43 59 100 64V100H0Z" fill={`url(#${field})`} />
      <path d="M36 63C40 68 83 72 64 83C56 88 41 93 37 100H12C20 89 51 85 56 80C64 73 32 69 33 63Z" fill="#FFE9B1" />
      <path d="M0 57Q20 59 39 76Q16 72 0 76ZM100 55Q76 55 57 67Q87 60 100 72Z" fill="#485E2A" />
      <path d="M0 71Q19 69 39 76Q15 79 0 94ZM100 71Q72 83 51 100H100Z" fill="#153D2D" />
      <path d="M100 76Q78 83 63 100H75Q82 89 100 82ZM0 77L21 76L0 83Z" fill="#7F9139" />
      <path d="M42 67Q76 74 64 83L58 86Q79 75 42 67M10 74L29 74L18 75Z" fill="#FFE69F" />
      <path d="M53 94L70 83L65 89Z" fill="#FFCE81" />
    </ThemeTile>
  );
}

function DarkSideMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const glass = `pn-darkside-glass-${uid}`;

  return (
    <ThemeTile
      className={className} top="#080714" mid="#240F39" bottom="#05050F" dir="v"
      rim="#9232B0" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={glass} x2="0.25" y2="1">
          <stop stopColor="#A2F8FF" />
          <stop offset="0.5" stopColor="#4939A5" />
          <stop offset="1" stopColor="#30134F" />
        </linearGradient>
      }
    >
      <circle cx="50" cy="50" r="46" fill="#30184B" />
      <circle cx="50" cy="50" r="41" fill="#0C0A19" />
      <path d="M49 10L79 72L27 85L14 62Z" fill={`url(#${glass})`} />
      <path d="M49 10L52 64L27 85Z" fill="#190F35" />
      <path d="M52 64L79 72L27 85Z" fill="#593F93" />
      <path d="M49 10L79 72L27 85L14 62ZM14 62L52 64L49 10" fill="none" stroke="#FFEFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M49 10L44 46L49 41L53 61ZM21 63L52 64L32 68ZM50 19L68 64L60 53Z" fill="#AD82FC" />
      <path d="M0 58L33 48" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M33 46L62 31L69 48L33 50Z" fill="#C2FFFF" />
      <path d="M61 30L100 13V24L63 34Z" fill="#FF3772" />
      <path d="M63 34L100 24V35L65 38Z" fill="#FF962B" />
      <path d="M65 38L100 35V46L67 42Z" fill="#FFF458" />
      <path d="M67 42L100 46V57L69 46Z" fill="#4DFCA3" />
      <path d="M69 46L100 57V68L71 50Z" fill="#34BDFF" />
      <path d="M71 50L100 68V80L73 54Z" fill="#BE46FA" />
      <path d="M35 36L37 45L45 47L37 50L35 59L32 50L24 47L32 45Z" fill="#FFFFFF" />
      <path d="M1 56L26 49M62 31L99 14M72 53L99 79" fill="none" stroke="#FFEFFF" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" opacity={0.85} />
      <path d="M40 75L70 71L47 77Z" fill="#F5D4FF" />
    </ThemeTile>
  );
}

function BackroomsMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const wall = `pn-backrooms-wall-${uid}`;

  return (
    <ThemeTile
      className={className} top="#A89C55" mid="#FBEBAA" bottom="#A68338" dir="v"
      rim="#4B421B" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={wall} x2="0.25" y2="1">
          <stop stopColor="#FFF7A2" />
          <stop offset="1" stopColor="#C39D50" />
        </linearGradient>
      }
    >
      <path d="M0 0H100L68 34H29Z" fill="#8C7834" />
      <path d="M0 14H100M0 27H100M17 0L37 34M84 0L62 34" fill="none" stroke="#D8C580" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21 5H78L68 17H32ZM41 23H60L57 28H44Z" fill="#FFFCD7" />
      <path d="M0 100L31 59H69L100 100Z" fill="#8C6429" />
      <path d="M17 91L39 70H60L82 92L64 75H38Z" fill="#745732" />
      <path d="M30 39H70V65H30Z" fill="#44391F" />
      <path d="M44 42H57V68H44Z" fill="#150F0C" />
      <path d="M26 32H73V66H59V40H43V66H26Z" fill={`url(#${wall})`} />
      <path d="M0 4L34 34V66L0 94Z" fill="#E2C967" />
      <path d="M100 0L68 34V66L100 99Z" fill="#8A7334" />
      <path d="M0 69L34 59V66L0 94Z" fill="#6D592D" />
      <path d="M0 0L18 10V80L0 91Z" fill="#FDE78B" />
      <path d="M100 10L80 20V81L100 91Z" fill="#E7CF73" />
      <path d="M80 20L74 30V75L80 81Z" fill="#51441D" />
      <path d="M5 17L9 19V84L5 86ZM13 22L15 23V80L13 82ZM85 22L88 20V82L85 80ZM93 16L96 15V87L93 85Z" fill="#BD964C" />
      <path d="M17 10L18 10V80L17 80ZM80 20H82V80H80Z" fill="#FFF2A2" />
      <path d="M45 69H55L69 100H28Z" fill="#FFE395" />
      <circle cx="51" cy="39" r="2" fill="#E93625" />
      <path d="M39 82L61 82L62 84H38ZM34 92H65L66 94H32Z" fill="#C9A456" />
      <path d="M46 69H54L55 72H45Z" fill="#FFF9C5" />
    </ThemeTile>
  );
}

export const CRAFT_THEME_LOGOS: Record<CraftThemeLogoId, ComponentType<ThemeLogoProps>> = {
  bauhaus19190: Bauhaus1919Mark,
  terracotta00: TerracottaMark,
  darkside0000: DarkSideMark,
  backrooms000: BackroomsMark,
  jackolantern: JackOLanternMark,
  candycane000: CandyCaneMark,
  marmaladesan: MarmaladeSandwichMark,
  honeycomb000: HoneycombMark,
  hazard000000: HazardMark,
  voidamethyst: VoidAmethystMark,
  terminal0000: TerminalMark,
  outrun000000: OutrunMark,
  sailcloth000: SailclothMark,
  risograph000: RisographMark,
  zengarden000: ZenGardenMark,
  citypop00000: CityPopMark,
  graveyardfog: GraveyardFogMark,
  cranberry000: CranberryMark,
  cybergridole: CyberGridOledMark,
  rgbmadness00: RgbMadnessMark,
};
