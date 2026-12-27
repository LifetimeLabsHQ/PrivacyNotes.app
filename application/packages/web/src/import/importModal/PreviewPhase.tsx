import { useEffect, useMemo, useState } from 'react';
import { bytesToBase64 } from '@notes/shared';
import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { PhotoEstimate, QuotaCheck } from '../importPreflight';
import { withFolderPathTags } from '../folderImport';
import { withBrowserTags } from '../browserBookmarks';
import type { ParsedImport } from '../types';
import { parseLoginBody } from '../../loginBody';
import { isVaultItemType } from '../../vaultExpiry';
import { effectiveNoteTags } from '../../inlineTags';
import { normalizeTag } from '../../notesRepo';
import { previewSpaceTargets } from '../../spaces';
import { useSpaces } from '../../SpacesContext';
import { destinationGroups, existingImportFolder, type ImportDestination, type ImportTarget } from '../destination';
import { backupSettingsNames } from '../../backupRestore';
import { EffectCounts, type RestoreEffects } from './restoreEffects';
import { contactSecondLine, parseContactBody } from '../../contactBody';
import { scheduleOf } from '../../schedule';
import { parseScene, toExcalidrawFile } from '../../drawing/scene';
import { describeSchedule, listOf } from '../../scheduleText';
import { formatBytes } from '../../formatBytes';
import { SETTINGS_HELP, SectionEyebrow, StatTile } from '../../settingsUI';
import { Callout, Checkbox, Select } from '../../ui';
import { computeTypeCounts } from './typeCounts';

function DrawingPreview({ parsed }: { parsed: ParsedImport }) {
  const { t } = useTranslation('media');
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    setSrc(undefined);
    void import('../../drawing/exportDrawing').then(async ({ exportDrawingBlob }) => {
      if (cancelled) return;
      const scene = parseScene(parsed.notes[0]!.body);
      if (!scene) { setSrc(null); return; }
      // Only use bytes supplied by this file. Never resolve a vault reference.
      const images = new Map<string, string>();
      for (const [id, file] of Object.entries(scene.files)) {
        const blob = parsed.blobs?.get(file.src);
        if (blob) images.set(id, `data:${blob.mime};base64,${bytesToBase64(blob.data)}`);
      }
      const png = await exportDrawingBlob(toExcalidrawFile(scene, images), 'png', { thumbnail: true });
      if (cancelled) return;
      url = URL.createObjectURL(png);
      setSrc(url);
    }).catch(() => { if (!cancelled) setSrc(null); });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [parsed]);

  return src
    ? <img src={src} alt={parsed.notes[0]!.title} className="w-full max-h-72 object-contain rounded-md border border-divider" />
    : <p role="status" className={SETTINGS_HELP}>{t(src === null ? 'image.loadFailed' : 'image.loading')}</p>;
}

