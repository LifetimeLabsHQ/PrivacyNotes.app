import { useTranslation } from 'react-i18next';
import { CaretRight } from './icons';
import { SETTINGS_GROUP, SETTINGS_HELP } from './settingsUI';
import { useSpaces } from './SpacesContext';
import { SpaceGlyph } from './SpaceSwitch';
import type { SpaceId } from './spaces';
import { GlyphTile, PickerModal } from './ui';

export function SpacePickerModal({
  excludeSpace,
  onPick,
  onClose,
}: {
  excludeSpace?: SpaceId;
  onPick: (space: SpaceId) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(['shell']);
  const { liveSpaces, liveRootCounts } = useSpaces();
  const candidates = excludeSpace
    ? liveSpaces.filter((s) => s.id !== excludeSpace)
    : liveSpaces;

  return (
    <PickerModal
      title={t('spaces.moveToSpaceTitle')}
      onClose={onClose}
      layer="z-[60]"
      bodyClassName="flex-1 overflow-y-auto px-4 py-4 min-h-0"
    >
      <div className={`${SETTINGS_GROUP} overflow-hidden`}>
        {candidates.map((s) => {
          const count = liveRootCounts.get(s.id) ?? 0;
          const folderText = t('spaces.folderCount', { count });
          const sub = s.id === 'personal'
            ? `${folderText} \u00b7 ${t('spaces.includesUnfiled')}`
            : folderText;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                onPick(s.id);
                onClose();
              }}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-start transition hover:bg-pn/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40"
            >
              <GlyphTile size={36} color="var(--color-accent)">
                <SpaceGlyph space={s.id} size={18} />
              </GlyphTile>
              <span className="min-w-0 flex-1">
                <span dir="auto" className="block truncate text-body font-medium text-pn">
                  {s.name}
                </span>
                <span className={`block truncate ${SETTINGS_HELP}`}>
                  {sub}
                </span>
              </span>
              <CaretRight className="shrink-0 text-pn-muted" aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </PickerModal>
  );
}
