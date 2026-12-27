/**
 * The persona's picture window: the picture large, the styles on the same number,
 * Regenerate, Save as PNG, Copy (where supported), Done; failures show under the
 * styles. Drawn on the device. The read view has no styles and no Regenerate.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { PickerModal, SettingsSegmented } from './ui';
import { Button, ButtonRow, IconButton } from './ui/Button';
import { Callout } from './ui/feedback';
import { ArrowUUpLeft, CheckCircle, UserCircleDashed } from './icons';
import { PersonaAvatar } from './PersonaAvatar';
import { AVATAR_COLLECTIONS, type AvatarStyle } from './personaBody';
import { avatarPng } from './persona/avatarPng';
import { personaThemeIconId } from './persona/themeAvatars';
import { saveBlob, saveFailureText } from './saveFile';

/** How long Copy shows that it copied, as the app's other copy buttons. */
const COPIED_MS = 2000;
/** How many previous rolls Undo keeps while the picture window stays open. */
const ROLL_HISTORY_MAX = 30;

const canCopyImage = () => typeof (globalThis as { ClipboardItem?: unknown }).ClipboardItem !== 'undefined' && !!navigator.clipboard?.write;

type Collection = keyof typeof AVATAR_COLLECTIONS;
function collectionFor(style: AvatarStyle, current: Collection): Collection {
  if (style === 'icons') return current;
  return AVATAR_COLLECTIONS.studio.some((s) => s === style) ? 'studio' : 'classic';
}

