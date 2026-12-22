'use server';

import { revalidatePath } from 'next/cache';
import { getAuthenticatedContext } from '@/lib/supabase/server';

/**
 * Drops every page the browser loaded ahead, so after a sync or a save no other page shows
 * the numbers from before it. Only for a signed-in member.
 */
export async function clearLoadedPages() {
  const { user } = await getAuthenticatedContext();
  if (!user) return;
  revalidatePath('/', 'layout');
}
