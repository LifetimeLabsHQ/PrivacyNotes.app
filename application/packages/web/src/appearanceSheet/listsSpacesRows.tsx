import { HelpChip } from '../HelpChip';
import type { UpgradeTrigger } from '../UpgradeModal';
import { proUnlocked } from '../demo';
import { PencilSimple, UserSwitch, Eye, EyeSlash, Stack } from '../icons';
import { SpaceGlyph, SpaceIconPicker } from '../SpaceSwitch';
import { SPACE_NAME_MAX, SPACE_SLOTS, type ResolvedSpace, type SpareSpaceId } from '../spaces';
import { clipGraphemes } from '../clipText';
import { InlineRenameField } from '../ui';
import { ROW_TITLE, SectionEyebrow, SETTINGS_GROUP, SETTINGS_HELP } from '../settingsUI';
import { Switch } from '../Switch';
import { Badge, Button, DashedAddButton, DeleteButton, GlyphTile, IconButton, Modal, ModalFooter, ProMark } from '../ui';
import type { SheetT, ShellT, SpacesApi, SheetSettings, SpaceEdit } from './types';
import type { ThemePreviewGuard } from './useThemePreviewGuard';

/**
 * Settings > Lists > Spaces: the switch, the live spaces with rename, icon
 * and hide, and the hidden spaces.
 * A render function, not a component: `AppearanceSheet` calls it and places
 * what it returns, so React sees these rows as part of the sheet's own tree
 * and keeps them across a tab switch. It must never call a hook; the state
 * it shows lives in the sheet.
 */
export function listsSpacesRows({ t, tShell, isPro, onOpenUpgrade, spacesApi, settings, spaceEdit, guard }: {
  t: SheetT;
  tShell: ShellT;
  isPro: boolean;
  onOpenUpgrade: (trigger?: UpgradeTrigger) => void;
  spacesApi: SpacesApi;
  settings: SheetSettings;
  spaceEdit: SpaceEdit;
  guard: ThemePreviewGuard;
}) {
  const { liveSpaces, spaceName, hiddenSpaces, liveRootCounts, emptyOffSlot, setSpaceOn, clearHiddenSpace, openCreateSpace } = spacesApi;
  const { spaces, onSpacesChange } = settings;
  const {
    spacesOn, renamingId, setRenamingId, renameDraft, setRenameDraft, renameError, setRenameError, commitSpaceRename,
    setIconPickerFor, setConfirmHide,
  } = spaceEdit;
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
              <SectionEyebrow icon={Stack}>{tShell('spaces.activeSpaces')}</SectionEyebrow>
              <span className="text-meta text-pn-muted tabular-nums">
                {t('stats:milestones.ofTarget', { current: liveSpaces.length, target: SPACE_SLOTS.length })}
              </span>
            </div>
            <div className={SETTINGS_GROUP}>
              {liveSpaces.map((s) => {
                const count = liveRootCounts.get(s.id) ?? 0;
                const sub = s.id === 'personal'
                  ? tShell('spaces.personalDefaultHint', { count })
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
                      {!s.fixed && (
                        <IconButton
                          label={tShell('spaces.hideSpace')}
                          onClick={() => setConfirmHide(s as ResolvedSpace & { id: SpareSpaceId })}
                        >
                          <EyeSlash aria-hidden="true" />
                        </IconButton>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {emptyOffSlot !== null && (
              <DashedAddButton fullWidth onClick={openCreateSpace}>
                {tShell('spaces.newSpace')}
              </DashedAddButton>
            )}
          </div>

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
                              : tShell('spaces.folderCount', { count: 0 })}
                      </span>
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
          {hideCount > 0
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
