import { Suspense, useState } from 'react';
import { lazyModal } from '../chunkLoad';
import type { TagCounts } from '../sidebarScope';
import { useShareCatalog } from './useShareCatalog';
import { useShareInboxHandlers, type ShareAsk } from './useShareInboxHandlers';

const ShareApprovalModalLazy = lazyModal(() => import('../ShareApprovalModal').then((m) => m.ShareApprovalModal));

type Props = Parameters<typeof useShareCatalog>[0] & Omit<Parameters<typeof useShareInboxHandlers>[0], 'setShareAsk'> & {
  tagCounts: TagCounts;
  openFoldersUpsell: () => void;
};

// Scope each approval to the phone's mounted account. Its durable
// receipt, when approved, survives an interrupted handoff.
export default function PhoneShares(props: Props) {
  const [shareAsk, setShareAsk] = useState<ShareAsk | null>(null);
  const { shareTaskListOptions, shareFolderOptions } = useShareCatalog(props);
  useShareInboxHandlers({ ...props, setShareAsk });
  const { tagCounts, foldersUnlocked, openFoldersUpsell } = props;
  return shareAsk && (
    <Suspense fallback={null}>
      <ShareApprovalModalLazy
        items={shareAsk.items}
        taskLists={shareTaskListOptions}
        folders={shareFolderOptions}
        allTags={tagCounts.tags}
        foldersUnlocked={foldersUnlocked}
        onOpenFoldersUpgrade={() => {
          shareAsk.resolve('later');
          setShareAsk(null);
          openFoldersUpsell();
        }}
        onChoice={(choice) => {
          shareAsk.resolve(choice);
          setShareAsk(null);
        }}
      />
    </Suspense>
  );
}
