import { notFound } from 'next/navigation';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { canViewPaperTrading } from '@/lib/trading/access';
import { SwingView } from './SwingView';

/** Server component: checks the owner before showing anything. */
export async function SwingLoader({ searchParams }) {
  const ctx = await getAuthenticatedContext();
  if (!canViewPaperTrading(ctx.user)) notFound();
  const { tab, v } = (await searchParams) ?? {};
  return <SwingView initialTab={tab} initialVersion={v} />;
}
