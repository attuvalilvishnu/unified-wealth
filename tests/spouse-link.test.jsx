import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { acceptLink, askToLink, describeLink, endLink, linkOf, spouseData } from '@/lib/tax/spouseLink';
import { taxResultFromDraft } from '@/lib/tax/draftInputs';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

// Just enough of the Supabase query builder for the link functions, over in-memory tables
function fakeAdmin(tables, metadata = {}) {
  return {
    auth: { admin: { getUserById: async (id) => ({ data: { user: { id, user_metadata: metadata[id] || {} } } }) } },
    from(name) {
      const rows = (tables[name] ||= []);
      let filters = [];
      let action = 'select';
      let patch = null;
      const matching = () => rows.filter((row) => filters.every((f) => f(row)));
      const q = {
        select: () => q,
        limit: () => q,
        eq: (col, val) => {
          filters.push((row) => row[col] === val);
          return q;
        },
        or: (expr) => {
          const parts = expr.split(',').map((p) => p.split('.eq.'));
          filters.push((row) => parts.some(([col, val]) => row[col] === val));
          return q;
        },
        insert: (row) => {
          action = 'insert';
          patch = { id: `link-${rows.length + 1}`, created_at: 'now', accepted_at: null, ...row };
          return q;
        },
        update: (values) => {
          action = 'update';
          patch = values;
          return q;
        },
        delete: () => {
          action = 'delete';
          return q;
        },
        run() {
          if (action === 'insert') {
            rows.push(patch);
            return { data: patch, error: null };
          }
          if (action === 'update') {
            const hit = matching();
            hit.forEach((row) => Object.assign(row, patch));
            return { data: hit[0] || null, error: null };
          }
          if (action === 'delete') {
            const hit = new Set(matching());
            tables[name] = rows.filter((row) => !hit.has(row));
            return { error: null };
          }
          return { data: matching()[0] || null, error: null };
        },
        maybeSingle: async () => q.run(),
        single: async () => q.run(),
        then: (resolve) => resolve(q.run()),
      };
      return q;
    },
  };
}

describe('linking two accounts as spouses', () => {
  it('asks, and shares nothing until the other accepts', async () => {
    const db = {
      profiles: [{ id: A, display_name: 'Vishnu' }, { id: B, display_name: 'Arunima' }],
      user_settings: [{ user_id: B, key: 'tax_drafts', value: { 2025: { employmentIncome: '40000' } } }],
    };
    const admin = fakeAdmin(db);
    const { link } = await askToLink(admin, A, B);
    expect(describeLink(link, A)).toMatchObject({ status: 'pending', role: 'asked', spouseId: B });
    expect(describeLink(link, B)).toMatchObject({ role: 'invited', spouseId: A });
    expect(await spouseData(admin, link, A)).toEqual({ name: 'Arunima', drafts: null });

    // Only the one asked can accept
    expect((await acceptLink(admin, A)).error).toBeTruthy();
    const accepted = await acceptLink(admin, B);
    expect(accepted.link.status).toBe('accepted');
    expect((await spouseData(admin, accepted.link, A)).drafts[2025].employmentIncome).toBe('40000');
  });

  it('asking someone who already asked you accepts it', async () => {
    const admin = fakeAdmin({});
    await askToLink(admin, A, B);
    const result = await askToLink(admin, B, A);
    expect(result.accepted).toBe(true);
    expect((await linkOf(admin, A)).status).toBe('accepted');
  });

  it('one link at a time, never with yourself', async () => {
    const admin = fakeAdmin({});
    expect((await askToLink(admin, A, A)).error).toBeTruthy();
    expect((await askToLink(admin, A, 'not-an-id')).error).toBeTruthy();
    await askToLink(admin, A, B);
    expect((await askToLink(admin, A, C)).error).toMatch(/already/);
    expect((await askToLink(admin, C, B)).error).toMatch(/already/);
  });

  it('either can end it', async () => {
    const admin = fakeAdmin({});
    await askToLink(admin, A, B);
    await acceptLink(admin, B);
    expect((await endLink(admin, B)).ended).toBe(true);
    expect(await linkOf(admin, A)).toBeNull();
    expect((await endLink(admin, A)).ended).toBe(false);
  });
});

