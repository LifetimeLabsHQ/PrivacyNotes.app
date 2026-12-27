/**
 * The vim chunk's only entry. CodeMirror and the native Vim engine load through
 * here and nowhere else: no file outside this one and what it imports names
 * `@codemirror/*` or `vim/engine/*`, so the boot path never carries them.
 */
import './vimLocale';

export { createVimSurface } from './CodeMirrorSurface';
export { applyVimrc, checkVimrc, parseVimrc } from './vimrc';
export type { VimrcProblem, VimrcResult } from './vimrc';
export type { VimHost, VimSurfaceOptions, VimWriteResult } from './vimTypes';
export { endRecording, wipeAll } from './wipe';
