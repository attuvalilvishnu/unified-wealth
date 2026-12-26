import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn() }));
vi.mock('@/lib/supabase/userSettings', () => ({ readUserSetting: vi.fn(), saveUserSetting: vi.fn() }));

import { getAuthenticatedContext } from '@/lib/supabase/server';
import { readUserSetting, saveUserSetting } from '@/lib/supabase/userSettings';
import { DELETE, GET, PUT } from '@/app/api/tax/personal/route';
import { cleanPersonal, formatSin, namesFrom, sinLooksValid } from '@/lib/tax/t1Personal';

// Made-up details; 046 454 286 is the SIN CRA uses in its examples.
describe('T1 personal details', () => {
  it('asks about the spouse on the T1 whenever married or common-law', async () => {
    const { buildT1 } = await import('@/lib/tax/t1Return');
    const { calculateCanadianTax } = await import('@/lib/tax/canadianTax');
    const values = { employmentIncome: 80000, spouseNetIncome: 42000.5 };
    const result = calculateCanadianTax({ taxYear: 2025, province: 'ON', employmentIncome: 80000 });
    const rows = (personal) =>
      Object.fromEntries(buildT1({ taxYear: 2025, province: 'ON', values, result, personal }).identification.map((r) => [r.label, r.value]));
    const single = rows({ maritalStatus: 'Single' });
    expect(single).not.toHaveProperty('Their social insurance number (SIN)');
    expect(single['Marital status on December 31, 2025']).toBe('6 Single');
    const married = rows({ maritalStatus: 'Married', spouseFirstName: 'Ana', spouseSin: '046454286', birthDate: '1990-04-02' });
    expect(married['Marital status on December 31, 2025']).toBe('1 Married');
    expect(married['Date of birth (Year/Month/Day)']).toBe('1990/04/02');
    expect(married['Your spouse’s or common-law partner’s information: their first name']).toBe('Ana');
    expect(married['Their social insurance number (SIN)']).toBe('046 454 286');
    expect(married['Tick this box if they were self-employed in 2025 (box 1)']).toBe('No');
    expect(married['Net income from line 23600 of their return']).toBe('42000.50');
    expect(married['Amount of universal child care benefit (UCCB) from line 11700 of their return']).toBe('0.00');
    // In CRA's order: the spouse's first name, then SIN, then self-employed, then net income.
    const labels = Object.keys(married);
    expect(labels.indexOf('Their social insurance number (SIN)')).toBe(
      labels.indexOf('Your spouse’s or common-law partner’s information: their first name') + 1
    );
  });


  it('keeps only known, well-formed fields', () => {
    expect(
      cleanPersonal({
        firstName: '  Sam  ',
        postalCode: 'k1a0b1',
        provinceCode: 'on',
        birthDate: '1990-02-03',
        maritalStatus: 'Single',
        sin: '046-454-286',
        evil: '<script>',
      })
    ).toEqual({ firstName: 'Sam', postalCode: 'K1A 0B1', provinceCode: 'ON', birthDate: '1990-02-03', maritalStatus: 'Single', sin: '046454286' });
    expect(cleanPersonal({ birthDate: 'soon', maritalStatus: 'Maybe', sin: '123' })).toEqual({});
  });

  it('checks and formats a SIN', () => {
    expect(sinLooksValid('046 454 286')).toBe(true);
    expect(sinLooksValid('046 454 287')).toBe(false);
    expect(formatSin('046454286')).toBe('046 454 286');
  });

  it('splits a display name for a first fill', () => {
    expect(namesFrom('Sam Lee Park')).toEqual({ firstName: 'Sam Lee', lastName: 'Park' });
    expect(namesFrom('sam@example.com')).toEqual({});
  });
});

describe('the T1 details route', () => {
  beforeEach(() => {
    getAuthenticatedContext.mockResolvedValue({ configured: true, user: { id: 'u' }, supabase: {} });
    saveUserSetting.mockResolvedValue({ error: null });
    readUserSetting.mockResolvedValue({ 2024: { firstName: 'Old' } });
  });
  const put = (body) => PUT(new Request('http://localhost/x', { method: 'PUT', body: JSON.stringify(body) }));

  it('saves a year, leaving the SIN out unless agreed to', async () => {
    await put({ year: 2025, details: { firstName: 'Sam', sin: '046454286' }, saveSin: false });
    expect(saveUserSetting).toHaveBeenLastCalledWith(expect.anything(), 'tax_personal', { 2024: { firstName: 'Old' }, 2025: { firstName: 'Sam' } });
    await put({ year: 2025, details: { firstName: 'Sam', sin: '046454286' }, saveSin: true });
    expect(saveUserSetting).toHaveBeenLastCalledWith(expect.anything(), 'tax_personal', {
      2024: { firstName: 'Old' },
      2025: { firstName: 'Sam', sin: '046454286' },
    });
  });

  it('keeps the spouse’s SIN out unless agreed to, like the member’s', async () => {
    const details = { firstName: 'Sam', spouseFirstName: 'Ana', spouseSin: '046454286', spouseSelfEmployed: true };
    await put({ year: 2025, details, saveSin: false });
    expect(saveUserSetting).toHaveBeenLastCalledWith(expect.anything(), 'tax_personal', {
      2024: { firstName: 'Old' },
      2025: { firstName: 'Sam', spouseFirstName: 'Ana', spouseSelfEmployed: true },
    });
    await put({ year: 2025, details, saveSin: true });
    expect(saveUserSetting.mock.calls.at(-1)[2][2025].spouseSin).toBe('046454286');
  });

  it('reads one year, never cached, and forgets a year', async () => {
    const res = await GET(new Request('http://localhost/x?year=2024'));
    expect(await res.json()).toEqual({ details: { firstName: 'Old' }, previous: null });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    await DELETE(new Request('http://localhost/x?year=2024', { method: 'DELETE' }));
    expect(saveUserSetting).toHaveBeenLastCalledWith(expect.anything(), 'tax_personal', {});
  });

  it('gives a new year the latest earlier year’s details to start from', async () => {
    readUserSetting.mockResolvedValue({ 2023: { firstName: 'Older' }, 2024: { firstName: 'Old', city: 'Ottawa' }, 2027: { firstName: 'Later' } });
    const body = await (await GET(new Request('http://localhost/x?year=2026'))).json();
    expect(body).toEqual({ details: {}, previous: { year: 2024, details: { firstName: 'Old', city: 'Ottawa' } } });
  });

    it('needs a sign-in and a year', async () => {
    expect((await put({ details: {} })).status).toBe(400);
    getAuthenticatedContext.mockResolvedValue({ configured: true, user: null });
    expect((await GET(new Request('http://localhost/x?year=2025'))).status).toBe(401);
  });
});
