/**
 * Lightweight device fingerprint, so one machine does not take several device
 * slots after a cache clear or browser switch. Raw values stay in this module:
 * callers get only `hashFingerprint` output; the server never sees them.
 */

import { computeFpHashes, type FpHashes } from '@notes/shared';

export interface DeviceFingerprint {
  /** Normalized OS: "macOS", "Windows", "Linux", "iPhone", "iPad", "Android". */
  platform: string;
  /** WebGL unmasked renderer, e.g. "ANGLE (Apple, Apple M4, OpenGL 4.1)" */
  gpu: string;
  /** navigator.hardwareConcurrency, e.g. 10 */
  cores: number;
  /** navigator.language, e.g. "en-US" */
  language: string;
}

/** Collect the four fingerprint signals from the current browser. */
export function collectFingerprint(): DeviceFingerprint {
  return {
    platform: detectDeviceOs(),
    gpu: getGpuRenderer(),
    cores: navigator.hardwareConcurrency || 0,
    language: navigator.language || 'unknown',
  };
}

/**
 * Stable OS/device identifier from the User-Agent: `navigator.platform` says
 * "MacIntel" on all Macs and on iPads in desktop mode, and `userAgentData` is
 * Chrome/Edge only. The iPhone/iPad checks come before "Macintosh" because iPads
 * in desktop mode include it in the UA.
 */
export function detectDeviceOs(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows NT/.test(ua)) return 'Windows';
  if (/Mac OS X|Macintosh/.test(ua)) return 'macOS';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Linux/.test(ua)) return 'Linux';
  return navigator.platform || 'unknown';
}

/**
 * Hash this device's fingerprint with the user-derived pepper. The raw
 * DeviceFingerprint stays inside this module - callers only see the
 * four opaque per-field hashes.
 */
export function hashFingerprint(
  fp: DeviceFingerprint,
  pepper: Uint8Array,
): FpHashes {
  return computeFpHashes(pepper, fp);
}

/**
 * GPU renderer via gl.RENDERER. WEBGL_debug_renderer_info is skipped (deprecated
 * in Firefox, blocked by Brave); gl.RENDERER is less specific but consistent
 * across browsers on one machine, which same-device grouping needs.
 */
function getGpuRenderer(): string {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return 'unknown';
    const glCtx = gl as WebGLRenderingContext;
    const renderer = glCtx.getParameter(glCtx.RENDERER);
    return renderer || 'unknown';
  } catch {
    return 'unknown';
  }
}
