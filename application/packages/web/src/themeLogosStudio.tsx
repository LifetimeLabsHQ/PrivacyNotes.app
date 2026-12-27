import { useId, type ComponentType } from 'react';
import { ThemeTile } from './themeIconTile.tsx';
import type { StudioThemeLogoId } from './themeLogoResolver';
import type { ThemeLogoProps } from './themeLogos';

function EInkMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  return (
    <ThemeTile
      className={className} top="#FFFFFB" mid="#EAEAE5" bottom="#B5B5AF" dir="v"
      rim="#444442" rimOpacity={0.46} bevel={0.12} shade={0.1}
    >
      <path d="M20 16L75 10L91 84L23 93Z" fill="#A4A49E" />
      <path d="M12 10H65L84 29V89H12Z" fill="#272827" />
      <path d="M17 15H62L79 32V84H17Z" fill="#FAFAF8" />
      <path d="M62 31L79 48V32Z" fill="#DAD9D4" />
      <path d="M62 15L79 32H62Z" fill="#949591" />
      <circle cx="34" cy="31" r="10" fill="#222220" />
      <path d="M49 29H59V31H49ZM46 35H54V37H46Z" fill="#292927" />
      <path d="M17 57L31 43L42 53L59 35L79 57V63H17Z" fill="#92928E" />
      <path d="M17 54L34 48L49 57L67 45L79 53V64H17Z" fill="#272725" />
      <path d="M25 62L38 56L31 62ZM53 59L67 47L61 57Z" fill="#F4F4EF" />
      <path d="M24 71H72M24 78H53" fill="none" stroke="#343432" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M61 76H72V80H61Z" fill="#383733" />
    </ThemeTile>
  );
}

function MonoMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  return (
    <ThemeTile
      className={className} top="#000000" bottom="#000000" dir="v"
      rim="#808080" rimOpacity={0.72} bevel={0.12} shade={0.1}
    >
      <circle cx="49" cy="44" r="35" fill="#FFFFFF" />
      <circle cx="62" cy="33" r="29" fill="#000000" />
      <path d="M0 66H100V100H0Z" fill="#FFFFFF" />
      <path d="M0 66H100V70H0ZM6 75H94L66 79H32ZM26 85H73L53 89H45Z" fill="#000000" />
      <path d="M73 10L75 19L83 21L75 23L73 32L71 23L63 21L71 19Z" fill="#FFFFFF" />
      <circle cx="46" cy="30" r="2.5" fill="#FFFFFF" />
      <circle cx="81" cy="47" r="2" fill="#FFFFFF" />
      <path d="M52 43L54 37L56 43L62 45L56 47L54 53L52 47L46 45Z" fill="#FFFFFF" />
    </ThemeTile>
  );
}

function SimpleDarkMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const paper = `pn-simpledark-paper-${uid}`;

  return (
    <ThemeTile
      className={className} top="#35343E" mid="#1E1D24" bottom="#101015" dir="v"
      glow="#FFD89F" glowOpacity={0.14} glowY="41%"
      rim="#C9C3B3" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={paper} x2="0.25" y2="1">
          <stop stopColor="#FFF6D8" />
          <stop offset="1" stopColor="#C1BBAA" />
        </linearGradient>
      }
    >
      <ellipse cx="50" cy="82" rx="39" ry="7" fill="#0C0C11" />
      <path d="M10 72V29Q10 23 16 23H33L41 31H82Q87 31 87 36V63L81 74H13Z" fill="#82786C" />
      <g transform="rotate(11 54 44)">
        <rect x="26" y="15" width="51" height="58" rx="5" fill={`url(#${paper})`} />
        <path d="M30 15H71Q75 15 77 19L27 20Z" fill="#FFFDF5" />
        <path d="M57 19A11 11 0 1 0 69 33Q56 34 57 19" fill="#2B2930" />
        <path d="M35 33H43M35 40H47" fill="none" stroke="#8E887D" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M69 23L70 27L74 28L70 29L69 33L68 29L64 28L68 27Z" fill="#5D534E" />
      </g>
      <path d="M10 43Q10 39 15 39H39L45 46H88Q92 46 91 51L84 80H16Q10 80 10 74Z" fill="#55545E" />
      <path d="M10 46H38L44 52H91L84 80H16Q10 80 10 74Z" fill="#2A2A32" />
      <path d="M23 64H51M23 72H39" fill="none" stroke="#E1DBC2" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M14 46H37L43 52H87L43 54L37 48Z" fill="#575560" />
      <path d="M65 65L69 61L73 65L77 61L81 65L73 73Z" fill="#ADA694" />
      <path d="M15 76H85L84 80H16Z" fill="#0F0D15" />
    </ThemeTile>
  );
}

