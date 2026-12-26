import { describe, expect, it } from 'vitest';
import { buildRegisteredContributions, classifyCashflowTransaction } from '@/lib/portfolio/contributions';
import { grantKind, grantsByKindAndYear, grantsToCheck, respGrantForYear } from '@/lib/portfolio/respGrant';

const resp = { id: 'resp1', accountType: 'RESP', currency: 'CAD', brokerageName: 'Broker' };
const tx = (id, transactionDate, transactionType, totalAmount, description = '') => ({
  id,
  accountId: 'resp1',
  transactionDate,
  transactionType,
  totalAmount,
  currency: 'CAD',
  description,
});
const respYears = (transactions) =>
  buildRegisteredContributions({ accounts: [resp], transactions, targetCurrency: 'CAD' }).byType.find(
    (row) => row.accountType === 'RESP'
  );

describe('RESP grants', () => {
  it('recognises grants however the broker names them', () => {
    const grant = (transactionType, description) => classifyCashflowTransaction({ transactionType, description, totalAmount: 100 });
    expect(grant('DEPOSIT', 'Canada Education Savings Grant')).toBe('grant');
    expect(grant('DEPOSIT', 'Government contribution')).toBe('grant');
    expect(grant('CONTRIBUTION', 'A-CESG payment')).toBe('grant');
    expect(grant('DEPOSIT', 'Canada Learning Bond')).toBe('grant');
    expect(grant('GOVERNMENT_GRANT', '')).toBe('grant');
    expect(grant('DEPOSIT', 'Monthly deposit')).toBe('contribution');
  });

  it('counts a grant for the year of the contributions it was paid on', () => {
    const row = respYears([
      tx('c1', '2025-12-10', 'CONTRIBUTION', 2500),
      tx('g1', '2026-01-28', 'DEPOSIT', 500, 'CESG'),
      tx('c2', '2026-03-05', 'CONTRIBUTION', 500),
      tx('g2', '2026-04-20', 'DEPOSIT', 100, 'CESG'),
    ]);
    expect(row.totalGrants).toBe(600);
    expect(row.byYearMap['2025'].grants).toBe(500);
    expect(row.byYearMap['2026'].grants).toBe(100);
  });

  it('counts what is over 20% of the year’s earlier contributions for last year, early in the year', () => {
    // As on a real account: 2026's grants follow its contributions a month later; January's is for
    // 2025, whose contributions are not all in the records here.
    const row = respYears([
      tx('c25', '2025-11-10', 'CONTRIBUTION', 2500),
      tx('g25', '2025-12-15', 'DEPOSIT', 925, 'CESG'),
      tx('g1', '2026-01-20', 'DEPOSIT', 150, 'CESG'),
      tx('c1', '2026-02-05', 'CONTRIBUTION', 500),
      tx('g2', '2026-03-20', 'DEPOSIT', 100, 'CESG'),
      tx('c2', '2026-07-05', 'CONTRIBUTION', 500),
      tx('g3', '2026-08-20', 'DEPOSIT', 100, 'CESG'),
      tx('c3', '2026-08-05', 'CONTRIBUTION', 500),
      tx('g4', '2026-09-20', 'DEPOSIT', 100, 'CESG'),
      tx('c4', '2026-09-05', 'CONTRIBUTION', 500),
      tx('g5', '2026-10-20', 'DEPOSIT', 100, 'CESG'),
      tx('c5', '2026-12-05', 'CONTRIBUTION', 500),
    ]);
    expect(row.byYearMap['2026'].contributions).toBe(2500);
    expect(row.byYearMap['2026'].grants).toBe(400);
    expect(row.byYearMap['2025'].grants).toBe(1075);
    expect(row.totalGrants).toBe(1475);
    // This month's 500: 100 of grant still to come
    const g = respGrantForYear({ birthYear: 2020, year: 2026, byYear: row.byYear });
    expect(g.earned).toBe(500);
    expect(g.pending).toBe(100);
  });

  it('splits a grant between this year and last', () => {
    const row = respYears([
      tx('c0', '2025-12-10', 'CONTRIBUTION', 750),
      tx('c1', '2026-01-10', 'CONTRIBUTION', 500),
      tx('g1', '2026-03-20', 'DEPOSIT', 250, 'CESG'),
    ]);
    expect(row.byYearMap['2026'].grants).toBe(100);
    expect(row.byYearMap['2025'].grants).toBe(150);
  });

  it('keeps a grant with no contribution before it in the year it arrived', () => {
    const row = respYears([tx('g1', '2026-02-01', 'DEPOSIT', 25, 'Canada Learning Bond')]);
    expect(row.byYearMap['2026'].grants).toBe(25);
  });
});

