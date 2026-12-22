import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { MissedBuysPrompt } from '@/components/recurring/MissedBuysPrompt';
import { PauseRecurringButton } from '@/components/recurring/PauseRecurringButton';
import {
  detectRecurringPurchases,
  missedRecurringBuys,
  readRecurringStatus,
  recurringBuysBetween,
} from '@/lib/portfolio/recurringPurchases';

// A weekly buy of XEQT on Mondays, the last on Dec 14; the next was due Monday Dec 21.
const buy = (date, ticker = 'XEQT') => ({
  accountId: 'a', accountName: 'TFSA', brokerageName: 'Wealthsimple', ticker,
  transactionType: 'BUY', totalAmount: -100, currency: 'CAD', transactionDate: date,
});
const WEEKLY = ['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'].map((d) => buy(d));
const at = (day) => new Date(`${day}T15:00:00Z`);
const KEY = 'a::XEQT';
const itemAt = (day, statuses = {}, transactions = WEEKLY) =>
  detectRecurringPurchases(transactions, { now: at(day), statuses }).allItems[0];

it('asks about a turn only two market days after it passed', () => {
  // Due Monday; a buy can still show up Tuesday and Wednesday.
  expect(itemAt('2026-12-23').missedOn).toBeNull();
  expect(itemAt('2026-12-24')).toMatchObject({ isActive: true, missedOn: '2026-12-21' });
  expect(missedRecurringBuys(WEEKLY, { now: at('2026-12-24') })).toHaveLength(1);
  // A month on, it is not asked about any more; it shows as paused.
  expect(itemAt('2027-01-25')).toMatchObject({ isActive: false, missedOn: null });
});

it('keeps what the member said until a buy after it', () => {
  const paused = { [KEY]: { status: 'paused', on: '2026-12-15' } };
  expect(itemAt('2026-12-16', paused)).toMatchObject({ isActive: false, pausedByYou: true, missedOn: null });
  // Not in the buys to come, so no low-cash warning either.
  expect(recurringBuysBetween({ transactions: WEEKLY, statuses: paused, from: '2026-12-16', days: 7 })).toEqual([]);
  expect(recurringBuysBetween({ transactions: WEEKLY, from: '2026-12-16', days: 7 })).toHaveLength(1);
  // Bought again after the pause: running again by itself.
  const again = [...WEEKLY, buy('2026-12-28')];
  expect(itemAt('2026-12-29', paused, again)).toMatchObject({ isActive: true, pausedByYou: false });

  // Still running: not asked again for that turn, but for the next one missed.
  const running = { [KEY]: { status: 'running', on: '2026-12-21' } };
  expect(itemAt('2026-12-24', running)).toMatchObject({ isActive: true, confirmedRunning: true, missedOn: null });
  expect(itemAt('2026-12-31', running).missedOn).toBe('2026-12-28');
  // Weeks later it still counts as running, as the member said so.
  expect(itemAt('2027-01-04', running).isActive).toBe(true);
});

