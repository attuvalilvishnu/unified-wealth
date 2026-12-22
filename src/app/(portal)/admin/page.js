import { Suspense } from 'react';
import { AdminLoader } from '@/components/admin/AdminLoader';
import { PageSkeleton } from '@/components/common/PageSkeleton';

// The title does not name the page: other users must not learn that it exists.
export const metadata = {
  title: 'UnifiedWealth',
  robots: { index: false },
};

export default function AdminPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Admin" />}>
      <AdminLoader />
    </Suspense>
  );
}
