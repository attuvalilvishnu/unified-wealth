import { notFound } from 'next/navigation';
import { SwingView } from '@/components/trading/SwingView';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { canViewPaperTrading } from '@/lib/trading/access';

// The title does not name the feature: other users must not learn that it exists.
export const metadata = {
  title: 'UnifiedWealth',
  robots: { index: false },
};

/** Paper trading by swing rules: private to the admin, like the Paper trading page. */
export default async function SwingPage() {
  const ctx = await getAuthenticatedContext();
  if (!canViewPaperTrading(ctx.user)) notFound();
  return <SwingView />;
}
