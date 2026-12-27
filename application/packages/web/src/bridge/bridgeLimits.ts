/**
 * Limits and bounds for local CLI/MCP access.
 * Every constant carries its back-reference to the spec.
 */
import { CLIP_MAX_BODY_BYTES } from '@notes/clipper';
import { INBOX_NOTE_LIMITS } from '@notes/shared/extension';

export const BRIDGE_WRITES_PER_MINUTE = 120;
export { BRIDGE_MAX_BATCH_IDS, BRIDGE_TRASH_PER_10_MIN } from '@notes/shared/extension';
export const BRIDGE_DEFAULT_PAGE_SIZE = 50;
export const BRIDGE_MAX_PAGE_SIZE = 200;
export const BRIDGE_MAX_BODY_BYTES = CLIP_MAX_BODY_BYTES;
export const BRIDGE_MAX_TAGS_PER_NOTE = INBOX_NOTE_LIMITS.tags;
export const BRIDGE_MAX_LOG_ENTRIES = 500;
export const BRIDGE_LOG_WRITE_SHARE = 250;
export const BRIDGE_UI_LOG_LIMIT = 50;
export const BRIDGE_UI_LOG_WRITE_SHARE = 25;
export const BRIDGE_REV_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const BRIDGE_PREVIEW_CHARS = 200;
export const BRIDGE_MAX_IMAGE_BYTES = 10 * 1000 * 1000;
export const BRIDGE_MAX_IMAGE_PIXELS = 64_000_000;
export const BRIDGE_MAX_IMAGE_DIM = 16_384;
export const BRIDGE_IMAGES_PER_10_MIN = 30;
export const BRIDGE_FOLDER_CREATES_PER_MINUTE = 20;
export const BRIDGE_MAX_FOLDERS = 1000;
export const BRIDGE_MAX_FOLDER_DEPTH = 16;
export const BRIDGE_MAX_ALT_CHARS = 200;