describe('the spouse’s return, from what they saved', () => {
  it('works their net income out the way the tax page does', () => {
    const r = taxResultFromDraft({ province: 'ON', employmentIncome: '40000', rrspContribution: '5000', otherIncome: '1000' }, 2025);
    expect(r.netIncome).toBe(36000);
    expect(taxResultFromDraft(null, 2025)).toBeNull();
  });
});

describe('on the pages', () => {
  afterEach(() => vi.unstubAllGlobals());

  const respond = (body) => ({ ok: true, json: async () => body });

  it('Community: asks from the chat header, after saying what is shared', async () => {
    const fetchMock = vi.fn(async (url, init) =>
      init?.method === 'POST'
        ? respond({ available: true, link: { status: 'pending', role: 'asked', spouseId: B }, spouse: { name: 'Arunima', drafts: null } })
        : respond({ available: true, link: null, spouse: null })
    );
    vi.stubGlobal('fetch', fetchMock);
    const { SpouseLinkAction } = await import('@/components/messages/SpouseLinkAction');
    render(<SpouseLinkAction peer={{ id: B, displayName: 'Arunima' }} />);
    fireEvent.click(await screen.findByRole('button', { name: /Link as spouse/ }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/Nothing is shared until they accept/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Send the ask' }));
    expect(await screen.findByRole('button', { name: 'Ask sent' })).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls.find(([, i]) => i?.method === 'POST')[1].body)).toEqual({ spouseId: B });
  });

  it('Community: offers nothing for someone else while linked', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond({ available: true, link: { status: 'accepted', role: 'asked', spouseId: B }, spouse: { name: 'Arunima' } })));
    const { SpouseLinkAction } = await import('@/components/messages/SpouseLinkAction');
    const { container } = render(<SpouseLinkAction peer={{ id: C, displayName: 'Someone' }} />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('Tax page: a linked spouse’s saved income is used for the child benefit', async () => {
    const year = String(new Date().getFullYear() - 1);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) =>
        url === '/api/tax/spouse'
          ? respond({
              available: true,
              link: { status: 'accepted', role: 'invited', spouseId: B },
              spouse: { name: 'Arunima', drafts: { [year]: { province: 'ON', otherIncome: '15000' } } },
            })
          : respond({})
      )
    );
    window.localStorage.clear();
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={{ rate: 1.4 }}
        initialSavedDrafts={{
          [year]: {
            province: 'ON',
            otherIncome: '30000',
            rrspContribution: '0',
            fhsaContribution: '0',
            family: { children: [{ id: 'k', birth: '2015-01' }] },
            updatedAt: 1,
          },
        }}
      />
    );
    fireEvent.click(screen.getAllByRole('button', { name: /Tax year/ })[0]);
    fireEvent.click(screen.getByRole('option', { name: year }));
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Family' }));
    const panel = within(screen.getByRole('tabpanel', { name: 'Family' }));
    expect(await panel.findByText(/Filing together with Arunima/)).toBeInTheDocument();
    expect(panel.getByText(/From Arunima's Tax page/)).toBeInTheDocument();
    expect(panel.getByText(/family net income of \$45,000/)).toBeInTheDocument();
    // Linked: her total income is known too
    const familyRow = within(panel.getByRole('table', { name: 'Family income' })).getByRole('row', { name: /^Family/ });
    expect(familyRow).toHaveTextContent(/^Family\$45,000\.00\$45,000\.00[+-]\$/);
    // Her refund, also on the main page
    expect(screen.getByText(/Arunima's estimated (refund|amount owing)/)).toHaveTextContent(/[+-]\$[\d,]+\.\d\d, from their Tax page/);
  });
});

