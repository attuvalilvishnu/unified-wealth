import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from '@/components/common/Modal';
import { AccountSettingsForm } from '@/components/accounts/AccountSettingsForm';

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), getAuthenticatedContext: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: mocks.getAuthenticatedContext }));

const { PATCH } = await import('@/app/api/accounts/use/route');

describe('Account settings form', () => {
  afterEach(() => vi.unstubAllGlobals());
  const account = { id: 'a', accountType: 'TFSA', nickname: 'TFSA savings' };
  const button = (name) => screen.getByRole('button', { name });
  const open = (props) =>
    render(
      <Modal open onClose={() => {}} title="Account details">
        <AccountSettingsForm account={account} name="TFSA savings" investedAccountIds={new Set()} {...props} />
      </Modal>
    );
  const sent = (save) => save.mock.calls.map(([url, { body }]) => [url, JSON.parse(body)]);

  it('saves the use and the name together', async () => {
    const save = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', save);
    open();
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
    expect(mocks.refresh).toHaveBeenCalled();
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
    PATCH(new Request('http://localhost/api/accounts/use', { method: 'PATCH', body: JSON.stringify(body) }));

  it('saves only for your own accounts, and drops accounts that are gone', async () => {
    const updateUser = vi.fn().mockResolvedValue({ error: null });
    mocks.getAuthenticatedContext.mockResolvedValue({
      configured: true,
      user: { id: 'u', user_metadata: { account_uses: { b: 'trading', gone: 'cash' } } },
      supabase: {
        auth: { updateUser },
        from: () => ({ select: () => ({ eq: async () => ({ data: [{ id: 'a' }, { id: 'b' }] }) }) }),
      },
    });
    expect((await save({ accountId: 'a', use: 'other' })).status).toBe(400);
    expect((await save({ accountId: 'someone-else', use: 'cash' })).status).toBe(404);
    expect(updateUser).not.toHaveBeenCalled();
    expect((await save({ accountId: 'a', use: 'cash' })).status).toBe(200);
    expect(updateUser).toHaveBeenCalledWith({ data: { account_uses: { a: 'cash', b: 'trading' } } });
  });
});
