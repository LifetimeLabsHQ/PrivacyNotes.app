import { Suspense } from 'react';
import { lazyPart } from '../chunkLoad';
import { useSmartViews } from './smartViewsContext';

const SmartViewsRailList = lazyPart(() => import('./SmartViewsRailList').then(m => m.default));

/** The sidebar's pinned Smart Views; their rows and counts load after boot, and only when one is pinned. */
export function SmartViewsRail() {
  const api = useSmartViews();
  if (!api?.views.some((sv) => sv.pinnedToSidebar)) return null;
  return (
    <Suspense fallback={null}>
      <SmartViewsRailList />
    </Suspense>
  );
}
