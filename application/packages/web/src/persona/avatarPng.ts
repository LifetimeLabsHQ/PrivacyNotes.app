/**
 * A persona avatar as a PNG, drawn into a canvas on the device from the
 * standalone SVG (`avatarSvgString` for procedural styles, or the lazy theme
 * SVG mark for `icons`). Rejects when the picture cannot be drawn; callers
 * show that. Spec: docs/contrib/personas.md (section 7.3)
 */
import type { AvatarStyle } from '../personaBody';
import { loadThemeLogo } from '../themeLogoResolver';
import { serializeThemeLogoSvg } from '../themeLogoSvg';
import { avatarSvgString, drawAvatar } from './avatars';
import { personaThemeIconId } from './themeAvatars';

/** The PNG size a site's profile photo gets. */
const AVATAR_PNG_SIZE = 512;

export async function avatarPng(style: AvatarStyle, n: number, name: string, size = AVATAR_PNG_SIZE): Promise<Blob> {
  // Full-bleed square: external sites apply their own circle or rounded mask.
  let svg: string;
  if (style === 'icons') {
    const Comp = await loadThemeLogo(personaThemeIconId(n));
    if (!Comp) throw new Error('avatar icon');
    svg = serializeThemeLogoSvg(Comp, { size, fullBleed: true });
  } else {
    svg = avatarSvgString(drawAvatar(style, n, name), size, { clip: false });
  }
  const img = new Image();
  const loaded = new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('avatar image'));
  });
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await loaded;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('avatar canvas');
  ctx.drawImage(img, 0, 0, size, size);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('avatar png'))), 'image/png'));
}
