/** True when the device has no physical keyboard (phone/tablet). */
export function isTouchOnly(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return 'ontouchstart' in window && !window.matchMedia('(pointer: fine)').matches;
}
