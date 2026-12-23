import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn() }));
vi.mock('@/lib/supabase/userSettings', () => ({ readUserSetting: vi.fn(), saveUserSetting: vi.fn() }));

import { getAuthenticatedContext } from '@/lib/supabase/server';
import { readUserSetting, saveUserSetting } from '@/lib/supabase/userSettings';
import { DELETE, GET, PUT } from '@/app/api/tax/personal/route';
import { cleanPersonal, formatSin, namesFrom, sinLooksValid } from '@/lib/tax/t1Personal';

// Made-up details; 046 454 286 is the SIN CRA uses in its examples.
describe('T1 personal details', () => {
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

  it('reads one year, never cached, and forgets a year', async () => {
    const res = await GET(new Request('http://localhost/x?year=2024'));
    expect(await res.json()).toEqual({ details: { firstName: 'Old' } });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    await DELETE(new Request('http://localhost/x?year=2024', { method: 'DELETE' }));
    expect(saveUserSetting).toHaveBeenLastCalledWith(expect.anything(), 'tax_personal', {});
  });

  it('needs a sign-in and a year', async () => {
    expect((await put({ details: {} })).status).toBe(400);
    getAuthenticatedContext.mockResolvedValue({ configured: true, user: null });
    expect((await GET(new Request('http://localhost/x?year=2025'))).status).toBe(401);
  });
});
