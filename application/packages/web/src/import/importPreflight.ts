/**
 * Import preflight: loads the importer message catalog, runs the selected
 * importer's `parse`, samples contact photos to estimate their compressed cost,
 * and checks server storage quota + per-file attachment caps behind a
 * `QuotaPort` seam. Kept off the boot path (imported only from `ImportModal`).
 */

import type { SupabaseClient } from '@notes/shared';
import { perFileLimit } from '../attachmentValidation';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { proUnlocked } from '../demo';
import { fetchQuotaUsage, recalculateQuota } from '../devices';
import { formatBytes } from '../formatBytes';
import i18n, { ensureImportLogLoaded } from '../i18n';
import { contactPhotoOptions, processImage } from '../imageProcessing';
import { isRecord } from '../isRecord';
import { isUnsyncedLocalVault } from '../localOnly';
import { estimateBlobBytes, estimateNoteStoredBytes } from '../notesViewUtils';
import { previewImportDuplicates } from './dedupe';
import { splitForImport } from './importSplit';
import type { ImportedNote, ImporterEntry, ParsedImport } from './types';

export interface QuotaCheck {
  estimatedBytes: number;
  availableBytes: number;
  exceedsBytes?: boolean;
  incomingCount?: number;
  availableNotes?: number;
  maxNotes?: number;
  exceedsNotes?: boolean;
  exceeds: boolean;
}

/**
 * What an address book's photos cost once sized down. `bytes` is sampled from
 * the file, not a table: photo sizes vary by two orders of magnitude. `fits`
 * is decided BEFORE anything is written, so photos are declined as a whole.
 */
export interface PhotoEstimate {
  count: number;
  bytes: number;
  /** `null` when the quota could not be read (offline, demo, unsynced local vault). */
  available: number | null;
  fits: boolean;
}

export interface QuotaUsageSnapshot {
  maxTotalBytes: number;
  totalBytes: number;
  imageBytes: number;
  noteCount?: number;
  maxNotes?: number;
}

export interface QuotaPort {
  /** Read fresh server storage usage, or return `null` when no server quota applies. */
  readUsage(): Promise<QuotaUsageSnapshot | null>;
  /** Optional override for counting only the notes and blob bytes a PrivacyNotes backup restore adds. */
  restoreAdds?(parsed: ParsedImport): Promise<{ notes: ImportedNote[]; blobBytes: number }>;
  /** Whether the account's files go to its own storage: they use none of our room then, its notes still do (own-storage.md, section 5). */
  filesElsewhere?(): Promise<boolean>;
}

export interface PreparedImportPreview {
  parsed: ParsedImport;
  quotaCheck: QuotaCheck | null;
  splitQuota?: QuotaCheck;
  photoEstimate: PhotoEstimate | null;
  importPhotos: boolean;
  /** Pre-computed foreign-import duplicate count and non-duplicate items for the preview UI. */
  duplicatePreview?: { alreadyImported: number; newNotes: ImportedNote[] };
}

/** Live Supabase quota adapter: skips network calls for unsynced local vaults,
 *  and refreshes quota server-side (best-effort) before reading usage. */
export function createSupabaseQuotaPort(supabase: SupabaseClient, isPro: boolean): QuotaPort {
  return {
    async readUsage() {
      if (isUnsyncedLocalVault()) return null;
      await recalculateQuota(supabase).catch(() => {});
      return fetchQuotaUsage(supabase, isPro);
    },
  };
}

/** In-memory quota adapter for unit tests (returns a fixed snapshot, `null`, or throws an error). */
export function createMemoryQuotaPort(
  usage: QuotaUsageSnapshot | null | Error,
  restoreAdds?: QuotaPort['restoreAdds'],
): QuotaPort {
  return {
    async readUsage() {
      if (usage instanceof Error) throw usage;
      return usage;
    },
    ...(restoreAdds ? { restoreAdds } : {}),
  };
}

/** Per-note stored-bytes estimate via the shared server-cost estimator
 *  (UTF-8 measured, base64-expanded: estimating from UTF-16 length x1.4
 *  undercounts CJK imports by ~3x, so the "will not fit" gate would never
 *  fire for exactly the imports most likely to blow the quota). */
function estimateImportBytes(notes: readonly ImportedNote[]): number {
  let total = 0;
  for (const n of notes) {
    total += estimateNoteStoredBytes(n.title ?? '', n.body ?? '', n.tags ?? []);
  }
  return total;
}

/** How many photos the estimate compresses to find the median. */
const PHOTO_SAMPLE = 20;

async function sampleContactPhotos(
  parsed: ParsedImport,
): Promise<{ count: number; bytes: number } | null> {
  const photos = [...(parsed.blobs?.values() ?? [])].filter((b) => b.ceiling === 'contact');
  if (photos.length === 0) return null;
  const step = Math.max(1, Math.floor(photos.length / PHOTO_SAMPLE));
  const sizes: number[] = [];
  for (let i = 0; i < photos.length && sizes.length < PHOTO_SAMPLE; i += step) {
    const b = photos[i]!;
    const result = await processImage(
      new File([b.data as BlobPart], b.name, { type: b.mime }),
      contactPhotoOptions(),
    );
    sizes.push(result.ok ? result.image.sizeBytes : b.data.length);
  }
  sizes.sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)] ?? 0;
  return { count: photos.length, bytes: estimateBlobBytes(median) * photos.length };
}

