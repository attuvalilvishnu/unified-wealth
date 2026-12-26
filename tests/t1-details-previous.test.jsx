import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { T1DetailsForm } from '@/components/tax/T1DetailsForm';

// Made-up details
const EARLIER = { year: 2025, details: { firstName: 'Sam', lastName: 'Sample', city: 'Testville', birthDate: '1985-04-09', maritalStatus: 'Single' } };
const answer = (body) => vi.fn().mockResolvedValue({ ok: true, json: async () => body });
const open = () => render(<T1DetailsForm taxYear={2026} onDone={() => {}} onBack={() => {}} onSkip={() => {}} />);

describe('a new year’s details', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('starts from the latest earlier year, to check and save for this one', async () => {
    vi.stubGlobal('fetch', answer({ details: {}, previous: EARLIER }));
    open();
    await waitFor(() => expect(screen.getByLabelText('Last name')).toHaveValue('Sample'));
    expect(screen.getByLabelText('City')).toHaveValue('Testville');
    expect(screen.getByRole('status')).toHaveTextContent('Filled in from your 2025 details');
    // Not saved for 2026 yet: the button saves
    expect(screen.getAllByRole('button', { name: 'Save and continue' }).length).toBeGreaterThan(0);
  });

  it('offers the earlier year when this one has its own details', async () => {
    vi.stubGlobal('fetch', answer({ details: { firstName: 'Sam', city: 'Elsewhere' }, previous: EARLIER }));
    open();
    await waitFor(() => expect(screen.getByLabelText('City')).toHaveValue('Elsewhere'));
    fireEvent.click(screen.getByRole('button', { name: 'Fill from 2025' }));
    expect(screen.getByLabelText('City')).toHaveValue('Testville');
    expect(screen.getByLabelText('Last name')).toHaveValue('Sample');
  });

  it('starts empty with no earlier year', async () => {
    vi.stubGlobal('fetch', answer({ details: {}, previous: null }));
    open();
    await waitFor(() => expect(screen.getByLabelText('City')).toHaveValue(''));
    expect(screen.queryByText(/Filled in from/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Fill from/ })).toBeNull();
  });
});
