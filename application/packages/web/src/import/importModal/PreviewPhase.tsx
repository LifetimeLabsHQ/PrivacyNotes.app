import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { PhotoEstimate, QuotaCheck } from '../importPreflight';
import { withFolderPathTags } from '../folderImport';
import { withBrowserTags } from '../browserBookmarks';
import type { ParsedImport } from '../types';
import { effectiveNoteTags } from '../../inlineTags';
import { previewSpaceTargets } from '../../spaces';
import { useSpaces } from '../../SpacesContext';
import { destinationGroups, existingImportFolder, type ImportDestination, type ImportTarget } from '../destination';
import { backupSettingsNames } from '../../backupRestore';
import { listOf } from '../../scheduleText';
import { formatBytes } from '../../formatBytes';
import { SETTINGS_HELP, SectionEyebrow, StatTile } from '../../settingsUI';
import { Callout, Checkbox, Select } from '../../ui';
import { computeTypeCounts } from './typeCounts';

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
 *  name. A wide pane puts the names in a column beside the rest.
 *  Spec: docs/internal/design/patterns/151-160.md (section 157, 2026-10-30) */
export function PreviewPhase({
  importerLabel,
  file,
  parsed,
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
  destinationRow,
}: {
  importerLabel: string;
  file: { name: string; size: number };
  parsed: ParsedImport;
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
  destinationRow?: ReactNode;
}) {
  const { t } = useTranslation('importExport');
  const { spaceSlots } = useSpaces();
  const { warnings, transforms, notes } = parsed;
  const typeCounts = computeTypeCounts(notes);
  const folderCount = parsed.folders?.length ?? 0;
  const fileCount = parsed.blobs?.size ?? 0;
  // Every importer that rebuilds a folder tree (Obsidian vaults,
  // Notesnook notebooks) gets the folder-tag toggle. Our own backups
  // rebuild one too, but the Restore tab passes no toggle and a restore
  // adds no folder tags.
  const showFolderTags = folderCount > 0;
  // Only Firefox writes these, and only for bookmarks the user labelled,
  // so the toggle appears only when the file actually carries some.
  const showBrowserTags = notes.some((n) => (n.browserTags?.length ?? 0) > 0);
  const allLinks = notes.length > 0 && notes.every((n) => n.type === 'link');
  const allContacts = notes.length > 0 && notes.every((n) => n.type === 'contact');
  const allEvents = notes.length > 0 && notes.every((n) => n.type === 'event');
  // Our own backups carry each note's id, and a restore matches it to the
  // copy the vault holds. A backup written before ids were carried adds
  // everything again, so it keeps the duplicates warning. Only the
  // PrivacyNotes backup formats set an id (ImportedNote.id), so this reads
  // the file itself rather than the importer that opened it.
  const allOwn = notes.length > 0 && notes.every((n) => !!n.id);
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
  // Reflect the folder tags the import is about to add (reactive to the
  // toggle) so the tag counts match what actually lands, not the raw
  // parse-time count. Non-folder imports fall through to notes unchanged.
  const previewNotes = useMemo(() => {
    const withFolders = showFolderTags
      ? withFolderPathTags(notes, folderTags ?? false)
      : notes;
    return withBrowserTags(withFolders, browserTags ?? false);
  }, [showFolderTags, notes, folderTags, browserTags]);
  const sample = previewNotes.slice(0, PREVIEW_SAMPLE);
  const uniqueTagCount = useMemo(
    () => new Set(previewNotes.flatMap((n) => effectiveNoteTags(n))).size,
    [previewNotes]
  );
  const capital = (label: string) => label.charAt(0).toUpperCase() + label.slice(1);
  const offerSourceTag = !!sourceTag && !!onAutoTagChange;
  const hasOptions = !!destinationRow || offerSourceTag
    || (showFolderTags && !!onFolderTagsChange)
    || (oversizeCount > 0 && !!onSplitOversizeChange)
    || (!!photoEstimate && !!onImportPhotosChange)
    || (showBrowserTags && !!onBrowserTagsChange);
  return (
    <div className="@container space-y-4">
      <div className="min-w-0">
        <h3 className="text-title font-semibold text-pn">{t('preview.title')}</h3>
        <div className="text-small text-pn-muted truncate">
          {[importerLabel, file.name, formatBytes(file.size)].join(' \u00b7 ')}
        </div>
      </div>

      <div className="grid gap-4 @2xl:grid-cols-[minmax(0,1fr)_14rem]">
      <div className="min-w-0 space-y-3">
      <div className="grid grid-cols-2 @md:grid-cols-4 gap-2">
        {typeCounts.length > 0
          ? typeCounts.map((tc) => <StatTile key={tc.label} label={capital(tc.label)} value={tc.count} />)
          : <StatTile label={t('preview.items')} value={0} />}
        {folderCount > 0 && <StatTile label={t('shell:browseToggle.folders')} value={folderCount} />}
        {fileCount > 0 && <StatTile label={t('shell:tagsRail.files')} value={fileCount} />}
        <StatTile label={t('preview.uniqueTags')} value={uniqueTagCount} />
      </div>

      {quotaCheck?.exceeds && (
        <Callout tone="danger">
          <Trans
            i18nKey="importExport:preview.quotaExceeded"
            values={{
              needed: formatBytes(quotaCheck.estimatedBytes),
              available: formatBytes(quotaCheck.availableBytes),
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

      {hasOptions && (
        <div className="rounded-lg border border-divider divide-y divide-divider">
          {destinationRow}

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
      {spacePreview.map((row) => (
        <p key={row.spaceId} className={SETTINGS_HELP}>
          {t('preview.spaceFolders', { count: row.count, space: row.label })}
        </p>
      ))}

      <Callout>
        <strong className="text-pn">
          {t('preview.headsUpLabel')}
        </strong>{' '}
        {/* Our own backups, bookmarks and contacts are the sources apply.ts
            matches against the vault, so the standing "you will get
            duplicates" line is false for them. The id match comes first
            because apply.ts runs it before the bookmark and contact rules:
            a newer copy of a contact from our own backup updates its row,
            it is not skipped as a lookalike. */}
        {allOwn
          ? t('preview.restoreMergeNote')
          : allLinks
            ? t('preview.duplicateSkipNote')
            : allContacts
              ? t('preview.contactSkipNote')
              : allEvents
                ? t('preview.eventSkipNote')
                : t('preview.duplicateWarning')}
      </Callout>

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
              const meta = [
                n.folderPath?.join(' / '),
                tagCount > 0 ? t('shell:noteOptionsMenu.tagCount', { count: tagCount }) : '',
              ].filter(Boolean).join(' \u00b7 ');
              return (
                <li key={i} className="min-w-0 rounded-md border border-divider px-2.5 py-1.5">
                  <div className="truncate text-small font-medium text-pn">{n.title || t('common:state.untitled')}</div>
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