/**
 * Parse one file through an importer, sample contact photos, and run the
 * best-effort storage quota + per-file attachment limit preflight.
 */
export async function prepareImportPreview({
  importer,
  file,
  quota,
  check,
  isPro,
  onProgress,
}: {
  importer: Pick<ImporterEntry, 'parse'>;
  file: File;
  quota: QuotaPort;
  check?: () => void;
  isPro: boolean;
  onProgress?: (status: string) => void;
}): Promise<PreparedImportPreview> {
  await ensureImportLogLoaded();
  check?.();
  const parsed = await importer.parse(file, onProgress);
  check?.();

  let duplicatePreview: { alreadyImported: number; newNotes: ImportedNote[] } | undefined;
  if (parsed.source !== 'privacynotes') {
    try {
      duplicatePreview = await previewImportDuplicates(parsed);
    } catch (err) {
      if (isRecord(err) && err.name === 'AbortError') throw err;
    }
    check?.();
  }

  // Sample contact photos before reading quota so count and size still show when quota is unavailable.
  const photos = await sampleContactPhotos(parsed);
  let photoEstimate: PhotoEstimate | null = photos ? { ...photos, available: null, fits: true } : null;
  let importPhotos = true;
  let quotaCheck: QuotaCheck | null = null;
  let splitQuota: QuotaCheck | undefined;
  let oversize = 0;
  let capLabel = '';

  try {
    check?.();
    const usage = await quota.readUsage();
    check?.();
    if (usage !== null) {
      const available = Math.max(
        0,
        usage.maxTotalBytes - usage.totalBytes - usage.imageBytes,
      );
      // The per-file cap below stays either way (O2).
      const own = (await quota.filesElsewhere?.()) ?? false;
      const photosFit = photos ? own || photos.bytes <= available : true;
      if (photos) {
        // Our room says nothing of a person's own storage: the line without a share of it.
        photoEstimate = { ...photos, available: own ? null : available, fits: photosFit };
        importPhotos = photosFit;
      }

      let blobBytes = photos && photosFit ? photos.bytes : 0;
      if (parsed.blobs && parsed.blobs.size > 0) {
        const countedFiles = new Set<Uint8Array>();
        for (const blob of parsed.blobs.values()) {
          if (blob.ceiling === 'contact') continue;
          if (blob.file) {
            if (countedFiles.has(blob.data)) continue;
            countedFiles.add(blob.data);
          }
          blobBytes += estimateBlobBytes(blob.data.length);
        }
      } else {
        blobBytes = parsed.blobBytes ?? 0;
      }

      const readAdds = parsed.source === 'privacynotes' && parsed.blobSizes
        ? quota.restoreAdds ?? (async (p: ParsedImport) => (await import('./privacynotes')).restoreAdds(p))
        : undefined;
      const estimate = async (notes: ImportedNote[]): Promise<QuotaCheck> => {
        check?.();
        const { notes: countedNotes, blobBytes: countedBytes } = readAdds
          ? await readAdds(notes === parsed.notes ? parsed : { ...parsed, notes })
          : { notes, blobBytes };
        check?.();
        const estimatedBytes = estimateImportBytes(countedNotes) + (own ? 0 : countedBytes);
        const exceedsBytes = estimatedBytes > available;
        const hasNoteLimit = typeof usage.noteCount === 'number' && typeof usage.maxNotes === 'number';
        const incomingCount = countedNotes.length;
        const availableNotes = hasNoteLimit ? Math.max(0, usage.maxNotes! - usage.noteCount!) : undefined;
        const exceedsNotes = hasNoteLimit ? incomingCount > availableNotes! : false;
        return {
          estimatedBytes,
          availableBytes: available,
          exceedsBytes,
          ...(hasNoteLimit
            ? {
                incomingCount,
                availableNotes,
                maxNotes: usage.maxNotes!,
                exceedsNotes,
              }
            : {}),
          exceeds: exceedsBytes || exceedsNotes,
        };
      };
      const notesForQuota = duplicatePreview ? duplicatePreview.newNotes : parsed.notes;
      quotaCheck = await estimate(notesForQuota);
      const parts = splitForImport(notesForQuota);
      if (parts !== notesForQuota) splitQuota = await estimate(parts);

      const cap = perFileLimit(
        proUnlocked(isPro),
        usage.maxTotalBytes > PRO_BASE_STORAGE_BYTES,
      );
      for (const blob of parsed.blobs?.values() ?? []) {
        if (blob.ceiling === 'contact') continue;
        if (blob.data.length > cap) oversize++;
      }
      capLabel = formatBytes(cap);
    }
  } catch (err) {
    if (isRecord(err) && err.name === 'AbortError') throw err;
    quotaCheck = null;
  }

  return {
    parsed:
      oversize > 0
        ? {
            ...parsed,
            warnings: [
              ...parsed.warnings,
              i18n.t('importExport:preview.oversizeAttachments', {
                count: oversize,
                limit: capLabel,
              }),
            ],
          }
        : parsed,
    quotaCheck,
    ...(splitQuota && { splitQuota }),
    photoEstimate,
    importPhotos,
    ...(duplicatePreview ? { duplicatePreview } : {}),
  };
}