describe('the grant left for the year', () => {
  it('carries unused grant room forward, up to $1,000 a year', () => {
    // Born 2020: room for 2020 to 2025 is 3,000; 1,000 paid, so 2,000 carried and 1,000 available
    const byYear = [
      { year: 2024, contributions: 2500, grants: 500 },
      { year: 2025, contributions: 2500, grants: 500 },
      { year: 2026, contributions: 1500, grants: 200 },
    ];
    const g = respGrantForYear({ birthYear: 2020, year: 2026, byYear });
    expect(g.carriedForward).toBe(2000);
    expect(g.available).toBe(1000);
    expect(g.contributionForMax).toBe(5000);
    expect(g.earned).toBe(300);
    expect(g.left).toBe(700);
    expect(g.contributionLeft).toBe(3500);
    expect(g.pending).toBe(100);
  });

  it('does not count a Canada Learning Bond or additional CESG against the grant room', () => {
    // Born 2023: 1,500 of room by 2025; of 2025's 1,075, only 500 (20% of 2,500) is basic CESG
    const byYear = [
      { year: 2025, contributions: 2500, grants: 1075 },
      { year: 2026, contributions: 2500, grants: 400 },
    ];
    const g = respGrantForYear({ birthYear: 2023, year: 2026, byYear });
    expect(g.carriedForward).toBe(1000);
    expect(g.available).toBe(1000);
    expect(g.received).toBe(400);
    expect(g.pending).toBe(100);
    expect(g.left).toBe(500);
    expect(g.contributionLeft).toBe(2500);
    expect(g.roomAfter).toBe(500);
    expect(g.otherGrants).toBe(575);
    expect(g.lifetimeLeft).toBe(6200);
  });

  it('gives $500 a year when nothing is left from earlier years', () => {
    const byYear = [{ year: 2025, contributions: 2500, grants: 500 }];
    const g = respGrantForYear({ birthYear: 2025, year: 2026, byYear });
    expect(g.carriedForward).toBe(0);
    expect(g.available).toBe(500);
  });

  it('counts grants received before the records, and stops at the lifetime $7,200', () => {
    const g = respGrantForYear({ birthYear: 2012, year: 2026, byYear: [], priorGrants: 6900 });
    expect(g.available).toBe(300);
    expect(g.lifetimeLeft).toBe(300);
  });

  it('ends after the year the child turns 17, and warns at 16 and 17', () => {
    expect(respGrantForYear({ birthYear: 2008, year: 2026, byYear: [] }).ended).toBe(true);
    expect(respGrantForYear({ birthYear: 2010, year: 2026, byYear: [] }).lateYearsAtRisk).toBe(true);
    const enough = [2020, 2021, 2022, 2023].map((year) => ({ year, contributions: 100, grants: 20 }));
    expect(respGrantForYear({ birthYear: 2010, year: 2026, byYear: enough }).lateYearsAtRisk).toBe(false);
  });

  it('needs a year of birth', () => {
    expect(respGrantForYear({ year: 2026, byYear: [] })).toBeNull();
  });
});