it('shows a pause once, on the latest amount of the buy', () => {
  // $10 until Dec 7, then $5.
  const changed = [
    ...['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07'].map((d) => buy(d)),
    ...['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map((d) => ({ ...buy(d), totalAmount: -5 })),
  ];
  const paused = { [KEY]: { status: 'paused', on: '2026-12-12' } };
  const items = detectRecurringPurchases(changed, { now: at('2026-12-14'), statuses: paused }).allItems;
  expect(items).toHaveLength(2);
  expect(items.filter((item) => item.pausedByYou).map((item) => item.typicalAmount)).toEqual([5]);
  expect(items.every((item) => !item.isActive)).toBe(true);
});

it('keeps only answers it can read', () => {
  expect(
    readRecurringStatus({
      [KEY]: { status: 'paused', on: '2026-12-15' },
      'b::VFV': { status: 'gone', on: '2026-12-15' },
      nokey: { status: 'paused', on: '2026-12-15' },
      'c::XIC': { status: 'running', on: 'soon' },
    })
  ).toEqual({ [KEY]: { status: 'paused', on: '2026-12-15' } });
  expect(readRecurringStatus(['x'])).toEqual({});
});

let save;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(at('2026-12-24'));
  save = vi.fn((body) => Response.json(body));
  vi.stubGlobal('fetch', async (url, options) =>
    url === '/api/profile' && options?.method === 'PATCH' ? save(JSON.parse(options.body)) : Response.json({})
  );
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const withUser = (children, recurringStatus = {}) =>
  render(<PreferencesProvider initialUser={{ id: 'u', recurringStatus }}>{children}</PreferencesProvider>);

it('asks on the Dashboard, and an answer is saved', async () => {
  withUser(<MissedBuysPrompt transactions={WEEKLY} accounts={[{ id: 'a', accountType: 'TFSA', accountName: 'TFSA' }]} />);
  const prompt = within(screen.getByRole('region', { name: 'Recurring buys that did not happen' }));
  expect(prompt.getByText(/was expected on Mon, Dec 21\. Did you pause it\?/)).toBeInTheDocument();
  fireEvent.click(prompt.getByRole('button', { name: 'Mark as paused' }));
  await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  expect(save).toHaveBeenCalledWith({ recurringStatus: { [KEY]: { status: 'paused', on: '2026-12-24' } } });
});

it('can say a buy still runs, or ask later', async () => {
  const { unmount } = withUser(<MissedBuysPrompt transactions={WEEKLY} />);
  fireEvent.click(screen.getByRole('button', { name: 'Still running' }));
  await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  expect(save).toHaveBeenCalledWith({ recurringStatus: { [KEY]: { status: 'running', on: '2026-12-21' } } });
  unmount();

  withUser(<MissedBuysPrompt transactions={WEEKLY} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ask me later' }));
  expect(screen.queryByRole('region')).toBeNull();
  expect(sessionStorage.getItem('uw_missed_buys_later')).toBe('1');
});

it('marks a buy paused and runs it again with one button', async () => {
  const item = itemAt('2026-12-16');
  const { rerender } = withUser(<PauseRecurringButton item={item} />);
  fireEvent.click(screen.getByRole('button', { name: 'Mark as paused: XEQT' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0][0].recurringStatus[KEY].status).toBe('paused');
  rerender(
    <PreferencesProvider initialUser={{ id: 'u' }}>
      <PauseRecurringButton item={{ ...item, pausedByYou: true }} />
    </PreferencesProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Resume: XEQT' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][0]).toEqual({ recurringStatus: {} });
});

it('with several missed, saves the ticked ones as running and the rest as paused, together', async () => {
  const two = [...WEEKLY, ...['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'].map((d) => buy(d, 'VFV'))];
  withUser(<MissedBuysPrompt transactions={two} />);
  const prompt = within(screen.getByRole('region', { name: 'Recurring buys that did not happen' }));
  expect(prompt.getByText('2 recurring buys did not happen')).toBeInTheDocument();
  expect(prompt.getByText('0 running · 2 paused')).toBeInTheDocument();
  fireEvent.click(prompt.getByRole('checkbox', { name: /VFV/ }));
  expect(prompt.getByText('1 running · 1 paused')).toBeInTheDocument();
  fireEvent.click(prompt.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith({
    recurringStatus: {
      [KEY]: { status: 'paused', on: '2026-12-24' },
      'a::VFV': { status: 'running', on: '2026-12-21' },
    },
  });
});

it('does not ask about a buy that went quiet for longer: it shows as paused', () => {
  // Weekly, last bought Dec 14: asked on Dec 24, but by Dec 28 (14 days) it is paused without asking
  expect(itemAt('2026-12-24')).toMatchObject({ isActive: true, missedOn: '2026-12-21' });
  expect(itemAt('2026-12-28')).toMatchObject({ isActive: false, missedOn: null });
  // Daily, last bought Friday Dec 11: asked on Wednesday Dec 16, quiet past 6 days on Dec 18
  const daily = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map((d) => buy(d, 'VFV'));
  expect(missedRecurringBuys(daily, { now: at('2026-12-17') })).toHaveLength(1);
  expect(missedRecurringBuys(daily, { now: at('2026-12-18') })).toHaveLength(0);
});
