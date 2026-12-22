import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { MessagesClient } from '@/components/messages/MessagesClient';

export const metadata = {
  title: 'Community — UnifiedWealth',
};

export default function MessagesPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Community" />}>
      <MessagesClient />
    </Suspense>
  );
}
