import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, ArrowSquareOut, Calendar, Check, CheckCircle, Eye, FileMd, FileText, Info, PencilSimple, Shapes } from '../icons';
import { Button, Popover, RowTitle, SETTINGS_GROUP, SETTINGS_HELP, settingsChipClass, StatusLine } from '../ui';
import {
  useDefaultAppAction,
  useDefaultApp,
  type AssocKind,
  type MarkdownAssoc,
} from './defaultApp';

/** File manager named in the hint, keyed off the native platform rather than
 *  user agent. Separate keys keep "Finder" untranslated while translating the
 *  generic Linux phrase. */
const HINT_KEY: Record<MarkdownAssoc['platform'], string> = {
  macos: 'markdown.assocHintFinder',
  windows: 'markdown.assocHintExplorer',
  linux: 'markdown.assocHintFileManager',
};

/** Current handler description for Markdown files, or null when unknown.
 *  Windows adds the manual-settings note. */
function useOwnerLine(assoc: MarkdownAssoc): string | null {
  const { t } = useTranslation('shell');
  const parts: string[] = [];
  if (assoc.owner === 'other') {
    parts.push(
      assoc.otherName
        ? t('markdown.assocOwnerOther', { app: assoc.otherName })
        : t('markdown.assocOwnerOtherUnnamed'),
    );
  } else if (assoc.owner === 'none') {
    parts.push(t('markdown.assocOwnerNone'));
  }
  // 'unknown' omits ownership claims when the OS reports no handler state.
  if (!assoc.settable) parts.push(t('markdown.assocWindowsManual'));
  return parts.length ? parts.join(' ') : null;
}

/**
 * Action button for claiming the file association or opening OS settings.
 * External settings navigation carries a trailing `ArrowSquareOut` glyph.
 */
function ActionButton({
  assoc,
  busy,
  onClick,
  emphasis,
}: {
  assoc: MarkdownAssoc;
  busy: boolean;
  onClick: () => void;
  /** `solid` for the resting card where this is the primary action on an empty
   *  pane; `quiet` inside the popover and pitch footer. */
  emphasis: 'solid' | 'quiet';
}) {
  const { t } = useTranslation('shell');
  return (
    <Button
      variant={emphasis === 'solid' ? 'primary' : 'secondary'}
      icon={
        assoc.settable
          ? <CheckCircle aria-hidden="true" className="shrink-0" />
          : <ArrowSquareOut aria-hidden="true" className="shrink-0" />
      }
      iconEnd={!assoc.settable}
      onClick={onClick}
      disabled={busy}
    >
      {/* Show an explicit working label while LaunchServices processes the claim,
          which can take several seconds when stale bundle registrations exist. */}
      {busy
        ? t('markdown.assocWorking')
        : assoc.settable
          ? t('markdown.assocMakeDefault')
          : t('markdown.assocWindowsOpen')}
    </Button>
  );
}

/**
 * Shared body across the card, pitch row, and toolbar popover.
 *
 * When PrivacyNotes owns the association, the ownership confirmation leads and
 * the double-click hint follows beneath it.
 */
function DefaultAppBody({
  assoc,
  busy,
  failed,
  onAction,
  emphasis,
}: {
  assoc: MarkdownAssoc;
  busy: boolean;
  failed: boolean;
  onAction: () => void;
  emphasis: 'solid' | 'quiet';
}) {
  const { t } = useTranslation('shell');
  const hint = t(HINT_KEY[assoc.platform]);
  const ownerLine = useOwnerLine(assoc);
  const isOurs = assoc.owner === 'ours';

  return (
    <>
      <p className="text-compact font-medium text-pn leading-snug">
        {isOurs ? t('markdown.assocOwnerOurs') : hint}
      </p>
      <p className="mt-0.5 text-small text-pn-muted leading-snug">
        {isOurs ? hint : ownerLine}
      </p>
      {isOurs ? (
        <p className="mt-2 text-small text-pn-muted leading-snug">
          {t('markdown.assocChangeHint')}
        </p>
      ) : assoc.finderOnly ? (
        <p className="mt-2 text-meta text-pn-muted leading-snug">
          {t('markdown.assocFinderSteps')}
        </p>
      ) : (
        <div className="mt-2.5">
          <ActionButton assoc={assoc} busy={busy} onClick={onAction} emphasis={emphasis} />
        </div>
      )}
      {failed && (
        <p className="mt-1.5 text-small text-danger leading-snug">
          {t('markdown.assocFailed')}
        </p>
      )}
    </>
  );
}

