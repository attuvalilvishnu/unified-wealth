import { describe, expect, it } from 'vitest';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';

// Made-up numbers; the expected amounts are worked out by hand from the CRA's 2024–2026 tables.
const tax = (input) => calculateCanadianTax({ taxYear: 2025, ...input });

describe('dividends', () => {
  it('grosses up eligible dividends and takes the federal and Ontario dividend tax credits', () => {
    const r = tax({ province: 'ON', employmentIncome: 80000, eligibleDividends: 10000 });
    expect(r.taxableEligibleDividends).toBe(13800);
    expect(r.grossIncome).toBe(93800);
    expect(r.parts.federalDividendCredit).toBeCloseTo(13800 * 0.150198, 2);
    // 15,786.50 tax on income − 2,552 credits − 2,072.73 dividend credit
    expect(r.parts.basicFederalTax).toBeCloseTo(11161.77, 1);
    // Ontario: the surtax comes before the dividend tax credit (ON428 lines 62 to 71)
    expect(r.parts.provincialSurtax).toBeCloseTo(12.13, 1);
    expect(r.parts.provincialDividendCredit).toBeCloseTo(1380, 2);
    expect(r.provincialTax).toBeCloseTo(4402.78 + 750, 1);
  });

  it('grosses up other dividends by 15%', () => {
    const r = tax({ province: 'AB', otherDividends: 1000 });
    expect(r.taxableOtherDividends).toBe(1150);
  });
});

describe('capital gains and losses (Schedule 3)', () => {
  it('taxes half of the gains less the losses, then uses losses of earlier years', () => {
    const r = tax({ province: 'AB', employmentIncome: 60000, capitalGains: 20000, capitalLosses: 5000, netCapitalLossesCarryforward: 3000 });
    expect(r.taxableCapitalGains).toBe(7500);
    expect(r.netIncome).toBe(67500);
    expect(r.netCapitalLossesUsed).toBe(3000);
    expect(r.taxableIncome).toBe(64500);
    expect(r.netCapitalLossesLeft).toBe(0);
  });

  it('carries a loss of the year forward, and uses no earlier losses without gains', () => {
    const r = tax({ province: 'AB', employmentIncome: 60000, capitalGains: 5000, capitalLosses: 25000, netCapitalLossesCarryforward: 1000 });
    expect(r.taxableCapitalGains).toBe(0);
    expect(r.newNetCapitalLoss).toBe(10000);
    expect(r.netCapitalLossesUsed).toBe(0);
    expect(r.netCapitalLossesLeft).toBe(11000);
    expect(r.netIncome).toBe(60000);
  });

  it('warns about the minimum tax on a large gain, not on a modest one', () => {
    expect(tax({ province: 'ON', capitalGains: 1000000 }).minimumTax.possible).toBe(true);
    expect(tax({ province: 'ON', employmentIncome: 90000, capitalGains: 100000 }).minimumTax.possible).toBe(false);
  });
});

describe('foreign tax and carrying charges', () => {
  it('credits foreign tax up to the Canadian tax on that income, and at most 15% of it', () => {
    const base = { province: 'ON', employmentIncome: 80000, interestIncome: 1000, foreignIncome: 1000 };
    const r = tax({ ...base, foreignTaxPaid: 150 });
    // Federal: the lesser of the tax paid and basic federal tax × 1,000 / 81,000 (Form T2209)
    const federalLimit = (r.parts.basicFederalTax * 1000) / 81000;
    expect(r.parts.federalForeignTaxCredit).toBeCloseTo(Math.min(150, federalLimit), 2);
    // What the federal credit can't use goes to the provincial one (Form T2036)
    expect(r.parts.provincialForeignTaxCredit).toBeCloseTo(150 - r.parts.federalForeignTaxCredit, 2);
    // Tax over 15% of the income is not credited
    const over = tax({ ...base, foreignTaxPaid: 300 });
    expect(over.parts.federalForeignTaxCredit + over.parts.provincialForeignTaxCredit).toBeCloseTo(150, 2);
  });

  it('deducts carrying charges from net income', () => {
    const r = tax({ province: 'ON', employmentIncome: 50000, interestIncome: 2000, carryingCharges: 500 });
    expect(r.grossIncome).toBe(52000);
    expect(r.netIncome).toBe(51500);
  });
});

