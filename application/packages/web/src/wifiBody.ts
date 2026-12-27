/**
 * The body of a Wi-Fi network vault item: one JSON object in the note body.
 * Pure leaf module (no React, DOM, or i18n) so forms, list rows, search,
 * importers, and exporters share one source of truth.
 */
import { storedVaultKeys } from './vaultBody';

export const WIFI_SECURITY_OPTIONS = ['WPA3', 'WPA2', 'WPA', 'WEP', 'none'] as const;
export type WifiSecurity = (typeof WIFI_SECURITY_OPTIONS)[number];

export interface WifiData {
  ssid: string;
  password: string;
  security: WifiSecurity;
  hidden: boolean;
  notes: string;
}

const VALID_SECURITY = new Set<string>(WIFI_SECURITY_OPTIONS);

/** Normalize security strings or numeric enums from importers into WifiSecurity. */
export function normalizeWifiSecurity(raw: unknown): WifiSecurity {
  if (typeof raw === 'number') {
    // Proton Pass Wi-Fi protobuf enum: 0=Unspecified, 1=WPA, 2=WPA2, 3=WPA3, 4=WEP
    if (raw === 1) return 'WPA';
    if (raw === 2) return 'WPA2';
    if (raw === 3) return 'WPA3';
    if (raw === 4) return 'WEP';
    return 'WPA2';
  }
  if (typeof raw !== 'string') return 'WPA2';
  const s = raw.trim();
  if (!s) return 'WPA2';
  if (VALID_SECURITY.has(s)) return s as WifiSecurity;
  const lower = s.toLowerCase();
  if (lower === 'none' || lower === 'open' || lower === 'nopass' || lower === 'unencrypted' || lower === 'no password') {
    return 'none';
  }
  if (lower.includes('wpa3')) return 'WPA3';
  if (lower.includes('wpa2')) return 'WPA2';
  if (lower.includes('wep')) return 'WEP';
  if (lower.includes('wpa')) return 'WPA';
  return 'WPA2';
}

function emptyWifiData(): WifiData {
  return {
    ssid: '',
    password: '',
    security: 'WPA2',
    hidden: false,
    notes: '',
  };
}

export function parseWifiBody(body: string): WifiData {
  try {
    const parsed = JSON.parse(body);
    return {
      ssid: typeof parsed?.ssid === 'string' ? parsed.ssid : '',
      password: typeof parsed?.password === 'string' ? parsed.password : '',
      security: normalizeWifiSecurity(parsed?.security),
      hidden: parsed?.hidden === true,
      notes: typeof parsed?.notes === 'string' ? parsed.notes : '',
    };
  } catch {
    return emptyWifiData();
  }
}

/** `previous` is the stored body; unknown keys from newer versions are preserved. */
export function serializeWifiBody(data: WifiData, previous = ''): string {
  return JSON.stringify({
    ...storedVaultKeys(previous),
    ssid: data.ssid,
    password: data.password,
    security: normalizeWifiSecurity(data.security),
    hidden: data.hidden === true,
    notes: data.notes,
  });
}

export const EMPTY_WIFI_BODY = serializeWifiBody(emptyWifiData());

/** Escape ZXing Wi-Fi QR special characters (`\`, `;`, `,`, `"`, `:`). */
export function escapeWifiQrValue(value: string): string {
  return value.replace(/([\\;,":])/g, '\\$1');
}

/**
 * Standard Android/iOS camera Wi-Fi QR payload:
 * `WIFI:T:<WPA|WEP|nopass>;S:<ssid>;P:<password>;H:true;;`
 * Returns `''` when the SSID is empty or the escaped payload exceeds QR version 40-M.
 */
export function buildWifiQrPayload(data: Pick<WifiData, 'ssid' | 'password' | 'security' | 'hidden'>): string {
  const ssid = data.ssid;
  const maxBytes = 2331;
  if (ssid.length > maxBytes || (data.security !== 'none' && data.password.length > maxBytes) || !ssid.trim()) return '';
  const type = data.security === 'none' ? 'nopass' : data.security === 'WEP' ? 'WEP' : 'WPA';
  const parts = [`T:${type}`, `S:${escapeWifiQrValue(ssid)}`];
  if (type !== 'nopass') {
    parts.push(`P:${escapeWifiQrValue(data.password)}`);
  }
  if (data.hidden) {
    parts.push('H:true');
  }
  const payload = `WIFI:${parts.join(';')};;`;
  return new TextEncoder().encode(payload).length <= maxBytes ? payload : '';
}
