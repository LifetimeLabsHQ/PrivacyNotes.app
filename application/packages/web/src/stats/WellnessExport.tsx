import { useCallback, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import { NO_FACTORS, type FactorDef, type MedicationTemplate, type TrackerSettings } from '../trackerTypes';
import { computeTrackerStats, exportTrackerJSON, journalsInRange } from '../trackerStats';
import { generateAIPrompt, generateDoctorReport } from './wellnessReport';
import { saveBlob } from '../saveFile';
import { detectPlatform } from '../devices';
import { proUnlocked } from '../demo';
import { SETTINGS_HELP } from '../settingsUI';
import { FIELD_CLASS, Select } from '../ui';
import { toLocalIso, type GateExport } from '../notesViewUtils';
import type { RangeId } from '../wellnessTypes';
import { buildWellnessModel, levelLabel, trackerName } from './wellnessModel';
import { trackerCsv } from '../trackerCsv';
import { BracketsCurly, FileCsv, FilePdf, Sparkle } from '../icons';
import { RANGE_IDS, readWellnessRange, writeWellnessRange } from './wellnessRange';

/** The Export tab's row, passed in so this file does not import the modal. */
export type ExportRow = ComponentType<{
  setting: string;
  title: string;
  description: string;
  glyph?: ReactNode;
  pro?: boolean;
  onClick: () => void;
}>;

/**
 * Settings > Import & Export > Trackers: the tracker exports, over a range
 * picked here. The range is the one Statistics > Trackers shows, so both
 * places agree on what "the last 30 days" holds.
 */
export function WellnessExportTab({ notes, isNoteLocked, gateExport, trackerSettings, factors = NO_FACTORS, medications, isPro, onOpenUpgrade, Row }: {
  notes: LocalNote[];
  isNoteLocked: (n: LocalNote) => boolean;
  /** The fresh-PIN gate of the other exports: a file waits for it when a journal it writes is protected. */
  gateExport: GateExport;
  trackerSettings: TrackerSettings;
  factors?: FactorDef[];
  medications: MedicationTemplate[];
  isPro: boolean;
  onOpenUpgrade?: () => void;
  Row: ExportRow;
}) {
  const { t } = useTranslation('stats');
  const [rangeId, setRangeId] = useState<RangeId>(readWellnessRange);
  const [copied, setCopied] = useState(false);
  // A failed native save can leave an empty or partial file, so the message
  // stays until a save succeeds; a dismissed dialog changes nothing.
  const [saveFailed, setSaveFailed] = useState(false);
  const unlocked = proUnlocked(isPro);

  const pickRange = (id: RangeId) => { setRangeId(id); writeWellnessRange(id); };
  const model = useMemo(
    () => buildWellnessModel(notes, isNoteLocked, trackerSettings, medications, rangeId, factors),
    [notes, isNoteLocked, trackerSettings, medications, rangeId, factors],
  );
  const stats = useMemo(() => {
    const allTime = computeTrackerStats(notes, medications, isNoteLocked);
    return { ...computeTrackerStats(journalsInRange(notes, model.range), medications, isNoteLocked), weekInReview: allTime.weekInReview };
  }, [notes, model.range, medications, isNoteLocked]);
  // Pro and the demo see the prompt open under the rows, for the range picked,
  // so they know what the button puts on the clipboard. Free users get the
  // upgrade door instead.
  const promptText = useMemo(
    () => (unlocked && model.entries.length > 0 ? generateAIPrompt(stats, medications, t, model) : null),
    [unlocked, stats, medications, t, model],
  );
  const definitions = useMemo(() => ({ customTrackers: trackerSettings.customTrackers, medications, factors }), [trackerSettings, medications, factors]);
  // The journals a file writes: those of the range the app shows, out of the Trash.
  const carried = useMemo(
    () => journalsInRange(notes, model.range).filter((n) => n.deleted !== 1 && n.trashed !== 1 && !isNoteLocked(n)),
    [notes, model.range, isNoteLocked],
  );

  const handleExportJSON = useCallback(async () => {
    const json = exportTrackerJSON(notes, model.range.from, model.range.to, isNoteLocked, definitions);
    const saved = await saveBlob(new Blob([json], { type: 'application/json' }), `privacy-notes-wellness-${toLocalIso(new Date())}.json`);
    if (saved.ok) setSaveFailed(false);
    else if (saved.reason === 'failed') setSaveFailed(true);
  }, [notes, model.range, isNoteLocked, definitions]);

  const handleExportCSV = useCallback(async () => {
    const csv = trackerCsv(model.inRange, model.registry, {
      date: t('wellness.export.csvDate'),
      name: (d) => trackerName(d, t),
      level: (d, level) => levelLabel(d, level, t),
    });
    const saved = await saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `privacy-notes-wellness-${toLocalIso(new Date())}.csv`);
    if (saved.ok) setSaveFailed(false);
    else if (saved.reason === 'failed') setSaveFailed(true);
  }, [model, t]);

  const handleCopyAIPrompt = useCallback(() => {
    // Unlocked first: an empty range is no reason to offer the upgrade.
    if (!unlocked) { onOpenUpgrade?.(); return; }
    if (promptText === null) return;
    void navigator.clipboard.writeText(promptText).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [unlocked, promptText, onOpenUpgrade]);

  const handleReport = useCallback(async () => {
    if (!unlocked) { onOpenUpgrade?.(); return; }
    const html = generateDoctorReport(stats, medications, t, model);
    if (detectPlatform() === 'web') {
      // link-ok: blank print window populated synchronously with generated HTML
      const w = window.open('', '_blank');
      // Printed from here: the CSP blocks an inline script in the report.
      if (w) { w.document.write(html); w.document.close(); w.focus(); w.print(); return; }
      // A blocked window (after a PIN ask the click no longer counts): it saves instead.
    }
    // The webview cannot open a print window; the report saves as HTML the
    // person opens and prints in a browser.
    const saved = await saveBlob(new Blob([html], { type: 'text/html' }), `privacy-notes-doctor-report-${toLocalIso(new Date())}.html`);
    if (saved.ok) setSaveFailed(false);
    else if (saved.reason === 'failed') setSaveFailed(true);
  }, [unlocked, stats, medications, model, t, onOpenUpgrade]);

  const glyph = (G: typeof Sparkle) => <G size={20} aria-hidden="true" />;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className={`${SETTINGS_HELP} min-w-0 flex-1`}>{t('wellness.export.intro')}</p>
        <Select
          size="sm"
          value={rangeId}
          onChange={(e) => pickRange(e.target.value as RangeId)}
          aria-label={t('writing.timeRangeAria')}
        >
          {RANGE_IDS.map((id) => <option key={id} value={id}>{t(`range.${id}`)}</option>)}
        </Select>
      </div>

      {model.entries.length === 0 ? (
        <p className={SETTINGS_HELP}>{t('wellness.empty.title')}</p>
      ) : (
        <div className="space-y-1.5">
          <Row setting="wellness.doctorReport" title={t('wellness.export.doctorPDF')} description={t('wellness.export.doctorDesc')} glyph={glyph(FilePdf)} pro={!isPro} onClick={() => void (unlocked ? gateExport(carried, handleReport) : handleReport())} />
          <Row setting="wellness.json" title={t('wellness.export.downloadJSON')} description={t('wellness.export.jsonDesc')} glyph={glyph(BracketsCurly)} onClick={() => void gateExport(carried, handleExportJSON)} />
          <Row setting="wellness.csv" title={t('wellness.export.downloadCSV')} description={t('wellness.export.csvDesc')} glyph={glyph(FileCsv)} onClick={() => void gateExport(carried, handleExportCSV)} />
          <Row setting="wellness.aiPrompt" title={copied ? t('shell:vaultItem.copied') : t('wellness.export.copyAIPrompt')} description={t('wellness.export.aiPromptDesc')} glyph={glyph(Sparkle)} pro={!isPro} onClick={handleCopyAIPrompt} />
        </div>
      )}

      {promptText !== null && (
        <div>
          <p className="text-meta text-pn-muted mb-1">{t('wellness.export.promptShown')}</p>
          <textarea readOnly value={promptText} className={`${FIELD_CLASS} h-56 !bg-surface-0 !text-small text-pn-soft !p-2 font-mono resize-y`} />
        </div>
      )}
      {saveFailed && <p className="text-small text-danger">{t('wellness.export.saveFailed')}</p>}
    </div>
  );
}
