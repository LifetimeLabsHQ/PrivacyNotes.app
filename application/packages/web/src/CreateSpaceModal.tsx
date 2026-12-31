import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { clipGraphemes } from './clipText';
import { SETTINGS_CARD, SETTINGS_CARD_GRID, SETTINGS_CARD_ON, SETTINGS_CARD_REST, SETTINGS_HELP } from './settingsUI';
import { useSpaces } from './SpacesContext';
import { useSharedSpacesContext } from './collab/SharedSpacesContext';
import { SharedSpaceGlyph, SpaceGlyph, SpaceIconPicker } from './SpaceSwitch';
import { defaultSpaceName, isSpaceSection, SPACE_NAME_MAX, SPACE_SECTIONS, SPACE_SLOTS, spaceTrackersCustomized, validateSpaceName, type SpaceSection } from './spaces';
import { Check, Heartbeat } from './icons';
import { viewRows } from './viewRows';
import { Button, Callout, GlyphTile, IconButton, Modal, ModalFooter, SectionEyebrow, SettingsSegmented, TextField } from './ui';

export function CreateSpaceModal({ onClose, initialMode }: { onClose: () => void; initialMode?: 'private' | 'shared' }) {
  const { t } = useTranslation(['shell', 'trackers', 'notes', 'collab']);
  const { t: tShell } = useTranslation('shell');
  const { spaceSlots, emptyOffSlot, spaceHiddenSections, createSpace } = useSpaces();
  const shared = useSharedSpacesContext();
  // A private draft keeps its preview if sync takes the last slot.
  const [draftSlot, setDraftSlot] = useState(initialMode === 'shared' && shared.enabled ? null : emptyOffSlot);
  const previewSlot = draftSlot && (emptyOffSlot ?? draftSlot);
  const isShared = previewSlot === null;
  const [name, setName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [icon, setIcon] = useState<string | null>(null);
  const [pickingIcon, setPickingIcon] = useState(false);
  const [privateHidden, setPrivateHidden] = useState<SpaceSection[]>();
  const [sharedHidden, setSharedHidden] = useState<SpaceSection[]>([]);
  const [trackersVisible, setTrackersVisible] = useState<boolean>();
  const [creating, setCreating] = useState(false);
  const [sharedFailed, setSharedFailed] = useState(false);

  useEffect(() => {
    if (isShared && !shared.enabled) onClose();
  }, [isShared, shared.enabled, onClose]);

  if (isShared && !shared.enabled) return null;

  const privateFull = !isShared && !emptyOffSlot;
  const sharedBlocker = isShared && shared.createBlocker;
  const hiddenSections = isShared ? sharedHidden : privateHidden ?? spaceHiddenSections(previewSlot);
  const trackersOn = trackersVisible ?? !spaceTrackersCustomized(spaceSlots, previewSlot ?? undefined);
  const sectionRows = viewRows(tShell).filter((r) => isSpaceSection(r.key));
  const onlyOneSectionLeft = SPACE_SECTIONS.length - hiddenSections.length <= 1;
  const check = isShared
    ? { ok: name.trim().length > 0, value: name.trim(), error: null as null | 'reserved' | 'taken' }
    : validateSpaceName(name, spaceSlots, null, t);
  const error = !isShared && !check.ok && name.trim().length > 0
    ? t(check.error === 'reserved' ? 'spaces.nameReserved' : 'spaces.nameTaken')
    : undefined;
  const ownerMissing = isShared && ownerName.trim().length === 0;
  const canSubmit = check.ok && !ownerMissing && !privateFull && !sharedBlocker && !creating;

  function toggleSection(sec: SpaceSection) {
    const setHidden = isShared ? setSharedHidden : setPrivateHidden;
    if (hiddenSections.includes(sec)) setHidden(hiddenSections.filter((s) => s !== sec));
    else if (!onlyOneSectionLeft) setHidden([...hiddenSections, sec]);
  }

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!canSubmit) return;
    if (isShared) {
      setCreating(true);
      setSharedFailed(false);
      try {
        const trimmedOwner = ownerName.trim();
        const created = trimmedOwner
          ? await shared.createSharedSpace(check.value, icon, sharedHidden, trimmedOwner)
          : await shared.createSharedSpace(check.value, icon, sharedHidden);
        if (created) onClose();
        else setSharedFailed(true);
      } catch {
        setSharedFailed(true);
      } finally {
        setCreating(false);
      }
      return;
    }
    const opts = {
      ...(privateHidden !== undefined ? { hiddenSections: privateHidden } : {}),
      ...(trackersVisible !== undefined ? { trackersVisible } : {}),
    };
    if (createSpace(check.value, icon, Object.keys(opts).length > 0 ? opts : undefined)) onClose();
  }

  return (
    <>
      <Modal
        title={t('spaces.newSpace')}
        onClose={onClose}
        layer="z-[60]"
        className="max-w-md p-6 space-y-4"
      >
        <form onSubmit={submit} className="space-y-4">
          {shared.enabled && (emptyOffSlot || draftSlot) && (
            <SettingsSegmented
              fill
              label={t('spaces.label')}
              value={isShared ? 'shared' : 'private'}
              onChange={(mode) => setDraftSlot(mode === 'private' ? emptyOffSlot ?? draftSlot : null)}
              options={[
                { value: 'private', label: t('vaultItem.fieldPrivate') },
                { value: 'shared', label: t('spaces.sharedMode') },
              ]}
            />
          )}
          {isShared && (
            <Callout tone="info" title={t('spaces.sharedEmptyTitle')}>
              {t('spaces.sharedEmptyBody')}
            </Callout>
          )}
          <div className="space-y-1">
            {isShared && (
              <span className="text-small font-medium text-pn">
                {t('collab:people.spaceNameLabel', { defaultValue: 'Space name' })} <span className="text-danger" aria-hidden="true">*</span>
              </span>
            )}
            <div className="flex items-start gap-3">
              <IconButton
                label={t('trackers:config.chooseIcon')}
                onClick={() => setPickingIcon(true)}
                className="!h-10 !w-10 shrink-0 hover:!bg-transparent"
              >
                <GlyphTile size={40} color="var(--color-accent)">
                  {isShared ? (
                    <SharedSpaceGlyph icon={icon} size={20} />
                  ) : (
                    <SpaceGlyph space={previewSlot} iconOverride={icon} size={20} />
                  )}
                </GlyphTile>
              </IconButton>
              <div className="min-w-0 flex-1">
                <TextField
                  autoFocus
                  dir="auto"
                  className="w-full"
                  aria-label={t('spaces.label')}
                  placeholder={isShared ? t('spaces.sharedNamePlaceholder') : t('spaces.namePlaceholder')}
                  value={name}
                  onChange={(e) => setName(clipGraphemes(e.target.value, SPACE_NAME_MAX))}
                  error={error}
                />
              </div>
            </div>
          </div>
          {isShared && (
            <div className="space-y-1">
              <span className="text-small font-medium text-pn">
                {t('collab:join.nameLabelSpace', { defaultValue: 'Your name in this Space' })}{' '}
                <span className="text-danger" aria-hidden="true">*</span>
              </span>
              <TextField
                dir="auto"
                required
                className="w-full"
                aria-label={t('collab:join.nameLabelSpace', { defaultValue: 'Your name in this Space' })}
                placeholder={t('collab:defaults.yourName', { defaultValue: 'Your name' })}
                value={ownerName}
                onChange={(e) => setOwnerName(clipGraphemes(e.target.value, 40))}
              />
              <p className={SETTINGS_HELP}>
                {t('collab:join.nameRequiredHelp', { defaultValue: 'Required. Shown on live cursors and in the member list.' })}
              </p>
            </div>
          )}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <SectionEyebrow>{isShared ? t('spaces.sharedSectionsHeading') : t('spaces.sectionsHeading')}</SectionEyebrow>
              <span className="text-meta text-pn-muted tabular-nums">
                {isShared ? `${t('spaces.sharedSectionsAllEmpty')} · ` : ''}
                {hiddenSections.length === 0 && (isShared || trackersOn)
                  ? t('spaces.sectionsAllOn')
                  : `${SPACE_SECTIONS.length - hiddenSections.length + (!isShared && trackersOn ? 1 : 0)}/${SPACE_SECTIONS.length + (isShared ? 0 : 1)}`}
              </span>
            </div>
            <div className={SETTINGS_CARD_GRID} role="group" aria-label={t('spaces.sectionsHeading')}>
              {sectionRows.map((r) => {
                const sec = r.key as SpaceSection;
                const on = !hiddenSections.includes(sec);
                const disabled = on && onlyOneSectionLeft;
                return (
                  <button
                    key={sec}
                    type="button"
                    aria-pressed={on}
                    disabled={disabled}
                    onClick={() => toggleSection(sec)}
                    className={`${SETTINGS_CARD} !py-2 !px-2.5 ${disabled ? 'cursor-default' : 'cursor-pointer'} ${on ? SETTINGS_CARD_ON : SETTINGS_CARD_REST}`}
                  >
                    <span className={on ? 'shrink-0 text-accent' : 'shrink-0 text-pn-muted opacity-55'}>
                      <r.icon size={16} aria-hidden="true" />
                    </span>
                    <span className={`min-w-0 flex-1 truncate text-small font-medium ${on ? 'text-pn' : 'text-pn-muted'}`}>
                      {r.label}
                    </span>
                    <span
                      aria-hidden="true"
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        on ? 'border-accent bg-accent text-white' : 'border-divider bg-surface-0 text-transparent'
                      }`}
                    >
                      {on && <Check size={11} weight="bold" />}
                    </span>
                  </button>
                );
              })}
              {!isShared && (
                <button
                  type="button"
                  aria-pressed={trackersOn}
                  onClick={() => setTrackersVisible(!trackersOn)}
                  className={`${SETTINGS_CARD} !py-2 !px-2.5 cursor-pointer ${trackersOn ? SETTINGS_CARD_ON : SETTINGS_CARD_REST}`}
                >
                  <span className={trackersOn ? 'shrink-0 text-accent' : 'shrink-0 text-pn-muted opacity-55'}>
                    <Heartbeat size={16} aria-hidden="true" />
                  </span>
                  <span className={`min-w-0 flex-1 truncate text-small font-medium ${trackersOn ? 'text-pn' : 'text-pn-muted'}`}>
                    {t('notes:settings.trackersLabel')}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                      trackersOn ? 'border-accent bg-accent text-white' : 'border-divider bg-surface-0 text-transparent'
                    }`}
                  >
                    {trackersOn && <Check size={11} weight="bold" />}
                  </span>
                </button>
              )}
            </div>
          </div>
          {privateFull ? (
            <Callout tone="danger">{t('spaces.privateLimit', 'All private space slots are full.')}</Callout>
          ) : sharedBlocker ? (
            <Callout tone="danger">{t('spaces.sharedLimit', { max: sharedBlocker.max })}</Callout>
          ) : isShared ? (
            <Callout tone="warning">
              {t('spaces.sharedCreateHint')}
            </Callout>
          ) : (
            <p className={SETTINGS_HELP}>
              {t('spaces.createSlotHint', { slot: SPACE_SLOTS.indexOf(previewSlot) + 1, max: SPACE_SLOTS.length })}
            </p>
          )}
          {isShared && sharedFailed && !sharedBlocker && (
            <Callout tone="danger">{t('spaces.sharedCreateFailed', 'Could not create the Shared Space. Try again.')}</Callout>
          )}
          <ModalFooter>
            <Button action="cancel" onClick={onClose} />
            <Button type="submit" action="create" disabled={!canSubmit} />
          </ModalFooter>
        </form>
      </Modal>
      {pickingIcon && (
        <SpaceIconPicker
          name={name.trim() || (isShared ? t('spaces.sharedMode') : defaultSpaceName(previewSlot, t))}
          icon={icon}
          defaultIcon="cube"
          onPick={setIcon}
          onClose={() => setPickingIcon(false)}
        />
      )}
    </>
  );
}
