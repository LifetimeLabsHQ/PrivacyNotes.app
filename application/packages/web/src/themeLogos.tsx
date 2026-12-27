import { useId, type ComponentType } from 'react';
import { ThemeTile } from './themeIconTile.tsx';
import type { CoreThemeLogoId } from './themeLogoResolver';

export interface ThemeLogoProps {
  className?: string;
}

function DarthVaderMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const aura = `pn-dv-a-${uid}`;
  const dome = `pn-dv-d-${uid}`;
  const cowl = `pn-dv-c-${uid}`;
  const mask = `pn-dv-m-${uid}`;
  const rim = `pn-dv-r-${uid}`;

  return (
    <ThemeTile
      className={className} top="#24191D" mid="#130D10" bottom="#070406" dir="v" glow="#FF302E" glowOpacity={0.34} glowY="56%" rim="#FF4240" rimOpacity={0.56} bevel={0.16} shade={0.38} scale={0.98}
      defs={
        <>
        <radialGradient id={aura} cx="50%" cy="52%" r="50%">
          <stop offset="0%" stopColor="#FF302E" stopOpacity="0.6" />
          <stop offset="56%" stopColor="#B81214" stopOpacity="0.26" />
          <stop offset="100%" stopColor="#FF302E" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={dome} x1="16%" y1="6%" x2="86%" y2="82%">
          <stop offset="0%" stopColor="#7C7988" />
          <stop offset="30%" stopColor="#35333E" />
          <stop offset="72%" stopColor="#16141C" />
          <stop offset="100%" stopColor="#4A171C" />
        </linearGradient>
        <linearGradient id={cowl} x1="8%" y1="30%" x2="92%" y2="88%">
          <stop offset="0%" stopColor="#524F5E" />
          <stop offset="46%" stopColor="#1E1C24" />
          <stop offset="82%" stopColor="#121017" />
          <stop offset="100%" stopColor="#57181E" />
        </linearGradient>
        <linearGradient id={mask} x1="50%" y1="36%" x2="50%" y2="92%">
          <stop offset="0%" stopColor="#2E2C37" />
          <stop offset="100%" stopColor="#0E0D12" />
        </linearGradient>
        <linearGradient id={rim} x1="6%" y1="8%" x2="94%" y2="92%">
          <stop offset="0%" stopColor="#A8A4B6" stopOpacity="0.82" />
          <stop offset="46%" stopColor="#605C6E" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#FF4240" stopOpacity="0.96" />
        </linearGradient>
              </>
      }
    >
{/* Crimson Sith backlight so the obsidian helmet separates cleanly from #000400 */}
      <circle cx="50" cy="52" r="48" fill={`url(#${aura})`} />
      <path
        d="M50 8 C30 8 19.5 21 18.5 39 L7.5 73.5 C6.5 78.5 10.5 84 16.5 84.5 L33 80.5 L41 90 L50 93.5 L59 90 L67 80.5 L83.5 84.5 C89.5 84 93.5 78.5 92.5 73.5 L81.5 39 C80.5 21 70 8 50 8 Z"
        fill={`url(#${cowl})`}
        stroke={`url(#${rim})`}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M50 9.5 C31.5 9.5 21 22 19.5 39.5 L15.5 44.5 Q50 34 84.5 44.5 L80.5 39.5 C79 22 68.5 9.5 50 9.5 Z"
        fill={`url(#${dome})`}
      />
      <path d="M46.5 11 L50 10 L53.5 11 L52.5 37 L50 38.5 L47.5 37 Z" fill="#7D798A" fillOpacity="0.58" />
      {/* Specular crown shine (left) & crimson saber edge-light hugging right bevel */}
      <path
        d="M30 19.5 C35 14.5 41 12 46 11.5"
        fill="none"
        stroke="#C8C4D4"
        strokeWidth="2.6"
        strokeLinecap="round"
        opacity="0.72"
      />
      <path
        d="M78 39 L89 73.5 C89.5 76.5 87.5 80 83 81"
        fill="none"
        stroke="#FF4442"
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.92"
      />
      <path d="M26 42.5 Q50 35.5 74 42.5 L71 77 L50 90.5 L29 77 Z" fill={`url(#${mask})`} />
      <path d="M23.5 43 Q50 35 76.5 43 L73 49.5 Q50 42.5 27 49.5 Z" fill="#5E5A6A" />
      {/* Iconic dark obsidian angled eye lenses with crisp metallic/crimson specular edge */}
      <path d="M29 49 L47 51 L45 59.5 L31 57.5 Z" fill="#050408" stroke="#7A7688" strokeWidth="1.3" />
      <path d="M71 49 L53 51 L55 59.5 L69 57.5 Z" fill="#050408" stroke="#B84245" strokeWidth="1.3" />
      <path d="M32 51.8 L41 52.8" stroke="#C8C4D4" strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
      <path d="M59 52.8 L68 51.8" stroke="#FF5E5C" strokeWidth="1.8" strokeLinecap="round" opacity="0.9" />
      <path d="M25.5 58 L35 61.5 L33 77 L22.5 75 Z" fill="#2D2B36" opacity="0.9" />
      <path d="M74.5 58 L65 61.5 L67 77 L77.5 75 Z" fill="#421E24" opacity="0.9" />
      <path
        d="M50 57 L66.5 80 L33.5 80 Z"
        fill="#100F14"
        stroke="#B0ACB8"
        strokeWidth="2.3"
        strokeLinejoin="round"
      />
      <line x1="41.5" y1="68.5" x2="41.5" y2="79" stroke="#D8D4E2" strokeWidth="2.3" strokeLinecap="round" />
      <line x1="45.8" y1="63.5" x2="45.8" y2="79" stroke="#F0ECF6" strokeWidth="2.3" strokeLinecap="round" />
      <line x1="50" y1="60" x2="50" y2="79" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" />
      <line x1="54.2" y1="63.5" x2="54.2" y2="79" stroke="#F0ECF6" strokeWidth="2.3" strokeLinecap="round" />
      <line x1="58.5" y1="68.5" x2="58.5" y2="79" stroke="#D8D4E2" strokeWidth="2.3" strokeLinecap="round" />
      <circle cx="30.5" cy="77" r="3" fill="#CCC8D6" />
      <circle cx="69.5" cy="77" r="3" fill="#CCC8D6" />
      <rect x="44.5" y="83.5" width="11" height="4.8" rx="1.6" fill="#464350" stroke="#FF3836" strokeWidth="1" />
    </ThemeTile>
  );
}

function DeathStarMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const clip = `pn-ds-c-${uid}`;
  const sphere = `pn-ds-s-${uid}`;
  const dish = `pn-ds-d-${uid}`;
  const halo = `pn-ds-h-${uid}`;
  const laser = `pn-ds-l-${uid}`;
  const rim = `pn-ds-r-${uid}`;

  return (
    <ThemeTile
      className={className} top="#2D323A" mid="#1C1F24" bottom="#0D0F12" dir="d" glow="#5DE1E4" glowOpacity={0.3} glowY="42%" rim="#5DE1E4" rimOpacity={0.52} bevel={0.2} shade={0.36} scale={0.94}
      defs={
        <>
        <clipPath id={clip}><circle cx="50" cy="50" r="43" /></clipPath>
        <radialGradient id={halo} cx="50%" cy="50%" r="50%">
          <stop offset="72%" stopColor="#5DE1E4" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#5DE1E4" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={sphere} cx="34%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#AEB8C4" />
          <stop offset="38%" stopColor="#6D7682" />
          <stop offset="76%" stopColor="#3B4048" />
          <stop offset="100%" stopColor="#1E2127" />
        </radialGradient>
        {/* Strong inverse lighting (bright bottom-right, deep dark top-left) for unmistakable concave depth */}
        <radialGradient id={dish} cx="70%" cy="72%" r="70%">
          <stop offset="0%" stopColor="#99A5B2" />
          <stop offset="44%" stopColor="#4A525E" />
          <stop offset="82%" stopColor="#1C2026" />
          <stop offset="100%" stopColor="#111419" />
        </radialGradient>
        <radialGradient id={laser} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#EEFFFF" />
          <stop offset="42%" stopColor="#5DE1E4" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#5DE1E4" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={rim} x1="15%" y1="15%" x2="88%" y2="88%">
          <stop offset="0%" stopColor="#DDE8F2" stopOpacity="0.82" />
          <stop offset="45%" stopColor="#5DE1E4" stopOpacity="0.62" />
          <stop offset="100%" stopColor="#5DE1E4" stopOpacity="0.88" />
        </linearGradient>
              </>
      }
    >
{/* Subtle cyan hologram atmosphere */}
      <circle cx="50" cy="50" r="49" fill={`url(#${halo})`} />
      <g clipPath={`url(#${clip})`}>
        <circle cx="50" cy="50" r="43" fill={`url(#${sphere})`} />
        <path d="M55 8 V48 M68 14 V48 M30 53 V88 M58 53 V92" stroke="#22262C" strokeWidth="1.7" opacity="0.58" />
        <path d="M56 26 H89 M69 37 H93 M12 67 H58 M42 78 H86" stroke="#22262C" strokeWidth="1.7" opacity="0.52" />
        <rect x="61" y="29" width="16" height="6" rx="1" fill="#929BA8" opacity="0.28" />
        <rect x="20" y="60" width="18" height="5" rx="1" fill="#929BA8" opacity="0.24" />
        <rect x="62" y="61" width="15" height="9" rx="1" fill="#20242A" opacity="0.48" />
        <rect x="6" y="47.5" width="88" height="5.5" fill="#101216" />
        <line x1="6" y1="47.8" x2="94" y2="47.8" stroke="#5DE1E4" strokeWidth="1.5" opacity="0.72" />
        <line x1="6" y1="53.2" x2="94" y2="53.2" stroke="#909AA8" strokeWidth="1.1" opacity="0.58" />
        <rect x="20" y="49.2" width="5" height="2" rx="0.8" fill="#5DE1E4" opacity="0.92" />
        <rect x="52" y="49.2" width="7" height="2" rx="0.8" fill="#5DE1E4" opacity="0.96" />
        <rect x="74" y="49.2" width="4" height="2" rx="0.8" fill="#C4FCFF" opacity="0.88" />
        <circle cx="35.5" cy="30.5" r="15" fill={`url(#${dish})`} stroke="#1E2228" strokeWidth="2.2" />
        <circle cx="35.5" cy="30.5" r="13.6" fill="none" stroke="#A6B1BE" strokeWidth="1.1" opacity="0.6" />
        <circle cx="35.5" cy="30.5" r="8.4" fill="none" stroke="#5DE1E4" strokeWidth="1.4" opacity="0.72" />
        {/* Emitter spokes converging on the cyan hologram focal emitter */}
        <line x1="23" y1="30.5" x2="48" y2="30.5" stroke="#5DE1E4" strokeWidth="1.3" opacity="0.6" />
        <line x1="35.5" y1="18" x2="35.5" y2="43" stroke="#5DE1E4" strokeWidth="1.3" opacity="0.6" />
        <circle cx="35.5" cy="30.5" r="7.8" fill={`url(#${laser})`} />
        <circle cx="35.5" cy="30.5" r="2.8" fill="#EEFFFF" />
      </g>
      {/* Sunlit metallic top-left fading to glowing cyan hologram rim */}
      <circle cx="50" cy="50" r="43" fill="none" stroke={`url(#${rim})`} strokeWidth="2.2" />
    </ThemeTile>
  );
}

function JediMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const cream = `pn-jd-c-${uid}`;
  const blade = `pn-jd-b-${uid}`;
  const aura = `pn-jd-a-${uid}`;
  const steel = `pn-jd-s-${uid}`;
  const gold = `pn-jd-g-${uid}`;

  return (
    <ThemeTile
      className={className} top="#F7F1E5" mid="#E4D7BE" bottom="#CBB896" dir="d" glow="#FFFFFF" glowOpacity={0.5} glowY="38%" rim="#206225" rimOpacity={0.45} bevel={0.56} shade={0.12} scale={0.95}
      defs={
        <>
        <radialGradient id={cream} cx="38%" cy="32%" r="72%">
          <stop offset="0%" stopColor="#FAF5EA" />
          <stop offset="68%" stopColor="#EFE6D3" />
          <stop offset="100%" stopColor="#DDD0B6" />
        </radialGradient>
        <linearGradient id={aura} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#14532D" stopOpacity="0" />
          <stop offset="22%" stopColor="#166534" stopOpacity="0.62" />
          <stop offset="50%" stopColor="#22C55E" stopOpacity="0.9" />
          <stop offset="78%" stopColor="#166534" stopOpacity="0.62" />
          <stop offset="100%" stopColor="#14532D" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={blade} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#16702D" />
          <stop offset="25%" stopColor="#34D35C" />
          <stop offset="50%" stopColor="#F6FFF7" />
          <stop offset="75%" stopColor="#34D35C" />
          <stop offset="100%" stopColor="#16702D" />
        </linearGradient>
        <linearGradient id={steel} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#5C534A" />
          <stop offset="35%" stopColor="#F2ECE0" />
          <stop offset="70%" stopColor="#B8AFA0" />
          <stop offset="100%" stopColor="#3B332D" />
        </linearGradient>
        <linearGradient id={gold} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#8A540E" />
          <stop offset="38%" stopColor="#F7D372" />
          <stop offset="72%" stopColor="#C98A24" />
          <stop offset="100%" stopColor="#693E09" />
        </linearGradient>
              </>
      }
    >
{/* Warm Jedi-robe cream medallion giving crisp presence on #D5C9B0 tan */}
      <circle cx="50" cy="50" r="39" fill={`url(#${cream})`} stroke="#8F7D63" strokeWidth="2.8" />
      <circle cx="50" cy="50" r="32.5" fill="none" stroke="#B8A68A" strokeWidth="1.6" />
      {/* Subtle Jedi Order wing emblem recessed inside the cream medallion */}
      <path
        d="M50 75 C35 71 24 58 24 43 C29 52 36 59 44 62 C34 54 29 44 30 33 C35 43 42 50 50 54 C58 50 65 43 70 33 C71 44 66 54 56 62 C64 59 71 52 76 43 C76 58 65 71 50 75 Z"
        fill="#C9B99C"
        opacity="0.72"
      />
      {/* Bold diagonal Luke lightsaber piercing cleanly beyond the medallion rim */}
      <g transform="rotate(45 50 50)">
        {/* Saturated emerald outer plasma aura */}
        <rect x="34" y="-12" width="32" height="72" rx="16" fill={`url(#${aura})`} />
        {/* Crisp deep-emerald blade edge + luminous green plasma body + hot core */}
        <rect x="41.5" y="-6.5" width="17" height="64" rx="8.5" fill="#145A24" />
        <rect x="43.3" y="-4.8" width="13.4" height="61" rx="6.7" fill={`url(#${blade})`} />
        <rect x="47.2" y="-2" width="5.6" height="56" rx="2.8" fill="#FAFFFA" />
        {/* Emitter ignition flare */}
        <ellipse cx="50" cy="55.5" rx="12" ry="3.8" fill="#22C55E" opacity="0.58" />
        <ellipse cx="50" cy="55.5" rx="6.5" ry="2" fill="#F4FFF6" opacity="0.92" />
        {/* Flared silver emitter shroud */}
        <rect x="38" y="55" width="24" height="6.5" rx="2.4" fill={`url(#${steel})`} stroke="#3B302A" strokeWidth="2" />
        {/* Iconic copper-gold thin neck */}
        <rect x="43.5" y="61.5" width="13" height="7.5" fill={`url(#${gold})`} stroke="#4A351E" strokeWidth="1.8" />
        {/* Upper silver collar + activation clamp */}
        <rect x="40" y="69" width="20" height="8" rx="1.8" fill={`url(#${steel})`} stroke="#3B302A" strokeWidth="2" />
        <rect x="58.5" y="70.5" width="6" height="10" rx="1.6" fill={`url(#${gold})`} stroke="#3B302A" strokeWidth="1.6" />
        {/* Ribbed dark espresso-black lower grip */}
        <rect x="40.5" y="77" width="19" height="20.5" rx="2.2" fill="#2B231F" stroke="#3B302A" strokeWidth="2" />
        <line x1="41" y1="81.5" x2="59" y2="81.5" stroke="#DDD4C2" strokeWidth="2.4" />
        <line x1="41" y1="87" x2="59" y2="87" stroke="#DDD4C2" strokeWidth="2.4" />
        <line x1="41" y1="92.5" x2="59" y2="92.5" stroke="#DDD4C2" strokeWidth="2.4" />
        {/* Chunky silver pommel */}
        <rect x="39" y="96.5" width="22" height="7.5" rx="3.4" fill={`url(#${steel})`} stroke="#3B302A" strokeWidth="2" />
      </g>
    </ThemeTile>
  );
}

function WhiteRabbitMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const fur = `pn-whiterabbit-fur-${useId().replace(/:/g, '')}`;

  return (
    <ThemeTile
      className={className} top="#03231A" mid="#000A06" bottom="#064427" dir="v"
      glow="#0EE48A" glowOpacity={0.22} glowY="64%"
      rim="#42F376" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={fur} x2="0.24" y2="1">
          <stop stopColor="#FFFFFF" />
          <stop offset="0.52" stopColor="#F1FFF5" />
          <stop offset="1" stopColor="#A4FFD6" />
        </linearGradient>
      }
    >
      <path d="M8 12V32M19 4V18M19 24V28M29 18V49M44 4V11M65 3V25M78 21V40M90 8V22M8 56V72M24 68V91M58 66V95M79 67V83M90 60V71" fill="none" stroke="#049E4B" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 32H10V39H6ZM17 31H21V37H17ZM76 42H80V47H76ZM88 26H92V31H88ZM77 86H81V91H77ZM56 76H60V82H56Z" fill="#40FF6C" />
      <ellipse cx="50" cy="81" rx="35" ry="2" fill="#B1FFD2" />
      <path d="M11 83H44L25 88H7ZM56 84H86L76 87Z" fill="#17C577" opacity={0.6} />
      <circle cx="15" cy="56" r="7" fill="#FFFFFF" />
      <path d="M14 67Q17 39 49 45L62 32Q74 29 84 46Q87 51 70 53L61 59L79 63Q80 66 74 66H61L69 71Q70 74 62 73L47 63Q37 68 14 67" fill={`url(#${fur})`} />
      <path d="M63 43Q44 36 31 13Q54 15 65 35Q56 14 59 5Q73 16 69 36Z" fill="#FFFFFF" />
      <path d="M55 31L40 19L53 23ZM16 65Q25 48 44 53L31 58L42 66Z" fill="#7EEAB6" />
      <path d="M23 61L8 78H17L37 64ZM41 61L31 73L44 72L52 61Z" fill={`url(#${fur})`} />
      <path d="M59 36L65 30L63 19L67 25L68 35ZM57 51Q68 54 76 52L63 57L59 60L47 57ZM20 72L36 64L31 70Z" fill="#7EEAB6" />
      <path d="M46 45Q32 43 25 52L42 48Z" fill="#C0FFDE" />
      <path d="M80 46L84 45L83 49Z" fill="#0B4537" />
      <circle cx="74" cy="43" r="2.6" fill="#102522" />
    </ThemeTile>
  );
}

function TheGridMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const trail = `pn-thegrid-trail-${useId().replace(/:/g, '')}`;

  return (
    <ThemeTile
      className={className} top="#061633" mid="#010713" bottom="#082F42" dir="v"
      glow="#00A1FF" glowOpacity={0.25} glowY="57%"
      rim="#22E6FF" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={trail} x2="1" y2="0">
          <stop stopColor="#017997" />
          <stop offset="0.52" stopColor="#00DEFF" />
          <stop offset="1" stopColor="#B2FFFF" />
        </linearGradient>
      }
    >
      <path d="M0 27L100 27M0 46H100M0 70H100M0 92H100M13 27L0 44M23 27L0 78M38 27L26 100M60 27L70 100M76 27L100 78" fill="none" stroke="#047C9B" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 21H62L87 37H100" fill="none" stroke="#EE762D" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 21H62L87 37H100" fill="none" stroke="#FFC575" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 19H62L87 35H100" fill="none" stroke="#FFEDD0" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" opacity={0.68} />
      <path d="M0 44H32L22 72H0Z" fill={`url(#${trail})`} />
      <path d="M0 49H23V68H0Z" fill="#0078B5" />
      <path d="M17 66L36 40L51 31L64 36L62 45L75 43L91 64L73 76H25Z" fill="#020614" />
      <circle cx="28" cy="64" r="15" fill="#020614" stroke="#4CFAFF" strokeWidth="5" />
      <circle cx="73" cy="64" r="15" fill="#020614" stroke="#4CFAFF" strokeWidth="5" />
      <circle cx="28" cy="64" r="9" fill="none" stroke="#0581C1" strokeWidth="2" />
      <circle cx="73" cy="64" r="9" fill="none" stroke="#0581C1" strokeWidth="2" />
      <path d="M27 78L40 76H61L69 80H92L67 85H27L5 81Z" fill="#103557" />
      <path d="M18 49L34 39L39 49L59 50L74 45L53 61H41Z" fill="#0CDEFE" />
      <path d="M35 41L49 32L53 35L43 41L50 46L63 44L64 46L49 49Z" fill="#037FAC" />
      <path d="M35 54H62L51 58H39ZM50 34Q52 26 61 30Q66 33 63 38L60 41Z" fill="#9FFFFC" />
      <path d="M57 34H65L63 38H60Z" fill="#001F3B" />
      <path d="M15 57Q19 49 29 49M60 57Q64 49 74 49M12 46H20M1 46H8" fill="none" stroke="#E0FFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M26 60H30V68H26ZM71 60H75V68H71ZM38 67H60L55 70H42Z" fill="#00F4FF" />
      <path d="M8 88L54 82H76Z" fill="#01C1E6" />
    </ThemeTile>
  );
}

function GrandTheftNotesMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const clip = `pn-gt-c-${uid}`;
  const sun = `pn-gt-s-${uid}`;
  const halo = `pn-gt-h-${uid}`;

  return (
    <ThemeTile
      className={className} top="#1C1036" mid="#101B38" bottom="#060B18" dir="v" glow="#FF5E9C" glowOpacity={0.34} glowY="46%" rim="#FF5E9C" rimOpacity={0.56} bevel={0.18} shade={0.38} scale={0.95}
      defs={
        <>
        <clipPath id={clip}><circle cx="50" cy="52" r="41" /></clipPath>
        <radialGradient id={halo} cx="50%" cy="52%" r="50%">
          <stop offset="68%" stopColor="#FF5E9C" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#5CE8F0" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={sun} x1="50%" y1="10%" x2="50%" y2="92%">
          <stop offset="0%" stopColor="#FFE169" />
          <stop offset="32%" stopColor="#FF829C" />
          <stop offset="66%" stopColor="#FF4791" />
          <stop offset="100%" stopColor="#B81674" />
        </linearGradient>
              </>
      }
    >
{/* Neon flamingo-to-cyan dusk glow */}
      <circle cx="50" cy="52" r="48" fill={`url(#${halo})`} />
      {/* Striped Vice City sunset disc */}
      <g clipPath={`url(#${clip})`}>
        <circle cx="50" cy="52" r="41" fill={`url(#${sun})`} />
        {/* Iconic retro outrun horizontal horizon slices */}
        <rect x="6" y="61" width="88" height="3.2" fill="#070E1E" />
        <rect x="6" y="69" width="88" height="4.5" fill="#070E1E" />
        <rect x="6" y="78" width="88" height="6" fill="#070E1E" />
        {/* Electric-cyan water/horizon shimmer bars */}
        <rect x="14" y="85.5" width="72" height="3.5" rx="1.6" fill="#5CE8F0" />
        <rect x="26" y="90.5" width="48" height="2.4" rx="1.2" fill="#5CE8F0" opacity="0.75" />
      </g>
      {/* Crisp electric-cyan lower rim arc */}
      <path d="M16 74 A41 41 0 0 0 84 74" fill="none" stroke="#5CE8F0" strokeWidth="2.4" strokeLinecap="round" opacity="0.92" />
      {/* Gracefully sweeping midnight palm trunk */}
      <path
        d="M27 92 C33 74 42 56 54 39 L59.5 41 C49 58 42 75 37 92 Z"
        fill="#070E1E"
      />
      {/* Neon cyan rim glint along the right edge of the curved trunk */}
      <path
        d="M36 91 C41 75 48 58 58.5 42"
        fill="none"
        stroke="#5CE8F0"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity="0.84"
      />
      {/* 5 individually sculpted arching palm fronds fanning cleanly from the crown */}
      <g fill="#070E1E">
        {/* Upper-left sweeping frond */}
        <path d="M56 39 C45 26 29 22 14 31 C27 30 41 34 53 41 Z" />
        {/* Lower-left drooping frond */}
        <path d="M55 41 C40 37 26 42 17 54 C30 48 42 46 54 44 Z" />
        {/* Top crest frond breaking past the sun */}
        <path d="M56 39 C56 24 61 13 73 8 C68 18 65 28 61 39 Z" />
        {/* Upper-right sweeping frond */}
        <path d="M58 39 C70 27 83 25 94 34 C82 33 70 36 60 42 Z" />
        {/* Lower-right arching frond */}
        <path d="M58 42 C72 41 84 47 90 58 C79 51 69 48 57 45 Z" />
      </g>
      {/* Subtle flamingo-pink rim kiss along the upper fronds */}
      <path
        d="M19 29 C33 23 46 27 56 37 M58 35 C60 23 65 14 72 9 M61 37 C72 28 83 27 91 33"
        fill="none"
        stroke="#FF7AB2"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.75"
      />
    </ThemeTile>
  );
}

function MasterSwordMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const aura = `pn-ms-a-${uid}`;
  const wing = `pn-ms-w-${uid}`;
  const gold = `pn-ms-g-${uid}`;
  const bladeL = `pn-ms-l-${uid}`;
  const bladeR = `pn-ms-r-${uid}`;

  return (
    <ThemeTile
      className={className} top="#1C2945" mid="#111A2E" bottom="#080D1A" dir="v" glow="#E8C547" glowOpacity={0.34} glowY="48%" rim="#E8C547" rimOpacity={0.56} bevel={0.2} shade={0.36} scale={0.96}
      defs={
        <>
        <radialGradient id={aura} cx="50%" cy="46%" r="48%">
          <stop offset="0%" stopColor="#60A5FA" stopOpacity="0.42" />
          <stop offset="56%" stopColor="#E8C547" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#0D1422" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={wing} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#7AB8FF" />
          <stop offset="45%" stopColor="#2D6BE4" />
          <stop offset="100%" stopColor="#1B3C94" />
        </linearGradient>
        <linearGradient id={gold} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFF5BE" />
          <stop offset="48%" stopColor="#E8C547" />
          <stop offset="100%" stopColor="#A67B14" />
        </linearGradient>
        <linearGradient id={bladeL} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#CEDEF2" />
        </linearGradient>
        <linearGradient id={bladeR} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#A5B8D4" />
          <stop offset="100%" stopColor="#6E82A1" />
        </linearGradient>
              </>
      }
    >
{/* Ethereal Hylian steel-blue and Triforce-gold aura */}
      <circle cx="50" cy="48" r="46" fill={`url(#${aura})`} />
      {/* Bold radiant Triforce emblem framing the Master Sword behind the blade */}
      <g fill={`url(#${gold})`} stroke="#7D5A0B" strokeWidth="1.2" strokeLinejoin="round">
        <polygon points="50,36 37.5,57 62.5,57" />
        <polygon points="37.5,58 25,79 50,79" />
        <polygon points="62.5,58 50,79 75,79" />
      </g>
      {/* Subtle dark shadow under the blade so the steel pops cleanly over the Triforce */}
      <path d="M50 43 L61 48 L59 55 L58 84 L50 97 L42 84 L41 55 L39 48 Z" fill="#0D1422" opacity="0.58" />
      {/* Bold double-edged Master Sword blade */}
      <path d="M50 43 L39.5 47.5 L42 54.5 L43 83 L50 96.5 Z" fill={`url(#${bladeL})`} />
      <path d="M50 43 L60.5 47.5 L58 54.5 L57 83 L50 96.5 Z" fill={`url(#${bladeR})`} />
      <path
        d="M39.5 47.5 L42 54.5 L43 83 L50 96.5 L57 83 L58 54.5 L60.5 47.5"
        fill="none"
        stroke="#EEF5FF"
        strokeWidth="1.3"
        strokeLinejoin="round"
        opacity="0.82"
      />
      <line x1="50" y1="45" x2="50" y2="93.5" stroke="#FFFFFF" strokeWidth="1.7" opacity="0.9" />
      {/* Wrapped indigo grip + Triforce gold pommel */}
      <rect x="44.5" y="12.5" width="11" height="20" rx="2.2" fill="#1C3F78" stroke="#7AB8FF" strokeWidth="1.5" />
      <path d="M45 17.5 L55 21.5 M45 24 L55 28" stroke="#E8C547" strokeWidth="2" strokeLinecap="round" />
      <path d="M50 4.5 L57.5 11.5 L54.5 15 H45.5 L42.5 11.5 Z" fill={`url(#${gold})`} stroke="#7D5A0B" strokeWidth="1.3" />
      {/* Sweeping royal-blue winged crossguard */}
      <path
        d="M50 28
           L61 30.5 C72 29.5 82 24 91 18.5 C88 31 79 39.5 67 43.5 L56 46.5 L50 48.5
           L44 46.5 L33 43.5 C21 39.5 12 31 9 18.5 C18 24 28 29.5 39 30.5 Z"
        fill={`url(#${wing})`}
        stroke="#9BCBFF"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      {/* Wing feather highlights */}
      <path d="M16 25.5 C25 32 33 35.5 42 36.5 M84 25.5 C75 32 67 35.5 58 36.5" fill="none" stroke="#E0EFFF" strokeWidth="1.9" strokeLinecap="round" opacity="0.78" />
      {/* Gleaming Triforce-gold center gem */}
      <polygon points="50,30 57.5,38 50,46 42.5,38" fill={`url(#${gold})`} stroke="#7A5608" strokeWidth="1.5" />
      <polygon points="50,33.5 53.8,38 50,42 46.2,38" fill="#FFF8CC" opacity="0.82" />
    </ThemeTile>
  );
}

function ShrineMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const stone = `pn-shrine-stone-${uid}`;

  return (
    <ThemeTile
      className={className} top="#0D1C38" mid="#13636D" bottom="#083343" dir="v"
      rim="#54FAE5" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <linearGradient id={stone} x2="0.25" y2="1">
          <stop stopColor="#256975" />
          <stop offset="0.5" stopColor="#0C273A" />
          <stop offset="1" stopColor="#102333" />
        </linearGradient>
      }
    >
      <circle cx="50" cy="47" r="38" fill="#1C9090" />
      <circle cx="50" cy="47" r="33" fill="none" stroke="#69FBFB" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M0 66L17 44L41 71L82 36L100 67V100H0Z" fill="#143044" />
      <path d="M0 74L17 51L4 80ZM92 77L86 56L100 76V81Z" fill="#226677" />
      <path d="M10 83L27 27L39 24L50 7L61 24L73 27L90 83Z" fill={`url(#${stone})`} />
      <path d="M28 27L43 22L49 12L45 27L24 44ZM72 27L57 22L51 12L55 27L76 44Z" fill="#51ADAF" />
      <path d="M22 41Q50 19 78 41L70 62L50 73L30 62Z" fill="#030F25" />
      <path d="M23 47Q50 19 77 47Q50 75 23 47" fill="#64F1FA" />
      <circle cx="50" cy="47" r="12" fill="#07374F" />
      <circle cx="50" cy="47" r="6" fill="#82FFFF" />
      <path d="M45 62L50 75L55 62ZM7 83H93V87H7ZM22 74L12 74L23 54ZM78 74L88 74L77 54Z" fill="#52DFFF" />
      <circle cx="46" cy="43" r="3" fill="#D5FFFF" />
      <path d="M25 47Q38 33 50 33Q39 36 30 47ZM51 11L57 24L65 26L55 25Z" fill="#C6FFFF" opacity={0.92} />
      <path d="M23 65L20 75H13ZM76 64L79 74H86Z" fill="#10969F" />
      <path d="M50 15L55 24H45ZM39 78H61L78 100H22Z" fill="#FFAE4C" />
      <path d="M38 83H62M33 89H67M28 96H72" fill="none" stroke="#182540" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M39 78H61L62 80H38ZM30 91H47L44 93H29ZM42 85H54V87H42Z" fill="#FFDC86" />
    </ThemeTile>
  );
}

function WaxSealMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const wax = `pn-waxseal-wax-${uid}`;
  const gold = `pn-waxseal-gold-${uid}`;

  return (
    <ThemeTile
      className={className} top="#6E1226" mid="#B72B28" bottom="#420B25" dir="v"
      rim="#FFCA60" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <>
          <radialGradient id={wax} cx="35%" cy="26%" r="78%">
            <stop stopColor="#FF5940" />
            <stop offset="0.5" stopColor="#C60F26" />
            <stop offset="1" stopColor="#71071B" />
          </radialGradient>
          <linearGradient id={gold} x2="0.25" y2="1">
            <stop stopColor="#FFF3A8" />
            <stop offset="1" stopColor="#E69E24" />
          </linearGradient>
        </>
      }
    >
      <path d="M0 25L100 15V86L0 95Z" fill="#FFF0BF" />
      <path d="M0 25L47 52L100 15L59 54L100 86L50 62L0 95L40 57Z" fill="#DA9F62" />
      <ellipse cx="51" cy="57" rx="36" ry="32" fill="#8A4534" opacity={0.5} />
      <path d="M18 45Q15 36 25 31Q29 18 42 19Q53 10 64 20Q77 19 80 35Q93 45 83 57Q85 76 66 78Q55 93 42 83Q25 87 23 71Q9 64 18 45" fill={`url(#${wax})`} />
      <circle cx="50" cy="51" r="26" fill="#901B26" />
      <path d="M24 52A26 26 0 0 1 76 50Q53 10 24 52" fill="#4F0D28" opacity={0.5} />
      <circle cx="50" cy="51" r="27" fill="none" stroke="#FFA655" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M32 71L38 60Q32 32 71 31L66 45L57 47L63 50Q58 60 42 61L37 71Z" fill={`url(#${gold})`} />
      <path d="M38 62Q45 47 64 36L47 55L58 54L43 61Z" fill="#A1272B" />
      <circle cx="78" cy="74" r="3" fill="#FFD16C" />
      <path d="M25 39Q29 27 41 25M45 24L48 23M71 69L67 73" fill="none" stroke="#FFF6BE" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity={0.9} />
      <path d="M20 57Q21 69 31 73Q20 72 20 57M72 32Q83 36 80 47Z" fill="#FD6F54" />
      <path d="M37 51Q39 36 61 33L47 37Z" fill="#FFE991" />
    </ThemeTile>
  );
}

function StrangerNotesMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const riftGlow = `pn-sn-g-${uid}`;
  const riftCore = `pn-sn-c-${uid}`;
  const portal = `pn-sn-p-${uid}`;

  return (
    <ThemeTile
      className={className} top="#1E2732" mid="#121820" bottom="#080B0F" dir="v" glow="#FF4A4A" glowOpacity={0.36} glowY="50%" rim="#FF4A4A" rimOpacity={0.56} bevel={0.18} shade={0.38} scale={0.96}
      defs={
        <>
        <radialGradient id={portal} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#4A0A10" />
          <stop offset="56%" stopColor="#172432" />
          <stop offset="100%" stopColor="#0A1017" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={riftGlow} cx="50%" cy="50%" r="44%">
          <stop offset="0%" stopColor="#FF3B3B" stopOpacity="0.95" />
          <stop offset="50%" stopColor="#E01B24" stopOpacity="0.44" />
          <stop offset="100%" stopColor="#FF3B3B" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={riftCore} x1="50%" y1="16%" x2="50%" y2="86%">
          <stop offset="0%" stopColor="#FF5959" />
          <stop offset="28%" stopColor="#FFD8D8" />
          <stop offset="50%" stopColor="#FFFFFF" />
          <stop offset="74%" stopColor="#FFD8D8" />
          <stop offset="100%" stopColor="#FF5959" />
        </linearGradient>
              </>
      }
    >
{/* Atmospheric cold-slate Upside Down backdrop aura */}
      <ellipse cx="50" cy="51" rx="45" ry="38" fill={`url(#${portal})`} />
      {/* Creeping Upside Down vines silhouetted along left and right edges */}
      <path
        d="M11 29 C21 33 27 42 38 45 M10 67 C21 63 27 57 37 55 M16 49 C24 50 31 50 38 49"
        fill="none"
        stroke="#2C3F52"
        strokeWidth="3.8"
        strokeLinecap="round"
      />
      <path
        d="M89 31 C78 35 72 42 62 46 M90 68 C79 63 72 58 62 55 M84 50 C76 50 69 50 62 50"
        fill="none"
        stroke="#2C3F52"
        strokeWidth="3.8"
        strokeLinecap="round"
      />
      {/* Crimson edge-light kissing the vines closest to the dimensional rift */}
      <path d="M26 40 L38 45 M26 59 L37 55 M74 41 L62 46 M74 59 L62 55" stroke="#FF4E4E" strokeWidth="1.8" strokeLinecap="round" opacity="0.78" />
      {/* Blazing crimson rift aura */}
      <ellipse cx="50" cy="51" rx="28" ry="36" fill={`url(#${riftGlow})`} />
      {/* Branching energy cracks radiating from the dimensional tear */}
      <path
        d="M44 43 L33 37 M57 47 L69 41 M45 60 L35 65 M55 62 L67 66"
        stroke="#FF4A4A"
        strokeWidth="2.2"
        strokeLinecap="round"
        opacity="0.82"
      />
      {/* Organic asymmetric jagged dimensional rift tearing down the center */}
      <path
        d="M52 17 L47 29 L57 39 L62 49 L54 58 L58 70 L48 85 L43 71 L38 59 L45 48 L40 37 L46 27 Z"
        fill="#FF2B2B"
        stroke="#FF7070"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {/* White-hot zigzagging dimensional rift core */}
      <path
        d="M51 21 L48 31 L54 41 L56 50 L50 59 L53 70 L48 81 L46 69 L43 59 L48 49 L44 38 L49 29 Z"
        fill={`url(#${riftCore})`}
      />
      {/* Iconic 80s glowing neon-red top title bar */}
      <line x1="10" y1="12" x2="90" y2="12" stroke="#FF2A2A" strokeWidth="9" strokeLinecap="round" opacity="0.34" />
      <line x1="10" y1="12" x2="90" y2="12" stroke="#FF4A4A" strokeWidth="4.6" strokeLinecap="round" />
      <line x1="12" y1="12" x2="88" y2="12" stroke="#FFDADA" strokeWidth="1.6" strokeLinecap="round" />
      {/* Matching split 80s neon-red bottom bars flanking the rift */}
      <line x1="10" y1="88" x2="36" y2="88" stroke="#FF2A2A" strokeWidth="9" strokeLinecap="round" opacity="0.34" />
      <line x1="10" y1="88" x2="36" y2="88" stroke="#FF4A4A" strokeWidth="4.6" strokeLinecap="round" />
      <line x1="12" y1="88" x2="35" y2="88" stroke="#FFDADA" strokeWidth="1.6" strokeLinecap="round" />
      <line x1="64" y1="88" x2="90" y2="88" stroke="#FF2A2A" strokeWidth="9" strokeLinecap="round" opacity="0.34" />
      <line x1="64" y1="88" x2="90" y2="88" stroke="#FF4A4A" strokeWidth="4.6" strokeLinecap="round" />
      <line x1="65" y1="88" x2="88" y2="88" stroke="#FFDADA" strokeWidth="1.6" strokeLinecap="round" />
      {/* Drifting Upside Down ash spores */}
      <circle cx="24" cy="27" r="2.2" fill="#DCE6F0" opacity="0.82" />
      <circle cx="78" cy="27" r="2.1" fill="#FF9A94" opacity="0.9" />
      <circle cx="22" cy="73" r="2.2" fill="#FF9A94" opacity="0.86" />
      <circle cx="79" cy="73" r="2.1" fill="#DCE6F0" opacity="0.8" />
    </ThemeTile>
  );
}

function BrassVaultMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const metal = `pn-brassvault-metal-${uid}`;
  const steel = `pn-brassvault-steel-${uid}`;

  return (
    <ThemeTile
      className={className} top="#343D48" mid="#14171D" bottom="#080B0F" dir="v"
      glow="#FFC477" glowOpacity={0.25} glowY="39%"
      rim="#DDA74E" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <>
          <linearGradient id={metal} x2="0.25" y2="1">
            <stop stopColor="#FFE796" />
            <stop offset="0.5" stopColor="#B97C34" />
            <stop offset="1" stopColor="#6B4227" />
          </linearGradient>
          <linearGradient id={steel} x2="0.25" y2="1">
            <stop stopColor="#98A3AE" />
            <stop offset="0.5" stopColor="#303C4A" />
            <stop offset="1" stopColor="#73808A" />
          </linearGradient>
        </>
      }
    >
      <circle cx="50" cy="50" r="42" fill={`url(#${steel})`} />
      <circle cx="50" cy="50" r="37" fill="#0F141B" />
      <circle cx="50" cy="50" r="37" fill="none" stroke="#A5B3BE" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="50" cy="50" r="33" fill={`url(#${metal})`} />
      <circle cx="50" cy="50" r="26" fill="#38281B" />
      <circle cx="50" cy="50" r="22" fill="#111820" />
      <path d="M25 50H31M69 50H75M50 69V75M32 32L37 37M63 63L68 68M32 68L37 63M63 37L68 32" fill="none" stroke="#E3AD56" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="50" cy="50" r="16" fill={`url(#${metal})`} />
      <circle cx="50" cy="50" r="16" fill="none" stroke="#FFCD79" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M50 22L56 31H44ZM38 55Q34 39 51 36Z" fill="#FFF2AD" />
      <path d="M46 61L48 51A5 5 0 1 1 52 51L54 61Z" fill="#583425" />
      <circle cx="15" cy="15" r="3" fill="#EBC06B" />
      <circle cx="85" cy="15" r="3" fill="#EBC06B" />
      <circle cx="85" cy="85" r="3" fill="#EBC06B" />
      <circle cx="15" cy="85" r="3" fill="#EBC06B" />
      <path d="M18 27Q32 8 55 10M63 12L68 14M23 41Q30 22 48 20" fill="none" stroke="#FFF6DB" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M13 16L17 14M84 13L86 17M83 86L87 84M13 86L17 84" fill="none" stroke="#5F3C1D" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M47 61H54L51 52L53 53L56 62H46Z" fill="#CA8B47" />
    </ThemeTile>
  );
}

function AmberCrtMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const housing = `pn-ambercrt-housing-${uid}`;
  const screen = `pn-ambercrt-screen-${uid}`;

  return (
    <ThemeTile
      className={className} top="#422918" mid="#211107" bottom="#0D0B0A" dir="v"
      glow="#FFBE65" glowOpacity={0.2} glowY="39%"
      rim="#FFAD23" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <>
          <linearGradient id={housing} x2="0.25" y2="1">
            <stop stopColor="#FFCC75" />
            <stop offset="0.5" stopColor="#AB6A2C" />
            <stop offset="1" stopColor="#59361C" />
          </linearGradient>
          <radialGradient id={screen} cx="35%" cy="26%" r="78%">
            <stop stopColor="#673D10" />
            <stop offset="0.5" stopColor="#332005" />
            <stop offset="1" stopColor="#100B05" />
          </radialGradient>
        </>
      }
    >
      <rect x="8" y="10" width="84" height="65" rx="11" fill={`url(#${housing})`} />
      <rect x="12" y="14" width="76" height="48" rx="9" fill="#271B16" />
      <path d="M18 23Q49 17 82 23Q86 39 82 55Q49 60 18 55Q14 39 18 23" fill={`url(#${screen})`} />
      <path d="M19 23Q45 19 63 22Q24 26 18 49Z" fill="#FFCE70" opacity={0.15} />
      <path d="M28 30L40 39L28 48M48 48H68" fill="none" stroke="#FFA513" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" opacity="0.35" />
      <path d="M28 30L40 39L28 48M48 48H68" fill="none" stroke="#FFCA39" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M20 27H79M19 34H81M19 41H81M20 48H80M22 54H78" fill="none" stroke="#F7AA37" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" opacity="0.22" />
      <path d="M19 27L20 24L34 23M44 22H50M64 56L81 54" fill="none" stroke="#FFDC8A" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity={0.55} />
      <path d="M18 68H57" fill="none" stroke="#382219" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="78" cy="68" r="3" fill="#FFE885" />
      <path d="M31 74H68L75 84H25Z" fill="#E19B4C" />
      <path d="M18 80H82L93 93H7Z" fill="#825130" />
      <path d="M21 84H78M15 89H85" fill="none" stroke="#FBD37F" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15 12H79L50 14H13ZM28 71H60V72H28ZM72 64H75V66H72Z" fill="#FFCB78" />
      <path d="M61 67H64V70H61ZM67 67H70V70H67Z" fill="#311819" />
    </ThemeTile>
  );
}

function TheGentlemenMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const coat = `pn-thegentlemen-coat-${uid}`;
  const silk = `pn-thegentlemen-silk-${uid}`;

  return (
    <ThemeTile
      className={className} top="#531D2B" mid="#330F1E" bottom="#160919" dir="v"
      rim="#F0BC4E" rimOpacity={0.46} bevel={0.12} shade={0.1}
      defs={
        <>
          <linearGradient id={coat} x2="0.25" y2="1">
            <stop stopColor="#1C6951" />
            <stop offset="0.5" stopColor="#16403A" />
            <stop offset="1" stopColor="#072F30" />
          </linearGradient>
          <linearGradient id={silk} x2="0.25" y2="1">
            <stop stopColor="#F9D476" />
            <stop offset="0.5" stopColor="#CF813E" />
            <stop offset="1" stopColor="#742F16" />
          </linearGradient>
        </>
      }
    >
      <path d="M0 27L67 100M0 67L27 100M23 0L100 85M74 0L0 81M31 0L0 39M100 24L34 100" fill="none" stroke="#F2C569" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" opacity="0.25" />
      <path d="M25 18L41 6H59L75 18L50 88Z" fill="#EEE4CA" />
      <path d="M0 37L33 12L50 76L67 12L100 37V100H0Z" fill={`url(#${coat})`} />
      <path d="M13 27L32 10L53 78L19 40L29 36ZM87 27L68 10L46 85L81 40L71 36Z" fill="#468265" />
      <path d="M17 27L32 13L50 78L24 42L33 37ZM83 27L68 13L48 85L77 42L67 37Z" fill="#0E2A2E" />
      <path d="M30 15L42 6H58L70 15L60 29L50 13L40 29Z" fill="#FFF5DB" />
      <path d="M37 16H63L55 31L60 50L50 76L40 50L46 31Z" fill={`url(#${silk})`} />
      <path d="M45 30L55 28L58 37L42 46Z" fill="#9C4524" />
      <path d="M63 69L71 60L76 64L84 57L88 67Z" fill="#FFE19C" />
      <circle cx="74" cy="43" r="6" fill="#F6BB52" />
      <circle cx="74" cy="43" r="2" fill="#A25A30" />
      <circle cx="49" cy="88" r="3" fill="#F3BC50" />
      <path d="M14 26L31 12L29 17ZM25 42L32 39L30 42L40 59ZM73 27L81 25L78 28Z" fill="#78B08D" opacity={0.75} />
      <path d="M43 46L57 39L58 43L42 51ZM46 56L55 52L53 56L47 59Z" fill="#D5944A" />
      <path d="M61 71L89 68V71L64 73Z" fill="#082222" />
      <circle cx="72" cy="41" r="1.5" fill="#FFF2BA" />
    </ThemeTile>
  );
}

function BreakingBadMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const tile = `pn-bb-t-${uid}`;
  const crystal = `pn-bb-c-${uid}`;
  const shard = `pn-bb-s-${uid}`;

  return (
    <ThemeTile
      className={className} top="#183828" mid="#0E2318" bottom="#07120C" dir="d" glow="#38C9FF" glowOpacity={0.34} glowY="58%" rim="#38C9FF" rimOpacity={0.54} bevel={0.22} shade={0.34} scale={0.96}
      defs={
        <>
          <linearGradient id={tile} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#266341" />
            <stop offset="55%" stopColor="#143D27" />
            <stop offset="100%" stopColor="#0A2115" />
          </linearGradient>
          <linearGradient id={crystal} x1="15%" y1="0%" x2="85%" y2="100%">
            <stop offset="0%" stopColor="#E6FAFF" />
            <stop offset="35%" stopColor="#5EDBFF" />
            <stop offset="75%" stopColor="#0E8FD6" />
            <stop offset="100%" stopColor="#074F80" />
          </linearGradient>
          <linearGradient id={shard} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#C4F4FF" />
            <stop offset="100%" stopColor="#1CA8E8" />
          </linearGradient>
        </>
      }
    >
      {/* Periodic-table chemical tile frame */}
      <rect x="12" y="12" width="76" height="76" rx="8" fill={`url(#${tile})`} stroke="#E6F4EC" strokeWidth="2.8" />
      {/* Tiny hazmat-yellow atomic number bars in top-right corner */}
      <rect x="66" y="19" width="14" height="3.6" rx="1.2" fill="#F5CC36" />
      <rect x="70" y="25" width="10" height="2.8" rx="1" fill="#F5CC36" opacity="0.72" />
      {/* Faceted Blue Sky crystal cluster rising from the center */}
      <polygon
        points="50,18 68,42 62,76 38,76 32,42"
        fill={`url(#${crystal})`}
        stroke="#062236"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <polygon points="50,18 59,44 50,76 41,44" fill="#A6ECFF" opacity="0.52" />
      <polygon points="50,18 68,42 59,44" fill="#FFFFFF" opacity="0.72" />
      {/* Flanking crystal shards */}
      <polygon
        points="24,44 37,54 35,78 21,72"
        fill={`url(#${shard})`}
        stroke="#062236"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <polygon
        points="76,40 80,71 65,78 63,52"
        fill={`url(#${shard})`}
        stroke="#062236"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      {/* Crisp crystal glint star */}
      <path d="M50 25 L52 31 L58 33 L52 35 L50 41 L48 35 L42 33 L48 31 Z" fill="#FFFFFF" />
    </ThemeTile>
  );
}

function BetterCallNotesMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const medal = `pn-bc-m-${uid}`;
  const gold = `pn-bc-g-${uid}`;

  return (
    <ThemeTile
      className={className} top="#FBE8E2" mid="#F2C8BF" bottom="#DEA69B" dir="v" glow="#FFF8F4" glowOpacity={0.55} glowY="40%" rim="#184E9E" rimOpacity={0.52} bevel={0.54} shade={0.14} scale={0.96}
      defs={
        <>
          <radialGradient id={medal} cx="50%" cy="46%" r="52%">
            <stop offset="0%" stopColor="#2664BD" />
            <stop offset="68%" stopColor="#184E9E" />
            <stop offset="100%" stopColor="#0E3066" />
          </radialGradient>
          <linearGradient id={gold} x1="10%" y1="0%" x2="90%" y2="100%">
            <stop offset="0%" stopColor="#FFF0A8" />
            <stop offset="48%" stopColor="#F5C038" />
            <stop offset="100%" stopColor="#B87A14" />
          </linearGradient>
        </>
      }
    >
      {/* Courtroom cobalt emblem disc with crisp ivory ring */}
      <circle cx="50" cy="50" r="39" fill={`url(#${medal})`} stroke="#FCF4EE" strokeWidth="3" />
      <circle cx="50" cy="50" r="33" fill="none" stroke="#F5C038" strokeWidth="1.4" opacity="0.55" />
      {/* Center pillar & base of the Scales of Justice */}
      <rect x="47.5" y="24" width="5" height="47" rx="2.2" fill={`url(#${gold})`} />
      <path d="M33 73 H67 L64 67 H36 Z" fill={`url(#${gold})`} stroke="#102C5C" strokeWidth="1.4" strokeLinejoin="round" />
      <circle cx="50" cy="23" r="4.5" fill="#FFF0A8" stroke="#102C5C" strokeWidth="1.4" />
      {/* Slightly cheeky tilted Saul balance beam */}
      <g transform="rotate(-7 50 32)">
        <rect x="22" y="29.5" width="56" height="4.4" rx="2.2" fill={`url(#${gold})`} stroke="#102C5C" strokeWidth="1.2" />
        {/* Left scale pan */}
        <path d="M26 34 L19 52 H33 Z" fill="none" stroke="#FFE48A" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M16 52 H36 C35 59 31 62 26 62 C21 62 17 59 16 52 Z" fill={`url(#${gold})`} stroke="#102C5C" strokeWidth="1.4" />
        {/* Right scale pan */}
        <path d="M74 34 L67 52 H81 Z" fill="none" stroke="#FFE48A" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M64 52 H84 C83 59 79 62 74 62 C69 62 65 59 64 52 Z" fill={`url(#${gold})`} stroke="#102C5C" strokeWidth="1.4" />
      </g>
      {/* Billboard crimson accent stripe along the base */}
      <rect x="30" y="75.5" width="40" height="5.5" rx="2.5" fill="#B81D38" stroke="#FCF4EE" strokeWidth="1.2" />
    </ThemeTile>
  );
}

function HhmMark({ className = 'w-full h-full' }: ThemeLogoProps) {
  const uid = useId().replace(/:/g, '');
  const tie = `pn-hh-t-${uid}`;
  const lapel = `pn-hh-l-${uid}`;

  return (
    <ThemeTile
      className={className} top="#1F3473" mid="#13204A" bottom="#0A112B" dir="v" glow="#66A8FF" glowOpacity={0.28} glowY="42%" rim="#66A8FF" rimOpacity={0.54} bevel={0.22} shade={0.34} scale={0.98}
      defs={
        <>
          <linearGradient id={tie} x1="20%" y1="0%" x2="80%" y2="100%">
            <stop offset="0%" stopColor="#7CB8FF" />
            <stop offset="48%" stopColor="#2E62D4" />
            <stop offset="100%" stopColor="#16307A" />
          </linearGradient>
          <linearGradient id={lapel} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#1B2B5E" />
            <stop offset="100%" stopColor="#091026" />
          </linearGradient>
        </>
      }
    >
      {/* Crisp white executive dress-shirt V panel */}
      <polygon points="18,12 82,12 50,92" fill="#F2F6FF" />
      {/* Tailored Hamlindigo suit jacket lapels */}
      <polygon points="8,12 24,12 50,92 8,92" fill={`url(#${lapel})`} stroke="#364E94" strokeWidth="1.8" strokeLinejoin="round" />
      <polygon points="92,12 76,12 50,92 92,92" fill={`url(#${lapel})`} stroke="#364E94" strokeWidth="1.8" strokeLinejoin="round" />
      {/* Crisp folded white dress-shirt collar wings */}
      <polygon points="24,12 50,24 34,37" fill="#FFFFFF" stroke="#B8C9E8" strokeWidth="1.8" strokeLinejoin="round" />
      <polygon points="76,12 50,24 66,37" fill="#FFFFFF" stroke="#B8C9E8" strokeWidth="1.8" strokeLinejoin="round" />
      {/* Trademark Hamlindigo Blue Windsor knot & necktie blade */}
      <polygon points="41,22 59,22 55,35 45,35" fill={`url(#${tie})`} stroke="#0A1330" strokeWidth="1.8" strokeLinejoin="round" />
      <polygon points="45,35 55,35 61,76 50,89 39,76" fill={`url(#${tie})`} stroke="#0A1330" strokeWidth="1.8" strokeLinejoin="round" />
      {/* Diagonal silk sheen stripe on the tie */}
      <path d="M44 45 L57 52 M42 58 L59 67" stroke="#A6CEFF" strokeWidth="2.2" strokeLinecap="round" opacity="0.65" />
      {/* Gleaming gold executive tie bar */}
      <rect x="40" y="53" width="21" height="4.4" rx="2" fill="#FFB84D" stroke="#6E4206" strokeWidth="1.1" />
      <rect x="43" y="54.2" width="13" height="1.4" rx="0.7" fill="#FFF3C4" opacity="0.88" />
    </ThemeTile>
  );
}

/**
 * Lazy-loaded registry of bespoke community theme sidebar icons.
 * Keyed by canonical community theme ID from `communityThemes.ts` (Note Boy
 * stays in `LogoIcon.tsx` because `AppIconPicker.tsx` also renders it directly).
 */
export const THEME_LOGOS: Record<CoreThemeLogoId, ComponentType<ThemeLogoProps>> = {
  thegentlemen: TheGentlemenMark,
  breakingbad0: BreakingBadMark,
  bettercallno: BetterCallNotesMark,
  hhm000000000: HhmMark,
  darthvader00: DarthVaderMark,
  deathstar000: DeathStarMark,
  jedi00000000: JediMark,
  whiterabbit0: WhiteRabbitMark,
  thegrid00000: TheGridMark,
  grandtheftno: GrandTheftNotesMark,
  mastersword0: MasterSwordMark,
  shrine000000: ShrineMark,
  harrynoter00: WaxSealMark,
  strangernote: StrangerNotesMark,
  brassvault00: BrassVaultMark,
  ambercrt0000: AmberCrtMark,
};