/** The "Add to" row: where the import puts its items. */
export function DestinationRow({
  target,
  newFolderName,
  value,
  onChange,
}: {
  target: ImportTarget;
  newFolderName: string;
  value: ImportDestination;
  onChange: (v: ImportDestination) => void;
}) {
  const { t } = useTranslation('importExport');
  const { spaceName } = useSpaces();
  const groups = destinationGroups(target.folders, target.spaceOf, target.openSpace, target.liveIds);
  const newSpace = target.openSpace ?? 'personal';
  // A second import from the same source goes into the folder the first one
  // made, so that folder is selected and no "New folder" is offered.
  const existing = existingImportFolder(target, newFolderName);
  const selected = value === 'new' && existing ? `f:${existing}` : typeof value === 'string' ? value : `f:${value.folderId}`;
  const newOption = !existing && <option value="new">{t('destination.newFolder', { name: newFolderName })}</option>;
  const folderOptions = (entries: (typeof groups)[number]['entries']) =>
    entries.map((e) => (
      <option key={e.id} value={`f:${e.id}`}>{'\u00a0\u00a0'.repeat(e.depth) + e.name}</option>
    ));
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 ${OPTION_ROW}`}>
      <div className="min-w-0">
        <label htmlFor="import-destination" className="block text-body text-pn">{t('shell:quickAdd.addTo')}</label>
        <div className="mt-0.5 text-small text-pn-muted">{t('destination.help')}</div>
      </div>
      <Select
        id="import-destination"
        size="sm"
        value={selected}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === 'none' || v === 'new' ? v : { folderId: v.slice(2) });
        }}
        className="max-w-full"
      >
        <option value="none">{t('destination.none')}</option>
        {!target.spaceOf ? (
          <>
            {newOption}
            {groups.flatMap((g) => folderOptions(g.entries))}
          </>
        ) : (
          groups.map((g) => (
            <optgroup key={g.space} label={spaceName(g.space!)}>
              {g.space === newSpace && newOption}
              {folderOptions(g.entries)}
            </optgroup>
          ))
        )}
      </Select>
    </div>
  );
}

/** One choice in the check step's options group: the padding a row has
 *  inside the group's frame, which draws the lines between the rows. */
const OPTION_ROW = 'px-3 py-2.5';

/** The notes the check step lists by name, before "and N more". */
const PREVIEW_SAMPLE = 8;

/** The check step: what the file holds, what needs attention, every choice
 *  in one group with what happens when it is off, and the first notes by
 *  name. A wide pane puts the names in a column beside the rest. */
export function PreviewPhase({
  importerLabel,
  file,
  parsed,
  alreadyImported = 0,
  newNotes,
  effects,
  quotaCheck,
  sourceTag,
  autoTag,
  onAutoTagChange,
  folderTags,
  onFolderTagsChange,
  browserTags,
  onBrowserTagsChange,
  photoEstimate,
  importPhotos,
  onImportPhotosChange,
  oversizeCount = 0,
  splitOversize,
  onSplitOversizeChange,
  onRecoveryChange,
  bookmarkArchiveAcknowledged,
  onBookmarkArchiveAcknowledged,
  destinationRow,
}: {
  importerLabel: string;
  file: { name: string; size: number };
  parsed: ParsedImport;
  alreadyImported?: number;
  newNotes?: ParsedImport['notes'];
  effects?: RestoreEffects;
  quotaCheck: QuotaCheck | null;
  /** The importer's source tag; with `onAutoTagChange` the step offers it. */
  sourceTag?: string;
  autoTag?: boolean;
  onAutoTagChange?: (v: boolean) => void;
  folderTags?: boolean;
  onFolderTagsChange?: (v: boolean) => void;
  browserTags?: boolean;
  onBrowserTagsChange?: (v: boolean) => void;
  photoEstimate?: PhotoEstimate | null;
  importPhotos?: boolean;
  onImportPhotosChange?: (v: boolean) => void;
  /** Notes over the 1 MB sync limit, and the choice to cut them at headings. */
  oversizeCount?: number;
  splitOversize?: boolean;
  onSplitOversizeChange?: (v: boolean) => void;
  onRecoveryChange?: (enabled: boolean) => void;
  bookmarkArchiveAcknowledged?: boolean;
  onBookmarkArchiveAcknowledged?: (v: boolean) => void;
  destinationRow?: ReactNode;
}) {
  const { t, i18n } = useTranslation('importExport');
  const { spaceSlots } = useSpaces();
  const { warnings, transforms, notes } = parsed;
  const folderCount = parsed.folders?.length ?? 0;
  const mediaCount = parsed.previewFileCount ?? parsed.blobs?.size ?? Object.keys(parsed.blobSizes ?? {}).length;
  // Every importer that rebuilds a folder tree (Obsidian vaults,
  // Notesnook notebooks) gets the folder-tag toggle. Our own backups
  // rebuild one too, but the Restore tab passes no toggle and a restore
  // adds no folder tags.
  const showFolderTags = folderCount > 0;
  // Memoize whole-import scans on `[notes]` so toggling options or changing
  // the destination dropdown never re-walks 200k notes per click.
  const scan = useMemo(() => {
    let hasBrowserTags = false;
    let allLinks = notes.length > 0;
    let allContacts = notes.length > 0;
    let allEvents = notes.length > 0;
    let allOwn = notes.length > 0;
    let hasVault = false;
    let hasCustom = false;
    const baseTags = new Set<string>();
    const folderTagSet = new Set<string>();
    const browserTagSet = new Set<string>();
    const seenFolderSegs = new Set<string>();
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i]!;
      if (n.type !== 'link') allLinks = false;
      if (n.type !== 'contact') allContacts = false;
      if (n.type !== 'event') allEvents = false;
      if (!n.id) allOwn = false;
      if (isVaultItemType(n.type ?? 'note')) hasVault = true;
      if (n.type === 'custom') hasCustom = true;
      const eff = effectiveNoteTags(n);
      for (let j = 0; j < eff.length; j++) baseTags.add(eff[j]!);
      if (showFolderTags && n.folderPath && n.folderPath.length > 0) {
        for (let j = 0; j < n.folderPath.length; j++) {
          const seg = n.folderPath[j]!;
          if (seenFolderSegs.has(seg)) continue;
          seenFolderSegs.add(seg);
          const norm = normalizeTag(seg);
          if (norm) folderTagSet.add(norm);
        }
      }
      if (n.browserTags && n.browserTags.length > 0) {
        hasBrowserTags = true;
        for (let j = 0; j < n.browserTags.length; j++) browserTagSet.add(n.browserTags[j]!);
      }
    }
    return {
      typeCounts: computeTypeCounts(notes),
      showBrowserTags: hasBrowserTags,
      allLinks,
      allContacts,
      allEvents,
      allOwn,
      hasVault,
      hasCustom,
      baseTags,
      folderTagSet,
      browserTagSet,
    };
  }, [notes, showFolderTags]);
  const { typeCounts, showBrowserTags, allLinks, allContacts, allEvents, allOwn, hasVault, hasCustom } = scan;
  const nothingNew = alreadyImported > 0 && newNotes !== undefined && newNotes.length === 0;
  // Our own full backup carries settings beside the notes (subscribed
  // calendars, the Home layout, looks); the preview names the ones it holds,
  // so a file somebody else made cannot bring them in unseen.
  const settingNames = parsed.settings ? backupSettingsNames(parsed.settings) : [];
  const spacePreview = parsed.settings
    ? previewSpaceTargets(
        spaceSlots,
        parsed.settings.spaceSlots,
        parsed.folders ?? [],
        parsed.settings.itemStyles ?? {},
        t,
        parsed.originalFolderIds,
      )
    : [];
  // Only transform the small visible sample (8 items) for preview rendering and
  // combine precomputed tag sets for uniqueTagCount, avoiding cloning 200k notes
  // on every checkbox toggle.
  const sample = useMemo(() => {
    const head = notes.slice(0, PREVIEW_SAMPLE);
    const withFolders = showFolderTags ? withFolderPathTags(head, folderTags ?? false) : head;
    return withBrowserTags(withFolders, browserTags ?? false);
  }, [showFolderTags, notes, folderTags, browserTags]);
  const uniqueTagCount = useMemo(() => {
    const addFolders = showFolderTags && (folderTags ?? false) && scan.folderTagSet.size > 0;
    const addBrowser = (browserTags ?? false) && scan.browserTagSet.size > 0;
    if (!addFolders && !addBrowser) return scan.baseTags.size;
    const merged = new Set(scan.baseTags);
    if (addFolders) for (const tag of scan.folderTagSet) merged.add(tag);
    if (addBrowser) for (const tag of scan.browserTagSet) merged.add(tag);
    return merged.size;
  }, [scan, showFolderTags, folderTags, browserTags]);
  const capital = (label: string) => label.charAt(0).toUpperCase() + label.slice(1);
  const offerSourceTag = !!sourceTag && !!onAutoTagChange;
  const offerRecovery = !!onRecoveryChange && (!!parsed.recovery || notes.some((n) => n.id && !n.trashed && (n.type ?? 'note') === 'note'));
  const hasOptions = offerRecovery || !!destinationRow || offerSourceTag
    || (showFolderTags && !!onFolderTagsChange)
    || (oversizeCount > 0 && !!onSplitOversizeChange)
    || (!!photoEstimate && !!onImportPhotosChange)
    || (showBrowserTags && !!onBrowserTagsChange);
  return (
    <div className="@container space-y-4">
      <div className="min-w-0">
        <h3 className="text-title font-semibold text-pn">{t('preview.title')}</h3>
        <div className="text-small text-pn-muted truncate">
          {[importerLabel, parsed.formatLabel, file.name, formatBytes(file.size)].filter(Boolean).join(' \u00b7 ')}
        </div>
      </div>

      {notes.length === 1 && notes[0]?.type === 'drawing' &&
        (parsed.source === 'excalidraw' || parsed.source === 'obsidian-canvas') && (
        <DrawingPreview parsed={parsed} />
      )}

      <div className="grid gap-4 @2xl:grid-cols-[minmax(0,1fr)_14rem]">
      <div className="min-w-0 space-y-3">
      <div className="grid grid-cols-2 @md:grid-cols-4 gap-2">
        {typeCounts.length > 0
          ? typeCounts.map((tc) => <StatTile wrap key={tc.label} label={capital(tc.label)} value={tc.count} />)
          : <StatTile label={t('preview.items')} value={0} />}
        {folderCount > 0 && <StatTile label={t('shell:browseToggle.folders')} value={folderCount} />}
        {mediaCount > 0 && (
          <StatTile wrap value={mediaCount} label={parsed.source === 'apple-journal'
            ? t('preview.mediaReference', { count: mediaCount })
            : t('preview.mediaFile', { count: mediaCount })} />
        )}
        {(alreadyImported > 0 || parsed.source === 'proton-pass') && (
          <StatTile wrap label={t('preview.alreadyImported')} value={alreadyImported} />
        )}
        <StatTile label={t('preview.uniqueTags')} value={uniqueTagCount} />
      </div>

      {nothingNew && (
        <Callout>{t('preview.allAlreadyImported', { count: alreadyImported })}</Callout>
      )}

      {quotaCheck?.exceedsNotes && (
        <Callout tone="danger">
          <Trans
            i18nKey="importExport:preview.quotaNotesExceeded"
            values={{
              needed: (quotaCheck.incomingCount ?? notes.length).toLocaleString(),
              available: (quotaCheck.availableNotes ?? 0).toLocaleString(),
              limit: (quotaCheck.maxNotes ?? 0).toLocaleString(),
            }}
            components={{ strong: <strong /> }}
          />
        </Callout>
      )}

      {(quotaCheck?.exceedsBytes ?? (quotaCheck?.exceeds && !quotaCheck?.exceedsNotes)) && (
        <Callout tone="danger">
          <Trans
            i18nKey="importExport:preview.quotaExceeded"
            values={{
              needed: formatBytes(quotaCheck!.estimatedBytes),
              available: formatBytes(quotaCheck!.availableBytes),
            }}
            components={{ strong: <strong /> }}
          />
        </Callout>
      )}

      {transforms.length > 0 && (
        <Callout>
          <div className="space-y-1">{transforms.map((item, i) => <div key={i}>{item}</div>)}</div>
        </Callout>
      )}

      {oversizeCount > 0 && onSplitOversizeChange && (
        <Callout tone="warning" title={t('preview.oversize', { count: oversizeCount })} />
      )}

      {warnings.length > 0 && (
        <Callout tone="warning">
          <div className="space-y-1">{warnings.map((w, i) => <div key={i}>{w}</div>)}</div>
        </Callout>
      )}

      {parsed.confirmBookmarkArchive && onBookmarkArchiveAcknowledged && (
        <Callout tone="warning">
          <Checkbox
            checked={bookmarkArchiveAcknowledged ?? false}
            onChange={(event) => onBookmarkArchiveAcknowledged(event.target.checked)}
            label={t('preview.confirmBookmarkArchive')}
            description={t('preview.confirmBookmarkArchiveDesc')}
          />
        </Callout>
      )}

      {hasOptions && (
        <div className="rounded-lg border border-divider divide-y divide-divider">
          {destinationRow}
          {offerRecovery && (
            <Checkbox
              checked={!!parsed.recovery}
              onChange={(e) => onRecoveryChange(e.target.checked)}
              label={t('preview.recoverNotes')}
              description={t('preview.recoverNotesHelp')}
              className={OPTION_ROW}
            />
          )}

          {offerSourceTag && (
            <Checkbox
              checked={autoTag ?? true}
              onChange={(e) => onAutoTagChange(e.target.checked)}
              label={
                <Trans
                  i18nKey="importExport:preview.sourceTagLabel"
                  values={{ tag: `#${sourceTag}` }}
                  components={{ tag: <span className="font-mono text-accent" /> }}
                />
              }
              description={t('preview.sourceTagDesc')}
              className={OPTION_ROW}
            />
          )}

          {showFolderTags && onFolderTagsChange && (
            <Checkbox
              checked={folderTags ?? false}
              onChange={(e) => onFolderTagsChange(e.target.checked)}
              label={t('folderImport.tagLabel')}
              description={t('folderImport.tagDesc')}
              className={OPTION_ROW}
            />
          )}

          {oversizeCount > 0 && onSplitOversizeChange && (
            <Checkbox
              checked={splitOversize ?? false}
              onChange={(e) => onSplitOversizeChange(e.target.checked)}
              label={t('preview.splitOversize', { count: oversizeCount })}
              className={OPTION_ROW}
            />
          )}

          {photoEstimate && onImportPhotosChange && (
            <Checkbox
              checked={photoEstimate.fits && (importPhotos ?? true)}
              disabled={!photoEstimate.fits}
              onChange={(e) => onImportPhotosChange(e.target.checked)}
              label={t('contactImport.photosLabel')}
              description={
                !photoEstimate.fits && photoEstimate.available !== null
                  ? t('contactImport.photosTooBig', {
                      count: photoEstimate.count,
                      size: formatBytes(photoEstimate.bytes),
                      shortfall: formatBytes(photoEstimate.bytes - photoEstimate.available),
                    })
                  : photoEstimate.available !== null
                    ? t('contactImport.photosDesc', {
                        count: photoEstimate.count,
                        size: formatBytes(photoEstimate.bytes),
                        pct: Math.min(100, Math.round((photoEstimate.bytes / Math.max(1, photoEstimate.available)) * 100)),
                        free: formatBytes(photoEstimate.available),
                      })
                    : t('contactImport.photosDescNoQuota', {
                        count: photoEstimate.count,
                        size: formatBytes(photoEstimate.bytes),
                      })
              }
              className={OPTION_ROW}
            />
          )}

          {showBrowserTags && onBrowserTagsChange && (
            <Checkbox
              checked={browserTags ?? false}
              onChange={(e) => onBrowserTagsChange(e.target.checked)}
              label={t('browserImport.tagLabel')}
              description={t('browserImport.tagDesc')}
              className={OPTION_ROW}
            />
          )}
        </div>
      )}

      {quotaCheck && !quotaCheck.exceeds && (
        <p className={SETTINGS_HELP}>
          {t('preview.storageLine', {
            needed: formatBytes(quotaCheck.estimatedBytes),
            available: formatBytes(quotaCheck.availableBytes),
          })}
        </p>
      )}

      {settingNames.length > 0 && (
        <p className={SETTINGS_HELP}>
          {t('preview.backupSettings', { list: listOf(settingNames.map((k) => t(`preview.backupSetting.${k}`))) })}
        </p>
      )}
      {effects && <EffectCounts effects={effects} />}
      {spacePreview.map((row) => (
        <p key={row.spaceId} className={SETTINGS_HELP}>
          {t('preview.spaceFolders', { count: row.count, space: row.label })}
        </p>
      ))}

      <Callout>
        <strong className="text-pn">
          {t('preview.headsUpLabel')}
        </strong>{' '}
        {/* Our own backup updates matching rows by id before bookmark, contact
            or general skip-duplicate rules run; other sources skip already-saved
            items without modifying them. */}
        {parsed.recovery
          ? t(notes.length ? 'preview.recoveryCopies' : 'preview.noConflicts')
          : allOwn
          ? t('preview.restoreMergeNote')
          : allLinks
            ? t('preview.duplicateSkipNote')
            : allContacts
              ? t('preview.contactSkipNote')
              : allEvents
                ? t('preview.eventSkipNote')
                : t('preview.duplicateWarning')}
      </Callout>

      {hasVault && !allOwn && (
        <p className={SETTINGS_HELP}>{t('preview.vaultBrowserNotice')}</p>
      )}
      {parsed.source === 'proton-pass' && hasCustom && (
        <p className={SETTINGS_HELP}>{t('preview.protonReturningHint')}</p>
      )}

      <p className={SETTINGS_HELP}>{t('preview.nothingWritten')}</p>
      </div>

      {sample.length > 0 && (
        <section className="min-w-0">
          <SectionEyebrow className="mb-1.5">
            {t('preview.whatComesIn')}
          </SectionEyebrow>
          <ul className="space-y-1">
            {sample.map((n, i) => {
              const tagCount = effectiveNoteTags(n).length;
              const schedule = n.type === 'event' ? scheduleOf(n.trackers, n.type) : null;
              const detail = n.type === 'contact' ? contactSecondLine(parseContactBody(n.body))
                : schedule ? describeSchedule(schedule, i18n.getFixedT(null, 'shell')) : '';
              const meta = [
                n.type === 'login' ? parseLoginBody(n.body).username : '',
                n.folderPath?.join(' / '),
                tagCount > 0 ? t('shell:noteOptionsMenu.tagCount', { count: tagCount }) : '',
              ].filter(Boolean).join(' \u00b7 ');
              return (
                <li key={i} className="min-w-0 rounded-md border border-divider px-2.5 py-1.5">
                  <div className="truncate text-small font-medium text-pn">{n.title || t('common:state.untitled')}</div>
                  {detail && <div className="text-small text-pn-muted [overflow-wrap:anywhere]">{detail}</div>}
                  {meta && <div className="truncate text-meta text-pn-muted">{meta}</div>}
                </li>
              );
            })}
          </ul>
          {notes.length > sample.length && (
            <div className="mt-1.5 text-small text-pn-muted">
              {t('preview.andMore', { count: notes.length - sample.length })}
            </div>
          )}
        </section>
      )}
      </div>
    </div>
  );
}
