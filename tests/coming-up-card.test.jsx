import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ComingUpCard } from '@/components/dashboard/ComingUpCard';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';

vi.mock('@/lib/portfolio/comingUp', () => ({
  buildComingUp: () =>
    ['Markets closed', 'Dividend', 'Buy', 'Second buy'].map((title, i) => ({
      day: `2026-12-2${5 + i}`,
      events: [{ kind: 'market', title }],
    })),
}));

const show = () =>
  render(
    <PreferencesProvider>
      <ComingUpCard dividends={[]} transactions={[]} accounts={[]} fxRate={1.4} />
    </PreferencesProvider>
  );
const toggle = () => screen.getByRole('button', { name: 'Coming up' });

beforeEach(() => localStorage.clear());

it('shows two days until all are asked for', () => {
  show();
  const titles = () => ['Markets closed', 'Dividend', 'Buy', 'Second buy'].filter((t) => screen.queryByText(t));
  expect(titles()).toEqual(['Markets closed', 'Dividend']);
  fireEvent.click(screen.getByRole('button', { name: 'Show all (4 days)' }));
  expect(titles()).toHaveLength(4);
  fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
  expect(titles()).toHaveLength(2);
});

it('collapses and expands, and stays that way on the next visit', () => {
  show();
  expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Markets closed')).toBeVisible();
  fireEvent.click(toggle());
  expect(screen.getByText('Markets closed')).not.toBeVisible();
  cleanup();
  show();
  expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('Markets closed')).not.toBeVisible();
  fireEvent.click(toggle());
  expect(screen.getByText('Markets closed')).toBeVisible();
});