/**
 * Resting file-pane card shown under the file-selection prompt on desktop.
 * Returns `null` outside the desktop app so the caller falls back to `MarkdownPitch`.
 */
export function MarkdownDefaultAppCard() {
  const { assoc, busy, failed, run } = useDefaultAppAction();
  if (!assoc) return null;
  const isOurs = assoc.owner === 'ours';

  return (
    // Centered column with the icon above the copy to match the centered
    // resting prompt in the wide file pane; the other frames stay start-aligned.
    <div
      className={`rounded-lg border p-4 text-center ${
        isOurs
          ? 'border-divider bg-surface-2'
          : 'border-accent/40 bg-accent/[0.04] dark:bg-accent/[0.07]'
      }`}
    >
      <span className="flex justify-center mb-2">
        {isOurs ? (
          <CheckCircle size={22} weight="fill" className="text-success" />
        ) : (
          <FileMd size={22} className="text-accent" />
        )}
      </span>
      <DefaultAppBody
        assoc={assoc}
        busy={busy}
        failed={failed}
        onAction={() => void run()}
        emphasis="solid"
      />
    </div>
  );
}

/**
 * Footer row of `MarkdownPitch`, shared by the explainer modal and the
 * no-folder empty state, separated by a top hairline rather than a nested card.
 */
export function MarkdownDefaultAppRow() {
  const { assoc, busy, failed, run } = useDefaultAppAction();
  if (!assoc) return null;

  return (
    <div className="mt-3 pt-3 border-t border-divider text-start">
      <DefaultAppBody
        assoc={assoc}
        busy={busy}
        failed={failed}
        onAction={() => void run()}
        emphasis="quiet"
      />
    </div>
  );
}

/**
 * Popover anchored to the folder toolbar's Markdown button, providing default-app
 * setup in compact list columns and full-width grid mode.
 */
export function MarkdownDefaultAppPopover({
  open = true,
  onClose,
  anchorRef,
  className = 'w-[19rem] max-w-[calc(100vw-16px)]',
}: {
  open?: boolean;
  onClose: () => void;
  /** Trigger button to anchor under and exclude from outside-click dismissal. */
  anchorRef: React.RefObject<HTMLElement | null>;
  /** Panel width override. */
  className?: string;
}) {
  const { t } = useTranslation('shell');
  const { assoc, busy, failed, run } = useDefaultAppAction();

  return (
    <Popover
      open={open}
      anchorRef={anchorRef}
      onClose={onClose}
      align="end"
      title={t('markdown.assocTitle')}
      className={className}
    >
      <div className="px-1.5 pb-1 text-start">
        {assoc ? (
          <DefaultAppBody
            assoc={assoc}
            busy={busy}
            failed={failed}
            onAction={() => void run()}
            emphasis="quiet"
          />
        ) : (
          // Desktop-only trigger; null indicates the initial status read is still pending.
          <p className="text-small text-pn-muted">{t('markdown.assocReading')}</p>
        )}
      </div>
    </Popover>
  );
}

const GROUPS: { icon: typeof FileMd; title: string; kinds: AssocKind[] }[] = [
  { icon: PencilSimple, title: 'appearance.defaultAppsEdit', kinds: ['markdown', 'text'] },
  { icon: Eye, title: 'appearance.defaultAppsView', kinds: ['pdf', 'docx', 'odt', 'rtf', 'eml', 'csv', 'tsv'] },
  { icon: FileText, title: 'appearance.copyFormatPlain', kinds: ['log', 'json', 'yaml', 'xml'] },
  { icon: Shapes, title: 'appearance.defaultAppsDrawings', kinds: ['excalidraw', 'canvas'] },
  { icon: Calendar, title: 'importExport:importPick.groupCalendar', kinds: ['ics', 'vcf'] },
  { icon: Archive, title: 'appearance.defaultAppsBackup', kinds: ['pnbackup', 'pnbackupz'] },
];

function FileTypeChip({ kind, selected, onSelect }: { kind: AssocKind; selected: boolean; onSelect: () => void }) {
  const { t } = useTranslation('settings');
  const ours = useDefaultApp(kind)?.owner === 'ours';
  const ext = kind === 'markdown' ? '.md' : kind === 'text' ? '.txt' : `.${kind}`;
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={ours ? `${ext}, ${t('appearance.defaultAppsIsDefault')}` : ext}
      onClick={onSelect}
      className={`${settingsChipClass(ours)} gap-1 ${selected ? 'ring-2 ring-accent' : ''}`}
    >
      {ours && <Check aria-hidden="true" />}
      <bdi dir="ltr">{ext}</bdi>
    </button>
  );
}

