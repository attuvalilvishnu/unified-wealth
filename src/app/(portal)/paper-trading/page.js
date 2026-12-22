import { Suspense } from 'react';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { PaperTradingLoader } from '@/components/trading/PaperTradingLoader';

// The title does not name the feature: other users must not learn that it exists.
export const metadata = {
  title: 'UnifiedWealth',
  robots: { index: false },
};

export default function PaperTradingPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Paper trading" />}>
      <PaperTradingLoader />
    </Suspense>
  );
}
