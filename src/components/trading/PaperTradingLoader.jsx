import { notFound } from 'next/navigation';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { canViewPaperTrading } from '@/lib/trading/access';
import { loadAccountHistory } from '@/lib/trading/accountHistory';
import { PaperTradingView } from './PaperTradingView';

/** Server component: checks the owner before reading anything. Never connects to the broker. */
export async function PaperTradingLoader() {
  const ctx = await getAuthenticatedContext();
  if (!canViewPaperTrading(ctx.user)) notFound();

  let accounts = null;
  try {
    accounts = await loadAccountHistory(ctx.supabase, ctx.user.id);
  } catch (error) {
    console.error('[paper-trading]', error.message);
  }
  return <PaperTradingView accounts={accounts} />;
}
