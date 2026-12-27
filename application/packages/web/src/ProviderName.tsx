import { SIGN_IN_NAMES, type SignInProvider } from './loginExtras';
import { PathGlyph } from './looks/PathGlyph';
import logos from './looks/logos/providers.gen.json';

const LETTERS = { yahoo: 'Y!', yandex: 'Я' };

export function ProviderLogo({ provider }: { provider: SignInProvider }) {
  return provider === 'yahoo' || provider === 'yandex' ? (
    <span aria-hidden="true" className="shrink-0 w-[var(--icon-size)] text-center font-bold">{LETTERS[provider]}</span>
  ) : (
    <PathGlyph paths={logos[provider]} className="shrink-0" />
  );
}

export function ProviderName({ provider }: { provider: SignInProvider }) {
  return (
    <span className="inline-flex items-center gap-1.5 min-w-0">
      <ProviderLogo provider={provider} />
      <span className="truncate">{SIGN_IN_NAMES[provider]}</span>
    </span>
  );
}
