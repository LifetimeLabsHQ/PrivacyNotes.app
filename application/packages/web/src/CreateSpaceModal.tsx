import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { clipGraphemes } from './clipText';
import { SETTINGS_HELP } from './settingsUI';
import { useSpaces } from './SpacesContext';
import { SpaceGlyph, SpaceIconPicker } from './SpaceSwitch';
import { defaultSpaceName, SPACE_NAME_MAX, SPACE_SLOTS, validateSpaceName } from './spaces';
import { Button, GlyphTile, IconButton, Modal, ModalFooter, TextField } from './ui';

export function CreateSpaceModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(['shell', 'trackers']);
  const { spaceSlots, emptyOffSlot, createSpace } = useSpaces();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<string | null>(null);
  const [pickingIcon, setPickingIcon] = useState(false);

  useEffect(() => {
    if (!emptyOffSlot) onClose();
  }, [emptyOffSlot, onClose]);

  if (!emptyOffSlot) return null;

  const check = validateSpaceName(name, spaceSlots, null, t);
  const error = !check.ok && name.trim().length > 0
    ? t(check.error === 'reserved' ? 'spaces.nameReserved' : 'spaces.nameTaken')
    : undefined;
  const slotNumber = SPACE_SLOTS.indexOf(emptyOffSlot) + 1;

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!check.ok) return;
    createSpace(check.value, icon);
    onClose();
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
          <div className="flex items-start gap-3">
            <IconButton
              label={t('trackers:config.chooseIcon')}
              onClick={() => setPickingIcon(true)}
              className="!h-10 !w-10 shrink-0 hover:!bg-transparent"
            >
              <GlyphTile size={40} color="var(--color-accent)">
                <SpaceGlyph space={emptyOffSlot} iconOverride={icon} size={20} />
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
          <p className={SETTINGS_HELP}>
            {t('spaces.createSlotHint', { slot: slotNumber, max: SPACE_SLOTS.length })}
          </p>
          <ModalFooter>
            <Button action="cancel" onClick={onClose} />
            <Button type="submit" action="create" disabled={!check.ok} />
          </ModalFooter>
        </form>
      </Modal>
      {pickingIcon && (
        <SpaceIconPicker
          name={name.trim() || defaultSpaceName(emptyOffSlot, t)}
          icon={icon}
          defaultIcon="cube"
          onPick={setIcon}
          onClose={() => setPickingIcon(false)}
        />
      )}
    </>
  );
}
