import { Fragment, useMemo, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { buildPickerGroups, filterPickerCards, type PickerCard, type PickerCardKey, type PickerSectionKey } from '../picker';
import { sourceLabel } from '../registry';
import type { ImporterEntry, ImporterIcon } from '../types';
import { GUIDE_META } from '../../guides';
import { GoogleTransfer } from '../googleAuthenticator';
import { lazyModal } from '../../chunkLoad';
import { Scan, Shield, Heartbeat, BookmarkSimple, BookOpenText, CalendarDots, FileArrowDown, Fingerprint, Globe, Key, MapPin, Note, AddressBook, NEW_GLYPHS, PILLAR_GLYPHS } from '../../icons';
import { useEscapeToClose } from '../../useEscapeToClose';
import { SETTINGS_BTN, type SectionEyebrow, SettingsCardIcon as RowIcon } from '../../settingsUI';
import { Button, ListSearchInput } from '../../ui';
import type { FeedsControl } from '../../calendarFeedUI';
import { activeLocale } from '../../languages';
import { helpPath } from '../../localeRoutes';
import { siteHref } from '../../siteLinks';
import { canUseHealthSync, healthSyncPlatform } from '../../healthSyncRelease';
import { textMatcher } from '../../textMatch';
import { SourceTile, SourcePanel, SourceGroup } from './cards';
import { CalendarFeedForm } from './CalendarFeedForm';
import { CxpTransferActions, useAndroidCxpImport } from './CxpTransferActions';

const TransferScanner = lazyModal(() => import('../../QrScannerModal').then(m => m.QrScannerModal));

/** The glyphs a card can carry instead of a brand's mark (`ImporterIcon`). */
type CardGlyph = Extract<ImporterIcon, { glyph: string }>['glyph'];
const CARD_GLYPH: ReadonlyMap<CardGlyph, ReactNode> = new Map<CardGlyph, ReactNode>([
  // The address book, matching the Contacts pillar: every phone writes the
  // same .vcf, so no vendor's logo fits.
  ['address-book', <AddressBook key="address-book" size={20} aria-hidden="true" />],
  // The drawing glyph the app draws everywhere, for a format two apps write.
  ['drawing', <NEW_GLYPHS.drawing key="drawing" size={20} aria-hidden="true" />],
  ['authenticator', <Shield key="authenticator" size={20} aria-hidden="true" />],
  // The passkey mark the Vault draws: a Credential Exchange file is a
  // standard many apps write, so no vendor's logo fits.
  ['passkey', <Fingerprint key="passkey" size={20} aria-hidden="true" />],
]);

function ImporterActions({ imp, onPick, onPickFile, guide }: { imp: ImporterEntry; onPickFile?: (imp: ImporterEntry, file: File) => void; onPick: (imp: ImporterEntry) => void; guide: string | null }) {
  const { t } = useTranslation('importExport');
  const [transfer, setTransfer] = useState<GoogleTransfer | null>(null);
  const google = imp.id === 'google-authenticator';
  const Icon = google ? Scan : FileArrowDown;
  return (
    <>
      {transfer && (
        <TransferScanner
          mode="transfer"
          transfer={transfer}
          onClose={() => setTransfer(null)}
          onScanned={data => {
            setTransfer(null);
            onPickFile?.(imp, new File([data], imp.label + ' QR'));
          }}
        />
      )}
      <Button variant="primary" icon={<Icon aria-hidden="true" />} onClick={() => google ? setTransfer(new GoogleTransfer()) : onPick(imp)}>
        {t(google ? 'importPick.scanTransfer' : 'webcal.import')}
      </Button>
      {guide && (
        <a
          href={siteHref(`${helpPath(activeLocale())}/import/${guide}`)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t('importPick.guideAria', { app: sourceLabel(imp, t) })}
          className={SETTINGS_BTN}
        >
          <BookOpenText aria-hidden="true" className="shrink-0" />
          {t('importPick.guideLabel')}
        </a>
      )}
    </>
  );
}

const GROUP_ICON: ReadonlyMap<PickerSectionKey, ComponentProps<typeof SectionEyebrow>['icon']> = new Map<
  PickerSectionKey,
  ComponentProps<typeof SectionEyebrow>['icon']
>([
  ['notes', Note],
  ['tasks', PILLAR_GLYPHS.tasks],
  ['drawings', NEW_GLYPHS.drawing],
  ['places', MapPin],
  ['calendar', CalendarDots],
  ['bookmarks', BookmarkSimple],
  ['passwords', Key],
  ['authenticators', Shield],
]);

/** Import tab: a search field over source cards grouped by destination pillar.
 *  Search matches card labels, file extensions, and section titles, so ".enex"
 *  finds Evernote and "bookmarks" retains every browser card in Bookmarks. */
const HEALTH_SEARCH_TERMS = 'apple health healthkit health connect fitness watch garmin oura fitbit samsung steps sleep heart rate hrv blood pressure blood oxygen spo2 respiratory rate blood glucose sugar weight body fat water caffeine mindfulness meditation workouts';

export function ImportPickPhase({ onPick, onPickFile, onCalendarFeed, calendarFeeds, onOpenHealthSync }: { onPick: (imp: ImporterEntry) => void; onPickFile?: (imp: ImporterEntry, file: File) => void; onCalendarFeed: (file: File) => void; calendarFeeds?: FeedsControl; onOpenHealthSync?: () => void }) {
  const { t } = useTranslation('importExport');
  // Android: the Credential Exchange card can also import straight from another app.
  const androidCxp = useAndroidCxpImport() && Boolean(onPickFile);
  const [openCard, setOpenCard] = useState<PickerCardKey | null>(null);
  const [healthOpen, setHealthOpen] = useState(false);
  const [query, setQuery] = useState('');
  // Escape empties a typed search before it closes Settings.
  useEscapeToClose(() => setQuery(''), query !== '');

  const healthOs = canUseHealthSync() && onOpenHealthSync ? healthSyncPlatform() : null;
  const healthLabel = healthOs === 'ios'
    ? t('trackers:healthSync.titleIos')
    : healthOs === 'android'
      ? t('trackers:healthSync.titleAndroid')
      : '';
  const queryMatch = useMemo(() => (query.trim() ? textMatcher(query) : null), [query]);
  const manualGuides = Object.entries(GUIDE_META).filter(([, guide]) => guide.manual && queryMatch?.(guide.name));
  const showHealthCard = Boolean(healthOs) && (
    !queryMatch
    || queryMatch(`${healthLabel} ${t('importPick.healthGroup')} ${HEALTH_SEARCH_TERMS}`)
  );

  const groups = useMemo(() => buildPickerGroups((key) => t(key)), [t]);
  const shown = useMemo(() => filterPickerCards(groups, query), [groups, query]);
  const fallbackCard = useMemo(
    () =>
      groups
        .flatMap((g) => g.cards)
        .find((c) => c.importerId === 'markdown-folder' && c.aliasKey === null) ?? null,
    [groups],
  );

  const isOpen = (card: PickerCard) =>
    openCard !== null &&
    openCard.importerId === card.importerId &&
    openCard.aliasKey === card.aliasKey;
  const toggle = (card: PickerCard) =>
    setOpenCard((cur) =>
      cur !== null && cur.importerId === card.importerId && cur.aliasKey === card.aliasKey
        ? null
        : { importerId: card.importerId, aliasKey: card.aliasKey },
    );
  const panelIdOf = (card: PickerCard) =>
    card.aliasKey
      ? `import-panel-${card.importerId}-${card.aliasKey}`
      : `import-panel-${card.importerId}`;

  // A card, then its panel right after it when open: the panel spans the
  // row, and `grid-flow-dense` fills the rest of the card's row from the
  // cards that follow, so the panel opens under the row and comes next in
  // the Tab order.
  const renderCard = (card: PickerCard) => {
    const open = isOpen(card);
    const panelId = panelIdOf(card);
    const reactKey = card.aliasKey ? `${card.importerId}:${card.aliasKey}` : card.importerId;
    if (card.kind === 'webcal') {
      return (
        <Fragment key={reactKey}>
          <SourceTile
            data-setting="import.webcal"
            icon={<RowIcon glyph={<Globe size={20} aria-hidden="true" />} />}
            label={card.label}
            detail={card.fileTypes}
            open={open}
            panelId={panelId}
            onToggle={() => toggle(card)}
          />
          {open && (
            <SourcePanel id={panelId} label={card.label} desc={card.desc}>
              <CalendarFeedForm onFile={onCalendarFeed} feeds={calendarFeeds} />
            </SourcePanel>
          )}
        </Fragment>
      );
    }
    const imp = card.importer;
    const transfer = androidCxp && imp.id === 'cxf' && onPickFile;
    return (
      <Fragment key={reactKey}>
        <SourceTile
          // Every browser card of a family carries the family's marker; the
          // settings search scrolls to the first one. An alias of another
          // app (Apple Calendar) takes its own, or a search for Google
          // Calendar would land on it.
          data-setting={`import.source.${imp.id}`}
          {...(card.aliasSetting ? { 'data-setting': card.aliasSetting } : {})}
          icon={
            <RowIcon
              src={'src' in card.icon ? card.icon.src : undefined}
              invertDark={'src' in card.icon ? card.icon.invertDark : undefined}
              glyph={'glyph' in card.icon ? CARD_GLYPH.get(card.icon.glyph) : undefined}
            />
          }
          label={card.label}
          detail={card.fileTypes}
          open={open}
          panelId={panelId}
          disabled={!imp.enabled}
          onToggle={() => toggle(card)}
        />
        {open && (
          <SourcePanel id={panelId} label={card.label} desc={transfer ? t('sourceDesc.cxfAndroid') : card.desc}>
            {transfer
              ? <CxpTransferActions imp={card.pickImporter} onPick={onPick} onPickFile={transfer} />
              : <ImporterActions onPickFile={onPickFile} imp={card.pickImporter} onPick={onPick} guide={card.guide} />}
          </SourcePanel>
        )}
      </Fragment>
    );
  };

  return (
    <div className="space-y-3">
      <ListSearchInput value={query} onChange={setQuery} placeholder={t('importPick.searchPlaceholder')} ariaLabel={t('importPick.searchPlaceholder')} />
      {showHealthCard && healthOs && onOpenHealthSync && (
        <SourceGroup icon={Heartbeat} title={t('importPick.healthGroup')}>
          <SourceTile
            icon={<RowIcon glyph={<Heartbeat size={20} aria-hidden="true" />} />}
            label={healthLabel}
            detail={t('importPick.healthDetail')}
            open={healthOpen}
            panelId="import-panel-health-sync"
            onToggle={() => { setOpenCard(null); setHealthOpen((v) => !v); }}
          />
          {healthOpen && (
            <SourcePanel
              id="import-panel-health-sync"
              label={healthLabel}
              desc={healthOs === 'ios' ? t('importPick.healthDescIos') : t('importPick.healthDescAndroid')}
            >
              <Button variant="primary" icon={<Heartbeat aria-hidden="true" />} onClick={onOpenHealthSync}>
                {t('importPick.healthOpenAction')}
              </Button>
            </SourcePanel>
          )}
        </SourceGroup>
      )}
      {shown.map((g) => (
        <SourceGroup key={g.key} icon={GROUP_ICON.get(g.key)} title={g.title}>{g.cards.map(renderCard)}</SourceGroup>
      ))}
      {manualGuides.length > 0 && (
        <SourceGroup title={t('importPick.manualGuides')} icon={BookOpenText}>
          {manualGuides.map(([slug, guide]) => (
            <a key={slug} href={siteHref(`${helpPath(activeLocale())}/import/${slug}`)} className={SETTINGS_BTN} target="_blank" rel="noopener noreferrer">
              {guide.name}
            </a>
          ))}
        </SourceGroup>
      )}
      {shown.length === 0 && !manualGuides.length && !showHealthCard && fallbackCard && (
        // Most note apps can write plain Markdown, which the Markdown
        // importer reads, so a search with no match ends on that card.
        <SourceGroup title={t('importPick.noMatch')}>{renderCard(fallbackCard)}</SourceGroup>
      )}
    </div>
  );
}
