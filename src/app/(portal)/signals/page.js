import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SwingLoader } from '@/components/trading/SwingLoader';

// The title does not name the feature: other users must not learn that it exists.
export const metadata = {
  title: 'UnifiedWealth',
  robots: { index: false },
};

/** Paper trading by swing and intraday rules: private to the admin, like the Paper trading page. */
export default function SignalsPage({ searchParams }) {
  return (
    <Suspense fallback={<PageSkeleton title="Trading signals" />}>
      <SwingLoader searchParams={searchParams} />
    </Suspense>
  );
}