describe('the linked spouse’s page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the children the other saved, the nearest year back, with who gets it turned round', async () => {
    const { familyFromSpouse } = await import('@/lib/tax/childBenefit');
    const drafts = {
      2024: { family: { children: [{ id: 'a', birth: '2015-01' }], recipient: 'me' } },
      2025: { family: { children: [{ id: 'a', birth: '2015-01' }, { id: 'b', birth: '2019-06' }], recipient: 'spouse' } },
    };
    expect(familyFromSpouse(drafts, 2026)).toMatchObject({ fromYear: 2025, recipient: 'me', partner: true });
    expect(familyFromSpouse(drafts, 2024)).toMatchObject({ fromYear: 2024, recipient: 'spouse' });
    expect(familyFromSpouse({ 2025: {} }, 2025)).toBeNull();
  });

  it('shows the benefit on her page, paid to her, from his children and both incomes', async () => {
    const year = String(new Date().getFullYear() - 1);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) =>
        url === '/api/tax/spouse'
          ? {
              ok: true,
              json: async () => ({
                available: true,
                link: { status: 'accepted', role: 'asked', spouseId: B },
                spouse: {
                  name: 'Vishnu',
                  drafts: {
                    [year]: {
                      province: 'ON',
                      otherIncome: '30000',
                      family: { partner: true, recipient: 'spouse', children: [{ id: 'k', name: 'Keyan', birth: '2015-01' }] },
                    },
                  },
                },
              }),
            }
          : { ok: true, json: async () => ({}) }
      )
    );
    window.localStorage.clear();
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={{ rate: 1.4 }}
        initialSavedDrafts={{
          [year]: { province: 'ON', otherIncome: '15000', rrspContribution: '0', fhsaContribution: '0', updatedAt: 1 },
        }}
      />
    );
    fireEvent.click(screen.getAllByRole('button', { name: /Tax year/ })[0]);
    fireEvent.click(screen.getByRole('option', { name: year }));
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Family' }));
    const panel = within(screen.getByRole('tabpanel', { name: 'Family' }));
    expect(await panel.findByText(/From Vishnu's Tax page \(\d{4}\)/)).toBeInTheDocument();
    expect(panel.getByText('Keyan')).toBeInTheDocument();
    expect(panel.getByText(/family net income of \$45,000/)).toBeInTheDocument();
    expect(panel.getByText(/Paid to you\./)).toBeInTheDocument();
    expect(screen.getByText(/Canada Child Benefit from Jul/)).not.toHaveTextContent(/paid to your spouse/);
  });
});

