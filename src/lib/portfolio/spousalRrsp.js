import { isSpousalRrsp } from './contributions';

/**
 * A spousal RRSP counts against the room of the spouse who pays into it, not of the annuitant in
 * whose name it is. From the Tax page's saved drafts (the account's copy and this browser's, the
 * newer of each year): the RRSP accounts and entries marked as spousal there, and what this member
 * said they paid into their spouse's spousal RRSP for the year.
 */
export function spousalRrspFromDrafts({ serverDrafts, localDrafts, year }) {
  const drafts = { ...(serverDrafts && typeof serverDrafts === 'object' ? serverDrafts : {}) };
  for (const [yr, draft] of Object.entries(localDrafts && typeof localDrafts === 'object' ? localDrafts : {})) {
    if (!draft || typeof draft !== 'object') continue;
    if (!drafts[yr] || Number(draft.updatedAt || 0) >= Number(drafts[yr].updatedAt || 0)) drafts[yr] = draft;
  }
  // An account marked in any year is spousal, unless the year shown unmarked it ("!id")
  const marks = new Set();
  for (const draft of Object.values(drafts)) {
    for (const id of Array.isArray(draft?.spousalAccounts) ? draft.spousalAccounts : []) {
      if (!String(id).startsWith('!')) marks.add(String(id));
    }
  }
  const shown = drafts[String(year)];
  for (const id of Array.isArray(shown?.spousalAccounts) ? shown.spousalAccounts : []) {
    if (String(id).startsWith('!')) marks.delete(String(id).slice(1));
  }
  // What the Tax page saves: the amount, when this member is the one paying in
  const paid = Number(shown?.spousalPaid);
  return { marked: [...marks], paidForSpouse: Number.isFinite(paid) && paid > 0 ? paid : 0 };
}

/** An RRSP account or entry that is a spousal one: by its name, or marked on the Tax page. */
export function isSpousalRrspItem(item, marked = []) {
  return isSpousalRrsp(item) || marked.includes(String(item?.id ?? item?.accountId ?? ''));
}
