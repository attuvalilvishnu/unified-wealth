/**
 * Filing together: two members linked as spouses or common-law partners (migration 0021).
 *
 * One asks, from the other's card in Community; nothing is shared until the other accepts.
 * Once linked, each tax page reads the other's saved tax numbers, so each return can use the
 * other's net income (spouse amount, child benefit). Either can end it at any time.
 *
 * Every function takes the service-role client, so it must only run on the server, and it checks
 * that the signed-in member is one of the two people in the link before it reads or changes it.
 */

import { taxResultFromDraft } from '@/lib/tax/draftInputs';
import { loadMovedSettings } from '@/lib/supabase/userSettings';
import { readCredits } from '@/lib/tax/credits';
import { tuitionTransferable } from '@/lib/tax/proofs';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isUserId = (value) => UUID.test(String(value || ''));

/** The link the member is in, either side, or null. */
export async function linkOf(admin, userId) {
  const { data, error } = await admin
    .from('tax_spouse_links')
    .select('id, inviter_id, invitee_id, status, created_at, accepted_at')
    .or(`inviter_id.eq.${userId},invitee_id.eq.${userId}`)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

/** The link as the member sees it: who the other person is and which side they are on. */
export function describeLink(link, userId) {
  if (!link) return null;
  const asked = link.inviter_id === userId;
  return {
    id: link.id,
    status: link.status,
    role: asked ? 'asked' : 'invited',
    spouseId: asked ? link.invitee_id : link.inviter_id,
    acceptedAt: link.accepted_at || null,
  };
}

/**
 * Asks `spouseId` to link. Refused when it is the member themself, or when either already has a
 * link (or a pending one) with anyone. When they had already asked the member, this accepts it.
 */
export async function askToLink(admin, userId, spouseId) {
  if (!isUserId(spouseId) || spouseId === userId) return { error: 'Choose someone else.' };
  const [mine, theirs] = await Promise.all([linkOf(admin, userId), linkOf(admin, spouseId)]);
  if (mine && mine.status === 'pending' && mine.inviter_id === spouseId) {
    return acceptLink(admin, userId);
  }
  if (mine) return { error: 'You are already linked, or asked someone. End that first.' };
  if (theirs) return { error: 'They are already linked with someone, or have an ask waiting.' };
  const { data, error } = await admin
    .from('tax_spouse_links')
    .insert({ inviter_id: userId, invitee_id: spouseId, status: 'pending' })
    .select('id, inviter_id, invitee_id, status, created_at, accepted_at')
    .single();
  if (error) return { error: 'Could not send the ask. Try again.' };
  return { link: data, created: true };
}

/** Accepts the ask waiting for the member. */
export async function acceptLink(admin, userId) {
  const link = await linkOf(admin, userId);
  if (!link || link.status !== 'pending' || link.invitee_id !== userId) return { error: 'There is no ask waiting for you.' };
  const { data, error } = await admin
    .from('tax_spouse_links')
    .update({ status: 'accepted', accepted_at: new Date().toISOString() })
    .eq('id', link.id)
    .eq('invitee_id', userId)
    .select('id, inviter_id, invitee_id, status, created_at, accepted_at')
    .single();
  if (error) return { error: 'Could not accept. Try again.' };
  return { link: data, accepted: true };
}

/** Ends the member's link: declining or withdrawing an ask, or unlinking. */
export async function endLink(admin, userId) {
  const link = await linkOf(admin, userId);
  if (!link) return { ended: false };
  const { error } = await admin
    .from('tax_spouse_links')
    .delete()
    .eq('id', link.id)
    .or(`inviter_id.eq.${userId},invitee_id.eq.${userId}`);
  if (error) return { error: 'Could not end it. Try again.' };
  return { ended: true, link };
}

/** The spouse's name and saved tax numbers, read only for an accepted link. */
export async function spouseData(admin, link, userId) {
  const seen = describeLink(link, userId);
  if (!seen) return null;
  const { data: profile } = await admin.from('profiles').select('display_name').eq('id', seen.spouseId).maybeSingle();
  const name = profile?.display_name || 'Your spouse';
  if (seen.status !== 'accepted') return { name, drafts: null };
  const [{ data }, shares] = await Promise.all([
    admin.from('user_settings').select('value').eq('user_id', seen.spouseId).eq('key', 'tax_drafts').maybeSingle(),
    sharesFinances(admin, seen.spouseId),
  ]);
  const drafts = data?.value && typeof data.value === 'object' ? data.value : {};
  return shares ? { name, drafts, hidden: false } : { name, drafts: onlyWhatIsNeeded(drafts), hidden: true };
}

/** Whether the member shows their own figures to their spouse (Settings): on unless turned off. */
async function sharesFinances(admin, userId) {
  try {
    const { data } = await admin.auth.admin.getUserById(userId);
    if (!data?.user) return false;
    const user = await loadMovedSettings(admin, data.user);
    return user.user_metadata?.share_finances_with_spouse !== false;
  } catch {
    return false;
  }
}

/**
 * A spouse who hides their figures: per year, only what the other return needs and never shows
 * as such: their net income (spouse amount, child benefit), the children, and the spousal RRSP.
 */
export function onlyWhatIsNeeded(drafts) {
  return Object.fromEntries(
    Object.entries(drafts || {}).map(([year, draft]) => {
      const result = taxResultFromDraft(draft, year);
      const transferable = spouseTuitionTransferable(draft, result);
      return [
        year,
        {
          netIncome: result ? result.netIncome : 0,
          family: draft?.family,
          spousalRrsp: draft?.spousalRrsp,
          spousalPays: draft?.spousalPays,
          spousalPaid: draft?.spousalPaid,
          // The tuition they can transfer to this member (line 32600), only when they have any
          ...(transferable === undefined ? {} : { tuitionTransferable: transferable }),
        },
      ];
    })
  );
}

/**
 * The tuition a spouse's saved year leaves to transfer (see proofs.tuitionTransferable), or
 * undefined when they entered no tuition for it.
 */
export function spouseTuitionTransferable(draft, result) {
  const credits = readCredits(draft?.credits);
  if (!(Number(credits.tuition) > 0)) return undefined;
  return tuitionTransferable(credits, result?.parts?.tuitionUsed);
}