describe('a spousal RRSP', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is told apart by type or name', async () => {
    const { isSpousalRrsp } = await import('@/lib/portfolio/contributions');
    expect(isSpousalRrsp({ accountType: 'SRRSP' })).toBe(true);
    expect(isSpousalRrsp({ accountType: 'RRSP', accountName: 'Spousal RRSP' })).toBe(true);
    expect(isSpousalRrsp({ accountType: 'RRSP', accountName: 'RRSP' })).toBe(false);
  });

  const year = String(new Date().getFullYear());
  const accounts = [{ id: 'sp', accountType: 'RRSP', accountName: 'Spousal RRSP', brokerageName: 'Wealthsimple' }];
  const transactions = [
    { id: 't', accountId: 'sp', transactionType: 'CONTRIBUTION', totalAmount: 8010, currency: 'CAD', transactionDate: `${year}-06-02` },
  ];

  it('asks who pays in, then counts it only on that return', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
    window.localStorage.clear();
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    render(<TaxCalculatorClient accounts={accounts} transactions={transactions} contributionEntries={[]} fxRate={{ rate: 1.4 }} />);
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    const field = screen.getByText('RRSP contributions').closest('label');
    expect(within(field).getByRole('textbox')).toHaveValue('0');
    const who = within(within(field).getByRole('group', { name: 'Who pays into the spousal RRSP' }));
    expect(within(field).getByText(/A spousal RRSP received \$8,010/)).toBeInTheDocument();
    // Her side: her spouse pays in
    fireEvent.click(who.getByRole('button', { name: 'My spouse' }));
    expect(within(field).getByText(/Not counted here: your spouse deducts it/)).toBeInTheDocument();
    // His side: he pays in, and adds it
    fireEvent.click(who.getByRole('button', { name: 'Me' }));
    fireEvent.click(within(field).getByRole('button', { name: 'Add it' }));
    expect(within(field).getByRole('textbox')).toHaveValue('8,010');
    expect(within(field).getByText(/It counts here, as your deduction/)).toBeInTheDocument();
  });

  it('does not add it again to an RRSP figure from CRA, which already counts it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
    window.localStorage.clear();
    const cra = [{ id: 'n', accountType: 'RRSP', taxYear: Number(year), amount: 16000, mode: 'override', source: 'cra_pdf' }];
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    render(<TaxCalculatorClient accounts={accounts} transactions={transactions} contributionEntries={cra} fxRate={{ rate: 1.4 }} />);
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    const field = screen.getByText('RRSP contributions').closest('label');
    expect(within(field).getByRole('textbox')).toHaveValue('16,000');
    fireEvent.click(within(within(field).getByRole('group', { name: 'Who pays into the spousal RRSP' })).getByRole('button', { name: 'Me' }));
    expect(within(field).getByText(/your \$16,000 from your CRA notice already counts it/)).toBeInTheDocument();
    expect(within(field).queryByRole('button', { name: 'Add it' })).toBeNull();
    expect(within(field).getByRole('textbox')).toHaveValue('16,000');
  });

  it('is found and taken out of her RRSP once he says he paid it in', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) =>
        url === '/api/tax/spouse'
          ? {
              ok: true,
              json: async () => ({
                available: true,
                link: { status: 'accepted', role: 'asked', spouseId: B },
                spouse: { name: 'Vishnu', drafts: { [year]: { province: 'ON', spousalPays: 'me', spousalPaid: '8010' } } },
              }),
            }
          : { ok: true, json: async () => ({}) }
      )
    );
    window.localStorage.clear();
    const plain = [{ ...accounts[0], accountName: 'RRSP' }];
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    render(<TaxCalculatorClient accounts={plain} transactions={transactions} contributionEntries={[]} fxRate={{ rate: 1.4 }} />);
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    const field = () => screen.getByText('RRSP contributions').closest('label');
    await waitFor(() => expect(within(field()).getByRole('textbox')).toHaveValue('0'));
    expect(within(field()).getByText(/Not counted here: your spouse deducts it/)).toBeInTheDocument();
    const box = screen.getByRole('checkbox', { name: /Wealthsimple RRSP · \$8,010/ });
    expect(box).toBeChecked();
    expect(screen.getByText(/your spouse said they paid this in/)).toBeInTheDocument();
    // Unticked by her: it counts as hers again, and stays so.
    fireEvent.click(box);
    expect(screen.getByRole('checkbox', { name: /Wealthsimple RRSP · \$8,010/ })).not.toBeChecked();
  });

  it('can be marked when its name does not say so, then asks who pays in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
    window.localStorage.clear();
    const plain = [{ ...accounts[0], accountName: 'RRSP' }];
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    render(<TaxCalculatorClient accounts={plain} transactions={transactions} contributionEntries={[]} fxRate={{ rate: 1.4 }} />);
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    const field = () => screen.getByText('RRSP contributions').closest('label');
    // Counted as her own until marked, and nothing asked.
    expect(within(field()).getByRole('textbox')).toHaveValue('8,010');
    expect(within(field()).queryByRole('group', { name: 'Who pays into the spousal RRSP' })).toBeNull();
    fireEvent.click(screen.getByText('Is any of this a spousal RRSP?'));
    fireEvent.click(screen.getByRole('checkbox', { name: /Wealthsimple RRSP · \$8,010/ }));
    const who = within(within(field()).getByRole('group', { name: 'Who pays into the spousal RRSP' }));
    fireEvent.click(who.getByRole('button', { name: 'My spouse' }));
    fireEvent.click(within(field()).getByRole('button', { name: 'Take it out' }));
    expect(within(field()).getByRole('textbox')).toHaveValue('0');
  });

  it('his return offers what her spousal RRSP received, once she saved', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) =>
        url === '/api/tax/spouse'
          ? {
              ok: true,
              json: async () => ({
                available: true,
                link: { status: 'accepted', role: 'asked', spouseId: B },
                spouse: { name: 'Arunima', drafts: { [year]: { province: 'ON', spousalRrsp: '8010' } } },
              }),
            }
          : { ok: true, json: async () => ({}) }
      )
    );
    window.localStorage.clear();
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    render(<TaxCalculatorClient accounts={[]} transactions={[]} contributionEntries={[]} fxRate={{ rate: 1.4 }} />);
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    const field = screen.getByText('RRSP contributions').closest('label');
    fireEvent.click(await within(field).findByRole('button', { name: 'Add it to mine' }));
    expect(within(field).getByRole('textbox')).toHaveValue('8,010');
    expect(within(field).getByText(/Added\./)).toBeInTheDocument();
  });
});


