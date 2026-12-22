import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminSchedule } from '@/components/admin/AdminSchedule';
import { PreferencesProvider, usePreferences } from '@/components/layout/PreferencesContext';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const jobs = [
  {
    id: 'low-cash',
    name: 'Low-cash warning',
    when: 'Every 15 min',
    active: true,
    lastRun: '2026-12-22T13:30:00Z',
    lastStatus: 'succeeded',
  },
  {
    id: 'brokerage-sync',
    name: 'Brokerage sync',
    when: 'Every 30 min',
    active: true,
    lastRun: '2026-12-22T13:30:00Z',
    lastStatus: 'failed',
  },
  {
    id: 'price-alerts',
    name: 'Price alerts',
    when: 'Every 15 min',
    active: false,
    lastRun: null,
    lastStatus: null,
  },
];

describe('Schedule on the Admin page', () => {
  it('shows each job with how its last run went', () => {
    render(<AdminSchedule jobs={jobs} defaultLowCashTime={510} />);
    const rows = within(screen.getByRole('list', { name: 'Scheduled jobs' })).getAllByRole(
      'listitem',
    );
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).queryByText('Failed')).toBeNull();
    expect(within(rows[1]).getByText('Failed')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Paused')).toBeInTheDocument();
  });

  it('says so when the jobs cannot be read', () => {
    render(<AdminSchedule jobs={null} defaultLowCashTime={510} />);
    expect(screen.getByText('Could not read the scheduled jobs.')).toBeInTheDocument();
  });

  it('shows the new default in Settings straight away', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ defaultLowCashTime: 525 })));
    function ShownInSettings() {
      return <p>Default in Settings: {usePreferences().defaultLowCashTime}</p>;
    }
    render(
      <PreferencesProvider initialUser={{ id: 'u', defaultLowCashTime: 510 }}>
        <AdminSchedule jobs={jobs} defaultLowCashTime={510} />
        <ShownInSettings />
      </PreferencesProvider>
    );
    expect(screen.getByText('Default in Settings: 510')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Default time of the low-cash warning' }), {
      target: { value: '525' },
    });
    expect(await screen.findByText('Default in Settings: 525')).toBeInTheDocument();
  });

  it('saves the default time, and goes back when it is not saved', async () => {
    const save = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ defaultLowCashTime: 420 }))
      .mockResolvedValueOnce(Response.json({ error: 'Could not save the time.' }, { status: 500 }));
    vi.stubGlobal('fetch', save);
    render(<AdminSchedule jobs={jobs} defaultLowCashTime={510} />);
    const select = screen.getByRole('combobox', { name: 'Default time of the low-cash warning' });
    expect(select).toHaveValue('510');
    fireEvent.change(select, { target: { value: '420' } });
    expect(await screen.findByText(/get it at 7 a\.m\./)).toBeInTheDocument();
    expect(JSON.parse(save.mock.calls[0][1].body)).toEqual({ defaultLowCashTime: 420 });

    fireEvent.change(select, { target: { value: '480' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the time.');
    await waitFor(() => expect(select).toHaveValue('420'));
  });
});