describe('donations', () => {
  it('credits Ontario donations over $200 at 11.16%', () => {
    const base = { province: 'ON', employmentIncome: 60000 };
    const diff = tax({ ...base, donations: 1200 }).provincialCredits - tax(base).provincialCredits;
    expect(diff).toBeCloseTo(200 * 0.0505 + 1000 * 0.1116, 1);
  });

  it('credits federal donations at 33% where income is in the top bracket', () => {
    const base = { province: 'ON', employmentIncome: 300000 };
    const diff = tax({ ...base, donations: 10200 }).federalCredits - tax(base).federalCredits;
    expect(diff).toBeCloseTo(200 * 0.145 + 10000 * 0.33, 1);
  });
});

describe('provinces by year', () => {
  it('uses each year’s basic personal amount', () => {
    expect(tax({ province: 'SK', employmentIncome: 40000 }).provincialCredits).toBeCloseTo(19491 * 0.105, 1);
    expect(tax({ province: 'SK', employmentIncome: 40000, taxYear: 2026 }).provincialCredits).toBeCloseTo(20381 * 0.105, 1);
    expect(tax({ province: 'PE', employmentIncome: 40000, taxYear: 2024 }).provincialCredits).toBeCloseTo(13500 * 0.0965, 1);
  });

  it('works out the income-tested amounts: Manitoba from 2025, Nova Scotia in 2024, Yukon', () => {
    expect(tax({ province: 'MB', employmentIncome: 300000 }).provincialCredits).toBeCloseTo(7890 * 0.108, 1);
    expect(tax({ province: 'NS', employmentIncome: 50000, taxYear: 2024 }).provincialCredits).toBeCloseTo(9981 * 0.0879, 1);
    // Yukon: the federal amount, and the Canada employment amount too
    expect(tax({ province: 'YT', employmentIncome: 40000 }).provincialCredits).toBeCloseTo((16129 + 1471) * 0.064, 1);
  });

  it('takes the BC and Ontario tax reductions at low incomes', () => {
    const bc = tax({ province: 'BC', employmentIncome: 30000 });
    expect(bc.parts.provincialReduction).toBeCloseTo(562 - (30000 - 25020) * 0.0356, 1);
    expect(bc.provincialTax).toBeCloseTo(478.93, 1);
    const on = tax({ province: 'ON', employmentIncome: 20000 });
    expect(on.parts.provincialReduction).toBeCloseTo(588 - 366.28, 1);
    // The LIFT credit (5.05% of $20,000, up to $875) takes the rest
    expect(on.parts.provincialLift).toBeCloseTo(144.55, 1);
    expect(on.provincialTax).toBe(0);
  });

  it('marks Quebec’s provincial part as an estimate', () => {
    expect(tax({ province: 'QC', employmentIncome: 50000 }).provincialEstimate).toBe(true);
    expect(tax({ province: 'ON', employmentIncome: 50000 }).provincialEstimate).toBe(false);
  });
});

describe('investments on the tax page', () => {
  it('adds the investment fields to the calculation and keeps old saved years unchanged', async () => {
    const { render, screen, fireEvent, within } = await import('@testing-library/react');
    const { vi } = await import('vitest');
    const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');
    const { SAMPLE_FX_RATE } = await import('@/lib/sample/portfolioSample');
    window.localStorage.clear();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
    const year = new Date().getFullYear();
    render(
      <TaxCalculatorClient
        accounts={[]}
        transactions={[]}
        contributionEntries={[]}
        fxRate={SAMPLE_FX_RATE}
        initialSavedDrafts={{ [String(year)]: { province: 'ON', employmentIncome: '70000', taxDeducted: '14000', rrspContribution: '0', fhsaContribution: '0', updatedAt: 1 } }}
      />
    );
    // A year saved before investments were asked for has nothing new to save
    expect(screen.getByRole('button', { name: 'Saved in your account' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Investments' }));
    const section = within(screen.getByRole('tabpanel', { name: 'Investments' }));
    const gains = within(section.getByRole('group', { name: 'Capital gains' })).getAllByRole('textbox')[0];
    fireEvent.change(gains, { target: { value: '10000' } });
    expect(section.getByText(/Half of the net gain is taxed: \$5,000\.00 on line 12700/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save to your account' })).toBeEnabled();
    vi.unstubAllGlobals();
  });
});
