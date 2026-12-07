import { HoverLabel } from '../HoverLabel';
import { FIELD_BUTTON } from '../formFields';
import { ProGlyph } from '../proMark';
import { ACTIONS } from './actions';

/**
 * @catalog VaultFieldAction
 * use: copy, reveal, generate and download beside Login, Card and SSH fields, and roll (a die) beside a persona's fields. Preserves FIELD_BUTTON spacing and tooltip placement. Copy feedback uses the success token; the owning form supplies the successful-copy state and existing clipboard callback. Reveal exposes its pressed state. Icons come from ACTIONS. `pro` adds the corner rocket and the gold "· Pro" tooltip, as IconButton's; `rocket={false}` keeps the tooltip's mark and drops the corner rocket, for a form whose many small rolls would each carry one (the big rolls keep theirs).
 * never: replacing generic CopyButton (which owns clipboard state), changing a form's shared copy timer, or moving secret values into this presentation component. Pass labels and callbacks, never the secret itself.
 */
export function VaultFieldAction({ kind, active = false, title, keys, pro = false, rocket = true, onClick }: {
  kind: 'copy' | 'reveal' | 'download' | 'generate' | 'roll';
  active?: boolean;
  title: string;
  /** Optional shortcut shown in the hover tooltip's native key style (`HoverLabel.keys`). */
  keys?: string;
  /** Pro-gated for this user: corner rocket on the glyph and gold "· Pro" on the tooltip. */
  pro?: boolean;
  /** With `pro`: the corner rocket too (the default), or only the tooltip's mark. */
  rocket?: boolean;
  onClick: () => void;
}) {
  const Glyph = kind === 'copy'
    ? (active ? ACTIONS.done.icon : ACTIONS.copy.icon)
    : kind === 'reveal'
      ? (active ? ACTIONS.hide.icon : ACTIONS.view.icon)
      : kind === 'generate'
        ? ACTIONS.generate.icon
        : kind === 'roll'
          ? ACTIONS.roll.icon
          : ACTIONS.download.icon;
  return <HoverLabel label={title} keys={keys} pro={pro} position={kind === 'reveal' || kind === 'generate' || kind === 'roll' ? 'above' : 'start'}>
    <button type="button" onClick={onClick} aria-label={title}
      aria-pressed={kind === 'reveal' ? active : undefined} className={FIELD_BUTTON}>
      <ProGlyph pro={pro && rocket}><Glyph aria-hidden="true" className={kind === 'copy' && active ? 'text-success' : undefined} /></ProGlyph>
    </button>
  </HoverLabel>;
}
