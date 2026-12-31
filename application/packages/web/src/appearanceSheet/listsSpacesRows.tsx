import { useTranslation } from 'react-i18next';
import { HelpChip } from '../HelpChip';
import type { UpgradeTrigger } from '../UpgradeModal';
import { proUnlocked } from '../demo';
import { Check, PencilSimple, QrCode, UserSwitch, Eye, EyeSlash, Heartbeat, Stack, SquaresFour, UsersThree } from '../icons';
import { SharedSpaceGlyph, SpaceGlyph, SpaceIconPicker } from '../SpaceSwitch';
import type { SharedSpaceSummary } from '../collab/sharedSpacesIndex';
import { isSpaceSection, isSpareSpaceId, SPACE_NAME_MAX, SPACE_SECTIONS, SPACE_SLOTS, type ResolvedSpace, type SpaceSection, type SpareSpaceId } from '../spaces';
import { viewRows } from '../viewRows';
import { clipGraphemes } from '../clipText';
import { InlineRenameField } from '../ui';
import { ROW_TITLE, SectionEyebrow, SETTINGS_CARD, SETTINGS_CARD_ON, SETTINGS_CARD_REST, SETTINGS_GROUP, SETTINGS_HELP } from '../settingsUI';
import { Switch } from '../Switch';
import { Badge, Button, DashedAddButton, DeleteButton, GlyphTile, IconButton, Modal, ModalFooter, ProMark } from '../ui';
import type { SheetT, ShellT, SpacesApi, SheetSettings, SpaceEdit } from './types';
import type { ThemePreviewGuard } from './useThemePreviewGuard';

/**
 * Settings > Spaces > Private: the switch, the live private spaces with
 * rename, icon and hide, per-space section toggles, and hidden spaces.
 * A render function `AppearanceSheet` calls, not a component, so React keeps
 * the rows across a tab switch. It must never call a hook; state is in the sheet.
 */
