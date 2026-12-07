/**
 * Limits and bounds for local CLI/MCP access (GitHub #1035).
 * Every constant carries its back-reference to the spec.
 * Spec: docs/internal/specs/cli-local-access.md (sections 3.1, 3.2, 5.5, 5.6, 5.7)
 */
import { CLIP_MAX_BODY_BYTES } from '@notes/clipper';
import { INBOX_NOTE_LIMITS } from '@notes/shared/extension';

// Spec: docs/internal/specs/cli-local-access.md (section 5.6)
export const BRIDGE_WRITES_PER_MINUTE = 120;
// Spec: docs/internal/specs/cli-local-access.md (section 5.6)
export const BRIDGE_TRASH_PER_10_MIN = 50;
// Spec: docs/internal/specs/cli-local-access.md (sections 3.1 and 5.6)
export const BRIDGE_MAX_BATCH_IDS = 100;
// Spec: docs/internal/specs/cli-local-access.md (section 3.1)
export const BRIDGE_DEFAULT_PAGE_SIZE = 50;
// Spec: docs/internal/specs/cli-local-access.md (sections 3.1 and 5.6)
export const BRIDGE_MAX_PAGE_SIZE = 200;
// Spec: docs/internal/specs/cli-local-access.md (sections 5.5 and 5.6)
export const BRIDGE_MAX_BODY_BYTES = CLIP_MAX_BODY_BYTES;
// Spec: docs/internal/specs/cli-local-access.md (section 5.5, Tag)
export const BRIDGE_MAX_TAGS_PER_NOTE = INBOX_NOTE_LIMITS.tags;
// Spec: docs/internal/specs/cli-local-access.md (section 5.7)
export const BRIDGE_MAX_LOG_ENTRIES = 500;
// Spec: docs/internal/specs/cli-local-access.md (section 5.7)
export const BRIDGE_LOG_WRITE_SHARE = 250;
// Spec: docs/internal/specs/cli-local-access.md (section 5.7)
export const BRIDGE_UI_LOG_LIMIT = 50;
// Spec: docs/internal/specs/cli-local-access.md (section 5.7)
export const BRIDGE_UI_LOG_WRITE_SHARE = 25;
// Spec: docs/internal/specs/cli-local-access.md (section 5.5, step 5)
export const BRIDGE_REV_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
// Spec: docs/internal/specs/cli-local-access.md (section 3.2)
export const BRIDGE_PREVIEW_CHARS = 200;
// Spec: docs/internal/specs/cli-local-access.md (section 5.6)
export const BRIDGE_MAX_IMAGE_BYTES = 10 * 1000 * 1000;
// Spec: docs/internal/specs/cli-local-access.md (section 5.6)
export const BRIDGE_MAX_IMAGE_PIXELS = 64_000_000;
// Spec: docs/internal/specs/cli-local-access.md (section 5.6)
export const BRIDGE_MAX_IMAGE_DIM = 16_384;
// Spec: docs/internal/specs/cli-local-access.md (section 5.6)
export const BRIDGE_IMAGES_PER_10_MIN = 30;
// Spec: docs/internal/specs/cli-local-access.md (section 5.6)
export const BRIDGE_FOLDER_CREATES_PER_MINUTE = 20;
// Spec: docs/internal/specs/cli-local-access.md (section 5.6)
export const BRIDGE_MAX_FOLDERS = 1000;
// Spec: docs/internal/specs/cli-local-access.md (section 5.6)
export const BRIDGE_MAX_FOLDER_DEPTH = 16;
// Spec: docs/internal/specs/cli-local-access.md (sections 3.2 and 5.6)
export const BRIDGE_MAX_ALT_CHARS = 200;
