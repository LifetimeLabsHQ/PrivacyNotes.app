import { useId, type ComponentType } from 'react';
import { ThemeTile } from './themeIconTile.tsx';
import type { PopThemeLogoId } from './themeLogoResolver';
import type { ThemeLogoProps } from './themeLogos';

function DeLoreanDmc12Mark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const aura = `pn-dm-a-${uid}`;
  const steel = `pn-dm-s-${uid}`;
  const glass = `pn-dm-g-${uid}`;
  const flame = `pn-dm-f-${uid}`;
  const flux = `pn-dm-x-${uid}`;

  return (
    <ThemeTile
      className={className} top="#EBF1F7" mid="#CFD9E4" bottom="#A9BACB" dir="v" glow="#5EEBFF" glowOpacity={0.34} glowY="52%" rim="#006394" rimOpacity={0.5} bevel={0.56} shade={0.14} scale={0.96}
      defs={
        <>
        <radialGradient id={aura} cx="50%" cy="54%" r="46%">
          <stop offset="0%" stopColor="#38E4FF" stopOpacity="0.34" />
          <stop offset="68%" stopColor="#429AC4" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#CFD8E2" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={steel} x1="15%" y1="10%" x2="85%" y2="90%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="48%" stopColor="#D6DFE9" />
          <stop offset="100%" stopColor="#7C8C9E" />
        </linearGradient>
        <linearGradient id={glass} x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stopColor="#243344" />
          <stop offset="100%" stopColor="#0E141C" />
        </linearGradient>
        <linearGradient id={flame} x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stopColor="#FFD154" />
          <stop offset="42%" stopColor="#FF6B1A" />
          <stop offset="100%" stopColor="#B51D23" />
        </linearGradient>
        <linearGradient id={flux} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#006394" />
          <stop offset="50%" stopColor="#5EEBFF" />
          <stop offset="100%" stopColor="#006394" />
        </linearGradient>
              </>
      }
    >
{/* Subtle 1.21-gigawatt cyan charge behind the car */}
      <circle cx="50" cy="54" r="45" fill={`url(#${aura})`} />
      {/* Twin 88 MPH burning tire trails sweeping forward */}
      <path d="M21 74 H34 L29 92 L9 92 Z" fill={`url(#${flame})`} />
      <path d="M66 74 H79 L91 92 L71 92 Z" fill={`url(#${flame})`} />
      <path d="M25 76 H31 L27 89 L18 89 Z" fill="#FFE680" opacity="0.82" />
      <path d="M69 76 H75 L82 89 L73 89 Z" fill="#FFE680" opacity="0.82" />
      {/* Wide rear/front tires */}
      <rect x="18" y="66" width="15" height="13" rx="3" fill="#11161D" />
      <rect x="67" y="66" width="15" height="13" rx="3" fill="#11161D" />
      {/* Open gullwing doors - unmistakable DMC-12 winged silhouette */}
      <path
        d="M36 27 L9 17 L6 25 L26 40 L33 38 Z"
        fill={`url(#${steel})`}
        stroke="#11161D"
        strokeWidth="2.3"
        strokeLinejoin="round"
      />
      <path
        d="M64 27 L91 17 L94 25 L74 40 L67 38 Z"
        fill={`url(#${steel})`}
        stroke="#11161D"
        strokeWidth="2.3"
        strokeLinejoin="round"
      />
      {/* Open gullwing underside window frames & glowing cyan flux strips */}
      <path d="M12 22.5 L31 32.5" stroke="#11161D" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M88 22.5 L69 32.5" stroke="#11161D" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M10 19.5 L34 28" stroke="#38E4FF" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M90 19.5 L66 28" stroke="#38E4FF" strokeWidth="1.6" strokeLinecap="round" />
      {/* Roof, smoked windshield & tiny Flux Capacitor Y glow inside cabin */}
      <path
        d="M34 26 H66 L74 45 H26 Z"
        fill={`url(#${glass})`}
        stroke="#11161D"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path d="M35 26 H65" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
      {/* Glowing Flux Capacitor Y inside the windshield */}
      <path
        d="M46 33 L50 37.5 L54 33 M50 37.5 V42.5"
        fill="none"
        stroke="#FFD154"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="50" cy="37.5" r="1.6" fill="#FFFFFF" />
      {/* Sculpted brushed stainless-steel wedge hood & front fenders */}
      <path
        d="M25 45 H75 L86 56 L84 71 H16 L14 56 Z"
        fill={`url(#${steel})`}
        stroke="#11161D"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      {/* Crisp Giugiaro hood creases & top specular highlight */}
      <path d="M33 46.5 L28 55 M67 46.5 L72 55" stroke="#6E7F91" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M27 47.5 H73" stroke="#FFFFFF" strokeWidth="1.4" opacity="0.85" />
      {/* Glowing exterior cyan flux coils hugging both front fenders */}
      <path d="M13 54.5 L25 49.5" stroke={`url(#${flux})`} strokeWidth="3.2" strokeLinecap="round" />
      <path d="M87 54.5 L75 49.5" stroke={`url(#${flux})`} strokeWidth="3.2" strokeLinecap="round" />
      {/* Matte-black DMC front grille & quad rectangular headlights */}
      <rect x="18" y="55.5" width="64" height="10.5" rx="2" fill="#11161D" />
      <rect x="20.5" y="58" width="7.5" height="5.5" rx="1" fill="#E8FAFF" stroke="#38E4FF" strokeWidth="1" />
      <rect x="29.5" y="58" width="7.5" height="5.5" rx="1" fill="#E8FAFF" stroke="#38E4FF" strokeWidth="1" />
      <rect x="63" y="58" width="7.5" height="5.5" rx="1" fill="#E8FAFF" stroke="#38E4FF" strokeWidth="1" />
      <rect x="72" y="58" width="7.5" height="5.5" rx="1" fill="#E8FAFF" stroke="#38E4FF" strokeWidth="1" />
      {/* Brushed silver DMC grille badge */}
      <rect x="43" y="59" width="14" height="3.6" rx="0.9" fill="#DCE5EE" />
      {/* Lower bumper turn lamps & blue/gold OUTATIME plate hint */}
      <rect x="19" y="67.2" width="7.5" height="2.6" rx="0.8" fill="#FF6B1A" />
      <rect x="73.5" y="67.2" width="7.5" height="2.6" rx="0.8" fill="#FF6B1A" />
      <rect x="42" y="67" width="16" height="5.6" rx="1" fill="#006394" stroke="#11161D" strokeWidth="1.2" />
      <line x1="45" y1="69.8" x2="55" y2="69.8" stroke="#FFD154" strokeWidth="1.8" strokeLinecap="round" />
    </ThemeTile>
  );
}

function HothMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const hull = `pn-ht-h-${uid}`;
  const snow = `pn-ht-s-${uid}`;
  const sky = `pn-ht-k-${uid}`;

  return (
    <ThemeTile
      className={className} top="#F4F8FC" mid="#DFEAFA" bottom="#BBD0E4" dir="v" glow="#FFFFFF" glowOpacity={0.55} glowY="34%" rim="#6989A8" rimOpacity={0.5} bevel={0.58} shade={0.12} scale={0.95}
      defs={
        <>
        <radialGradient id={sky} cx="50%" cy="42%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.92" />
          <stop offset="70%" stopColor="#BFD6E8" stopOpacity="0.52" />
          <stop offset="100%" stopColor="#7D9CBA" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={hull} x1="15%" y1="10%" x2="85%" y2="90%">
          <stop offset="0%" stopColor="#7C91A3" />
          <stop offset="48%" stopColor="#4B5B67" />
          <stop offset="100%" stopColor="#2A353E" />
        </linearGradient>
        <linearGradient id={snow} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#9EBAD4" />
        </linearGradient>
              </>
      }
    >
{/* Crisp icy arctic glow */}
      <circle cx="50" cy="46" r="44" fill={`url(#${sky})`} />
      {/* Back legs (darker depth plane) */}
      <path d="M35 51 L31 66 L26 80 L33 80 L38 66 L41 51 Z" fill="#2D3943" />
      <path d="M56 51 L60 66 L66 80 L73 80 L67 65 L62 51 Z" fill="#2D3943" />
      {/* Armored main AT-AT body + side panel hatch */}
      <path
        d="M20 26 L56 24 L65 33 L62 53 L23 53 L16 42 Z"
        fill={`url(#${hull})`}
        stroke="#222B33"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M23 28 L55 26.5 L61 33 L21 34 Z" fill="#B8CBE0" opacity="0.45" />
      <rect x="30" y="36" width="21" height="10" rx="1.5" fill="#2E3A44" stroke="#8CA3B8" strokeWidth="1.2" />
      {/* Articulated neck & iconic angled command head */}
      <rect x="61" y="34" width="9" height="9" rx="1.5" fill="#35424D" />
      <path
        d="M68 29 L84 31 L88 41 L82 47 L68 45 Z"
        fill={`url(#${hull})`}
        stroke="#222B33"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {/* Glowing crimson cockpit viewport slit & chin laser cannons */}
      <rect x="77" y="34.5" width="7.5" height="3" rx="1" fill="#EF4444" />
      <line x1="84" y1="43.5" x2="94" y2="44.5" stroke="#2D3943" strokeWidth="2.4" strokeLinecap="round" />
      <line x1="82" y1="46.5" x2="91" y2="47.5" stroke="#2D3943" strokeWidth="2" strokeLinecap="round" />
      {/* Front armored legs + circular knee joints & wide snow feet */}
      <path
        d="M25 51 L21 67 L17 82 L26 82 L29 67 L33 51 Z"
        fill={`url(#${hull})`}
        stroke="#222B33"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M47 51 L51 67 L55 82 L64 82 L60 67 L55 51 Z"
        fill={`url(#${hull})`}
        stroke="#222B33"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <circle cx="25" cy="67" r="3.4" fill="#A4B8CC" stroke="#222B33" strokeWidth="1.3" />
      <circle cx="55.5" cy="67" r="3.4" fill="#A4B8CC" stroke="#222B33" strokeWidth="1.3" />
      <path d="M13 82 H30 L28 86 H15 Z" fill="#34424E" />
      <path d="M51 82 H68 L66 86 H53 Z" fill="#34424E" />
      {/* Icy Hoth snowdrift ridge at base */}
      <path
        d="M8 86 Q32 79 54 84 T92 84 Q80 93 50 93 Q20 93 8 86 Z"
        fill={`url(#${snow})`}
        stroke="#6B8BA8"
        strokeWidth="1.8"
      />
    </ThemeTile>
  );
}

function HyruleMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const field = `pn-hyrule-field-${useId().replace(/:/g, '')}`;

  return (
    <ThemeTile
      className={className} top="#A6E8CB" mid="#FFE9A1" bottom="#70AB4F" dir="v"
      rim="#EED06D" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={field} x2="0.24" y2="1">
          <stop stopColor="#4B8426" />
          <stop offset="0.52" stopColor="#245B30" />
          <stop offset="1" stopColor="#103C34" />
        </linearGradient>
      }
    >
      <circle cx="50" cy="39" r="27" fill="#FFED9E" />
      <path d="M0 39L15 29L43 55L79 37L100 46V73H0Z" fill="#638F69" />
      <path d="M0 21L32 18L24 22H0ZM94 27L71 26L100 23Z" fill="#FFFEE4" />
      <path d="M19 68L28 54V37H24L32 23L39 37H36V48H42V25H38L50 5L62 25H58V45H64V33H61L70 19L78 33H74V55L83 67Z" fill="#174D42" />
      <path d="M46 24V60H56V24L50 8Z" fill="#0C3932" />
      <path d="M50 6V23H60ZM32 24V53L36 49V37H39ZM70 20V53L74 51V33H78Z" fill="#23745A" />
      <path d="M50 29L42 43H58ZM42 43L34 57H50ZM58 43L50 57H66Z" fill="#FFDB4E" />
      <path d="M50 29V43H42ZM42 43V57H34ZM58 43V57H50Z" fill="#FFF6A4" />
      <path d="M0 51Q28 52 71 73L100 67V100H0Z" fill="#A6C93F" />
      <path d="M0 81Q58 51 100 55V100H0Z" fill="#4E913A" />
      <path d="M0 67L45 81L76 70L100 71V100H0Z" fill={`url(#${field})`} />
      <path d="M48 62Q88 66 62 75Q29 83 58 100H35Q9 84 56 73Q74 69 48 62" fill="#FFE187" />
      <path d="M0 70Q15 67 34 75L28 78ZM70 83Q89 70 100 71L100 75Z" fill="#71A738" />
      <path d="M43 80Q21 87 39 100H44Q24 87 43 80" fill="#FFFAAD" />
    </ThemeTile>
  );
}

function KokiriForestMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const door = `pn-kokiriforest-door-${useId().replace(/:/g, '')}`;

  return (
    <ThemeTile
      className={className} top="#164231" mid="#80C54E" bottom="#D0EF85" dir="v"
      glow="#FFDC62" glowOpacity={0.25} glowY="65%"
      rim="#7DDD64" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={door} x2="0.24" y2="1">
          <stop stopColor="#FFF8BA" />
          <stop offset="0.52" stopColor="#FFD154" />
          <stop offset="1" stopColor="#FF932B" />
        </linearGradient>
      }
    >
      <path d="M41 0H90L53 87H17Z" fill="#B9FF9C" />
      <path d="M0 9L17 4L28 60L48 86H0ZM100 12L85 7L74 68L61 87H100Z" fill="#205638" />
      <path d="M14 86Q48 76 32 30L13 9L37 20L47 0H57L56 22L86 9L66 35Q58 72 91 88Z" fill="#50291F" />
      <path d="M35 82Q51 47 41 34Q60 41 51 71L66 86Z" fill="#91502E" />
      <path d="M0 0H100V23L75 28L65 22L54 32L30 27L15 34L0 27Z" fill="#174428" />
      <path d="M0 15Q17 5 35 18Q63 4 81 21L66 18L54 29L32 22L12 29Z" fill="#4D993C" />
      <path d="M34 31L41 36L45 54L37 53ZM63 40L70 30L66 61L60 74Z" fill="#502F1A" opacity={0.7} />
      <path d="M35 84V62A15 15 0 0 1 65 62V85Z" fill="#332415" />
      <path d="M40 81V63A10 10 0 0 1 60 63V81Z" fill={`url(#${door})`} />
      <path d="M13 54Q24 31 51 31Q82 29 84 54Q60 43 44 52Q29 43 13 54" fill="#089053" />
      <path d="M13 54Q24 31 51 31Q37 35 34 46L28 40Z" fill="#99D745" />
      <path d="M42 68Q42 52 54 54L44 74Z" fill="#FFEB89" />
      <circle cx="55" cy="68" r="1.8" fill="#995A25" />
      <path d="M36 44Q49 28 70 35Q49 34 44 48ZM16 28L31 21L34 24Z" fill="#7BCF58" />
      <path d="M0 67Q18 66 46 87Q77 66 100 70V100H0Z" fill="#143324" />
      <path d="M25 100L48 78H55L76 100Z" fill="#A6D862" />
      <path d="M75 62Q66 48 75 54L78 58Q91 46 86 59L80 62Q87 72 77 65Q66 72 75 62" fill="#E6FFFF" />
      <circle cx="78" cy="62" r="4" fill="#FFFFFF" />
      <path d="M33 95L49 79H56L49 85H44L39 92Z" fill="#D7F079" />
      <path d="M21 59L23 64L28 66L23 67L21 73L19 67L14 66L19 64ZM69 17L71 21L75 22L71 24L69 28L68 24L64 22L68 21Z" fill="#C6FFFF" />
    </ThemeTile>
  );
}

function BreathOfTheNotesMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const petal = `pn-bn-p-${uid}`;
  const leaf = `pn-bn-l-${uid}`;
  const core = `pn-bn-c-${uid}`;

  return (
    <ThemeTile
      className={className} top="#FFF4DE" mid="#F6DDA6" bottom="#E3BD6B" dir="v" glow="#FFFFFF" glowOpacity={0.52} glowY="42%" rim="#375FBD" rimOpacity={0.48} bevel={0.56} shade={0.12} scale={0.98}
      defs={
        <>
        <radialGradient id={petal} cx="50%" cy="62%" r="65%">
          <stop offset="0%" stopColor="#F2FAFF" />
          <stop offset="48%" stopColor="#6AA4F8" />
          <stop offset="100%" stopColor="#264EA8" />
        </radialGradient>
        <linearGradient id={leaf} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#2E7D6E" />
          <stop offset="100%" stopColor="#16423D" />
        </linearGradient>
        <radialGradient id={core} cx="42%" cy="38%" r="65%">
          <stop offset="0%" stopColor="#FFFBE0" />
          <stop offset="55%" stopColor="#F5B82E" />
          <stop offset="100%" stopColor="#B86B0A" />
        </radialGradient>
              </>
      }
    >
{/* Deep teal-green leaves framing the base for strong contrast on #F7DEA9 */}
      <path d="M50 64 C29 68 13 80 9 93 C26 90 41 83 50 73 Z" fill={`url(#${leaf})`} stroke="#12302C" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M50 64 C71 68 87 80 91 93 C74 90 59 83 50 73 Z" fill={`url(#${leaf})`} stroke="#12302C" strokeWidth="1.7" strokeLinejoin="round" />
      {/* 5 fuller luminous pointed Silent Princess petals */}
      <g stroke="#1C3980" strokeWidth="2.1" strokeLinejoin="round">
        {/* Top center petal */}
        <path d="M50 48 C35 35 35 16 50 4 C65 16 65 35 50 48 Z" fill={`url(#${petal})`} />
        {/* Upper-left petal */}
        <path d="M47 51 C29 50 13 42 5 26 C24 21 39 31 47 51 Z" fill={`url(#${petal})`} />
        {/* Upper-right petal */}
        <path d="M53 51 C71 50 87 42 95 26 C76 21 61 31 53 51 Z" fill={`url(#${petal})`} />
        {/* Lower-left petal */}
        <path d="M47 54 C31 62 19 72 17 87 C35 82 45 70 47 54 Z" fill={`url(#${petal})`} />
        {/* Lower-right petal */}
        <path d="M53 54 C69 62 81 72 83 87 C65 82 55 70 53 54 Z" fill={`url(#${petal})`} />
      </g>
      {/* Luminous pale-cyan petal center veins */}
      <path d="M50 43 V15 M43 47 L19 32 M57 47 L81 32" stroke="#EDF8FF" strokeWidth="2.2" strokeLinecap="round" opacity="0.88" />
      {/* Glowing golden Silent Princess stamen heart */}
      <circle cx="50" cy="51" r="11.5" fill={`url(#${core})`} stroke="#7D4908" strokeWidth="1.9" />
      <circle cx="47.2" cy="48.2" r="3.4" fill="#FFFFFF" opacity="0.88" />
    </ThemeTile>
  );
}

function SpellbookMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const page = `pn-spellbook-page-${uid}`;

  return (
    <ThemeTile
      className={className} top="#FFE4AE" mid="#D88150" bottom="#6A1924" dir="v"
      rim="#A23B1B" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={page} x2="0.25" y2="1">
          <stop stopColor="#FFF9DB" />
          <stop offset="0.5" stopColor="#F6CF86" />
          <stop offset="1" stopColor="#C99053" />
        </linearGradient>
      }
    >
      <path d="M5 36L43 41H57L95 36V86L57 82Q50 93 43 82L5 86Z" fill="#662139" />
      <path d="M5 33L50 46L95 33V79H5Z" fill="#BC3022" />
      <path d="M7 34L49 45L93 34L90 75Q69 72 50 85Q33 73 10 76Z" fill="#FFD99B" />
      <path d="M9 27Q33 22 50 40Q67 22 91 27L86 72Q66 68 50 80Q34 68 14 72Z" fill={`url(#${page})`} />
      <path d="M9 27Q38 21 50 40Q29 25 11 31L14 68ZM50 40Q62 21 91 27Q70 27 50 43Z" fill="#FFFDE0" />
      <path d="M50 43L58 36L55 76L50 80ZM15 69Q33 65 48 77Q26 69 15 72Z" fill="#A25630" opacity={0.37} />
      <path d="M50 42V79M17 38Q33 35 43 48M16 46L28 45M19 64L29 64M69 63L81 61" fill="none" stroke="#8E4828" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M61 53L68 40L68 46L78 41L69 51L77 54L66 53L61 59Z" fill="#BB3425" />
      <path d="M32 70L40 72L38 93L33 88L27 90Z" fill="#932520" />
      <path d="M49 6Q50 23 66 24Q51 25 49 42Q47 25 32 24Q48 23 49 6" fill="#FFF5A6" />
      <circle cx="25" cy="15" r="3" fill="#FFFFFF" />
      <circle cx="72" cy="13" r="2" fill="#FFE365" />
      <path d="M18 53L39 54M71 34L80 32M27 60L35 60" fill="none" stroke="#874320" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15 15L16 20L20 21L16 22L15 25L14 22L10 21L14 20ZM81 15L82 18L86 19L82 20L81 24L80 20L77 19L80 18Z" fill="#FFFCC9" />
    </ThemeTile>
  );
}

function HaveAViceDayMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const pink = `pn-haveaviceday-pink-${uid}`;

  return (
    <ThemeTile
      className={className} top="#B0F3E0" mid="#FFF2BF" bottom="#FF959A" dir="v"
      rim="#2C8A8A" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={pink} x2="0.25" y2="1">
          <stop stopColor="#FF8E9A" />
          <stop offset="0.5" stopColor="#FD336E" />
          <stop offset="1" stopColor="#960959" />
        </linearGradient>
      }
    >
      <circle cx="29" cy="30" r="18" fill="#FFF8E0" />
      <path d="M0 66V29H27V40H38V67ZM100 66V30H88V38H78V66Z" fill="#F59691" />
      <path d="M0 35H22V39H0ZM0 45H22V49H0ZM89 43H100V48H89ZM86 54H100V58H86Z" fill="#23797A" />
      <path d="M0 67H100V100H0Z" fill="#47BDB9" />
      <path d="M0 76L46 72L16 78ZM67 78L100 73L84 78ZM18 91L88 86L44 92Z" fill="#E8FFDD" />
      <path d="M0 82L43 79L28 83ZM48 70L84 69L60 72ZM55 94L91 88L79 93Z" fill="#268E95" />
      <path d="M43 60V89M55 60L39 75L56 79" fill="none" stroke="#8F2458" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M53 57C77 38 46 37 52 21C55 10 67 14 71 21" fill="none" stroke="#DF1769" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
      <ellipse cx="65" cy="19" rx="10" ry="8" fill="#FF819E" />
      <path d="M71 15Q86 15 81 32L68 24Z" fill="#FCE4BE" />
      <path d="M79 20Q87 29 78 34L74 26Z" fill="#132D40" />
      <circle cx="66" cy="17" r="2" fill="#14243D" />
      <path d="M11 62Q25 34 49 45Q72 54 50 66Q32 74 11 62" fill={`url(#${pink})`} />
      <path d="M14 64L42 50Q46 62 14 64" fill="#9D1757" />
      <path d="M14 59Q31 31 51 47Q34 39 14 59M55 15Q48 25 59 33L54 23Z" fill="#FFA4B3" />
      <path d="M20 66Q45 66 53 54Q49 70 20 66Z" fill="#C4225D" />
      <path d="M63 12Q71 10 74 18L69 14Z" fill="#FFF2D7" />
    </ThemeTile>
  );
}

function BikiniBottomMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const fruit = `pn-bikinibottom-fruit-${uid}`;

  return (
    <ThemeTile
      className={className} top="#30ABDA" mid="#58DDD8" bottom="#F9EA83" dir="v"
      rim="#007C98" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={fruit} x2="0.25" y2="1">
          <stop stopColor="#FFE855" />
          <stop offset="0.5" stopColor="#FFAD19" />
          <stop offset="1" stopColor="#DC6715" />
        </linearGradient>
      }
    >
      <path d="M7 34Q0 22 14 23Q12 7 24 17Q38 9 30 24Q45 35 24 32Q16 47 15 33Z" fill="none" stroke="#DFFFEC" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity="0.7" />
      <path d="M0 60L29 52L67 66L97 50L100 78H0Z" fill="#168E99" />
      <path d="M0 69Q27 61 56 74Q83 63 100 66V100H0Z" fill="#FFF1A3" />
      <ellipse cx="52" cy="82" rx="36" ry="5" fill="#FFCA66" />
      <path d="M45 39Q42 27 25 15Q39 12 48 24L52 4Q61 11 60 25Q66 16 83 15L62 41Z" fill="#1E8058" />
      <path d="M42 33L35 20L53 31L54 13L59 31L70 23L65 34Z" fill="#8ECE45" />
      <path d="M26 79C14 48 34 28 54 29Q87 30 79 80Q60 89 26 79" fill={`url(#${fruit})`} />
      <path d="M26 48L62 83M42 33L80 68M62 32L79 50M22 64L49 32M34 78L75 42M58 83L80 60" fill="none" stroke="#CF5B20" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M26 49Q35 29 52 31Q36 38 26 55ZM54 40L60 33L66 39L59 35Z" fill="#FFEC87" />
      <path d="M48 85V66A11 11 0 0 1 70 66V83Z" fill="#174068" />
      <circle cx="59" cy="67" r="7" fill="#26BBD5" />
      <circle cx="38" cy="51" r="9" fill="#115781" />
      <circle cx="38" cy="51" r="5" fill="#9CF4F4" />
      <circle cx="36" cy="49" r="2" fill="#FFFFFF" />
      <path d="M4 81Q19 77 10 60M10 72L19 65M93 79L91 60" fill="none" stroke="#08699A" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="86" cy="30" r="4" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity="0.8" />
      <circle cx="81" cy="17" r="2" fill="#FFFFFF" />
      <path d="M55 68Q54 61 62 62L58 65L58 68Z" fill="#A7FFFF" />
      <path d="M21 89L32 87L28 91ZM71 88L76 89L73 91Z" fill="#F78653" />
      <circle cx="72" cy="74" r="1.6" fill="#FDF9CD" />
      <circle cx="19" cy="42" r="3" fill="none" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" opacity={0.82} />
    </ThemeTile>
  );
}

function KrustyKrabMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bun = `pn-krustykrab-bun-${uid}`;

  return (
    <ThemeTile
      className={className} top="#FFEEC9" mid="#FFC266" bottom="#EB663D" dir="v"
      rim="#B92023" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={bun} x2="0.25" y2="1">
          <stop stopColor="#FFE893" />
          <stop offset="0.5" stopColor="#FFAD38" />
          <stop offset="1" stopColor="#B24A19" />
        </linearGradient>
      }
    >
      <ellipse cx="50" cy="83" rx="40" ry="7" fill="#882B20" />
      <path d="M12 70H88Q87 85 75 85H25Q14 84 12 70" fill={`url(#${bun})`} />
      <rect x="10" y="58" width="80" height="15" rx="7" fill="#481A21" />
      <path d="M9 57L93 55L74 74L51 62L26 69Z" fill="#FFCE32" />
      <rect x="8" y="48" width="84" height="13" rx="6" fill="#63241B" />
      <path d="M12 41H89V52L21 55Z" fill="#D82A26" />
      <path d="M19 51L55 50L40 53H18ZM69 50L82 48L81 51H69Z" fill="#FF8361" />
      <path d="M5 46L19 38H81L95 43L82 49L65 44L51 51L34 46L22 51Z" fill="#528722" />
      <path d="M10 40C13 2 87 1 90 40Q50 48 10 40" fill={`url(#${bun})`} />
      <path d="M15 32Q19 12 52 11Q26 15 15 32Z" fill="#FFF3AC" opacity={0.78} />
      <path d="M11 37Q49 45 86 32L89 40Q52 48 11 40" fill="#AC4521" opacity={0.62} />
      <path d="M24 31L28 27M39 19L43 20M49 33L52 30M60 19L64 21M71 31L75 34" fill="none" stroke="#FFF6B8" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19 76H51L27 80ZM66 75L81 73L78 77Z" fill="#FDAB62" />
      <path d="M33 60H41M52 58H61M69 57H79" fill="none" stroke="#B75827" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 65L51 91L100 66V100H0Z" fill="#FFFBE8" />
      <path d="M0 71L13 78V88L0 82ZM13 88L26 94V100H13ZM87 78L100 71V82L87 88ZM74 94L87 88V100H74Z" fill="#BD1826" />
      <path d="M0 65L50 91L100 66L53 97H48Z" fill="#FDD8BC" />
    </ThemeTile>
  );
}

function MadTeaPartyMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const hat = `pn-mt-h-${uid}`;
  const brim = `pn-mt-b-${uid}`;
  const band = `pn-mt-r-${uid}`;
  const glow = `pn-mt-g-${uid}`;

  return (
    <ThemeTile
      className={className} top="#321C47" mid="#1F102D" bottom="#100718" dir="d" glow="#C77DFF" glowOpacity={0.38} glowY="48%" rim="#C77DFF" rimOpacity={0.56} bevel={0.2} shade={0.36} scale={0.96}
      defs={
        <>
        <radialGradient id={glow} cx="50%" cy="54%" r="48%">
          <stop offset="0%" stopColor="#C77DFF" stopOpacity="0.44" />
          <stop offset="65%" stopColor="#3DF5C4" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#150B1C" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={hat} x1="15%" y1="10%" x2="85%" y2="85%">
          <stop offset="0%" stopColor="#C77DFF" />
          <stop offset="48%" stopColor="#7E35B8" />
          <stop offset="100%" stopColor="#42176E" />
        </linearGradient>
        <linearGradient id={brim} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#A65CE0" />
          <stop offset="100%" stopColor="#4D1C7D" />
        </linearGradient>
        <linearGradient id={band} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#12A88A" />
          <stop offset="50%" stopColor="#3DF5C4" />
          <stop offset="100%" stopColor="#0E8C73" />
        </linearGradient>
              </>
      }
    >
<circle cx="50" cy="54" r="46" fill={`url(#${glow})`} />
      <g transform="rotate(-9 50 54)">
        {/* Flared top-hat crown */}
        <path
          d="M21 18 Q50 10 79 18 L72 68 Q50 74 28 68 Z"
          fill={`url(#${hat})`}
          stroke="#E0B3FF"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        {/* Velvet specular highlight along left flare */}
        <path d="M27 22 L32 62" stroke="#EBC9FF" strokeWidth="3.2" strokeLinecap="round" opacity="0.42" />
        {/* Glowing teacup-turquoise ribbon band */}
        <path
          d="M26.5 52 Q50 58 73.5 52 L72 68 Q50 74 28 68 Z"
          fill={`url(#${band})`}
          stroke="#0A5C4B"
          strokeWidth="1.6"
        />
        {/* Iconic cream hat-card tucked into the right side of the ribbon */}
        <g transform="rotate(14 64 46)">
          <rect x="55" y="34" width="17" height="22" rx="2.5" fill="#FAF0DC" stroke="#5E239D" strokeWidth="1.8" />
          <line x1="59" y1="41" x2="68" y2="41" stroke="#3D1A66" strokeWidth="2.3" strokeLinecap="round" />
          <line x1="59" y1="47" x2="66" y2="47" stroke="#7E35B8" strokeWidth="2.1" strokeLinecap="round" />
        </g>
        {/* Dramatic curving Hatter brim */}
        <path
          d="M7 66 C18 78 36 82 50 82 C64 82 82 78 93 66 C88 78 72 88 50 88 C28 88 12 78 7 66 Z"
          fill={`url(#${brim})`}
          stroke="#DFB3FF"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      </g>
      {/* Whimsical golden Wonderland sparkle */}
      <path d="M84 18 L86 23 L91 25 L86 27 L84 32 L82 27 L77 25 L82 23 Z" fill="#F2C14E" />
    </ThemeTile>
  );
}

function CentralPerkMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const sofa = `pn-centralperk-sofa-${uid}`;

  return (
    <ThemeTile
      className={className} top="#123B39" mid="#377165" bottom="#26162A" dir="v"
      rim="#F39744" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={sofa} x2="0.25" y2="1">
          <stop stopColor="#FFAB53" />
          <stop offset="0.5" stopColor="#C14A15" />
          <stop offset="1" stopColor="#792323" />
        </linearGradient>
      }
    >
      <path d="M0 41V15H22V41ZM78 15H100V41H78Z" fill="#98A275" />
      <path d="M11 15V41M0 28H22M89 15V41M78 28H100" fill="none" stroke="#254336" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 16H8L0 24ZM13 17H21L13 26ZM80 17H88L80 25ZM91 16H99L91 26Z" fill="#FFE3A4" opacity={0.54} />
      <ellipse cx="50" cy="25" rx="23" ry="14" fill="none" stroke="#FDD685" strokeWidth="3" />
      <path d="M41 22H56Q56 31 49 31Q41 31 41 22M38 32H60L55 34H43Z" fill="#FFF3CA" />
      <path d="M46 19Q49 17 47 15M52 19L53 16M55 23Q64 22 57 28H54" fill="none" stroke="#FFF5CF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 68L100 67V100H0Z" fill="#2D1E1C" />
      <ellipse cx="51" cy="84" rx="47" ry="9" fill="#C76E32" />
      <path d="M16 67V52Q13 41 27 43Q50 36 74 43Q86 41 84 54V68Z" fill={`url(#${sofa})`} />
      <path d="M39 44L40 62M61 44L60 62M20 60L79 60" fill="none" stroke="#8C2B1D" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="14" y="59" width="72" height="24" rx="6" fill="#702B22" />
      <rect x="16" y="61" width="68" height="14" rx="5" fill={`url(#${sofa})`} />
      <path d="M21 63H78M50 65V72M28 46L38 45M62 45L71 46" fill="none" stroke="#FBA453" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" opacity={0.7} />
      <circle cx="15" cy="60" r="10" fill={`url(#${sofa})`} />
      <circle cx="85" cy="60" r="10" fill={`url(#${sofa})`} />
      <path d="M27 46L39 53L32 65L20 58Z" fill="#FFE494" />
      <path d="M65 47L79 51L75 64L61 60Z" fill="#215342" />
      <path d="M33 78H67V92L63 86H37L33 92Z" fill="#562623" />
      <ellipse cx="50" cy="78" rx="21" ry="4" fill="#FFDB99" />
      <path d="M7 59Q10 48 20 53Q11 53 7 59M78 58Q82 48 90 53Q81 52 78 58M32 77L47 75L61 77Z" fill="#FFE58B" />
      <path d="M24 58L33 61L37 53L32 65Z" fill="#A65128" />
      <path d="M62 59L72 60L78 53L75 64Z" fill="#67A182" />
    </ThemeTile>
  );
}

function KoiPondMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const pearl = `pn-kp-p-${uid}`;
  const red = `pn-kp-r-${uid}`;

  return (
    <ThemeTile
      className={className} top="#176C70" mid="#094348" bottom="#031D27" rim="#79DDD0"
      glow="#23B8A7" glowOpacity={0.24} glowY="32%" bevel={0.08} shade={0.14}
      defs={
        <>
          <linearGradient id={pearl} x2="0.35" y2="1">
            <stop stopColor="#FFFFFF" />
            <stop offset="0.55" stopColor="#FFF5DA" />
            <stop offset="1" stopColor="#9EDBCF" />
          </linearGradient>
          <linearGradient id={red} x2="0.8" y2="1">
            <stop stopColor="#FFAD3A" />
            <stop offset="0.5" stopColor="#FF6123" />
            <stop offset="1" stopColor="#D62F19" />
          </linearGradient>
        </>
      }
    >
      <g fill="none" stroke="#6CE5D0" strokeLinecap="round">
        <path d="M-4 45Q10 2 61 5M7 70Q16 98 57 91M94 17Q103 51 64 61" strokeWidth="1.7" opacity=".42" />
        <path d="M10 37Q17 25 25 23M58 55Q73 51 79 40M12 72Q18 82 29 85" strokeWidth="2" opacity=".76" />
      </g>
      <path d="M81 23Q88 44 47 58Q30 74 59 82Q26 98 19 65Q26 28 81 23" fill="#081F27" opacity={0.45} />
      <g fill={`url(#${pearl})`}>
        <path d="M43 29C36 15 22 10 10 17Q24 20 24 38ZM51 44Q60 56 42 67Q46 59 35 52Z" />
        <path d="M45 74C64 76 62 54 90 51C80 57 85 69 67 74Q79 73 88 90C72 82 65 89 47 80Z" />
        <path d="M76 18C84 31 67 46 49 51C28 57 30 72 51 74L53 81C29 87 11 71 17 50C24 26 64 1 76 18Z" />
      </g>
      <path d="M26 33Q26 20 15 17Q26 18 33 29ZM45 54L48 53L45 63ZM55 77Q67 70 79 61Q72 72 55 77M54 78Q68 75 79 84Z" fill="#398F8F" opacity=".4" />
      <path d="M72 15Q78 10 81 16M77 21Q85 20 83 26" fill="none" stroke="#FFF9DE" strokeWidth="1.4" strokeLinecap="round" />
      <g fill={`url(#${red})`}>
        <path d="M59 17C65 12 73 15 74 22C75 28 68 35 61 32C54 30 53 22 59 17Z" />
        <path d="M27 37Q32 30 39 27C40 38 55 32 56 43Q56 48 49 51Q43 53 38 56C38 45 20 49 27 37Z" />
        <path d="M19 55C21 50 31 53 31 58C30 63 29 68 37 74Q33 78 27 76Q16 69 19 55Z" />
        <path d="M45 74Q54 74 59 70Q57 77 62 83L49 82Q44 80 45 74Z" />
      </g>
      <path d="M58 24Q59 17 68 17Q62 18 58 24M30 37L38 30Q34 36 30 37" fill="#FFE297" />
      <path d="M36 38Q36 42 40 42M41 41Q41 45 45 45M32 41Q32 45 36 45M23 59Q21 62 24 64" fill="none" stroke="#FFB65B" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M44 38Q45 42 49 41M28 59Q27 63 29 64M62 27Q62 30 66 29" fill="none" stroke="#FFCF82" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity={0.85} />
      <g fill="#082532">
        <circle cx="54" cy="18.5" r="2.35" />
        <circle cx="74.3" cy="33.8" r="2.35" />
        <path d="M46 25Q48 21 51 25T48 31Q43 30 46 25M59 39Q63 34 66 38Q67 43 61 44Z" />
      </g>
      <g fill="#B5FFF2">
        <circle cx="86" cy="12" r="2.2" />
        <circle cx="88" cy="36" r="1.35" />
        <circle cx="12" cy="84" r="1.65" />
        <circle cx="54.5" cy="17.8" r=".8" />
        <circle cx="74.8" cy="33.1" r=".8" />
      </g>
      <path d="M7 49Q7 59 12 63M87 47L91 43M45 88Q55 90 62 88" fill="none" stroke="#99EEDD" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" opacity={0.74} />
      <path d="M20 44Q27 27 46 20Q33 27 20 44M36 70L41 73L45 79Q39 78 36 70" fill="#FFFBE7" />
      <circle cx="83" cy="30" r="2.6" fill="none" stroke="#ADFEF4" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity={0.9} />
    </ThemeTile>
  );
}

function GrimoireMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const foil = `pn-grimoire-foil-${uid}`;

  return (
    <ThemeTile
      className={className} top="#1D1531" mid="#342044" bottom="#0A0C17" dir="v"
      glow="#E0604D" glowOpacity={0.28} glowY="55%"
      rim="#D8AF5D" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={foil} x2="0.25" y2="1">
          <stop stopColor="#FFF8B9" />
          <stop offset="0.5" stopColor="#EBB552" />
          <stop offset="1" stopColor="#B8692C" />
        </linearGradient>
      }
    >
      <rect x="13" y="8" width="74" height="84" rx="11" fill="#100E22" />
      <rect x="15" y="9" width="70" height="82" rx="10" fill="none" stroke="#E6BF67" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19 35Q25 14 44 14M56 14Q74 14 81 35M19 68Q29 86 43 86M57 86Q73 86 81 68" fill="none" stroke="#D79A57" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M20 25V17L28 14ZM80 25V17L72 14ZM20 74V83L28 86ZM80 74V83L72 86Z" fill="#E5BE68" />
      <path d="M56 16A13 13 0 1 0 63 34Q44 35 56 16" fill={`url(#${foil})`} />
      <path d="M50 53Q43 38 19 37Q20 58 34 57Q22 66 31 79Q42 76 50 58Q59 76 69 79Q78 66 66 57Q80 58 81 37Q56 38 50 53" fill={`url(#${foil})`} />
      <path d="M26 42L46 54L34 53ZM74 42L54 54L66 53ZM35 61L43 59L34 71ZM65 61L57 59L66 71Z" fill="#582E59" />
      <path d="M50 39L54 54L50 69L46 54ZM50 71L52 78L58 80L52 82L50 88L48 82L42 80L48 78Z" fill="#FFF0A6" />
      <path d="M50 42L52 54L50 60L48 54ZM22 39Q39 41 46 49L33 43ZM78 39Q61 41 54 49L67 43Z" fill="#FFF4B0" />
      <path d="M39 71L43 63L46 62ZM61 71L57 63L54 62Z" fill="#D07C32" />
      <circle cx="35" cy="32" r="1.6" fill="#FFEAAF" />
      <circle cx="65" cy="32" r="1.6" fill="#FFEAAF" />
    </ThemeTile>
  );
}

function DraculaMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const moon = `pn-dracula-moon-${useId().replace(/:/g, '')}`;

  return (
    <ThemeTile
      className={className} top="#170F31" mid="#7E51AF" bottom="#FF86A2" dir="v"
      glow="#FF8CB9" glowOpacity={0.28} glowY="32%"
      rim="#C29AFF" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={moon} x2="0.24" y2="1">
          <stop stopColor="#FFE3C0" />
          <stop offset="0.52" stopColor="#FFA6C6" />
          <stop offset="1" stopColor="#CB64BB" />
        </linearGradient>
      }
    >
      <circle cx="62" cy="37" r="29" fill={`url(#${moon})`} />
      <path d="M72 16L98 11L86 17ZM35 43H81L65 46Z" fill="#FDD2E6" />
      <path d="M0 66L31 38L54 72L82 45L100 52V84H0Z" fill="#643979" />
      <path d="M0 51L18 48L11 53ZM79 55L100 47L96 60Z" fill="#563063" />
      <path d="M0 92L10 80L33 72V43H29L40 16L51 43H47V52H53V29H49L59 9L68 29H65V45H71V36L82 53H77V70L100 87V100H0Z" fill="#1B112E" />
      <path d="M0 58L22 69L48 60L80 75L100 58V100H0Z" fill="#100E24" />
      <path d="M38 43H42V51H38ZM57 30H61V39H57ZM56 53H61V61H56ZM69 55H72V61H69Z" fill="#FFB396" />
      <path d="M5 25Q13 22 18 27Q22 20 30 21L23 28L21 35L15 30ZM78 21L85 23L92 18L89 25L86 31L83 26Z" fill="#151029" />
      <path d="M38 56H42V61H38ZM56 43H61V47H56Z" fill="#FFBA95" />
      <path d="M59 9L69 29L65 29ZM40 16L51 43L47 43ZM71 36L83 53L78 53Z" fill="#D468AB" />
      <path d="M55 68Q16 78 39 83T28 100H54Q73 90 48 82Q30 80 55 68" fill="#AD6FDC" />
      <path d="M55 68Q27 79 45 82Q20 78 55 68M53 87Q65 94 48 100H39Q63 95 53 87" fill="#FFD6FB" />
      <circle cx="41" cy="11" r="1.5" fill="#FDCCDD" />
    </ThemeTile>
  );
}

function FeelGoodIncMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const tower = `pn-feelgoodinc-tower-${useId().replace(/:/g, '')}`;

  return (
    <ThemeTile
      className={className} top="#5172BE" mid="#C6DDFA" bottom="#FFF8CB" dir="v"
      rim="#346598" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={tower} x2="0.24" y2="1">
          <stop stopColor="#E77837" />
          <stop offset="0.52" stopColor="#C7422C" />
          <stop offset="1" stopColor="#702335" />
        </linearGradient>
      }
    >
      <circle cx="69" cy="30" r="20" fill="#FFF1B4" />
      <path d="M0 30Q11 18 21 27Q34 24 40 35H0ZM57 52Q72 44 78 46Q89 35 100 39V58H65ZM0 91Q12 71 27 81Q38 69 49 90L62 92Q87 64 100 79V100H0Z" fill="#FBF5E8" />
      <path d="M0 98L50 91L26 100ZM80 67L100 62V66Z" fill="#8CA2CE" />
      <path d="M9 63L49 53L90 64L77 70L69 83L55 78L41 94L22 74Z" fill="#3B3150" />
      <path d="M23 66L51 62L42 89ZM63 65L82 67L68 81Z" fill="#896054" />
      <path d="M8 64Q41 39 91 64Q50 74 8 64" fill="#478038" />
      <path d="M9 64Q45 44 83 60L48 58Z" fill="#A9CD4C" />
      <path d="M16 61Q36 48 62 54L36 56Z" fill="#E0F371" />
      <path d="M30 69L39 84L35 70ZM52 69L44 89L59 69ZM70 70L79 68L72 75Z" fill="#49344A" />
      <path d="M33 62L45 24H57L66 62Z" fill={`url(#${tower})`} />
      <path d="M40 43H61L63 48H38Z" fill="#FFDC99" />
      <path d="M48 62V55Q51 51 55 55V62Z" fill="#332337" />
      <path d="M35 62L45 29L48 32L40 62Z" fill="#F58452" />
      <g transform="rotate(24 50 29)">
        <path d="M50 5V53M26 29H74" fill="none" stroke="#1B2747" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M44 5H50V22H44ZM57 23H74V29H57ZM50 36H56V53H50ZM26 29H43V35H26Z" fill="#FDF5D8" stroke="#1A2742" strokeWidth="2" strokeLinejoin="round" />
      </g>
      <circle cx="50" cy="29" r="6" fill="#FFF2A0" />
      <circle cx="50" cy="29" r="4" fill="#E94C29" />
      <path d="M5 43L32 40L23 44ZM76 37H100V40Z" fill="#FFF1C6" />
      <circle cx="49" cy="28" r="1.5" fill="#FFFFC6" />
    </ThemeTile>
  );
}

function HallownestMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bone = `pn-hallownest-bone-${uid}`;

  return (
    <ThemeTile
      className={className} top="#14213F" mid="#3D6793" bottom="#0F142F" dir="v"
      rim="#D7F2FF" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={bone} x2="0.25" y2="1">
          <stop stopColor="#FFFFFF" />
          <stop offset="0.5" stopColor="#D8EEFF" />
          <stop offset="1" stopColor="#7DA7DF" />
        </linearGradient>
      }
    >
      <path d="M0 0H27L38 62L60 79L74 0H100V90H0Z" fill="#6B95B3" />
      <path d="M0 36L10 15L21 49V77L31 83H70L78 62L89 16L100 41V100H0Z" fill="#1F3256" />
      <path d="M17 8L14 19M55 2L52 17M77 35L73 49M8 57L5 68M94 61L89 78" fill="none" stroke="#9ABBD7" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 86L25 69L38 74L25 66L50 59L75 66L64 74L100 90V100H0Z" fill="#10162D" />
      <path d="M34 70L45 73L32 94L48 82L52 96L59 81L74 89L64 71Z" fill="#37518E" />
      <path d="M21 76L34 69L46 75L38 78ZM80 75L66 68L55 73L66 77Z" fill="#5178A9" />
      <path d="M21 8C15 42 19 68 43 73L50 79L57 73C81 68 85 42 79 8Q74 28 62 33Q50 28 38 33Q25 27 21 8" fill={`url(#${bone})`} />
      <path d="M23 17Q19 51 29 59Q24 39 27 31ZM37 35Q46 29 62 34Q48 32 41 39Z" fill="#EEF9FF" />
      <path d="M24 60Q31 68 44 70L50 79L42 73Q31 71 24 60M71 33L79 17L76 44Z" fill="#6B98C1" />
      <g transform="rotate(-12 37 54)">
        <ellipse cx="37" cy="54" rx="7" ry="11" fill="#091124" />
      </g>
      <g transform="rotate(12 63 54)">
        <ellipse cx="63" cy="54" rx="7" ry="11" fill="#091124" />
      </g>
      <circle cx="85" cy="78" r="3" fill="#FFC170" />
      <circle cx="14" cy="42" r="2" fill="#FFE3A9" />
      <circle cx="34" cy="48" r="1.65" fill="#4873AB" />
      <circle cx="61" cy="48" r="1.65" fill="#4873AB" />
      <circle cx="81" cy="56" r="1.3" fill="#FFE7B7" />
    </ThemeTile>
  );
}

function GothamMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const signal = `pn-gotham-signal-${useId().replace(/:/g, '')}`;

  return (
    <ThemeTile
      className={className} top="#25203B" mid="#74527A" bottom="#D0A17B" dir="v"
      glow="#FFBD58" glowOpacity={0.3} glowY="31%"
      rim="#FFD426" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={signal} x2="0.24" y2="1">
          <stop stopColor="#FFFF9A" />
          <stop offset="0.52" stopColor="#FFD940" />
          <stop offset="1" stopColor="#F29017" />
        </linearGradient>
      }
    >
      <path d="M14 24L64 86L72 84L86 24Z" fill="#FFE78D" opacity="0.55" />
      <ellipse cx="50" cy="31" rx="35" ry="21" fill={`url(#${signal})`} />
      <path d="M16 26Q29 4 65 14Q32 8 16 26M68 17L74 20L69 19Z" fill="#FFF493" />
      <path d="M18 28Q27 21 40 22Q36 28 44 29L47 21L50 25L53 21L56 29Q64 28 60 22Q73 21 82 28Q70 27 69 38Q61 34 58 42Q53 41 50 48Q47 41 42 42Q39 34 31 38Q30 27 18 28" fill="#1A1227" />
      <path d="M0 72H9V56H18V62H25V48H36V76H54V62H72V43H84V61H100V100H0Z" fill="#42334E" />
      <path d="M11 57H15V60H11ZM73 46H81V48H73ZM31 58H34V61H31ZM94 63H98V66H94Z" fill="#BB7670" />
      <path d="M78 44V36M29 49V43" fill="none" stroke="#A18C8C" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 62H17V70H28V59H44V44L50 57L56 44V79H64V67H74V56H79V49H83V56H89V75H100V100H0Z" fill="#1B1930" />
      <path d="M4 67H11V70H4ZM29 52H33V55H29ZM68 71H71V75H68ZM79 61H82V74H79ZM34 66H40V69H34Z" fill="#FFD55C" />
      <path d="M0 88L38 76L50 69L61 80L100 91V100H0Z" fill="#0A0B19" />
      <path d="M9 86L49 69L66 80L50 74Z" fill="#342849" />
      <path d="M15 75H20V79H15ZM73 77H81V79H73Z" fill="#F2A03A" />
    </ThemeTile>
  );
}

function DuneMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const sand = `pn-dune-sand-${uid}`;

  return (
    <ThemeTile
      className={className} top="#FBE6C8" mid="#FFB765" bottom="#D9521C" dir="v"
      rim="#9D502C" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={sand} x2="0.25" y2="1">
          <stop stopColor="#FFC86F" />
          <stop offset="0.5" stopColor="#DD5F21" />
          <stop offset="1" stopColor="#8C2D1C" />
        </linearGradient>
      }
    >
      <circle cx="68" cy="28" r="20" fill="#FFF2B7" />
      <circle cx="20" cy="20" r="6" fill="#DA6129" />
      <path d="M0 45L20 36L34 38L44 44L57 42L80 33L100 39V63H0Z" fill="#B65128" />
      <path d="M0 37L14 34L23 38L9 37ZM76 36L100 29V39Z" fill="#FFB66E" />
      <path d="M15 44Q48 7 84 44Q49 71 15 44" fill="#FFE0A0" />
      <path d="M12 44Q47 15 88 44Q50 65 12 44" fill="#005193" />
      <circle cx="50" cy="41" r="13" fill="#2BBDF7" />
      <circle cx="50" cy="41" r="8" fill="#022C5B" />
      <circle cx="46" cy="37" r="3" fill="#CBFBFF" />
      <path d="M37 39Q40 24 57 30Q42 28 37 39Z" fill="#ABEBFF" />
      <circle cx="55" cy="45" r="1.65" fill="#C8FCF7" />
      <path d="M0 43Q42 72 100 42V100H0Z" fill={`url(#${sand})`} />
      <path d="M0 76Q42 41 100 69Q62 55 43 82L0 95Z" fill="#FAAB50" />
      <path d="M0 96Q77 51 100 67V100H0Z" fill="#A54220" />
      <path d="M0 56Q60 71 77 100H0Z" fill="#662619" />
      <path d="M0 54Q48 65 65 85Q28 60 0 66" fill="#F58639" />
      <path d="M51 91Q76 67 100 65L100 72Q76 73 51 91" fill="#FFBE71" />
      <path d="M6 46Q45 67 92 48Q56 72 6 46" fill="#FFCD66" />
      <path d="M0 76Q29 76 53 98Q25 85 0 85Z" fill="#87331B" />
      <path d="M72 80Q83 73 100 71V76L87 77Z" fill="#FBD786" />
    </ThemeTile>
  );
}

export const POP_THEME_LOGOS: Record<PopThemeLogoId, ComponentType<ThemeLogoProps>> = {
  feelgoodinc0: FeelGoodIncMark,
  hallownest00: HallownestMark,
  gotham000000: GothamMark,
  dune00000000: DuneMark,
  dracula00000: DraculaMark,
  deloreandmc1: DeLoreanDmc12Mark,
  hoth00000000: HothMark,
  hyrule000000: HyruleMark,
  kokiriforest: KokiriForestMark,
  breathofthen: BreathOfTheNotesMark,
  harrynoter01: SpellbookMark,
  haveaviceday: HaveAViceDayMark,
  bikinibottom: BikiniBottomMark,
  krustykrab00: KrustyKrabMark,
  madteaparty0: MadTeaPartyMark,
  centralperk0: CentralPerkMark,
  koipond00000: KoiPondMark,
  grimoire0000: GrimoireMark,
};