function HighContrastMark({ className, dark }: ThemeLogoProps & { dark: boolean }) {
  const ink = dark ? '#FFFFFF' : '#000000';
  const ground = dark ? '#000000' : '#FFFFFF';
  const accent = dark ? '#FFFF00' : '#0000CC';

  return (
    <ThemeTile className={className} top={ground} bottom={ground} rim={ink} bevel={0} shade={0}>
      <path d="M3 50Q21 17 50 17T97 50Q79 83 50 83T3 50" fill={ink} />
      <circle cx="50" cy="50" r="27" fill={ground} />
      <circle cx="50" cy="50" r="22" fill={accent} />
      <circle cx="50" cy="50" r="15" fill={ground} />
      <path d="M46 51A7 7 0 1 1 54 51L57 61H43Z" fill={ink} />
      <path d="M34 6H66V12H34ZM34 88H66V94H34Z" fill={accent} />
      <path d="M11 50L19 43V57ZM89 50L81 43V57Z" fill={ground} />
    </ThemeTile>
  );
}

function HighContrastLightMark(props: ThemeLogoProps) {
  return <HighContrastMark {...props} dark={false} />;
}

function HighContrastDarkMark(props: ThemeLogoProps) {
  return <HighContrastMark {...props} dark />;
}

function MidnightMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const gold = `pn-mi-g-${uid}`;
  const glow = `pn-mi-a-${uid}`;

  return (
    <ThemeTile
      className={className} top="#1C1916" mid="#0C0B0A" bottom="#020202" dir="d" glow="#E0A458" glowOpacity={0.34} glowY="50%" rim="#E0A458" rimOpacity={0.56} bevel={0.2} shade={0.3} scale={1}
      defs={
        <>
        <radialGradient id={glow} cx="50%" cy="50%" r="48%">
          <stop offset="0%" stopColor="#E0A458" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={gold} x1="15%" y1="10%" x2="85%" y2="90%">
          <stop offset="0%" stopColor="#FFF0B8" />
          <stop offset="50%" stopColor="#E0A458" />
          <stop offset="100%" stopColor="#8F5C1E" />
        </linearGradient>
              </>
      }
    >
<circle cx="50" cy="50" r="46" fill={`url(#${glow})`} />
      {/* Subtle midnight crescent moon cradling the nib */}
      <path
        d="M36 16 A36 36 0 1 0 84 64 A28 28 0 1 1 36 16 Z"
        fill={`url(#${gold})`}
        opacity="0.72"
      />
      {/* Sculpted fountain pen nib angled gracefully */}
      <g transform="rotate(34 54 48)">
        <path
          d="M54 10 L71 48 L63 72 H45 L37 48 Z"
          fill={`url(#${gold})`}
          stroke="#4A2E0B"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <line x1="54" y1="12" x2="54" y2="44" stroke="#1A120A" strokeWidth="2.6" strokeLinecap="round" />
        <circle cx="54" cy="46" r="4.8" fill="#1A120A" />
        <rect x="42" y="71" width="24" height="9" rx="2.5" fill="#2A2622" stroke="#E0A458" strokeWidth="1.8" />
      </g>
    </ThemeTile>
  );
}

function RoseMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const petal = `pn-rose-petal-${uid}`;
  const bud = `pn-rose-bud-${uid}`;

  return (
    <ThemeTile
      className={className} top="#FFF4EB" mid="#F6D3D6" bottom="#DBA6B5" dir="v"
      rim="#A33A5A" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <>
          <linearGradient id={petal} x2="0.25" y2="1">
            <stop stopColor="#FF9199" />
            <stop offset="0.5" stopColor="#D33661" />
            <stop offset="1" stopColor="#841035" />
          </linearGradient>
          <linearGradient id={bud} x2="0.25" y2="1">
            <stop stopColor="#FFB2B4" />
            <stop offset="1" stopColor="#E34265" />
          </linearGradient>
        </>
      }
    >
      <path d="M49 91Q19 96 7 65Q41 59 49 91M51 91Q75 56 95 61Q88 94 51 91" fill="#214F4A" />
      <path d="M7 65Q41 59 49 91ZM51 91Q75 56 95 61Z" fill="#528864" />
      <path d="M8 66L39 82L32 75ZM58 85L89 65L71 81Z" fill="#7CB06C" />
      <path d="M11 31Q17 19 30 23Q39 4 56 10Q74 11 79 27Q96 29 90 49C97 75 59 93 40 80Q10 76 11 57Q4 42 11 31" fill="#971038" />
      <path d="M19 30Q38 30 51 55Q65 79 81 67C69 91 19 84 11 50Q10 40 19 30" fill={`url(#${petal})`} />
      <path d="M30 26Q48 1 72 24Q48 16 30 43Q16 39 13 29Z" fill={`url(#${bud})`} />
      <path d="M32 39Q48 14 75 31Q82 47 54 58Z" fill="#B11B46" />
      <path d="M38 38C44 22 76 27 64 44Q61 30 46 39Q52 44 59 39Q55 54 38 38" fill="#FF96A2" />
      <path d="M88 31C85 56 52 43 43 69Q76 79 87 54Q92 45 88 31" fill={`url(#${petal})`} />
      <path d="M13 42Q31 47 43 66Q28 51 13 52ZM58 55Q69 48 79 47L70 52Z" fill="#FFD5CB" />
      <path d="M15 30Q28 29 30 26Q40 6 62 17Q45 13 33 30ZM15 45Q36 52 40 62L29 53Z" fill="#FFE3DD" />
      <path d="M40 41Q52 21 64 34Q55 28 40 41M44 69Q71 77 84 55Q75 80 44 69Z" fill="#F8798B" />
      <path d="M27 65L40 74L58 79Q36 79 27 65Z" fill="#7C1234" />
      <path d="M58 56Q70 47 80 48Q71 47 58 56Z" fill="#FFE4D7" />
    </ThemeTile>
  );
}

function FrostMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const aurora = `pn-fr-a-${uid}`;
  const ice = `pn-fr-i-${uid}`;

  return (
    <ThemeTile
      className={className} top="#0A183A" mid="#336187" bottom="#98DFE5" dir="v"
      glow="#5FC9FF" glowOpacity={0.23} glowY="36%"
      rim="#A5D7F5" rimOpacity={0.46} bevel={0.08} shade={0.14}
      defs={
        <>
          <linearGradient id={aurora} x1="0.4" y1="0" x2="0.56" y2="1">
            <stop stopColor="#4BCCFA" stopOpacity="0" />
            <stop offset="0.64" stopColor="#1DDCD8" stopOpacity=".48" />
            <stop offset="1" stopColor="#88FFE5" />
          </linearGradient>
          <linearGradient id={ice} x2="0.1" y2="1">
            <stop stopColor="#ABFBF8" />
            <stop offset="0.48" stopColor="#4395BF" />
            <stop offset="1" stopColor="#142945" />
          </linearGradient>
        </>
      }
    >
      <path d="M0 0H100V7C68 34 42 -7 0 41Z" fill={`url(#${aurora})`} />
      <path d="M0 41C42 -7 68 34 100 7C70 40 39 0 0 41" fill="#AFFFF3" />
      <path d="M0 0H44Q17 6 0 28Z" fill={`url(#${aurora})`} opacity=".55" />
      <path d="M66 22Q67 31 74 32Q67 33 66 42Q65 33 58 32Q65 31 66 22" fill="white" />
      <g fill="#D5FFFF">
        <circle cx="18" cy="31" r="1.1" />
        <circle cx="52" cy="26" r="1.5" />
        <circle cx="84" cy="24" r="1.2" />
        <circle cx="61" cy="8" r="0.9" />
      </g>
      <path d="M0 37Q18 10 45 12Q80 18 98 5Q64 23 40 17Q17 20 0 37" fill="#7AFFDA" opacity={0.25} />
      <path d="M0 53L13 41L26 53L45 42L58 55L83 36L100 51V72H0Z" fill="#81BFDD" />
      <path d="M53 63L83 36L78 50L84 46L90 54L100 57V70Z" fill="#E1FBFF" />
      <path d="M83 36L91 54L100 57V49ZM69 63L84 48L79 58L100 50V72H64Z" fill="#2B4B73" />
      <path d="M0 70V61L19 48L38 25L55 47L76 69Z" fill="#F3FFFF" />
      <path d="M38 25L43 45L50 50L49 56L60 68H78L56 47Z" fill="#588CB6" />
      <path d="M38 25L32 45L24 51L26 44L9 60L19 48ZM35 44L33 59L11 66Z" fill="#B3E5F3" />
      <path d="M0 55L12 59L31 48L17 65L36 53L43 58L39 46L62 68H0ZM48 42L70 65L55 59Z" fill="#223E63" />
      <path d="M38 25L44 42L53 49L46 41ZM69 51L83 36L76 47ZM12 49L22 42L18 48Z" fill="#D9FCFF" />
      <path d="M0 68H100V100H0Z" fill={`url(#${ice})`} />
      <path d="M19 69L38 91L57 69ZM68 69L82 77L99 69Z" fill="#225177" opacity=".68" />
      <path d="M0 60L45 71L0 75ZM100 56L62 71L100 73ZM0 78L40 88L0 96ZM100 78L55 94L100 101Z" fill="#0A203F" />
      <path d="M23 80L65 76L46 80ZM41 88L69 84L58 88ZM24 95L48 94L35 96Z" fill="#A7F0FF" />
      <path d="M34 69H68L51 71ZM60 82L80 80L68 83ZM41 89L61 88L52 90Z" fill="#E4FDFF" />
      <path d="M0 67L16 68L3 70ZM92 91L74 95L100 94Z" fill="#4D93B1" />
    </ThemeTile>
  );
}

function MintMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const leaf = `pn-mint-leaf-${uid}`;

  return (
    <ThemeTile
      className={className} top="#F3FFF4" mid="#CDEFD5" bottom="#83C7AA" dir="v"
      rim="#286E50" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={leaf} x2="0.25" y2="1">
          <stop stopColor="#6CD58B" />
          <stop offset="0.5" stopColor="#128060" />
          <stop offset="1" stopColor="#094B41" />
        </linearGradient>
      }
    >
      <path d="M32 93Q42 58 72 23M43 64L27 40M47 57L71 61" fill="none" stroke="#143F38" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M51 52Q44 35 57 22L62 23L65 16L71 17L75 11L91 8L89 27L85 30L86 36L80 37L78 44Q65 56 51 52" fill={`url(#${leaf})`} />
      <path d="M42 71Q15 70 13 51L16 48L10 43L11 37L6 27L22 27L27 32L31 30L38 37L42 36Q52 51 42 71" fill={`url(#${leaf})`} />
      <path d="M41 77Q63 44 93 68L83 79L76 79L73 84L65 82Q55 89 41 77" fill="#28664E" />
      <path d="M51 52L85 14L68 38L79 33L65 42ZM41 70L14 33L31 51L30 42L35 55ZM43 76Q72 62 87 69L63 71Z" fill="#B0EDA6" />
      <path d="M56 45L59 28L61 39ZM68 32L74 19L76 25ZM26 51L18 48L23 52L33 58ZM48 74L54 68L65 67L56 70Z" fill="#96FFC4" />
      <path d="M12 29H22L26 35ZM51 49L57 24L52 33ZM75 66L83 71H73Z" fill="#D0FFDB" opacity={0.48} />
      <circle cx="69" cy="25" r="5.5" fill="#C0FFDC" />
      <circle cx="67" cy="23" r="2" fill="#FFFFFF" />
      <circle cx="22" cy="76" r="4" fill="#EBFFFA" />
      <path d="M61 27Q64 34 74 29Q67 37 61 27Z" fill="#1D7556" opacity={0.74} />
      <circle cx="30" cy="61" r="2.8" fill="#F6FFFD" />
      <circle cx="79" cy="39" r="2" fill="#B2FFE0" />
    </ThemeTile>
  );
}

function EspressoMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const china = `pn-espresso-china-${uid}`;
  const coffee = `pn-espresso-coffee-${uid}`;

  return (
    <ThemeTile
      className={className} top="#563320" mid="#34211B" bottom="#180F12" dir="v"
      rim="#C9854C" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <>
          <linearGradient id={china} x2="0.25" y2="1">
            <stop stopColor="#FFF4D1" />
            <stop offset="0.5" stopColor="#E7BA87" />
            <stop offset="1" stopColor="#996238" />
          </linearGradient>
          <radialGradient id={coffee} cx="35%" cy="26%" r="78%">
            <stop stopColor="#EDB465" />
            <stop offset="0.5" stopColor="#BD642A" />
            <stop offset="1" stopColor="#60280D" />
          </radialGradient>
        </>
      }
    >
      <ellipse cx="52" cy="57" rx="43" ry="39" fill="#170F0E" />
      <circle cx="47" cy="50" r="42" fill="#9A5938" />
      <circle cx="47" cy="50" r="37" fill="#32160E" />
      <g transform="rotate(-33 47 50)">
        <rect x="71" y="40" width="28" height="21" rx="10" fill={`url(#${china})`} />
        <rect x="77" y="46" width="15" height="9" rx="4" fill="#422014" />
        <circle cx="47" cy="50" r="32" fill={`url(#${china})`} />
        <circle cx="47" cy="50" r="26" fill={`url(#${coffee})`} />
        <path d="M23 51Q23 28 45 26M50 26L55 27" fill="none" stroke="#EBAA62" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M47 70C41 56 23 55 26 41Q32 55 45 55Q19 36 37 33Q47 32 47 42Q54 26 62 36Q69 44 50 55Q60 55 68 42Q69 53 54 60Q48 62 47 70" fill="#FFE4AE" />
        <path d="M47 50Q51 55 63 47Q54 54 47 57Q39 53 34 46Z" fill="#9E4516" />
        <path d="M15 48Q17 18 43 18L34 21Q19 28 15 48M79 42H90L95 46L89 44Z" fill="#FFF2C8" />
        <circle cx="34" cy="39" r="1.4" fill="#FFF8D6" />
        <circle cx="66" cy="37" r="1.75" fill="#F4BB79" />
      </g>
      <path d="M64 88Q77 70 96 74Q92 93 71 97L68 93L84 81Z" fill="#D79454" />
      <path d="M11 32Q24 9 50 11M9 39L8 45" fill="none" stroke="#E5AB70" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity={0.76} />
      <path d="M71 82Q81 74 95 75L78 79Z" fill="#FAD498" />
    </ThemeTile>
  );
}

function LavenderMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const rows = `pn-lavender-rows-${uid}`;

  return (
    <ThemeTile
      className={className} top="#E8DFFF" mid="#FFD8DF" bottom="#A075C6" dir="v"
      rim="#6944B4" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={rows} x2="0.25" y2="1">
          <stop stopColor="#B291EE" />
          <stop offset="0.5" stopColor="#6034AD" />
          <stop offset="1" stopColor="#2E246A" />
        </linearGradient>
      }
    >
      <circle cx="68" cy="30" r="17" fill="#FFFBDE" />
      <path d="M0 34Q17 32 37 49Q70 32 100 38V61H0Z" fill="#C298C3" />
      <path d="M0 48Q30 37 57 52Q80 41 100 44V61H0Z" fill="#705690" />
      <path d="M0 35L22 38L14 39ZM16 23L46 21L36 23Z" fill="#F2CEED" />
      <path d="M55 57L59 30H67L72 57ZM55 30L63 23L71 30Z" fill="#382950" />
      <g transform="rotate(31 63 30)" fill="#382950">
        <path d="M63 11V49M44 30H82" stroke="#382950" strokeWidth="2" strokeLinecap="round" />
        <path d="M63 11H68L65 25H63ZM82 30V35L68 32V30ZM63 49H58L61 35H63ZM44 30V25L58 28V30Z" />
      </g>
      <rect x="61" y="39" width="4" height="6" rx="1" fill="#FFE6B4" />
      <circle cx="63" cy="30" r="2.3" fill="#FFCFA3" />
      <path d="M0 55Q49 48 100 54V100H0Z" fill="#48337D" />
      <path d="M0 57L48 54L0 75ZM0 81L52 55L19 100H0ZM28 100L56 55L52 100ZM65 100L60 55L92 100ZM100 90L65 55L100 60Z" fill={`url(#${rows})`} />
      <path d="M0 78L44 60L0 83ZM26 100L54 56L35 100ZM69 100L62 65L76 100ZM100 77L72 57L100 70Z" fill="#DCC2FF" />
      <path d="M0 66L40 56L21 63ZM14 96L42 66L30 84ZM39 96L50 78L45 96ZM75 75L92 87L82 83Z" fill="#E2BBFF" />
      <path d="M46 100L55 71L52 100ZM54 100L58 86L61 100Z" fill="#6D3F9C" />
      <path d="M10 85L12 83M31 89L33 86M38 81L40 78M87 75L90 77M67 86L68 89" fill="none" stroke="#F3CFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </ThemeTile>
  );
}

function PlumMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const plum = `pn-plum-plum-${uid}`;
  const flesh = `pn-plum-flesh-${uid}`;

  return (
    <ThemeTile
      className={className} top="#442452" mid="#73345F" bottom="#230F33" dir="v"
      glow="#FA64DC" glowOpacity={0.27} glowY="50%"
      rim="#E58FB8" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <>
          <radialGradient id={plum} cx="35%" cy="26%" r="78%">
            <stop stopColor="#F1A2CA" />
            <stop offset="0.5" stopColor="#924397" />
            <stop offset="1" stopColor="#301246" />
          </radialGradient>
          <linearGradient id={flesh} x2="0.25" y2="1">
            <stop stopColor="#FEE696" />
            <stop offset="0.5" stopColor="#FFA448" />
            <stop offset="1" stopColor="#E65444" />
          </linearGradient>
        </>
      }
    >
      <path d="M35 45Q42 23 69 9" fill="none" stroke="#A3853A" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M50 20Q77 4 91 30Q59 37 50 20" fill="#66874E" />
      <path d="M50 20Q79 8 91 30Z" fill="#B3CF7E" />
      <path d="M55 18L67 15L79 19L70 18Z" fill="#C9DC86" />
      <ellipse cx="50" cy="80" rx="42" ry="9" fill="#200D35" />
      <path d="M41 28C18 14 -1 45 14 70C34 104 76 68 63 39Q56 27 41 28" fill={`url(#${plum})`} />
      <path d="M36 28Q55 37 37 70Q49 35 36 28" fill="#49133C" />
      <path d="M16 47Q17 31 31 32Q22 37 16 47" fill="#FFDDF0" />
      <path d="M15 50Q18 22 38 31Q28 24 19 33Z" fill="#ED9BDE" />
      <path d="M38 75Q37 49 61 36L62 70Z" fill="#460D44" opacity={0.45} />
      <ellipse cx="68" cy="64" rx="26" ry="28" fill="#7B174C" />
      <g transform="rotate(28 68 62)">
        <ellipse cx="67" cy="61" rx="23" ry="26" fill={`url(#${flesh})`} />
        <ellipse cx="67" cy="62" rx="10" ry="14" fill="#8D4030" />
        <path d="M67 49Q77 61 67 76Q61 67 67 49" fill="#5B202D" />
        <path d="M48 59Q49 45 64 39Q54 48 48 59" fill="#FFD678" />
        <path d="M53 43Q66 30 79 41Q67 35 53 43M59 67Q62 76 71 76L65 78Z" fill="#FFDE8F" />
        <path d="M61 63Q62 50 69 50L65 54Z" fill="#BC6842" />
      </g>
      <circle cx="22" cy="39" r="2" fill="#FFF2CA" />
    </ThemeTile>
  );
}

function ApricotMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const fruit = `pn-apricot-fruit-${uid}`;

  return (
    <ThemeTile
      className={className} top="#FFF5DB" mid="#FFD5A9" bottom="#FA987C" dir="v"
      rim="#A9401B" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <radialGradient id={fruit} cx="35%" cy="26%" r="78%">
          <stop stopColor="#FFE587" />
          <stop offset="0.5" stopColor="#FF9E32" />
          <stop offset="1" stopColor="#D45126" />
        </radialGradient>
      }
    >
      <path d="M0 13Q32 6 51 33L87 6" fill="none" stroke="#864324" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M44 18Q74 10 93 34Q59 46 44 18M35 20Q13 13 4 34Q26 37 35 20" fill="#435E2F" />
      <path d="M44 18Q74 10 93 34ZM35 20Q26 37 4 34Z" fill="#86A444" />
      <path d="M7 31L32 21L23 26ZM50 18L81 27L66 25Z" fill="#BED270" />
      <ellipse cx="51" cy="86" rx="34" ry="6" fill="#DB6536" />
      <path d="M49 32C26 18 6 47 22 72C45 108 100 77 82 43Q71 23 49 32" fill={`url(#${fruit})`} />
      <path d="M47 32Q61 45 45 76Q56 44 41 31Z" fill="#FCB440" />
      <path d="M27 76Q64 99 84 55Q80 84 55 86Q43 89 27 76" fill="#DE5231" opacity={0.59} />
      <path d="M47 32Q65 47 47 83Q73 47 47 32" fill="#BA4224" />
      <path d="M24 55Q25 34 40 35Q30 41 24 55" fill="#FFF2A4" />
      <circle cx="71" cy="52" r="2" fill="#CF5623" />
      <circle cx="67" cy="60" r="1.4" fill="#CF5623" />
      <circle cx="74" cy="61" r="2.6" fill="#F47D22" />
      <path d="M54 32Q69 26 78 43L65 34ZM27 48L32 39L40 35Z" fill="#FFF7B3" />
      <circle cx="67" cy="48" r="1.8" fill="#FFE4A0" />
      <circle cx="62" cy="52" r="1.3" fill="#FFF0A9" />
    </ThemeTile>
  );
}

function ChristmasLightMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const red = `pn-xl-r-${uid}`;
  const fur = `pn-xl-f-${uid}`;
  const pom = `pn-xl-p-${uid}`;

  return (
    <ThemeTile
      className={className} top="#F8FBFF" mid="#E6EFF8" bottom="#CBDBEC" dir="v" glow="#FFFFFF" glowOpacity={0.52} glowY="40%" rim="#C4162A" rimOpacity={0.44} bevel={0.58} shade={0.14} scale={0.96}
      defs={
        <>
        <linearGradient id={red} x1="15%" y1="10%" x2="88%" y2="85%">
          <stop offset="0%" stopColor="#EB263B" />
          <stop offset="55%" stopColor="#C4162A" />
          <stop offset="100%" stopColor="#8A0C1C" />
        </linearGradient>
        <linearGradient id={fur} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#DCE7F3" />
        </linearGradient>
        <radialGradient id={pom} cx="38%" cy="34%" r="65%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="75%" stopColor="#E6EEF7" />
          <stop offset="100%" stopColor="#C4D3E3" />
        </radialGradient>
              </>
      }
    >
<path d="M22 24 L24 18 L26 24 L32 26 L26 28 L24 34 L22 28 L16 26 Z" fill="#D99B26" opacity="0.92" />
      <path
        d="M18 68 C22 34 41 16 65 18 C77 19 86 27 88 38 C80 35 72 37 68 43 C73 50 76 59 77 68 Z"
        fill={`url(#${red})`}
        stroke="#750A17"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path d="M30 57 C34 36 47 25 63 24" fill="none" stroke="#FF8D98" strokeWidth="3.2" strokeLinecap="round" opacity="0.55" />
      <path d="M62 63 C66 56 75 54 80 58 C76 64 69 66 62 64 Z" fill="#1F7A47" stroke="#114A2A" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="64" cy="63" r="3.4" fill="#E31B32" stroke="#7A0B18" strokeWidth="1.2" />
      <rect x="11" y="64" width="72" height="19" rx="9.5" fill={`url(#${fur})`} stroke="#9BB0C7" strokeWidth="2.2" />
      <path d="M20 71 Q32 68 44 71 Q58 68 72 71" fill="none" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" opacity="0.85" />
      <circle cx="84" cy="44" r="11" fill={`url(#${pom})`} stroke="#9BB0C7" strokeWidth="2.2" />
      <circle cx="80.5" cy="40.5" r="3.2" fill="#FFFFFF" opacity="0.85" />
    </ThemeTile>
  );
}

function ChristmasDarkMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const glow = `pn-xd-g-${uid}`;
  const red = `pn-xd-r-${uid}`;
  const fur = `pn-xd-f-${uid}`;
  const pom = `pn-xd-p-${uid}`;

  return (
    <ThemeTile
      className={className} top="#4F1521" mid="#350D15" bottom="#1B070C" dir="v" glow="#FFE6EB" glowOpacity={0.26} glowY="52%" rim="#FF6673" rimOpacity={0.56} bevel={0.22} shade={0.3} scale={0.96}
      defs={
        <>
        <radialGradient id={glow} cx="50%" cy="54%" r="48%">
          <stop offset="0%" stopColor="#FFE6EB" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#3A0E16" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={red} x1="15%" y1="10%" x2="88%" y2="85%">
          <stop offset="0%" stopColor="#FF4F60" />
          <stop offset="55%" stopColor="#D61C31" />
          <stop offset="100%" stopColor="#990F20" />
        </linearGradient>
        <linearGradient id={fur} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#E6EDF7" />
        </linearGradient>
        <radialGradient id={pom} cx="38%" cy="34%" r="65%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="75%" stopColor="#EEF3FA" />
          <stop offset="100%" stopColor="#CFDCEB" />
        </radialGradient>
              </>
      }
    >
<circle cx="50" cy="54" r="46" fill={`url(#${glow})`} />
      <path d="M22 24 L24 18 L26 24 L32 26 L26 28 L24 34 L22 28 L16 26 Z" fill="#FFE082" opacity="0.96" />
      <path
        d="M18 68 C22 34 41 16 65 18 C77 19 86 27 88 38 C80 35 72 37 68 43 C73 50 76 59 77 68 Z"
        fill={`url(#${red})`}
        stroke="#FFD5DC"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path d="M30 57 C34 36 47 25 63 24" fill="none" stroke="#FFA8B2" strokeWidth="3" strokeLinecap="round" opacity="0.65" />
      <path d="M62 63 C66 56 75 54 80 58 C76 64 69 66 62 64 Z" fill="#3AB56B" stroke="#185C34" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="64" cy="63" r="3.4" fill="#FF4F60" stroke="#7A0B18" strokeWidth="1.2" />
      <rect x="11" y="64" width="72" height="19" rx="9.5" fill={`url(#${fur})`} stroke="#FFFFFF" strokeWidth="1.8" />
      <circle cx="84" cy="44" r="11" fill={`url(#${pom})`} stroke="#FFFFFF" strokeWidth="1.8" />
      <circle cx="80.5" cy="40.5" r="3.2" fill="#FFFFFF" opacity="0.9" />
    </ThemeTile>
  );
}

function NewYearsEveMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const harbor = `pn-newyearseve-harbor-${useId().replace(/:/g, '')}`;

  return (
    <ThemeTile
      className={className} top="#130D34" mid="#62356B" bottom="#FC866B" dir="v"
      rim="#F8CC6C" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={harbor} x2="0.24" y2="1">
          <stop stopColor="#80385E" />
          <stop offset="0.52" stopColor="#502456" />
          <stop offset="1" stopColor="#25173C" />
        </linearGradient>
      }
    >
      <circle cx="38" cy="33" r="27" fill="#FF9030" opacity={0.14} />
      <path d="M38 8V20M38 46V58M13 33H25M51 33H63M20 15L28 23M48 43L54 48M20 51L28 43M48 23L56 15" fill="none" stroke="#FFCB55" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M38 17L42 29L54 33L42 37L38 49L34 37L22 33L34 29Z" fill="#FFF2AC" />
      <path d="M77 34V40M77 51V59M65 46H71M83 46H92M69 37L73 41M83 52L88 57M68 55L72 51M82 41L87 36" fill="none" stroke="#FF8576" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="78" cy="21" r="2.6" fill="#FFE794" />
      <circle cx="11" cy="43" r="2" fill="#FFE794" />
      <path d="M38 24L41 31L47 33L40 35L38 43L36 35L30 33L36 31ZM77 42L81 46L77 50L73 46Z" fill="#FFF3D2" />
      <path d="M64 16L67 11M10 19L13 22M18 9L22 12M85 26L89 22M90 53L94 57" fill="none" stroke="#FF9061" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 74V57H12V66H20V58H30V68H39V63H48V56L52 52L56 56V64H63V59H70V70H85V62H100V82H0Z" fill="#20152F" />
      <path d="M5 64H8M24 63H27M51 58H53M51 63H53M38 71H45M90 67H94" fill="none" stroke="#FFC66B" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 77H100V100H0Z" fill={`url(#${harbor})`} />
      <path d="M13 80H65L44 83L25 84ZM34 87H56L28 92ZM63 83L93 81L77 85ZM49 95L74 90H58Z" fill="#FFB971" />
      <path d="M0 77L34 78L14 80ZM61 87L93 85L85 88ZM44 94L57 92L48 96Z" fill="#FF8176" />
      <path d="M33 81L58 80L42 83ZM70 84H86L80 85Z" fill="#FBDFA2" />
    </ThemeTile>
  );
}

function CarbonCyanMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const inlay = `pn-carboncyan-inlay-${useId().replace(/:/g, '')}`;

  return (
    <ThemeTile
      className={className} top="#243746" mid="#101823" bottom="#02080F" dir="v"
      rim="#3CECFB" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={inlay} x2="0.24" y2="1">
          <stop stopColor="#0F3945" />
          <stop offset="0.52" stopColor="#08212E" />
          <stop offset="1" stopColor="#030F1C" />
        </linearGradient>
      }
    >
      <path d="M0 21L21 0H38L0 38ZM0 53L53 0H70L0 70ZM0 85L85 0H100L0 100ZM15 100L100 15V32L32 100ZM47 100L100 47V64L64 100ZM79 100L100 79V95L95 100Z" fill="#324554" />
      <path d="M0 5L95 100H72L0 28ZM5 0L100 95V72L28 0ZM41 0L100 59V38L62 0ZM0 41L59 100H38L0 62Z" fill="#050F18" opacity="0.65" />
      <path d="M50 7L87 28V72L50 93L13 72V28Z" fill={`url(#${inlay})`} />
      <path d="M50 10L84 30V70L50 90L16 70V30Z" fill="none" stroke="#12DDE9" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M14 28L50 8L87 28L50 13L18 31V61L14 72Z" fill="#B2FDFE" />
      <path d="M70 39L50 27L30 39V61L50 73L70 61" fill="none" stroke="#6DF7FD" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M50 35L63 43V57L50 65L37 57V43Z" fill="#05BACA" />
      <path d="M37 43L50 35L63 43L50 51Z" fill="#CEFFFF" />
      <path d="M50 51L63 43V57L50 65Z" fill="#117287" />
      <path d="M37 43L50 50V55L37 45ZM50 51L63 43L51 53V65H50Z" fill="#8DFFF3" />
      <path d="M20 70L50 86L80 70L50 90Z" fill="#047E9D" />
      <path d="M66 47L72 50L66 53Z" fill="#0AC7D4" />
    </ThemeTile>
  );
}

export const STUDIO_THEME_LOGOS: Record<StudioThemeLogoId, ComponentType<ThemeLogoProps>> = {
  carboncyan00: CarbonCyanMark,
  eink00000000: EInkMark,
  mono00000000: MonoMark,
  simpledark00: SimpleDarkMark,
  highcontrst1: HighContrastLightMark,
  highcontrst0: HighContrastDarkMark,
  midnightink0: MidnightMark,
  rosewater000: RoseMark,
  frost0000000: FrostMark,
  papermint000: MintMark,
  espresso0000: EspressoMark,
  lavender0000: LavenderMark,
  plum00000000: PlumMark,
  apricot00000: ApricotMark,
  christmaslt0: ChristmasLightMark,
  christmasdk0: ChristmasDarkMark,
  newyearseve0: NewYearsEveMark,
};
