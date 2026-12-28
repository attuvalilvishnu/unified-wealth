import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from '@/components/common/Modal';
import { AccountSettingsForm } from '@/components/accounts/AccountSettingsForm';

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), getAuthenticatedContext: vi.fn() }));
// Saving to user_settings is tested on its own (user-settings.test.js): here it goes to the fake login
vi.mock('@/lib/supabase/userSettings', async (importOriginal) => ({
  ...(await importOriginal()),
  saveMovedSettings: async ({ client, user, admin }, values) => {
    const { error } = admin
      ? await client.auth.admin.updateUserById(user.id, { user_metadata: values })
      : await client.auth.updateUser({ data: values });
    return { error: error || null };
  },
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  getAuthenticatedContext: mocks.getAuthenticatedContext,
}));

const { PATCH } = await import('@/app/api/accounts/use/route');

describe('Account settings form', () => {
  afterEach(() => vi.unstubAllGlobals());
  const account = { id: 'a', accountType: 'TFSA', nickname: 'TFSA savings' };
  const button = (name) => screen.getByRole('button', { name });
  const open = (props) =>
    render(
      <Modal open onClose={() => {}} title="Account details">
        <AccountSettingsForm
          account={account}
          name="TFSA savings"
          investedAccountIds={new Set()}
          {...props}
        />
      </Modal>,
    );
  const sent = (save) => save.mock.calls.map(([url, { body }]) => [url, JSON.parse(body)]);

  it('saves the use and the name together', async () => {
    const save = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', save);
    const onSaved = vi.fn();
    open({ onSaved });
    // Renaming also keeps the use, which was only guessed from the old name.
    expect(button('Cash only')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Holiday' } });
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(button('Save'));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(sent(save)).toEqual([
      ['/api/accounts/use', { accountId: 'a', use: 'cash' }],
      ['/api/accounts/nickname', { accountId: 'a', nickname: 'Holiday' }],
    ]);
    // Shown on the page at once, without reloading it
    expect(onSaved).toHaveBeenCalledWith({ nickname: 'Holiday', use: 'cash' });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('sends only what changed, and says when it is not saved', async () => {
    const save = vi.fn(async () => Response.json({}, { status: 500 }));
    vi.stubGlobal('fetch', save);
    open({ account: { ...account, accountUse: 'cash' } });
    expect(button('Save')).toBeDisabled();
    fireEvent.click(button('Trading'));
    fireEvent.click(button('Save'));
    expect(await screen.findByText(/Could not save/)).toBeInTheDocument();
    expect(sent(save)).toEqual([['/api/accounts/use', { accountId: 'a', use: 'trading' }]]);
  });

  it('cannot be cash only while it holds investments', () => {
    open({ investedAccountIds: new Set(['a']) });
    expect(button('Trading')).toHaveAttribute('aria-pressed', 'true');
    expect(button('Cash only')).toBeDisabled();
    expect(button('Save')).toBeDisabled();
  });
});

describe('Saving the account use', () => {
  const save = (body) =>
    PATCH(
      new Request('http://localhost/api/accounts/use', {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    );

  it('saves only for your own accounts, and drops accounts that are gone', async () => {
    const updateUser = vi.fn().mockResolvedValue({ error: null });
    mocks.getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'u', user_metadata: { account_uses: { b: 'trading', gone: 'cash' } } },
      supabase: {
        auth: { updateUser },
        from: () => ({
          select: () => ({ eq: async () => ({ data: [{ id: 'a' }, { id: 'b' }] }) }),
        }),
      },
    });
    expect((await save({ accountId: 'a', use: 'other' })).status).toBe(400);
    expect((await save({ accountId: 'someone-else', use: 'cash' })).status).toBe(404);
    expect(updateUser).not.toHaveBeenCalled();
    expect((await save({ accountId: 'a', use: 'cash' })).status).toBe(200);
    expect(updateUser).toHaveBeenCalledWith({
      data: { account_uses: { a: 'cash', b: 'trading' } },
    });
  });
});

describe('renaming an account of holdings added by hand', () => {
  it('keeps its account name, and saves the name shown with the login', async () => {
    const { PATCH: rename } = await import('@/app/api/accounts/nickname/route');
    const updateUser = vi.fn(async () => ({ error: null }));
    const from = vi.fn();
    mocks.getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'u1', user_metadata: { account_nicknames: { 'manual:B:Other': 'Kept' } } },
      supabase: { from, auth: { updateUser } },
    });
    const res = await rename(
      new Request('http://x/api/accounts/nickname', {
        method: 'PATCH',
        body: JSON.stringify({ accountId: 'manual:Example Life:Group RRSP', nickname: 'My RRSP' }),
      }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).account.id).toBe('manual:Example Life:Group RRSP');
    expect(from).not.toHaveBeenCalled();
    expect(updateUser).toHaveBeenCalledWith({
      data: {
        account_nicknames: {
          'manual:B:Other': 'Kept',
          'manual:Example Life:Group RRSP': 'My RRSP',
        },
      },
    });
  });
});
