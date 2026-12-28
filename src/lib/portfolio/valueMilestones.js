/** Total values worth marking, in CAD: on My plan, in the bell and as a push. */
export const VALUE_MILESTONES = [
  100_000, 250_000, 500_000, 1_000_000, 2_000_000, 3_000_000, 5_000_000, 10_000_000,
];

/** '$100K', '$2M'. */
export function milestoneName(value) {
  return value >= 1_000_000 ? `$${value / 1_000_000}M` : `$${value / 1000}K`;
}

/**
 * The milestones the recorded values crossed, each with the first day they were at it or over:
 * [{ value, date }], oldest first. One already passed on the first recorded day is left out: it
 * was reached before the records began, on a day not known.
 * `points` are [{ date: 'YYYY-MM-DD', value }] in CAD, in any order.
 */
export function milestonesCrossed(points = []) {
  const sorted = points
    .filter((p) => p?.date && Number.isFinite(Number(p.value)))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (sorted.length < 2) return [];
  const first = Number(sorted[0].value);
  const out = [];
  for (const value of VALUE_MILESTONES) {
    if (first >= value) continue;
    const hit = sorted.find((p) => Number(p.value) >= value);
    if (!hit) break;
    out.push({ value, date: String(hit.date).slice(0, 10) });
  }
  return out;
}

/** The milestones newly passed by a value: over `before` (the highest so far), up to `now`. */
export function milestonesNewlyPassed(before, now) {
  return VALUE_MILESTONES.filter((value) => before < value && now >= value);
}

/** The bell and push wording for a milestone. */
export function milestoneMessage(value) {
  return {
    title: `Your portfolio reached ${milestoneName(value)}`,
    body: `Your total value passed ${milestoneName(value)}. A milestone worth marking.`,
  };
}
