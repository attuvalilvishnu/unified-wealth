import { describe, expect, it } from 'vitest';
import { annualCcb, annualCdb, ccbTable, childBenefitPayments } from '@/lib/tax/childBenefit';

const t2025 = ccbTable(2025).table;

describe('the CRA’s own worked examples, July 2026 to June 2027', () => {
  it.each([
    ['Martha, one under 6, $45,000', 45000, 1, 0, 7683.59],
    ['Martha, one under 6, $100,000', 100000, 1, 0, 4485.11],
    ['Fatima, two under 6, $60,000', 60000, 2, 0, 13376],
    ['Fatima, two under 6, $125,000', 125000, 2, 0, 7889.28],
    ['Julie, three over 6, $50,000', 50000, 0, 3, 18414.03],
    ['Julie, three over 6, $150,000', 150000, 0, 3, 6800.76],
    ['Kira, four over 6, $45,000', 45000, 0, 4, 25976.51],
    ['Kira, four over 6, $200,000', 200000, 0, 4, 6142.47],
  ])('%s', (_, afni, under6, older, expected) => {
    expect(annualCcb({ afni, under6, older, table: t2025 })).toBeCloseTo(expected, 1);
  });

  it('the full amount below the first threshold', () => {
    expect(annualCcb({ afni: 30000, under6: 1, older: 1, table: t2025 })).toBe(8157 + 6883);
  });
});

describe('the 12 payments', () => {
  it('2025 income pays July 2026 to June 2027, a twelfth each month', () => {
    const r = childBenefitPayments({ baseYear: 2025, afni: 45000, children: [{ birth: '2022-05' }] });
    expect(r).toMatchObject({ from: 'Jul 2026', to: 'Jun 2027', estimate: false });
    expect(r.months[0].ccb).toBeCloseTo(7683.59 / 12, 2);
    expect(r.total).toBeCloseTo(7683.59, 0);
  });

  it('the under-6 rate holds through the month the child turns 6', () => {
    const r = childBenefitPayments({ baseYear: 2025, afni: 30000, children: [{ birth: '2021-03' }] });
    const march = r.months.find((m) => m.month === '2027-03');
    const april = r.months.find((m) => m.month === '2027-04');
    expect(march.ccb).toBe(679.75);
    expect(april.ccb).toBe(573.58);
  });

  it('starts the month after birth and ends the month the child turns 18', () => {
    const r = childBenefitPayments({
      baseYear: 2025,
      afni: 30000,
      children: [{ birth: '2027-02' }, { birth: '2008-12' }],
    });
    const by = Object.fromEntries(r.months.map((m) => [m.month, m.children]));
    expect(by['2026-12']).toBe(1);
    expect(by['2027-01']).toBe(0);
    expect(by['2027-02']).toBe(0);
    expect(by['2027-03']).toBe(1);
  });

  it('halves a child in shared custody, and adds the disability benefit', () => {
    const shared = childBenefitPayments({ baseYear: 2025, afni: 30000, children: [{ birth: '2015-01', shared: true }] });
    expect(shared.months[0].ccb).toBeCloseTo(6883 / 24, 2);
    const dtc = childBenefitPayments({ baseYear: 2025, afni: 30000, children: [{ birth: '2015-01', disability: true }] });
    expect(dtc.months[0].cdb).toBe(290);
    // Over the upper threshold: 3.2% of the excess for one child
    expect(annualCdb({ afni: 92847, count: 1, table: t2025 })).toBeCloseTo(3480 - 320, 2);
  });

  it('2024 income uses the July 2025 table; a year not yet published borrows the latest and says so', () => {
    expect(childBenefitPayments({ baseYear: 2024, afni: 30000, children: [{ birth: '2015-01' }] }).months[0].ccb).toBeCloseTo(
      6748 / 12,
      2
    );
    expect(childBenefitPayments({ baseYear: 2026, afni: 30000, children: [] }).estimate).toBe(true);
  });
});