describe('a spouse who keeps their figures private', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends only their net income, the children and the spousal RRSP', async () => {
    const db = {
      profiles: [{ id: B, display_name: 'Arunima' }],
      user_settings: [
        { user_id: B, key: 'tax_drafts', value: { 2025: { province: 'ON', employmentIncome: '40000', taxDeducted: '6000', family: { partner: true } } } },
      ],
    };
    const admin = fakeAdmin(db, { [B]: { share_finances_with_spouse: false } });
    await askToLink(admin, A, B);
    const { link } = await acceptLink(admin, B);
    const data = await spouseData(admin, link, A);
    expect(data.hidden).toBe(true);
    expect(Object.keys(data.drafts[2025]).sort()).toEqual(['family', 'netIncome', 'spousalPaid', 'spousalPays', 'spousalRrsp']);
    expect(data.drafts[2025].netIncome).toBeGreaterThan(30000);
    expect(JSON.stringify(data)).not.toContain('taxDeducted');
    // Shown by default
    expect((await spouseData(fakeAdmin(db), link, A)).hidden).toBe(false);
  });

  it('sends the tuition they can transfer, when they have tuition', async () => {
    const db = {
      profiles: [{ id: B, display_name: 'Arunima' }],
      user_settings: [
        { user_id: B, key: 'tax_drafts', value: { 2025: { province: 'ON', employmentIncome: '9000', credits: { tuition: '8000' } } } },
      ],
    };
    const admin = fakeAdmin(db, { [B]: { share_finances_with_spouse: false } });
    await askToLink(admin, A, B);
    const { link } = await acceptLink(admin, B);
    const data = await spouseData(admin, link, A);
    // Little income: she uses no tuition, so $5,000 can come over
    expect(data.drafts[2025].tuitionTransferable).toBe(5000);
    expect(JSON.stringify(data)).not.toContain('"tuition"');
  });

  it('their page hides the figures but still counts the income for the child benefit', async () => {
    const year = String(new Date().getFullYear() - 1);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) =>
        url === '/api/tax/spouse'
          ? {
              ok: true,
              json: async () => ({
                available: true,
                link: { status: 'accepted', role: 'invited', spouseId: B },
                spouse: { name: 'Arunima', hidden: true, drafts: { [year]: { netIncome: 15000 } } },
              }),
            }
          : { ok: true, json: async () => ({}) }
      )
    );
    window.localStorage.clear();
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={{ rate: 1.4 }}
        initialSavedDrafts={{
          [year]: {
            province: 'ON',
            otherIncome: '30000',
            rrspContribution: '0',
            fhsaContribution: '0',
            family: { children: [{ id: 'k', birth: '2015-01' }] },
            updatedAt: 1,
          },
        }}
      />
    );
    fireEvent.click(screen.getAllByRole('button', { name: /Tax year/ })[0]);
    fireEvent.click(screen.getByRole('option', { name: year }));
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Family' }));
    const panel = within(screen.getByRole('tabpanel', { name: 'Family' }));
    expect(await panel.findByText(/keeps their figures private/)).toBeInTheDocument();
    const table = within(panel.getByRole('table', { name: 'Family income' }));
    expect(table.getByRole('row', { name: /^Arunima/ })).toHaveTextContent('ArunimaHiddenHiddenHidden');
    expect(table.getByRole('row', { name: /^Family/ })).toHaveTextContent(/^Family–Hidden–$/);
    expect(panel.queryByText(/family net income of \$/)).toBeNull();
    expect(screen.queryByText(/Arunima's estimated/)).toBeNull();
    // 2025 table, 45,000 family: 6,883 − 6,763 × 7% = 6,409.59 a year → 534.13 a month
    if (year === '2025') expect(panel.getAllByText(/534\.13/).length).toBeGreaterThan(0);
  });
});
