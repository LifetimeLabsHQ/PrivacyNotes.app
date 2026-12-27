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

export function CreateSpaceModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(['shell', 'trackers', 'notes']);
  const { t: tShell } = useTranslation('shell');
  const { spaceSlots, emptyOffSlot, createSpace } = useSpaces();
  const shared = useSharedSpacesContext();
  const [mode, setMode] = useState<'private' | 'shared'>(() => (emptyOffSlot ? 'private' : 'shared'));
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<string | null>(null);
  const [pickingIcon, setPickingIcon] = useState(false);
  const [hiddenSections, setHiddenSections] = useState<SpaceSection[]>([]);
  const [trackersOn, setTrackersOn] = useState<boolean>(() => !spaceTrackersCustomized(spaceSlots));
  const [trackersTouched, setTrackersTouched] = useState(false);

  useEffect(() => {
    if (!emptyOffSlot && !shared.enabled) onClose();
  }, [emptyOffSlot, shared.enabled, onClose]);

  if (!emptyOffSlot && !shared.enabled) return null;

  const isShared = mode === 'shared' && shared.enabled;
  const sectionRows = viewRows(tShell).filter((r) => isSpaceSection(r.key));
  const onlyOneSectionLeft = SPACE_SECTIONS.length - hiddenSections.length <= 1;
  const check = isShared
    ? { ok: name.trim().length > 0, value: name.trim(), error: null as null | 'reserved' | 'taken' }
    : validateSpaceName(name, spaceSlots, null, t);
  const error = !isShared && !check.ok && name.trim().length > 0
    ? t(check.error === 'reserved' ? 'spaces.nameReserved' : 'spaces.nameTaken')
    : undefined;
  const slotNumber = emptyOffSlot ? SPACE_SLOTS.indexOf(emptyOffSlot) + 1 : SPACE_SLOTS.length;

  function toggleSection(sec: SpaceSection) {
    setHiddenSections((prev) => {
      if (prev.includes(sec)) return prev.filter((s) => s !== sec);
      if (SPACE_SECTIONS.length - prev.length <= 1) return prev;
      return [...prev, sec];
    });
  }

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!check.ok) return;
    if (isShared) {
      if (shared.createSharedSpace(check.value, icon, hiddenSections)) onClose();
      return;
    }
    const opts = {
      ...(hiddenSections.length > 0 ? { hiddenSections } : {}),
      ...(trackersTouched ? { trackersVisible: trackersOn } : {}),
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
          {shared.enabled && emptyOffSlot && (
            <SettingsSegmented
              fill
              label={t('spaces.label')}
              value={mode}
              onChange={(v) => setMode(v as 'private' | 'shared')}
              options={[
                { value: 'private', label: t('vaultItem.fieldPrivate') },
                { value: 'shared', label: t('spaces.sharedMode') },
              ]}
            />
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
                  <SpaceGlyph space={emptyOffSlot!} iconOverride={icon} size={20} />
                )}
              </GlyphTile>
            </IconButton>
            <div className="min-w-0 flex-1">
              <TextField
                autoFocus
                dir="auto"
                className="w-full"
                aria-label={t('spaces.label')}
                placeholder={t('spaces.namePlaceholder')}
                value={name}
                onChange={(e) => setName(clipGraphemes(e.target.value, SPACE_NAME_MAX))}
                error={error}
              />
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <SectionEyebrow>{t('spaces.sectionsHeading')}</SectionEyebrow>
              <span className="text-meta text-pn-muted tabular-nums">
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
                  onClick={() => { setTrackersOn((v) => !v); setTrackersTouched(true); }}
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
          {isShared ? (
            <Callout tone="warning">
              {t('spaces.sharedCreateHint')}
            </Callout>
          ) : (
            <p className={SETTINGS_HELP}>
              {t('spaces.createSlotHint', { slot: slotNumber, max: SPACE_SLOTS.length })}
            </p>
          )}
          <ModalFooter>
            <Button action="cancel" onClick={onClose} />
            <Button type="submit" action="create" disabled={!check.ok} />
          </ModalFooter>
        </form>
      </Modal>
      {pickingIcon && (
        <SpaceIconPicker
          name={name.trim() || (emptyOffSlot ? defaultSpaceName(emptyOffSlot, t) : t('spaces.sharedMode'))}
          icon={icon}
          defaultIcon="cube"
          onPick={setIcon}
          onClose={() => setPickingIcon(false)}
        />
      )}
    </>
  );
}
