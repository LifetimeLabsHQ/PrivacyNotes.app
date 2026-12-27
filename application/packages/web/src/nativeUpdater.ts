import { Channel, invoke } from '@tauri-apps/api/core';
import type { DownloadEvent } from '@tauri-apps/plugin-updater';

export async function check() {
  const result = await invoke<{ rid: number; version: string } | null>('updater_request', { request: { action: 'check' } });
  if (!result) return null;
  const { rid, version } = result;
  const download = (action: 'download' | 'downloadAndInstall') => (onEvent: (event: DownloadEvent) => void) =>
    invoke<void>('updater_request', { request: { action, rid }, onEvent: new Channel(onEvent) });
  return {
    version,
    download: download('download'),
    downloadAndInstall: download('downloadAndInstall'),
    install: () => invoke<void>('updater_request', { request: { action: 'install', rid } }),
    close: () => invoke<void>('updater_request', { request: { action: 'close', rid } }),
  };
}
