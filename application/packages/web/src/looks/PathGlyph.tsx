import type { CSSProperties } from 'react';
import type { LookArt } from './lookIconsLoader';

/**
 * A look icon, logo or emoji: SVG paths in Phosphor's 256 box (filled with the
 * current color like every Phosphor icon), or a native Unicode emoji sized to
 * match the same square box.
 */
export function PathGlyph({
  paths,
  size,
  className,
  style,
}: {
  paths: LookArt;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  if (typeof paths === 'object' && !Array.isArray(paths) && 'img' in paths) {
    const sized =
      size !== undefined
        ? { width: size, height: size }
        : { width: 'var(--icon-size)', height: 'var(--icon-size)' };
    return (
      <img
        src={paths.img}
        alt=""
        draggable={false}
        className={className ? `pn-custom-icon ${className}` : 'pn-custom-icon'}
        style={{ ...sized, ...style }}
        aria-hidden="true"
      />
    );
  }
  if (typeof paths === 'string') {
    const sized =
      size !== undefined
        ? { width: size, height: size, fontSize: Math.round(size * 0.92) }
        : {
            width: 'var(--icon-size)',
            height: 'var(--icon-size)',
            ...(style?.width ? {} : { fontSize: 'calc(var(--icon-size) * 0.92)' }),
          };
    return (
      <span
        className={className ? `pn-emoji ${className}` : 'pn-emoji'}
        style={{ ...sized, ...style }}
        aria-hidden="true"
      >
        {paths}
      </span>
    );
  }
  if (!Array.isArray(paths)) return null;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      data-pn-icon=""
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="currentColor"
      className={className}
      style={style}
      aria-hidden="true"
    >
      {paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
