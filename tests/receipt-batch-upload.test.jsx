import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContributionUploadModal } from '@/components/accounts/ContributionUploadModal';

const receiptRow = (amount) => ({
  accountType: 'RRSP',
  taxYear: 2025,
  amount,
  withdrawals: 0,
  currency: 'CAD',
  institution: 'Example Life',
  description: 'RRSP · First 60 days of 2026',
  source: 'cra_pdf',
  confidence: 'high',
});

describe('several receipts at once', () => {
  const realFetch = globalThis.fetch;
  const realCreate = URL.createObjectURL;
  const realRevoke = URL.revokeObjectURL;
  beforeEach(() => {
    let n = 0;
    URL.createObjectURL = vi.fn(() => `blob:receipt-${(n += 1)}`);
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
  });

  it('reads each file, keeps each receipt its own row, and shows any of them', async () => {
    const amounts = [222.11, 95.19];
    globalThis.fetch = vi.fn(async () =>
      Response.json({ documentLabel: 'RRSP tax receipt', rows: [receiptRow(amounts.shift())] }),
    );
    render(<ContributionUploadModal open kind="receipt" onClose={() => {}} savedEntries={[]} />);
    const files = [
      new File(['a'], 'one.pdf', { type: 'application/pdf' }),
      new File(['b'], 'two.pdf', { type: 'application/pdf' }),
    ];
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files } });

    expect(await screen.findByRole('button', { name: /1\. one\.pdf/ })).toBeInTheDocument();
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    // Each row's, in the table and in the phone layout
    expect(screen.getAllByRole('button', { name: /Receipt [12]/ })).toHaveLength(4);

    fireEvent.click(screen.getByRole('button', { name: /2\. two\.pdf/ }));
    const frame = screen.getByTitle('Receipt two.pdf');
    expect(frame).toHaveAttribute('src', expect.stringMatching(/^blob:receipt-/));
    expect(
      within(frame.parentElement).getByRole('link', { name: 'Open in a new tab' }),
    ).toBeTruthy();
  });
});

describe('the spousal box', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('is ticked for one upload and unticked once it is saved', async () => {
    globalThis.fetch = vi.fn(async (url) =>
      url === '/api/contributions'
        ? Response.json({ entries: [], insertedCount: 1 })
        : Response.json({ documentLabel: 'RRSP tax receipt', rows: [receiptRow(222.11)] }),
    );
    render(<ContributionUploadModal open kind="receipt" onClose={() => {}} savedEntries={[]} />);
    const box = screen.getByRole('checkbox', { name: /Spousal RRSP/ });
    fireEvent.click(box);
    fireEvent.change(document.querySelector('input[type="file"]'), {
      target: { files: [new File(['a'], 'one.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(await screen.findByRole('button', { name: /Save & Update Contributions/ }));
    expect(await screen.findByText(/Saved 1 contribution entry/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Spousal RRSP/ })).not.toBeChecked();
    const body = JSON.parse(globalThis.fetch.mock.calls.at(-1)[1].body);
    expect(body.entries[0].description).toMatch(/^Spousal RRSP/);
  });
});

describe('ticking the spousal box after the receipts are read', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('changes the rows in the preview, and unticking gives them back', async () => {
    globalThis.fetch = vi.fn(async () =>
      Response.json({ documentLabel: 'RRSP tax receipt', rows: [receiptRow(222.11)] }),
    );
    render(<ContributionUploadModal open kind="receipt" onClose={() => {}} savedEntries={[]} />);
    fireEvent.change(document.querySelector('input[type="file"]'), {
      target: { files: [new File(['a'], 'one.pdf', { type: 'application/pdf' })] },
    });
    expect(await screen.findAllByText(/Example Life · RRSP · First 60 days/)).not.toHaveLength(0);

    // One receipt: its row opens it too
    fireEvent.click(screen.getAllByRole('button', { name: /View receipt/ })[0]);
    expect(screen.getByTitle('Receipt one.pdf')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: /Spousal RRSP/ }));
    expect(screen.getAllByText(/Example Life · Spousal RRSP · First 60 days/)).not.toHaveLength(0);
    expect(screen.queryAllByText(/Example Life · RRSP · First 60 days/)).toHaveLength(0);

    fireEvent.click(screen.getByRole('checkbox', { name: /Spousal RRSP/ }));
    expect(screen.getAllByText(/Example Life · RRSP · First 60 days/)).not.toHaveLength(0);
    expect(screen.queryAllByText(/Spousal RRSP · First 60 days/)).toHaveLength(0);
  });
});

describe('opening the window again', () => {
  it('starts with the spousal box unticked', () => {
    const modal = (open) => (
      <ContributionUploadModal open={open} kind="receipt" onClose={() => {}} savedEntries={[]} />
    );
    const { rerender } = render(modal(true));
    fireEvent.click(screen.getByRole('checkbox', { name: /Spousal RRSP/ }));
    expect(screen.getByRole('checkbox', { name: /Spousal RRSP/ })).toBeChecked();
    rerender(modal(false));
    rerender(modal(true));
    expect(screen.getByRole('checkbox', { name: /Spousal RRSP/ })).not.toBeChecked();
  });
});

describe('an RPP total so far from a screenshot', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('is saved to replace the one before, not added to it', async () => {
    globalThis.fetch = vi.fn(async (url) =>
      url === '/api/contributions'
        ? Response.json({ entries: [], insertedCount: 1 })
        : Response.json({
            documentLabel: 'Pension statement',
            rows: [
              {
                accountType: 'RPP',
                taxYear: 2026,
                amount: 3900.75,
                withdrawals: 0,
                currency: 'CAD',
                mode: 'override',
                institution: 'Example Life',
                source: 'cra_pdf',
                description: 'Your RPP contributions so far in 2026',
              },
            ],
          }),
    );
    render(<ContributionUploadModal open kind="receipt" onClose={() => {}} savedEntries={[]} />);
    fireEvent.change(document.querySelector('input[type="file"]'), {
      target: { files: [new File(['a'], 'rpp.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(await screen.findByRole('button', { name: /Save & Update Contributions/ }));
    await screen.findByText(/Saved 1 contribution entry/);
    const body = JSON.parse(globalThis.fetch.mock.calls.at(-1)[1].body);
    expect(body.entries[0]).toMatchObject({ accountType: 'RPP', mode: 'override' });
  });
});
