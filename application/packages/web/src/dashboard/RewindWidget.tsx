import { useTranslation } from 'react-i18next';
import { ArrowRight } from '../icons';
import { RewindBook } from '../stats/RewindBook';
import { useDashboardEnv } from './env';

function RewindCover() {
  return (
    <span
      aria-hidden="true"
      className="flex h-full w-full items-center justify-center overflow-hidden rounded-lg border border-divider bg-track group-hover:border-accent/40"
    >
      <RewindBook />
    </span>
  );
}

export function RewindWidget() {
  const { t } = useTranslation('shell');
  const { openRewind } = useDashboardEnv();
  return (
    <button
      type="button"
      onClick={openRewind}
      className="group flex h-full w-full items-center gap-3 rounded-lg px-1 py-0.5 text-start text-small font-medium text-pn hover:bg-pn/5 focus-visible:-outline-offset-2"
    >
      <span className="aspect-[7/4] w-[45%] max-w-[7.25rem] shrink-0">
        <RewindCover />
      </span>
      <span className="min-w-0 flex-1 line-clamp-3 text-balance group-hover:text-accent">
        {t('dashboard.w.rewind.help')}
      </span>
      <ArrowRight
        aria-hidden="true"
        className="shrink-0 text-pn-muted group-hover:text-accent rtl:-scale-x-100"
      />
    </button>
  );
}
