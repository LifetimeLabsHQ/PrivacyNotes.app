/**
 * Cancels a file drop no target claimed: the webview would navigate to the
 * file and replace the app. The editor and Markdown file pane claim theirs
 * with `preventDefault()`. The desktop app needs this: `dragDropEnabled` is off.
 */
function cancelUnclaimedFileDrop(e: DragEvent): void {
  if (e.defaultPrevented) return;
  if (!e.dataTransfer?.types.includes('Files')) return;
  if (e.type === 'dragover') e.dataTransfer.dropEffect = 'none';
  e.preventDefault();
}

/**
 * WebKitGTK hands a file-manager drop to the page with no file, only a link
 * whose text is the file's `file://` address. Left alone, the editor pastes
 * that local path into the note. Capture phase, so it wins wherever it lands.
 */
function cancelFileLinkDrop(e: DragEvent): void {
  const dt = e.dataTransfer;
  if (!dt || dt.types.includes('Files') || !dt.types.includes('text/uri-list')) return;
  const html = dt.getData('text/html');
  const text = html
    ? new DOMParser().parseFromString(html, 'text/html').body.textContent ?? ''
    : dt.getData('text/uri-list') || dt.getData('text/plain');
  if (/^\s*file:/i.test(text)) e.preventDefault();
}

/** Called once from main.tsx, before React mounts. */
export function installStrayDropGuard(target: Window = window): void {
  target.addEventListener('drop', cancelFileLinkDrop, true);
  target.addEventListener('dragover', cancelUnclaimedFileDrop);
  target.addEventListener('drop', cancelUnclaimedFileDrop);
}
