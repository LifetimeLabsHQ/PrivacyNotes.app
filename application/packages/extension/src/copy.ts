// The worker owns both the write and the deadline, even if the popup closes.
import { browser } from 'wxt/browser';

export async function copyAndClear(value: string): Promise<boolean> {
  try {
    return (await browser.runtime.sendMessage({ type: 'copy', text: value, clearAfter: true })) === true;
  } catch {
    return false;
  }
}

export async function copyPlain(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}