export function listsSpacesRows({ t, tShell, isPro, onOpenUpgrade, spacesApi, settings, spaceEdit, guard, hasSharedSpaces = false }: {
  t: SheetT;
  tShell: ShellT;
  isPro: boolean;
  onOpenUpgrade: (trigger?: UpgradeTrigger) => void;
  spacesApi: SpacesApi;
  settings: SheetSettings;
  spaceEdit: SpaceEdit;
  guard: ThemePreviewGuard;
  hasSharedSpaces?: boolean;
}) {
  const { liveSpaces, spaceName, hiddenSpaces, liveRootCounts, storedFeedCounts, emptyOffSlot, setSpaceOn, removeSpace, clearHiddenSpace, openCreateSpace, isSpaceTrackersOn, setSpaceTrackers, isSpaceSectionOn, setSpaceSection, setSpaceHiddenSections, spaceHiddenSections } = spacesApi;
  const { spaces, onSpacesChange } = settings;
  const {
    spacesOn, editingSectionSpace, setEditingSectionSpace, renamingId, setRenamingId, renameDraft, setRenameDraft, renameError, setRenameError, commitSpaceRename,
    setIconPickerFor, setConfirmHide,
  } = spaceEdit;
  const sectionRows = viewRows(tShell).filter((r) => isSpaceSection(r.key));
  const selectedSpace = liveSpaces.find((s) => s.id === editingSectionSpace) ?? liveSpaces[0];
  const selectedHidden = selectedSpace ? spaceHiddenSections(selectedSpace.id) : [];
  const selectedTrackersOn = selectedSpace ? isSpaceTrackersOn(selectedSpace.id) : true;
  const selectedEnabledTotal = SPACE_SECTIONS.length - selectedHidden.length + (selectedTrackersOn ? 1 : 0);
  const selectedTotal = SPACE_SECTIONS.length + 1;
  const onlyOneSectionLeft = SPACE_SECTIONS.length - selectedHidden.length <= 1;
  const { upgradeHandoffRef } = guard;
  const spacesRows = (
    <>
      <div>
        <Switch
          setting="appearance.spaces"
          icon={<UserSwitch className="text-accent" />}
          labelClassName={ROW_TITLE}
          label={t('appearance.spacesTitle')}
          description={<>{t('appearance.spacesDesc')}{!isPro && <> <ProMark /></>}</>}
          checked={spaces && proUnlocked(isPro)}
          onChange={(on) => {
            if (!proUnlocked(isPro)) { upgradeHandoffRef.current = true; onOpenUpgrade('spaces'); return; }
            onSpacesChange(on);
          }}
          className="gap-x-5 py-3"
        />
        {!spacesOn && <HelpChip surface="spaces" className="-mt-1 mb-2" />}
      </div>

      {spacesOn && (
        <div className="py-4 space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <SectionEyebrow icon={Stack}>{tShell('spaces.privateSpaces')}</SectionEyebrow>
              <span className="text-meta text-pn-muted tabular-nums">
                {t('stats:milestones.ofTarget', { current: liveSpaces.length, target: SPACE_SLOTS.length })}
              </span>
            </div>
            <div className={SETTINGS_GROUP}>
              {liveSpaces.map((s) => {
                const count = liveRootCounts.get(s.id) ?? 0;
                const feedCount = storedFeedCounts?.get(s.id) ?? 0;
                const isOccupied = Boolean(spacesApi.occupied?.has(s.id));
                const spareId = !s.fixed && isSpareSpaceId(s.id) ? s.id : null;
                const canRemoveActive = spareId !== null && count === 0 && feedCount === 0 && !isOccupied;
                const sub = s.id === 'personal'
                  ? tShell('spaces.personalDefaultHint', { count })
                  : s.fixed
                    ? tShell('spaces.folderCount', { count })
                    : canRemoveActive
                      ? tShell('spaces.emptyReadyToRemove')
                      : count === 0 && feedCount === 0 && isOccupied
                        ? tShell('spaces.occupiedByTasks')
                        : count > 0 && feedCount > 0
                          ? `${tShell('spaces.folderCount', { count })} \u00b7 ${tShell('spaces.calendarCount', { count: feedCount })}`
                          : count === 0 && feedCount > 0
                            ? tShell('spaces.calendarCount', { count: feedCount })
                            : tShell('spaces.folderCount', { count });
                const editing = renamingId === s.id;
                return (
                  <div key={s.id} className="flex items-center gap-3 px-3 py-2.5">
                    <IconButton
                      label={t('trackers:config.chooseIcon')}
                      onClick={() => setIconPickerFor(s)}
                      className="!h-9 !w-9 shrink-0 hover:!bg-transparent"
                    >
                      <GlyphTile size={36} color="var(--color-accent)">
                        <SpaceGlyph space={s.id} size={18} />
                      </GlyphTile>
                    </IconButton>
                    <div className="min-w-0 flex-1">
                      {editing ? (
                        <>
                          <InlineRenameField
                            value={renameDraft}
                            aria-label={s.name}
                            onFocus={(e) => e.currentTarget.select()}
                            onValueChange={(v) => {
                              setRenameDraft(clipGraphemes(v, SPACE_NAME_MAX));
                              if (renameError) setRenameError(null);
                            }}
                            onCommit={() => commitSpaceRename(s)}
                            onCancel={() => {
                              setRenamingId(null);
                              setRenameError(null);
                            }}
                            className="w-full rounded-md bg-track border border-accent px-2 py-0.5 text-body font-medium text-pn focus:outline-none"
                          />
                          {renameError && (
                            <p className="mt-0.5 text-small text-danger" role="alert">{renameError}</p>
                          )}
                        </>
                      ) : (
                        <div className="flex items-center gap-2 min-w-0">
                          <span dir="auto" className="truncate text-body font-medium text-pn">{s.name}</span>
                          {s.fixed && <Badge>{t('security:pinTab.badgeDefault')}</Badge>}
                        </div>
                      )}
                      <p className={`truncate ${SETTINGS_HELP}`}>{sub}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {!editing && (
                        <IconButton
                          label={t('common:actions.rename')}
                          onClick={() => {
                            setRenamingId(s.id);
                            setRenameDraft(s.customName ?? s.name);
                            setRenameError(null);
                          }}
                        >
                          <PencilSimple aria-hidden="true" />
                        </IconButton>
                      )}
                      {spareId && (
                        canRemoveActive ? (
                          <DeleteButton
                            kind="remove"
                            label={t('common:actions.remove')}
                            onConfirm={() => removeSpace(spareId)}
                          />
                        ) : (
                          <IconButton
                            label={tShell('spaces.hideSpace')}
                            onClick={() => setConfirmHide(s as ResolvedSpace & { id: SpareSpaceId })}
                          >
                            <EyeSlash aria-hidden="true" />
                          </IconButton>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {emptyOffSlot !== null ? (
              <DashedAddButton fullWidth onClick={() => openCreateSpace('private')}>
                {hasSharedSpaces ? tShell('spaces.newPrivateSpace') : tShell('spaces.newSpace')}
              </DashedAddButton>
            ) : (
              <p className={SETTINGS_HELP}>
                {tShell('spaces.privateSlotsFullHint', { max: SPACE_SLOTS.length })}
              </p>
            )}
          </div>

          {selectedSpace && (
            <div data-setting="appearance.spaceTrackers" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SectionEyebrow icon={SquaresFour}>{tShell('spaces.sectionsPerSpace')}</SectionEyebrow>
                {selectedEnabledTotal < selectedTotal && (
                  <Button
                    variant="secondary"
                    icon={<Eye aria-hidden="true" />}
                    onClick={() => {
                      setSpaceHiddenSections(selectedSpace.id, []);
                      if (!selectedTrackersOn) setSpaceTrackers(selectedSpace.id, true);
                    }}
                  >
                    {tShell('calendar.feedsAllOn')}
                  </Button>
                )}
              </div>
              <p className={SETTINGS_HELP}>{tShell('spaces.sectionsPerSpaceHelp')}</p>
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={tShell('spaces.sectionsPerSpace')}>
                {liveSpaces.map((s) => {
                  const active = s.id === selectedSpace.id;
                  const onCount = SPACE_SECTIONS.length - spaceHiddenSections(s.id).length + (isSpaceTrackersOn(s.id) ? 1 : 0);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setEditingSectionSpace(s.id)}
                      className={`${SETTINGS_CARD} !py-1.5 !px-2.5 text-small font-medium cursor-pointer ${
                        active ? `${SETTINGS_CARD_ON} text-accent` : `${SETTINGS_CARD_REST} text-pn`
                      }`}
                    >
                      <SpaceGlyph space={s.id} size={14} />
                      <span dir="auto" className="max-w-32 truncate">{s.name}</span>
                      <span className="text-meta tabular-nums">{onCount}/{selectedTotal}</span>
                    </button>
                  );
                })}
              </div>
              <div className="rounded-lg border border-divider bg-surface-2 overflow-hidden">
                <div className="p-2 sm:p-2.5">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5" role="group" aria-label={tShell('spaces.sectionsInSpace', { space: selectedSpace.name })}>
                    {sectionRows.map((r) => {
                      const sec = r.key as SpaceSection;
                      const on = isSpaceSectionOn(selectedSpace.id, sec);
                      const disabled = on && onlyOneSectionLeft;
                      return (
                        <button
                          key={sec}
                          type="button"
                          aria-pressed={on}
                          disabled={disabled}
                          data-space-section-tile={`${selectedSpace.id}:${sec}`}
                          onClick={() => setSpaceSection(selectedSpace.id, sec, !on)}
                          className={`${SETTINGS_CARD} !gap-2 ${disabled ? 'cursor-default' : 'cursor-pointer'} ${on ? SETTINGS_CARD_ON : SETTINGS_CARD_REST}`}
                        >
                          <span className={on ? 'shrink-0 text-accent' : 'shrink-0 text-pn-muted opacity-55'}>
                            <r.icon size={18} aria-hidden="true" />
                          </span>
                          <span className={`min-w-0 flex-1 text-body font-medium leading-snug hyphens-auto break-words ${on ? 'text-pn' : 'text-pn-muted'}`}>
                            {r.label}
                          </span>
                          <span
                            aria-hidden="true"
                            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              on ? 'border-accent-fill bg-accent-fill text-white' : 'border-divider bg-surface-0 text-transparent'
                            }`}
                          >
                            {on && <Check size={11} weight="bold" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div data-space-tracker-tile={selectedSpace.id} className="border-t border-divider px-3 py-2.5 space-y-1.5">
                  <Switch
                    icon={<Heartbeat className={selectedTrackersOn ? 'text-accent' : 'text-pn-muted opacity-55'} />}
                    labelClassName={ROW_TITLE}
                    label={t('notes:settings.trackersLabel')}
                    description={tShell('spaces.trackersSub')}
                    checked={selectedTrackersOn}
                    onChange={(on) => setSpaceTrackers(selectedSpace.id, on)}
                  />
                  <p className={SETTINGS_HELP}>{tShell('spaces.showTrackersInHelp')}</p>
                </div>
              </div>
            </div>
          )}

          {hiddenSpaces.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <SectionEyebrow icon={EyeSlash}>{tShell('spaces.hiddenSpaces')}</SectionEyebrow>
                <span className="text-meta text-pn-muted tabular-nums">{hiddenSpaces.length}</span>
              </div>
              <div className={SETTINGS_GROUP}>
                {hiddenSpaces.map((h) => (
                  <div key={h.id} className="flex items-center gap-3 px-3 py-2.5">
                    <span className="opacity-50 shrink-0">
                      <GlyphTile size={36} color="var(--color-accent)">
                        <SpaceGlyph space={h.id} size={18} />
                      </GlyphTile>
                    </span>
                    <div className="min-w-0 flex-1">
                      <span dir="auto" className="block truncate text-body font-medium text-pn">{h.name}</span>
                      <span className={`block truncate ${SETTINGS_HELP}`}>
                        {h.folderCount > 0 && h.feedCount > 0
                          ? `${tShell('spaces.folderCount', { count: h.folderCount })} \u00b7 ${tShell('spaces.hiddenCalendarsShowingIn', { count: h.feedCount, home: spaceName('personal') })}`
                          : h.folderCount > 0
                            ? tShell('spaces.hiddenShowingIn', { count: h.folderCount, home: spaceName('personal') })
                            : h.feedCount > 0
                              ? tShell('spaces.hiddenCalendarsShowingIn', { count: h.feedCount, home: spaceName('personal') })
                              : h.canRemove ? tShell('spaces.folderCount', { count: 0 }) : null}
                      </span>
                      {spacesApi.occupied?.has(h.id) && (
                        <span className={`block ${SETTINGS_HELP}`}>
                          {tShell('spaces.hiddenTasks', 'Tasks or task lists still use this space. Check Archive and Trash too.')}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button icon={<Eye aria-hidden="true" />} onClick={() => setSpaceOn(h.id, true)}>
                        {tShell('alerts.turnOn')}
                      </Button>
                      {h.canRemove && (
                        <DeleteButton
                          kind="remove"
                          label={t('common:actions.remove')}
                          onConfirm={() => clearHiddenSpace(h.id)}
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <HelpChip surface="spaces" />
        </div>
      )}
    </>
  );
  return spacesRows;
}

function SharedSpaceMemberCount({ count }: { count: number }) {
  // Subscribes to collab bundle arrival (loaded by SharedSeatsSectionLazy) without adding an effect.
  const { t } = useTranslation('collab', { useSuspense: false });
  return <>{t('workspace.memberCount', { count, defaultValue: `${count}` })}</>;
}

/**
 * Settings > Spaces > Shared & seats: active Shared Spaces list, create/join
 * actions, and the Reusable Pro seats block directly below.
 */
export function sharedSpacesListRows({ tShell, spaces, onOpenSpace, onNewSpace, onJoinSpace }: {
  tShell: ShellT;
  spaces: readonly SharedSpaceSummary[];
  onOpenSpace: (spaceId: string) => void;
  onNewSpace: () => void;
  onJoinSpace: () => void;
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionEyebrow icon={UsersThree}>{tShell('spaces.sharedSpaces')}</SectionEyebrow>
        <span className="text-meta text-pn-muted tabular-nums">
          {spaces.length > 0
            ? `${spaces.length} \u00b7 ${tShell('spaces.separateLimitShort')}`
            : tShell('spaces.separateLimitShort')}
        </span>
      </div>
      {spaces.length > 0 && (
        <div className={SETTINGS_GROUP}>
          {spaces.map((sp) => (
            <div key={sp.spaceId} className="flex items-center gap-3 px-3 py-2.5">
              <GlyphTile size={36} color="var(--color-accent)">
                <SharedSpaceGlyph icon={sp.icon} size={18} />
              </GlyphTile>
              <div className="min-w-0 flex-1">
                <span dir="auto" className="block truncate text-body font-medium text-pn">{sp.name}</span>
                <span className={`block truncate ${SETTINGS_HELP}`}>
                  <SharedSpaceMemberCount count={sp.memberCount} />
                </span>
              </div>
              <Button action="open" onClick={() => onOpenSpace(sp.spaceId)}>
                {tShell('contacts.open')}
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="min-w-[12rem] flex-1">
          <DashedAddButton fullWidth onClick={onNewSpace}>
            {tShell('spaces.newSharedSpace')}
          </DashedAddButton>
        </div>
        <Button variant="secondary" icon={<QrCode aria-hidden="true" />} onClick={onJoinSpace}>
          {tShell('spaces.joinSharedSpace')}
        </Button>
      </div>
    </div>
  );
}

/** The confirm for hiding a space. A render function like the rows above. */
export function hideSpaceConfirm({ tShell, spacesApi, spaceEdit }: {
  tShell: ShellT;
  spacesApi: SpacesApi;
  spaceEdit: SpaceEdit;
}) {
  const { spaceName, storedRootCounts, setSpaceOn } = spacesApi;
  const { confirmHide, setConfirmHide } = spaceEdit;
  return confirmHide && (() => {
    const hideCount = storedRootCounts.get(confirmHide.id) ?? 0;
    return (
      <Modal
        title={tShell('spaces.hideSpace')}
        onClose={() => setConfirmHide(null)}
        layer="z-[60]"
        className="max-w-md p-6 space-y-4"
      >
        <p className="text-body text-pn-soft">
          {spacesApi.occupied?.has(confirmHide.id)
            ? tShell('spaces.hideSpaceInUse', { space: confirmHide.name, home: spaceName('personal') })
            : hideCount > 0
            ? tShell('spaces.hideSpaceConfirm', { space: confirmHide.name, count: hideCount, home: spaceName('personal') })
            : tShell('spaces.hideSpaceConfirmEmpty', { space: confirmHide.name })}
        </p>
        <ModalFooter>
          <Button action="cancel" onClick={() => setConfirmHide(null)} />
          <Button action="hide" onClick={() => { setSpaceOn(confirmHide.id, false); setConfirmHide(null); }}>
            {tShell('checkIn.hide')}
          </Button>
        </ModalFooter>
      </Modal>
    );
  })();
}

/** The icon picker of a space. A render function like the rows above. */
export function spaceIconPicker({ spacesApi, spaceEdit }: {
  spacesApi: SpacesApi;
  spaceEdit: SpaceEdit;
}) {
  const { spaceById, setSpaceIcon } = spacesApi;
  const { iconPickerFor, setIconPickerFor } = spaceEdit;
  return iconPickerFor && (() => {
    const live = spaceById.get(iconPickerFor.id) ?? iconPickerFor;
    return (
      <SpaceIconPicker
        name={live.name}
        icon={live.icon}
        defaultIcon={live.defaultIcon}
        onPick={(icon) => setSpaceIcon(live.id, icon)}
        onClose={() => setIconPickerFor(null)}
      />
    );
  })();
}
