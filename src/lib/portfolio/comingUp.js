import { dayAfter, marketNoteOn } from '../market/marketHours';
import { marketDayOf } from './dayChange';
import { convertCurrency } from './calculator';
import { recurringBuysBetween } from './recurringPurchases';
import { getAccountDisplayName } from '@/utils/format';

export const COMING_UP_DAYS = 7;

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const listed = (symbols) =>
  symbols.length > 3 ? `${symbols.slice(0, 3).join(', ')} +${symbols.length - 3}` : symbols.join(', ');

/**
 * Dividends, recurring buys and market holidays of the next days, today included:
 * [{ day, events: [{ kind, title, detail, amount, short, href }] }]. Quiet days are left out.
 */
export function buildComingUp({
  dividends,
  transactions = [],
  accounts = [],
  fxRate = null,
  displayCurrency = 'CAD',
  statuses = {},
  now = Date.now(),
}) {
  const today = marketDayOf(now);
  const days = Array.from({ length: COMING_UP_DAYS }, (_, i) => dayAfter(today, i));
  const events = new Map(days.map((day) => [day, []]));

  for (const day of days) {
    const note = marketNoteOn(day);
    if (note) events.get(day).push({ kind: 'market', ...note });
  }

  const expected = [
    ...(dividends?.upcomingThisMonth?.items || []),
    ...(dividends?.upcomingNextMonth?.items || []),
  ].filter((item) => item.status !== 'Received');
  for (const day of days) {
    const due = expected.filter((item) => item.estimatedDate === day);
    if (due.length === 0) continue;
    events.get(day).push({
      kind: 'dividend',
      title: due.length === 1 ? `${due[0].symbol} dividend` : plural(due.length, 'dividend'),
      detail: due.length === 1 ? 'expected' : listed(due.map((item) => item.symbol)),
      amount: due.reduce((sum, item) => sum + item.estimatedAmount, 0),
      href: '/dividends',
    });
  }

  // Bought already today: the next one is then a full cycle later, so nothing is counted twice.
  const buys = recurringBuysBetween({
    transactions,
    accounts,
    fxRate,
    statuses,
    from: today,
    days: COMING_UP_DAYS,
  });
  for (const { day, items, short } of buys) {
    const symbols = Array.from(new Set(items.map((item) => item.symbol)));
    const amounts = items.map((item) =>
      convertCurrency(item.typicalAmount, item.currency, displayCurrency, fxRate?.rate || null)
    );
    events.get(day).push({
      kind: 'buy',
      title: symbols.length === 1 ? `${symbols[0]} recurring buy` : plural(items.length, 'recurring buy'),
      detail:
        symbols.length === 1
          ? getAccountDisplayName(
              accounts.find((account) => account.id === items[0].accountId) || items[0].accountName
            )
          : listed(symbols),
      amount: amounts.includes(null) ? null : amounts.reduce((sum, amount) => sum + amount, 0),
      short: short.map(({ accountId, amount, currency }) => ({
        account: getAccountDisplayName(accounts.find((account) => account.id === accountId)),
        amount,
        currency,
      })),
      href: '/transactions?tab=recurring',
    });
  }

  return days.map((day) => ({ day, events: events.get(day) })).filter((row) => row.events.length > 0);
}
