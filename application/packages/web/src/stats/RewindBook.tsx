const SPROCKETS = [5, 21, 37, 53, 69, 85, 101] as const;

/** Theme-native miniature 3-frame highlight reel shared by the Home card and widget gallery. */
export function RewindBook() {
  return (
    <svg
      aria-hidden="true"
      width="100%"
      height="100%"
      viewBox="0 0 112 64"
      preserveAspectRatio="xMidYMid meet"
      className="block h-full w-full"
    >
      {/* Filmstrip sprocket perforations */}
      <g fill="rgb(var(--pn-text-muted))" fillOpacity="0.24">
        {SPROCKETS.map((x) => (
          <g key={x}>
            <rect x={x} y="5" width="6" height="3" rx="1.5" />
            <rect x={x} y="56" width="6" height="3" rx="1.5" />
          </g>
        ))}
      </g>

      {/* Adjacent clipped frames */}
      <rect
        x="-8"
        y="13"
        width="33"
        height="38"
        rx="5"
        fill="rgb(var(--pn-surface-2))"
        fillOpacity="0.58"
        stroke="rgb(var(--pn-divider))"
        strokeWidth="1"
      />
      <rect
        x="87"
        y="13"
        width="33"
        height="38"
        rx="5"
        fill="rgb(var(--pn-surface-2))"
        fillOpacity="0.58"
        stroke="rgb(var(--pn-divider))"
        strokeWidth="1"
      />

      {/* Active center highlight frame */}
      <rect
        x="31"
        y="12"
        width="50"
        height="40"
        rx="6"
        fill="rgb(var(--pn-surface-2))"
        stroke="rgb(var(--pn-accent))"
        strokeOpacity="0.52"
        strokeWidth="1.25"
      />
      <circle cx="56" cy="29.5" r="9.5" fill="rgb(var(--pn-accent))" fillOpacity="0.13" />
      <path d="M53.6 25.3 L61 29.5 L53.6 33.7 Z" fill="rgb(var(--pn-accent))" />

      {/* Three pillar indicator dots */}
      <circle cx="48" cy="45.5" r="2" fill="rgb(var(--pn-accent))" />
      <circle cx="56" cy="45.5" r="2" fill="rgb(var(--pn-success))" />
      <circle cx="64" cy="45.5" r="2" fill="rgb(var(--pn-warning))" />
    </svg>
  );
}