describe('the Family tab', () => {
  it('works the benefit out from both returns and shows it under the refund', async () => {
    const { render, screen, fireEvent, within } = await import('@testing-library/react');
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    const { createElement } = await import('react');
    window.localStorage.clear();
    const year = String(new Date().getFullYear() - 1);
    // Two children aged 6 to 17 all year, a family net income of 30,000 + 15,000 = 45,000
    render(
      createElement(TaxCalculatorClient, {
        accounts: [],
        transactions: [],
        contributionEntries: [],
        fxRate: { rate: 1.4 },
        initialSavedDrafts: {
          [year]: { province: 'ON', otherIncome: '30000', rrspContribution: '0', fhsaContribution: '0', updatedAt: 1 },
          [String(Number(year) + 1)]: { province: 'ON', updatedAt: 1 },
        },
      })
    );
    fireEvent.click(screen.getAllByRole('button', { name: /Tax year/ })[0]);
    fireEvent.click(screen.getByRole('option', { name: year }));
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Family' }));
    const panel = within(screen.getByRole('tabpanel', { name: 'Family' }));
    fireEvent.click(panel.getByRole('switch', { name: /spouse or common-law partner/ }));
    fireEvent.change(within(panel.getByText("Spouse's net income").closest('label')).getByRole('textbox'), {
      target: { value: '15000' },
    });
    fireEvent.click(panel.getByRole('button', { name: 'My spouse' }));
    for (const birth of ['2012-04', '2014-09']) {
      fireEvent.click(panel.getByRole('button', { name: /Add a child/ }));
      const inputs = panel.getAllByLabelText(/month born/);
      fireEvent.change(inputs[inputs.length - 1], { target: { value: birth } });
    }
    const card = within(panel.getByRole('region', { name: 'Estimated Canada Child Benefit' }));
    // Base year 2025: 2 × 6,883 − (45,000 − 38,237) × 13.5% = 12,852.99 a year
    if (year === '2025') expect(card.getAllByText(/1,071\.08/).length).toBeGreaterThan(1);
    expect(card.getByText(/family net income of \$45,000/)).toBeInTheDocument();
    // Total income is unknown with the spouse's income typed in; net is both line 23600s
    const familyRow = within(panel.getByRole('table', { name: 'Family income' })).getByRole('row', { name: /^Family/ });
    expect(familyRow).toHaveTextContent('Family–$45,000.00');
    expect(card.getByText(/Paid to your spouse/)).toBeInTheDocument();
    expect(screen.getByText(/Canada Child Benefit from Jul/)).toHaveTextContent(/paid to your spouse/);
  });
});

describe('copying the family from an earlier year', () => {
  it('offers the nearest earlier year with children, and copies them', async () => {
    const { render, screen, fireEvent, within } = await import('@testing-library/react');
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    const { createElement } = await import('react');
    window.localStorage.clear();
    const y = new Date().getFullYear();
    render(
      createElement(TaxCalculatorClient, {
        accounts: [],
        transactions: [],
        contributionEntries: [],
        fxRate: { rate: 1.4 },
        initialSavedDrafts: {
          [y - 2]: { province: 'ON', family: { partner: true, recipient: 'spouse', children: [{ id: 'k', name: 'Keyan', birth: '2015-01' }] }, updatedAt: 1 },
          [y]: { province: 'ON', updatedAt: 1 },
        },
      })
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Family' }));
    const panel = within(screen.getByRole('tabpanel', { name: 'Family' }));
    fireEvent.click(panel.getByRole('button', { name: new RegExp(`Copy family from ${y - 2}`) }));
    expect(panel.getByRole('textbox', { name: 'Child 1: name' })).toHaveValue('Keyan');
    expect(panel.getByRole('switch', { name: /spouse or common-law partner/ })).toBeChecked();
    expect(panel.queryByRole('button', { name: /Copy family from/ })).toBeNull();
  });
});

describe('undoing changes in the Family tab', () => {
  it('puts the family back as the account has it', async () => {
    const { render, screen, fireEvent, within } = await import('@testing-library/react');
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    const { createElement } = await import('react');
    window.localStorage.clear();
    const y = String(new Date().getFullYear());
    render(
      createElement(TaxCalculatorClient, {
        accounts: [],
        transactions: [],
        contributionEntries: [],
        fxRate: { rate: 1.4 },
        initialSavedDrafts: {
          [y]: { province: 'ON', spouseNetIncome: '40000', family: { partner: true, children: [{ id: 'k', name: 'Keyan', birth: '2015-01' }] }, updatedAt: 1 },
        },
      })
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Family' }));
    const panel = within(screen.getByRole('tabpanel', { name: 'Family' }));
    expect(panel.queryByRole('button', { name: 'Undo changes' })).toBeNull();
    fireEvent.click(panel.getByRole('button', { name: 'Remove Keyan' }));
    fireEvent.change(within(panel.getByText("Spouse's net income").closest('label')).getByRole('textbox'), { target: { value: '1' } });
    fireEvent.click(panel.getByRole('button', { name: 'Undo changes' }));
    expect(panel.getByRole('textbox', { name: 'Child 1: name' })).toHaveValue('Keyan');
    expect(within(panel.getByText("Spouse's net income").closest('label')).getByRole('textbox')).toHaveValue('40,000');
    expect(panel.queryByRole('button', { name: 'Undo changes' })).toBeNull();
  });
});