describe('the grant section on an RESP account', () => {
  it('asks for the year of birth, then shows the grant left, what is still to come, and the carry-forward', async () => {
    const { render, screen, within } = await import('@testing-library/react');
    const { RespGrant } = await import('@/components/accounts/RespGrant');
    const { formatCurrency } = await import('@/utils/format');
    const byYear = [
      { year: 2024, contributions: 2500, grants: 500 },
      { year: 2025, contributions: 2500, grants: 500 },
      { year: 2026, contributions: 1500, grants: 200 },
    ];
    const state = (beneficiary) => ({ beneficiary, loaded: true, error: '', save: () => {} });
    const format = (value) => formatCurrency(value, 'CAD');
    const { rerender } = render(<RespGrant year={2026} byYear={byYear} format={format} beneficiaryState={state(null)} />);
    expect(screen.getByText(/Choose the child's year of birth/)).toBeTruthy();
    rerender(<RespGrant year={2026} byYear={byYear} format={format} beneficiaryState={state({ birthYear: 2020 })} />);
    const section = screen.getByRole('region', { name: 'Canada Education Savings Grant for 2026' });
    expect(within(section).getByRole('img').getAttribute('aria-label')).toBe(
      '$200.00 received, $100.00 on the way, $700.00 still to get, of $1,000.00'
    );
    expect(within(section).getByRole('status').textContent).toMatch(
      /Put in \$3,500\.00 more by December 31 to get the \$700\.00 left\. This year's limit is \$1,000\.00: \$500\.00 for 2026 plus \$500\.00 of grant you didn't use in earlier years\./
    );
  });
});

describe('the list of grants', () => {
  it('tells the payments apart by their description', () => {
    expect(grantKind('CESG')).toMatchObject({ kind: 'CESG', usesRoom: true });
    expect(grantKind('ACESG')).toMatchObject({ kind: 'A-CESG', usesRoom: false });
    expect(grantKind('A-CESG')).toMatchObject({ kind: 'A-CESG', usesRoom: false });
    expect(grantKind('CLB')).toMatchObject({ kind: 'CLB', usesRoom: false, tiedToContributions: false });
    expect(grantKind('Canada Learning Bond')).toMatchObject({ kind: 'CLB' });
    // A payment that doesn't say: counted as the basic grant, for the user to check
    expect(grantKind('Government contribution')).toMatchObject({ kind: 'CESG', usesRoom: true, assumed: true });
    expect(grantKind('Deposit')).toMatchObject({ kind: 'CESG', assumed: true });
    // The user's choice wins over the description
    expect(grantKind('Deposit', 'CLB')).toMatchObject({ kind: 'CLB', chosen: true });
    expect(grantKind('CESG', 'A-CESG')).toMatchObject({ kind: 'A-CESG', usesRoom: false });
    expect(grantKind('Deposit', 'nonsense')).toMatchObject({ kind: 'CESG', assumed: true });
  });

  it('works out the room from the kinds: the A-CESG counts in the lifetime limit, the CLB in neither', () => {
    const grants = [
      { id: 'g1', description: 'CESG', amount: 400, year: 2025 },
      { id: 'g2', description: 'CLB', amount: 500, year: 2025 },
      { id: 'g3', description: 'CLB', amount: 25, year: 2025 },
      { id: 'g4', description: 'CESG', amount: 100, year: 2025 },
      { id: 'g5', description: 'ACESG', amount: 50, year: 2025 },
      { id: 'g6', description: 'CESG', amount: 400, year: 2026 },
    ];
    const kindsByYear = grantsByKindAndYear(grants);
    expect(kindsByYear['2025']).toEqual({ basic: 500, additional: 50, other: 525 });
    const byYear = [
      { year: 2025, contributions: 2500 },
      { year: 2026, contributions: 2500 },
    ];
    const g = respGrantForYear({ birthYear: 2023, year: 2026, byYear, kindsByYear });
    expect(g).toMatchObject({ available: 1000, received: 400, pending: 100, left: 500, roomAfter: 500 });
    // 7,200 − 500 basic − 50 additional − 500 earned in 2026
    expect(g.lifetimeLeft).toBe(6150);
    expect(g.overYears).toEqual([]);
  });

  it('flags a year with more basic grant than 20% of its contributions (at most $1,000), or more A-CESG than 20% of $500', () => {
    const grants = [
      { id: 'a', description: 'Deposit', amount: 1025, year: 2025 },
      { id: 'b', description: 'ACESG', amount: 150, year: 2025 },
    ];
    const g = respGrantForYear({
      birthYear: 2020,
      year: 2026,
      byYear: [{ year: 2025, contributions: 5000 }],
      kindsByYear: grantsByKindAndYear(grants),
    });
    expect(g.overYears).toEqual([
      { year: 2025, kind: 'CESG', amount: 1025, max: 1000, contributions: 5000 },
      { year: 2025, kind: 'A-CESG', amount: 150, max: 100, contributions: 5000 },
    ]);
    // $2,500 put in: at most $500 of basic grant, so the $1,075 of the user's 2025 is flagged
    const user = respGrantForYear({
      birthYear: 2023,
      year: 2026,
      byYear: [{ year: 2025, contributions: 2500 }],
      kindsByYear: grantsByKindAndYear([{ id: 'x', description: 'Deposit', amount: 1075, year: 2025 }]),
    });
    expect(user.overYears).toEqual([{ year: 2025, kind: 'CESG', amount: 1075, max: 500, contributions: 2500 }]);
    // Marked as the CLB, the $1,025 no longer uses grant room
    const fixed = respGrantForYear({
      birthYear: 2020,
      year: 2026,
      byYear: [{ year: 2025, contributions: 5000 }],
      kindsByYear: grantsByKindAndYear(grants, { a: 'CLB' }),
    });
    expect(fixed.overYears).toEqual([{ year: 2025, kind: 'A-CESG', amount: 150, max: 100, contributions: 5000 }]);
  });

  it('lists each payment, what it is, the year it counts for, and the grant on its way', async () => {
    const { render, screen, within } = await import('@testing-library/react');
    const { RespGrant } = await import('@/components/accounts/RespGrant');
    const { formatCurrency } = await import('@/utils/format');
    const row = respYears([
      tx('c25', '2025-11-10', 'CONTRIBUTION', 2500),
      tx('g1', '2026-01-27', 'DEPOSIT', 400, 'CESG'),
      tx('g2', '2026-01-27', 'DEPOSIT', 500, 'CLB'),
      tx('g3', '2026-01-27', 'DEPOSIT', 25, 'CLB'),
      tx('g4', '2026-02-24', 'DEPOSIT', 100, 'CESG'),
      tx('g5', '2026-02-24', 'DEPOSIT', 50, 'ACESG'),
      tx('c1', '2026-03-05', 'CONTRIBUTION', 2500),
      tx('g6', '2026-04-20', 'DEPOSIT', 400, 'CESG'),
    ]);
    render(
      <RespGrant
        year={2026}
        byYear={row.byYear}
        grants={row.transactions.filter((item) => item.kind === 'grant')}
        format={(value) => formatCurrency(value, 'CAD')}
        detailsOpen
        today={new Date('2026-12-26T12:00:00')}
        beneficiaryState={{ beneficiary: { birthYear: 2023 }, loaded: true, error: '', save: () => {} }}
      />
    );
    const table = screen.getByRole('table', { name: 'Grants received' });
    const lines = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((tr) =>
        within(tr)
          .getAllByRole('cell')
          .map((td) => {
            const select = td.querySelector('select');
            return select ? select.selectedOptions[0].textContent : td.textContent;
          })
          .join(' | ')
      );
    expect(lines).toEqual([
      'On the way | $100.00 | Basic grant | Paid on 2026 contributions | Yes',
      'Apr 20, 2026 | $400.00 | Basic grant | Paid on 2026 contributions | Yes',
      'Feb 24, 2026 | $100.00 | Basic grant | Paid on 2025 contributions | Yes',
      'Feb 24, 2026 | $50.00 | Additional CESG (family income) | Paid on 2025 contributions | No',
      'Jan 27, 2026 | $400.00 | Basic grant | Paid on 2025 contributions | Yes',
      'Jan 27, 2026 | $500.00 | Canada Learning Bond | Not tied to contributions | No',
      'Jan 27, 2026 | $25.00 | Canada Learning Bond | Not tied to contributions | No',
    ]);
    // The basic grant room year by year, from birth in 2023
    const room = screen.getByRole('table', { name: 'Grant by year' });
    expect(
      within(room)
        .getAllByRole('row')
        .slice(1)
        .map((tr) => [...tr.children].map((td) => td.textContent).join(' | '))
    ).toEqual([
      '2023 | $0.00 | No contributions | $0.00 | $0.00',
      '2024 | $0.00 | No contributions | $0.00 | $0.00',
      // The bond paid in January 2026 is for the July 2025 to June 2026 benefit year
      '2025 | $500.00 | $400.00 (Jan 27) + $100.00 (Feb 24) | $50.00 | $525.00',
      // The additional CESG at the 10% paid for 2025; the bond's $100 for July 2026 to June 2027
      '2026 | $500.00 | $400.00 received + $100.00 on the way | $0.00 + $50.00 expected | $0.00 + $100.00 expected',
      'Total | $1,000.00 | of $2,000.00 room ($500.00 a year since 2023) · $1,000.00 unused | $50.00 | $525.00 of $2,000.00',
    ]);
  });

  it('asks the user to check a payment that does not say what it is, and saves the kind they choose', async () => {
    const { render, screen, fireEvent } = await import('@testing-library/react');
    const { RespGrant } = await import('@/components/accounts/RespGrant');
    const { formatCurrency } = await import('@/utils/format');
    const row = respYears([
      tx('c25', '2025-11-10', 'CONTRIBUTION', 2500),
      tx('g1', '2026-01-27', 'DEPOSIT', 400, 'CESG'),
      tx('g2', '2026-01-27', 'RESP_GRANT', 500, 'Government grant'),
    ]);
    const saved = [];
    render(
      <RespGrant
        year={2026}
        byYear={row.byYear}
        grants={row.transactions.filter((item) => item.kind === 'grant')}
        format={(value) => formatCurrency(value, 'CAD')}
        detailsOpen
        beneficiaryState={{ beneficiary: { birthYear: 2023 }, loaded: true, error: '', save: (next) => saved.push(next) }}
      />
    );
    expect(screen.getByText(/1 payment doesn't say what it is and is more than the basic grant can be/)).toBeTruthy();
    expect(screen.getByText('Check')).toBeTruthy();
    const select = screen.getByRole('combobox', { name: 'What the $500.00 on Jan 27, 2026 is' });
    expect(select.value).toBe('CESG');
    fireEvent.change(select, { target: { value: 'CLB' } });
    expect(saved.at(-1)).toEqual({ birthYear: 2023, grantKinds: { g2: 'CLB' } });
  });

  it('marks for a check only the unclear payments beyond 20% of the year\'s contributions', () => {
    const byYear = [
      { year: 2025, contributions: 2500 },
      { year: 2026, contributions: 2500 },
    ];
    const grants = [
      { id: 'a', description: 'Deposit', transactionDate: '2026-01-27', amount: 400, year: 2025 },
      { id: 'b', description: 'CLB', transactionDate: '2026-01-27', amount: 500, year: 2025 },
      { id: 'c', description: 'Deposit', transactionDate: '2026-02-24', amount: 100, year: 2025 },
      { id: 'd', description: 'ACESG', transactionDate: '2026-02-24', amount: 50, year: 2025 },
      { id: 'e', description: 'Deposit', transactionDate: '2026-08-26', amount: 100, year: 2026 },
      { id: 'f', description: 'Deposit', transactionDate: '2026-09-24', amount: 100, year: 2026 },
    ];
    // $500 of basic grant fits in 2025 ($2,500 put in) and $200 in 2026: nothing to check
    expect([...grantsToCheck(grants, {}, byYear)]).toEqual([]);
    // One more unclear $25 in 2025 is beyond the $500: that one is to check
    const more = [...grants, { id: 'g', description: 'Deposit', transactionDate: '2026-01-28', amount: 25, year: 2025 }];
    expect([...grantsToCheck(more, {}, byYear)]).toEqual(['c']);
    // Marked by the user, it is no longer unclear
    expect([...grantsToCheck(more, { c: 'CLB' }, byYear)]).toEqual([]);
  });

  it('keeps the page simple: the summary and a way to the details, with a nudge when a payment needs checking', async () => {
    const { render, screen, fireEvent } = await import('@testing-library/react');
    const { RespGrant } = await import('@/components/accounts/RespGrant');
    const { formatCurrency } = await import('@/utils/format');
    const row = respYears([
      tx('c25', '2025-11-10', 'CONTRIBUTION', 2500),
      tx('g1', '2026-01-27', 'DEPOSIT', 400, 'CESG'),
      tx('g2', '2026-01-27', 'RESP_GRANT', 500, 'Government grant'),
    ]);
    const opened = [];
    render(
      <RespGrant
        year={2026}
        byYear={row.byYear}
        grants={row.transactions.filter((item) => item.kind === 'grant')}
        format={(value) => formatCurrency(value, 'CAD')}
        onDetailsChange={(open) => opened.push(open)}
        beneficiaryState={{ beneficiary: { birthYear: 2023 }, loaded: true, error: '', save: () => {} }}
      />
    );
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText(/1 grant payment needs checking/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    fireEvent.click(screen.getByRole('button', { name: 'See each grant and the room left' }));
    expect(opened).toEqual([true, true]);
  });

  it('expects the additional CESG at the rate paid before, and the bond only once per benefit year', async () => {
    const { expectedOtherGrants } = await import('@/lib/portfolio/respGrant');
    const byYear = [
      { year: 2025, contributions: 2500 },
      { year: 2026, contributions: 300 },
    ];
    const grants = [
      { id: 'a', description: 'ACESG', transactionDate: '2026-02-24', amount: 100, year: 2025 },
      { id: 'b', description: 'CLB', transactionDate: '2026-01-27', amount: 500, year: 2025 },
    ];
    const dec = expectedOtherGrants({ birthYear: 2023, year: 2026, byYear, grants, today: new Date('2026-12-26T12:00:00') });
    // 20% paid for 2025, so 20% of the $300 put in for 2026
    expect(dec.additional).toMatchObject({ rate: 0.2, received: 0, expected: 60 });
    expect(dec.clb).toMatchObject({ total: 500, expected: 100, left: 1500 });
    // In May the bond paid in January is this benefit year's: nothing more yet
    const may = expectedOtherGrants({ birthYear: 2023, year: 2026, byYear, grants, today: new Date('2026-05-10T12:00:00') });
    expect(may.clb.expected).toBe(0);
    // Never paid a bond: none expected; past 15: none
    expect(expectedOtherGrants({ birthYear: 2023, year: 2026, byYear, grants: [grants[0]] }).clb.expected).toBe(0);
    expect(expectedOtherGrants({ birthYear: 2009, year: 2026, byYear, grants, today: new Date('2026-12-26') }).clb.expected).toBe(0);
  });
});
