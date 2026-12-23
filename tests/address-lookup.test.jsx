import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn() }));

import { getAuthenticatedContext } from '@/lib/supabase/server';
import { suggestAddresses, toAddress } from '@/lib/address/geoapify';
import { GET } from '@/app/api/address/route';

// A made-up address, in Geoapify's shape
const RESULT = {
  housenumber: '100',
  street: 'Sample Street',
  city: 'Testville',
  state_code: 'ON',
  postcode: 'k1a0b1',
  formatted: '100 Sample Street, Testville, ON K1A 0B1, Canada',
};

describe('address suggestions', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllGlobals();
  });

  it('turns a result into the form’s fields', () => {
    expect(toAddress(RESULT)).toEqual({
      label: '100 Sample Street, Testville, ON K1A 0B1, Canada',
      street: '100 Sample Street',
      city: 'Testville',
      provinceCode: 'ON',
      postalCode: 'K1A 0B1',
    });
  });

  it('asks Geoapify for Canadian addresses only, with the key kept on the server', async () => {
    process.env.GEOAPIFY_API_KEY = 'test-key';
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ results: [RESULT, RESULT] }) });
    const found = await suggestAddresses('100 Sample', { fetchImpl });
    expect(found).toHaveLength(1);
    const url = new URL(fetchImpl.mock.calls[0][0]);
    expect(url.searchParams.get('filter')).toBe('countrycode:ca');
    expect(url.searchParams.get('text')).toBe('100 Sample');
    expect(await suggestAddresses('10', { fetchImpl })).toEqual([]);
  });

  it('is off without a key, and needs a sign-in', async () => {
    delete process.env.GEOAPIFY_API_KEY;
    getAuthenticatedContext.mockResolvedValue({ user: { id: 'u' } });
    expect(await (await GET(new Request('http://localhost/api/address?q=100+Sample'))).json()).toEqual({ results: [], configured: false });
    getAuthenticatedContext.mockResolvedValue({ user: null });
    expect((await GET(new Request('http://localhost/api/address?q=100+Sample'))).status).toBe(401);
  });

  it('fills the address from a suggestion, and leaves typing by hand alone', async () => {
    const { T1DetailsForm } = await import('@/components/tax/T1DetailsForm');
    const fetchMock = vi.fn(async (url) =>
      String(url).startsWith('/api/address') ? Response.json({ results: [toAddress(RESULT)] }) : Response.json({ details: {} })
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<T1DetailsForm taxYear={2025} onDone={() => {}} onBack={() => {}} onSkip={() => {}} />);
    const form = await screen.findByRole('form', { name: 'Your details for 2025' });
    const street = within(form).getByRole('combobox', { name: 'Mailing address' });
    fireEvent.change(street, { target: { value: '100 Sam' } });
    const option = await screen.findByRole('option', { name: /100 Sample Street/ }, { timeout: 2000 });
    fireEvent.mouseDown(option);
    expect(street).toHaveValue('100 Sample Street');
    expect(within(form).getByLabelText('City')).toHaveValue('Testville');
    expect(within(form).getByLabelText('Postal code')).toHaveValue('K1A 0B1');
    expect(within(form).getByRole('button', { name: 'Province or territory' })).toHaveTextContent('Ontario');
    expect(screen.queryByRole('listbox', { name: 'Matching addresses' })).toBeNull();
    // Typed by hand, not in the list: kept as typed
    fireEvent.change(street, { target: { value: 'RR 2 Site 5 Box 9' } });
    await waitFor(() => expect(fetchMock.mock.calls.filter(([u]) => String(u).startsWith('/api/address'))).toHaveLength(2));
    expect(street).toHaveValue('RR 2 Site 5 Box 9');
  });
});
