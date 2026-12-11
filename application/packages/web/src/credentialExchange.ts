/**
 * Credential Exchange: the web half of the six `fill_cxp_*` commands
 * (`src-tauri/src/fill_copy.rs`): CXF import to the preview, `buildCxfPayload`
 * for the iOS 26 export, `importFromAnotherApp` on Android. Never in the demo.
 */
import type { LocalNote } from './db';
import type { FolderDef } from './folders';
import { isDemoMode } from './demo';
import { detectPlatform } from './devices';
import i18n from './i18n';

/** The six commands. `fill_cxp_import` is Android's transfer from another app. */
type CxpCommand =
  | 'fill_cxp_status'
  | 'fill_cxp_pending_import'
  | 'fill_cxp_consume_import'
  | 'fill_cxp_clear_pending'
  | 'fill_cxp_export'
  | 'fill_cxp_import';

export interface CxpStatus {
  supported: boolean;
  canImport: boolean;
  canExport: boolean;
  /** iOS 26.4+ and Android: a passkey's PRF secret travels too. */
  supportsPrfExtensions: boolean;
}

const UNSUPPORTED: CxpStatus = { supported: false, canImport: false, canExport: false, supportsPrfExtensions: false };

/** The largest document that crosses IPC either way, in UTF-8 bytes. */
export const MAX_CXP_JSON_BYTES = 8 * 1024 * 1024;

/** The token capture and the transfer out are iOS 26 APIs. */
function onIos(): boolean {
  return detectPlatform() === 'ios' && !isDemoMode();
}

/** Android Credential Transfer: the import from another app runs here, and
 *  the export is that app's import (the Vault export card says how). */
export function cxpOnAndroid(): boolean {
  return detectPlatform() === 'android' && !isDemoMode();
}

async function cxpInvoke<T>(cmd: CxpCommand, args?: Record<string, unknown>): Promise<T> {
  if (isDemoMode()) throw new Error('demo_mode');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** The refusal code of a failed call: the native side rejects with the code
 *  itself (`cancelled`, `gone`, `too-large`...), this module with an Error. */
export function cxpErrorCode(err: unknown): string | null {
  if (typeof err === 'string') return err;
  return err instanceof Error ? err.message : null;
}

/** A failure that needs no line: the person closed the system's sheet
 *  (`cancelled`), or an earlier look already took the token (`gone`). */
export function isQuietCxpFailure(err: unknown): boolean {
  const code = cxpErrorCode(err);
  return code === 'cancelled' || code === 'gone';
}

/** The line to show for a failed transfer: a document over the cap cannot
 *  go through again, so that one points at the file instead of a retry. */
export function cxpFailureMessage(err: unknown): string {
  return i18n.t(cxpErrorCode(err) === 'too-large' ? 'importExport:cxp.tooLarge' : 'importExport:cxp.failed');
}

let statusAsked: Promise<CxpStatus> | null = null;

/** What this device can do, asked once per session. Unsupported off the
 *  phones and in the demo; a failed question is asked again next time. */
export function credentialExchangeStatus(): Promise<CxpStatus> {
  if (!onIos() && !cxpOnAndroid()) return Promise.resolve(UNSUPPORTED);
  statusAsked ??= cxpInvoke<CxpStatus>('fill_cxp_status').catch(() => {
    statusAsked = null;
    return UNSUPPORTED;
  });
  return statusAsked;
}

/** The token of an import another app handed over, or null. */
export async function pendingCxpImport(): Promise<string | null> {
  if (!onIos()) return null;
  try {
    const pending = await cxpInvoke<{ hasPending: boolean; token?: string | null }>('fill_cxp_pending_import');
    return pending.hasPending && typeof pending.token === 'string' ? pending.token : null;
  } catch {
    return null;
  }
}

/** Takes the handed-over document, as a file for the CXF importer. The token
 *  is used up by this call whatever happens next. */
export async function consumeCxpImport(token: string): Promise<File> {
  const { cxfJson } = await cxpInvoke<{ cxfJson: string }>('fill_cxp_consume_import', { token });
  if (utf8Length(cxfJson) > MAX_CXP_JSON_BYTES) throw new Error('too-large');
  return new File([cxfJson], 'credential-exchange.json', { type: 'application/json' });
}

/**
 * Android: the system's picker of apps that offer an export, then the chosen
 * app's document as a file for the CXF importer, or null when the picker was
 * closed. A failure throws an Error whose message is the line to show.
 */
export async function importFromAnotherApp(): Promise<File | null> {
  let result: { cxfJson?: string; cancelled?: boolean };
  try {
    if (!cxpOnAndroid()) throw new Error('unsupported');
    result = await cxpInvoke<{ cxfJson?: string; cancelled?: boolean }>('fill_cxp_import');
  } catch (err) {
    // `unavailable`: no app on this phone offers an export.
    throw new Error(err === 'unavailable' ? i18n.t('importExport:cxp.noExporterAndroid') : cxpFailureMessage(err));
  }
  if (result.cancelled) return null;
  const cxfJson = result.cxfJson ?? '';
  if (!cxfJson) throw new Error(i18n.t('importExport:cxp.failed'));
  if (utf8Length(cxfJson) > MAX_CXP_JSON_BYTES) throw new Error(cxpFailureMessage('too-large'));
  return new File([cxfJson], 'credential-exchange.json', { type: 'application/json' });
}

/** Drops a waiting import token (sign-out, forgetting this device). Never
 *  throws: the token also dies in memory within five minutes. */
export async function clearCxpPendingImportSafe(): Promise<void> {
  if (!onIos()) return;
  try {
    await cxpInvoke('fill_cxp_clear_pending');
  } catch {
    /* nothing to undo */
  }
}

/**
 * Hands the live Vault items to another app through the system sheet, as the
 * document the Credential Exchange file export writes. A closed sheet throws
 * an AbortError, so the export runner says nothing and records nothing.
 */
export async function exportVaultCxp(notes: LocalNote[], folders: FolderDef[]): Promise<{ demotedSshKeys: number }> {
  const { buildCxfPayload } = await import('./export/cxf');
  const { doc, demotedSshKeys } = buildCxfPayload(notes, folders);
  const cxfJson = JSON.stringify(doc);
  let result: { cancelled?: boolean };
  try {
    if (utf8Length(cxfJson) > MAX_CXP_JSON_BYTES) throw new Error('too-large');
    result = await cxpInvoke<{ cancelled?: boolean }>('fill_cxp_export', { cxfJson });
  } catch (err) {
    throw new Error(cxpFailureMessage(err));
  }
  if (result.cancelled) throw new DOMException('Canceled', 'AbortError');
  return { demotedSshKeys };
}
