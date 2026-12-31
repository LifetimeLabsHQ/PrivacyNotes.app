/**
 * Active Extension Ninja sessions (one per tab, background memory only).
 * Single-use 32-byte nonce admits the shell port once; lock bumps generation.
 */
import type { Browser } from 'wxt/browser';
import { PALETTE_NONCE_BYTES } from '../inlineTypes';
import type { PaletteField, PaletteRow } from './types';

export interface Invocation {
  invocationId: string;
  tabId: number;
  windowId: number;
  incognito: boolean;
  origin: string;
  url: string;
  lockGeneration: number;
  /** Cleared the moment the shell port presents it. */
  nonce: string | null;
  portKey: string | null;
  port: Browser.runtime.Port | null;
  at: number;
  theme: 'light' | 'dark';
  field: PaletteField;
  targetId: string;
  query: string;
  rows: PaletteRow[];
  detail: PaletteRow | null;
  generated: { kind: 'password' | 'alias'; value: string } | null;
  guardUntilMs: number;
  notice: string;
}

const invocations = new Map<number, Invocation>();
let lockGeneration = 0;

export const paletteLockGeneration = (): number => lockGeneration;

export function bumpPaletteLockGeneration(): void {
  lockGeneration += 1;
}

export function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function createInvocation(tabId: number, windowId: number, url: string, incognito = false): Invocation {
  const inv: Invocation = {
    invocationId: crypto.randomUUID(),
    tabId,
    windowId,
    incognito,
    origin: new URL(url).origin,
    url,
    lockGeneration,
    nonce: randomHex(PALETTE_NONCE_BYTES),
    portKey: null,
    port: null,
    at: Date.now(),
    theme: 'light',
    field: null,
    targetId: '',
    query: '',
    rows: [],
    detail: null,
    generated: null,
    guardUntilMs: 0,
    notice: '',
  };
  invocations.set(tabId, inv);
  return inv;
}

export const invocationFor = (tabId: number): Invocation | undefined => invocations.get(tabId);

export const openInvocations = (): Invocation[] => [...invocations.values()];

export function endInvocation(tabId: number): Invocation | undefined {
  const inv = invocations.get(tabId);
  invocations.delete(tabId);
  if (inv) {
    inv.nonce = null;
    inv.portKey = null;
    inv.generated = null;
  }
  return inv;
}

/** Validate and consume the single-use invocation nonce for `tabId`. */
export function takeNonce(tabId: number, nonce: unknown): Invocation | null {
  const inv = invocations.get(tabId);
  if (!inv || !inv.nonce || typeof nonce !== 'string' || nonce !== inv.nonce) return null;
  inv.nonce = null;
  return inv;
}
