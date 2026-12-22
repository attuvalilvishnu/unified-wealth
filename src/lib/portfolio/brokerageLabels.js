/**
 * A member's own names for their brokerages ("Interactive Brokers" → "IBKR"), kept with the
 * login as { realName: displayName }. Only what is shown changes: the app keeps using the real
 * name, which some features depend on (Wealthsimple rates, CSV imports, contributions).
 */
export const MAX_BROKERAGE_LABEL = 40;
const MAX_BROKERAGES = 30;

/** Labels cleaned up: trimmed and short, a blank one or one equal to the real name left out. */
export function normalizeBrokerageLabels(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const labels = {};
  for (const [name, label] of Object.entries(input).slice(0, MAX_BROKERAGES)) {
    const real = String(name || '')
      .trim()
      .slice(0, 120);
    const shown = String(label ?? '')
      .trim()
      .slice(0, MAX_BROKERAGE_LABEL);
    if (real && shown && shown !== real) labels[real] = shown;
  }
  return labels;
}

/** The name to show for a brokerage. */
export function labelBrokerage(labels, name) {
  if (!name) return name;
  return labels?.[name] || name;
}