export function PersonaAvatarPicker({ style, n, icon, name, onChange, onNewPicture, onClose }: {
  style: AvatarStyle;
  n: number;
  icon?: string;
  name: string;
  /** A style picked: the same number, drawn another way. None in the read view. */
  onChange?: (avatar: { style: AvatarStyle; n: number; icon?: string }) => void;
  /** New picture: the form rolls a new number in the same style. None in the read view. */
  onNewPicture?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('common');
  const [copied, setCopied] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [collection, setCollection] = useState(() => collectionFor(style, 'studio'));
  const [history, setHistory] = useState<{ style: AvatarStyle; n: number; icon?: string; collection: Collection }[]>([]);
  // A new picture is not the one that was copied.
  useEffect(() => { setCopied(false); }, [style, n, icon]);
  const fileName = `${(name.trim() || 'persona').replace(/\s+/g, '-').toLowerCase()}-picture.png`;

  const rememberCurrent = () => {
    setHistory((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.style === style && last.n === n && last.icon === icon) return prev;
      const entry = { style, n, ...(icon ? { icon } : {}), collection: collectionFor(style, collection) };
      return [...prev.slice(-(ROLL_HISTORY_MAX - 1)), entry];
    });
  };
  const pickStyle = (nextStyle: AvatarStyle) => {
    if (nextStyle === style) {
      if (!onNewPicture) return;
      rememberCurrent();
      onNewPicture();
      return;
    }
    if (!onChange) return;
    rememberCurrent();
    onChange(nextStyle === 'icons' ? { style: 'icons', n, icon: personaThemeIconId(n) } : { style: nextStyle, n });
  };
  const rollPicture = () => {
    if (!onNewPicture) return;
    rememberCurrent();
    setCollection(collectionFor(style, collection));
    onNewPicture();
  };
  const undoRoll = () => {
    if (!onChange || history.length === 0) return;
    const { collection: previousCollection, ...prev } = history[history.length - 1]!;
    setCollection(previousCollection);
    setHistory((items) => items.slice(0, -1));
    onChange(prev);
  };

  const save = async () => {
    let blob: Blob;
    try {
      blob = await avatarPng(style, n, name, undefined, icon);
    } catch {
      setFailure(t('media:viewer.saveFailed'));
      return;
    }
    const saved = await saveBlob(blob, fileName);
    if (saved.ok) setFailure(null);
    else if (saved.reason === 'failed') setFailure(saveFailureText(saved, t('media:viewer.saveFailed')));
  };
  // The PNG goes into the clipboard as a promise, so the write starts inside
  // the click: WebKit refuses a clipboard write that waits for the picture.
  const copiedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);
  const copy = () => {
    const Item = (globalThis as unknown as { ClipboardItem: new (items: Record<string, Promise<Blob>>) => ClipboardItem }).ClipboardItem;
    navigator.clipboard.write([new Item({ 'image/png': avatarPng(style, n, name, undefined, icon) })]).then(
      () => {
        setCopied(true); setFailure(null);
        // Two seconds after the last copy, not the first.
        window.clearTimeout(copiedTimer.current);
        copiedTimer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
      },
      () => setFailure(t('media:image.copyFailed')),
    );
  };

  return createPortal(
    <PickerModal
      title={t('personaForm.avatar')}
      icon={<UserCircleDashed />}
      onClose={onClose}
      // A short window (a phone on its side, the app's own max-height 500px rule) gets a compact window: a smaller
      // preview and more of the height, and where it is wide enough (560 px) a wider window where the 3x3 tiles switch
      // to horizontal rows and the three buttons sit on one row, so all nine styles stay in sight without scrolling.
      // A narrow short window keeps stacked 3x3 tiles. The read-only window has no tiles, so it keeps its width.
      maxWidth={`max-w-lg ${onChange ? '[@media(max-height:500px)_and_(min-width:560px)]:max-w-2xl' : ''}`}
      maxHeight="max-h-[82vh] [@media(max-height:500px)]:max-h-[92vh]"
      bodyClassName="flex-1 min-h-0 overflow-y-auto px-5 pb-3 [@media(max-height:500px)]:pb-1"
      footer={
        // The app's button row: side by side while each label fits on one line, stacked once one would wrap.
        // In a short wide window, 3 or 4 buttons sit on one row so the 3x3 style grid stays visible without scrolling.
        <ButtonRow className="w-full [@media(max-height:500px)_and_(min-width:560px)]:[&:has(>:nth-child(3))]:grid-cols-3 [@media(max-height:500px)_and_(min-width:560px)]:[&:has(>:nth-child(4))]:grid-cols-4 [@media(max-height:500px)_and_(min-width:560px)]:[&:has(>:nth-child(3))>:last-child]:col-span-1">
          {onNewPicture && <Button action="regenerate" variant="success" onClick={rollPicture}>{t('auth:loginForm.regenerate')}</Button>}
          <Button action="download" onClick={() => { void save(); }}>{t('personaForm.savePng')}</Button>
          {canCopyImage() && (
            <Button action={copied ? 'done' : 'copy'} variant="secondary" onClick={copy} className={copied ? '[&_svg]:text-success' : undefined}>
              {copied ? t('shell:vaultItem.copied') : undefined}
            </Button>
          )}
          <Button action="done" onClick={onClose} />
        </ButtonRow>
      }
    >
      <div className="flex items-center gap-4 py-2 max-[375px]:gap-2 [@media(max-height:500px)]:py-1">
        <PersonaAvatar style={style} n={n} icon={icon} name={name} size={72} className="max-[375px]:size-12 [@media(max-height:500px)]:size-12" />
        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <p className="text-small text-pn-muted">{t('personaForm.avatarNote')}</p>
          {onChange && (
            <SettingsSegmented<Collection>
              label={t('personaForm.pictureCollection')}
              compact
              fill
              value={collection}
              options={[
                { value: 'studio', label: t('personaForm.studio') },
                { value: 'classic', label: t('personaForm.classic') },
              ]}
              onChange={setCollection}
            />
          )}
        </div>
        {onChange && (
          <IconButton label={t('notes:editor.undo')} onClick={undoRoll} disabled={history.length === 0}>
            <ArrowUUpLeft size={16} aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {onChange && <div className="grid grid-cols-3 gap-2 pt-2 [@media(max-height:500px)]:gap-y-1 [@media(max-height:500px)]:pt-1">
        {AVATAR_COLLECTIONS[collection].map((s) => (
          <button
            key={s}
            type="button"
            aria-label={t(`personaForm.avatarStyles.${s}`)}
            aria-pressed={s === style}
            onClick={() => pickStyle(s)}
            className={`relative w-full rounded-lg ring-1 ring-inset flex flex-col items-center gap-1.5 py-2.5 text-small transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent max-[375px]:gap-1 max-[375px]:py-1 [@media(max-height:500px)_and_(min-width:560px)]:flex-row [@media(max-height:500px)_and_(min-width:560px)]:justify-start [@media(max-height:500px)_and_(min-width:560px)]:gap-1.5 [@media(max-height:500px)_and_(min-width:560px)]:px-2 [@media(max-height:500px)_and_(min-width:560px)]:py-1 ${
              s === style ? 'bg-accent/10 text-accent-strong font-semibold ring-accent' : 'text-pn-soft ring-divider hover:ring-accent/50 hover:bg-pn/5'
            }`}
          >
            <PersonaAvatar style={s} n={n} icon={s === 'icons' && style === 'icons' ? icon : undefined} name={name} size={64} decorative className="max-[375px]:size-11 [@media(max-height:500px)_and_(min-width:560px)]:size-8" />
            <span aria-hidden="true" className="min-w-0 max-w-full [overflow-wrap:anywhere]">{t(`personaForm.avatarStyles.${s}`)}</span>
            {s === style && (
              <CheckCircle
                aria-hidden="true" weight="fill" size={18}
                className="absolute end-2 top-2 max-[430px]:size-3.5 max-[430px]:end-1 max-[430px]:top-1 [@media(max-height:500px)_and_(min-width:560px)]:static [@media(max-height:500px)_and_(min-width:560px)]:ms-auto [@media(max-height:500px)_and_(min-width:560px)]:size-4 shrink-0"
              />
            )}
          </button>
        ))}
      </div>}
      {failure && <Callout tone="danger" className="mt-3">{failure}</Callout>}
    </PickerModal>,
    document.body,
  );
}
