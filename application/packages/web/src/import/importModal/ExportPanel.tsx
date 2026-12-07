import { Fragment, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../../db';
import { BookmarkSimple, BracketsCurly, CalendarDots, FileArrowUp, FileDoc, FileHtml, FileText, Key, MapPin, AddressBook, NEW_GLYPHS, EXPORT_GLYPHS } from '../../icons';
import { goesToCalendarFile } from '../../schedule';
import { readLocation } from '../../noteLocation';
import { isEligibleGraphItem } from '../../graph/graphModel';
import { extractFirstTrackFromBody } from '../../geoTrack';
import { deriveDisplayTitle, toLocalIso, type GateExport } from '../../notesViewUtils';
import { SETTINGS_HELP, SettingsCardIcon as RowIcon } from '../../settingsUI';
import { Button, Callout } from '../../ui';
import { HelpChip } from '../../HelpChip';
import { splitFileType, SourceTile, SourcePanel, SourceGroup } from './cards';

/**
 * Export tab body - exports that run over the whole note set. The full
 * backups and the portable archives always render; the bookmarks-only and
 * vault-only writers appear once there is something for them to write.
 * Per-note exports live in the note's own share menu, not here. A tile opens
 * its panel; the panel's Export button fires the parent's telemetry-wrapped
 * handler, which also closes the modal.
 */
export function ExportPanel({
  notes,
  isNoteLocked,
  gateExport,
  onExportAllHtmlZip,
  onExportAllDocxZip,
  onExportAllJson,
  onExportVault,
  onExportBookmarks,
  onExportContacts,
  onExportCalendar,
  onExportDrawings,
  onExportNotesMdZip,
}: {
  notes: LocalNote[];
  isNoteLocked: (n: LocalNote) => boolean;
  gateExport: GateExport;
  onExportAllHtmlZip: (ns: LocalNote[]) => void;
  onExportAllDocxZip?: (ns: LocalNote[]) => void;
  onExportAllJson: (ns: LocalNote[]) => void;
  onExportVault: (ns: LocalNote[]) => void;
  onExportBookmarks: (ns: LocalNote[]) => void;
  onExportContacts: (ns: LocalNote[]) => void;
  onExportCalendar: (ns: LocalNote[]) => void;
  onExportDrawings?: (ns: LocalNote[]) => void;
  onExportNotesMdZip: (ns: LocalNote[]) => void;
}) {
  const { t } = useTranslation('importExport');
  const hasNotes = notes.some((n) => n.type === 'note' && n.deleted !== 1 && n.trashed !== 1);
  const hasDrawings = notes.some((n) => n.type === 'drawing' && n.deleted !== 1 && n.trashed !== 1);
  const hasCalendar = notes.some(goesToCalendarFile);
  const hasContacts = notes.some((n) => n.type === 'contact' && n.trashed !== 1);
  const hasVaultItems = notes.some(
    (n) => n.type === 'login' || n.type === 'card' || n.type === 'identity' || n.type === 'ssh-key' || n.type === 'wifi' || n.type === 'persona',
  );
  const hasBookmarks = notes.some(
    (n) => n.type === 'link' && n.deleted !== 1 && n.trashed !== 1,
  );
  // The items the Places map shows (the same filter): never a protected note,
  // an item of a shut section or a vault item.
  const placedForExport = useMemo(
    () => notes.filter((n) => isEligibleGraphItem(n, isNoteLocked) && readLocation(n.trackers) !== undefined),
    [notes, isNoteLocked],
  );
  const [placesExportError, setPlacesExportError] = useState<string | null>(null);
  const handleExportPlaces = async () => {
    setPlacesExportError(null);
    const items = placedForExport
      .map((n) => {
        const loc = readLocation(n.trackers);
        if (!loc) return null;
        const track = extractFirstTrackFromBody(n.body);
        return {
          title: deriveDisplayTitle(n, false),
          kind: n.type ?? 'note',
          location: loc,
          tags: n.tags,
          createdAt: n.createdAt,
          ...(track ? { track } : {}),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    const stamp = toLocalIso(new Date());
    try {
      const { exportPlacesGeoJsonFile } = await import('../../export');
      await exportPlacesGeoJsonFile(items, stamp);
    } catch {
      setPlacesExportError(t('errors.unreadable', { importer: 'GeoJSON' }));
    }
  };
  const [openId, setOpenId] = useState<string | null>(null);
  // Single-pillar files (bookmarks, contacts, calendar, drawings, places, vault) share
  // the Portable export grid alongside whole-vault archives, appearing once
  // the vault holds matching items.
  const portable: ExportEntry[] = [
    ...(hasNotes ? [{ setting: 'export.notesMarkdown', title: t('export.notesMarkdownTitle'), desc: t('export.notesMarkdownDesc'), icon: <RowIcon glyph={<EXPORT_GLYPHS.markdown size={20} aria-hidden="true" />} />, run: () => onExportNotesMdZip(notes) }] : []),
    { setting: 'export.htmlArchive', title: t('export.htmlArchiveTitle'), desc: t('export.htmlArchiveDesc'), icon: <RowIcon glyph={<FileHtml size={20} aria-hidden="true" />} />, run: () => onExportAllHtmlZip(notes) },
    ...(onExportAllDocxZip ? [{ setting: 'export.docxArchive', title: t('export.docxArchiveTitle'), desc: t('export.docxArchiveDesc'), icon: <RowIcon glyph={<FileDoc size={20} aria-hidden="true" />} />, run: () => onExportAllDocxZip(notes) }] : []),
    { setting: 'export.textBackup', title: t('export.textBackupTitle'), desc: t('export.textBackupDesc'), icon: <RowIcon glyph={<BracketsCurly size={20} aria-hidden="true" />} />, run: () => onExportAllJson(notes) },
    ...(hasBookmarks ? [{ setting: 'export.bookmarks', title: t('export.bookmarksExportTitle'), desc: t('export.bookmarksExportDesc'), icon: <RowIcon glyph={<BookmarkSimple size={20} aria-hidden="true" />} />, run: () => onExportBookmarks(notes) }] : []),
    ...(hasContacts ? [{ setting: 'export.contacts', title: t('export.contactsExportTitle'), desc: t('export.contactsExportDesc'), icon: <RowIcon glyph={<AddressBook size={20} aria-hidden="true" />} />, run: () => onExportContacts(notes) }] : []),
    ...(hasCalendar ? [{ setting: 'export.calendar', title: t('export.calendarExportTitle'), desc: t('export.calendarExportDesc'), icon: <RowIcon glyph={<CalendarDots size={20} aria-hidden="true" />} />, run: () => onExportCalendar(notes) }] : []),
    ...(hasDrawings && onExportDrawings ? [{ setting: 'export.drawings', title: t('export.drawingsExportTitle'), desc: t('export.drawingsExportDesc'), icon: <RowIcon glyph={<NEW_GLYPHS.drawing size={20} aria-hidden="true" />} />, run: () => onExportDrawings(notes) }] : []),
    ...(placedForExport.length > 0 ? [{ setting: 'export.places', title: t('export.placesExportTitle'), desc: t('export.placesExportDesc'), icon: <RowIcon glyph={<MapPin size={20} aria-hidden="true" />} />, run: () => void gateExport(placedForExport, handleExportPlaces) }] : []),
    ...(hasVaultItems ? [{ setting: 'export.vault', title: t('export.vaultExportTitle'), desc: t('export.vaultExportDesc'), icon: <RowIcon glyph={<Key size={20} aria-hidden="true" />} />, run: () => onExportVault(notes) }] : []),
  ];
  // A card, then its panel when open, as on the Import tab (section 157).
  const cells = (e: ExportEntry) => {
    const open = openId === e.setting;
    const panelId = `export-panel-${e.setting}`;
    const { name, type } = splitFileType(e.title);
    return (
      <Fragment key={e.setting}>
        <SourceTile
          data-setting={e.setting}
          icon={e.icon}
          label={name}
          detail={type}
          open={open}
          panelId={panelId}
          onToggle={() => setOpenId((cur) => (cur === e.setting ? null : e.setting))}
        />
        {open && (
          <SourcePanel id={panelId} label={e.title} desc={e.desc}>
            <Button variant="primary" icon={<FileArrowUp aria-hidden="true" />} onClick={e.run}>
              {t('shell.tabExport')}
            </Button>
          </SourcePanel>
        )}
      </Fragment>
    );
  };
  return (
    <div className="space-y-3">
      <p className={SETTINGS_HELP}>
        {t('export.intro')}
      </p>
      <SourceGroup icon={FileText} title={t('export.portableHeading')}>{portable.map(cells)}</SourceGroup>
      {placesExportError && <Callout tone="danger">{placesExportError}</Callout>}

      {/* Help links sit at the foot of a settings pane, after the last
          section: the question you arrive with, then the one you leave with. */}
      <HelpChip surface="export" />
      <HelpChip surface="exportEnd" />
    </div>
  );
}

/** One Export card and what its panel's Export button runs. `setting` is
 *  also the settings search id. */
type ExportEntry = { setting: string; title: string; desc: string; icon: ReactNode; run: () => void };