function DefaultAppDetails({ kind }: { kind: AssocKind }) {
  const { t } = useTranslation('settings');
  const { assoc, busy, failed, run } = useDefaultAppAction(kind);
  const [showSteps, setShowSteps] = useState(false);
  const explain = assoc?.platform !== 'windows' && (assoc?.owner === 'ours' || assoc?.finderOnly || assoc?.settable === false);
  const title = kind === 'markdown' ? 'importExport:sourceLabel.markdownFolder'
    : kind === 'text' ? 'appearance.defaultAppsText' : `appearance.defaultAppsFormats.${kind}`;

  const hint = kind === 'text' && assoc?.platform === 'macos' ? 'appearance.defaultAppsPlainMac'
    : kind === 'pnbackup' || kind === 'pnbackupz' ? 'appearance.defaultAppsRestore'
    : ['excalidraw', 'canvas', 'ics', 'vcf'].includes(kind) ? 'appearance.defaultAppsImport' : null;

  let status: string;
  if (assoc === undefined) status = t('shell:markdown.assocReading');
  else if (!assoc) status = t('appearance.defaultAppsUnavailable');
  else if (assoc.owner === 'unknown') status = t('appearance.defaultAppsUnknown');
  else if (assoc.owner === 'none') status = t('appearance.defaultAppsOwnerNone');
  else {
    const app = assoc.owner === 'ours' ? t('notes:settings.groupBrand') : assoc.otherName;
    status = app ? t('appearance.defaultAppsOwnerOther', { app }) : t('appearance.defaultAppsOwnerOtherUnnamed');
  }

  return (
    <div className="flex flex-col gap-2 py-3 @md:flex-row @md:items-center @md:gap-4">
      <div className="min-w-0 @md:flex-1 [overflow-wrap:anywhere]" aria-live="polite">
        <p className="text-body font-medium">{t(title)}</p>
        <p className={`${SETTINGS_HELP} mt-0.5`}>{status}</p>
        {hint && <p className={SETTINGS_HELP}>{t(hint)}</p>}
        {assoc && explain && showSteps && (
          <p className={`${SETTINGS_HELP} mt-1`}>{t(`appearance.defaultAppsSteps.${assoc.platform}`)}</p>
        )}
        {failed && <StatusLine tone="danger">{t('shell:markdown.assocFailed')}</StatusLine>}
      </div>
      {assoc && (explain ? (
        <Button icon={<Info aria-hidden="true" />} aria-expanded={showSteps} onClick={() => setShowSteps(!showSteps)}>
          {t('appearance.defaultAppsHow')}
        </Button>
      ) : (
        <Button
          icon={assoc.settable ? <CheckCircle aria-hidden="true" /> : <ArrowSquareOut aria-hidden="true" />}
          iconEnd={!assoc.settable}
          onClick={() => void run()}
          disabled={busy}
        >
          {busy ? t('shell:markdown.assocWorking')
            : assoc.settable ? t('appearance.defaultAppsMakeDefault') : t('appearance.defaultAppsWindows')}
        </Button>
      ))}
    </div>
  );
}

export function DefaultAppSettings() {
  const { t } = useTranslation('settings');
  const [selected, setSelected] = useState<AssocKind>('markdown');
  return (
    <>
      <p className={SETTINGS_HELP}>{t('appearance.defaultAppsHelp')}</p>
      <div className={`${SETTINGS_GROUP} @container bg-surface-2 px-3.5`}>
        {GROUPS.map(({ icon, title, kinds }) => (
          <div key={title} className="grid items-center gap-2 py-3 [overflow-wrap:anywhere] @md:grid-cols-[12rem_minmax(0,1fr)] @md:gap-x-4">
            <RowTitle icon={icon}>{t(title)}</RowTitle>
            <div className="flex flex-wrap gap-2">
              {kinds.map(kind => (
                <FileTypeChip key={kind} kind={kind} selected={kind === selected} onSelect={() => setSelected(kind)} />
              ))}
            </div>
          </div>
        ))}
        <DefaultAppDetails key={selected} kind={selected} />
      </div>
    </>
  );
}
