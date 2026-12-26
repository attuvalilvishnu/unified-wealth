import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { strFromU8, unzipSync } from 'fflate';
import { calculateCanadianTax } from '@/lib/tax/canadianTax';
import { buildT1, t1Csv, t1Json } from '@/lib/tax/t1Return';
import { buildT1Xlsx } from '@/lib/tax/t1Files';

// CRA's PDFs come from canada.ca: here the filling is stood in for (tests/cra-forms.test.js covers it).
const buildCraForms = vi.hoisted(() => vi.fn());
vi.mock('@/lib/tax/craForms', async (original) => ({ ...(await original()), buildCraForms }));

// Made-up numbers
const values = {
  employmentIncome: 70000,
  taxDeducted: 12000,
  cppPaid: 4000,
  eiPaid: 1000,
  rppContributions: 1500,
  unionDues: 600,
  otherIncome: 500,
  rrspContribution: 3000,
  fhsaContribution: 2000,
  childCareExpenses: 0,
  wfhClaim: 400,
  spouseTuitionTransfer: 0,
  otherDeductions: 0,
  donations: 300,
  claimSpouse: false,
  spouseNetIncome: 0,
};
const taxOf = (province) => calculateCanadianTax({ taxYear: 2025, province, ...values, wfhExpenses: values.wfhClaim });
const lineOf = (t1, number, stepId) =>
  t1.steps.filter((step) => !stepId || step.id === stepId).flatMap((step) => step.lines).find((row) => row.line === number);

describe('the T1 worksheet', () => {
  it('exports as CSV: Step 1, then every line, amounts plain, text quoted where needed', () => {
    const result = taxOf('ON');
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values, result, personal: { firstName: 'Sam, Jr.', maritalStatus: 'Single' } });
    const csv = t1Csv(t1);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).trim().split('\r\n');
    expect(lines[0]).toBe('Section,Line,Description,Amount or entry,Note');
    expect(lines[1]).toBe('Step 1 – Identification and other information,,First name,"Sam, Jr.",');
    expect(lines).toContain('Step 1 – Identification and other information,,"Marital status on December 31, 2025",6 Single,');
    expect(lines).toContain('Step 2 – Total income,15000,Total income (total),70500.00,');
    expect(lines.find((line) => line.startsWith('Step 2 – Total income,10100,'))).toBe(
      'Step 2 – Total income,10100,Employment income (box 14 of all T4 slips),70000.00,'
    );
    // One row per Step 1 item and per line, besides the header
    const count = t1.identification.length + t1.steps.reduce((sum, step) => sum + step.lines.length, 0);
    expect(lines).toHaveLength(count + 1);
  });

  it('follows the T1 steps, and its totals agree with the estimate', () => {
    const result = taxOf('ON');
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values, result });
    expect(t1.steps.map((step) => step.step)).toEqual([2, 3, 4, 5, 5, 6]);
    expect(lineOf(t1, '15000', 'step2').amount).toBe(70500);
    expect(lineOf(t1, '23300').amount).toBeCloseTo(result.totalDeductions, 2);
    expect(lineOf(t1, '23600', 'step3').amount).toBeCloseTo(result.netIncome, 2);
    expect(lineOf(t1, '26000').amount).toBeCloseTo(result.taxableIncome, 2);
    expect(lineOf(t1, '35000', 'schedule1').amount).toBeCloseTo(result.federalCredits, 2);
    expect(lineOf(t1, '42000', 'step5').amount).toBeCloseTo(result.federalTax, 2);
    expect(lineOf(t1, '43500').amount).toBeCloseTo(result.totalTax, 2);
    const last = t1.steps.at(-1).lines.at(-1);
    expect(last.line).toBe(result.refundOrOwing >= 0 ? '48400' : '48500');
    expect(last.amount).toBeCloseTo(Math.abs(result.refundOrOwing), 2);
    // Lines with nothing stay on the form, blank
    expect(lineOf(t1, '12100').amount).toBeNull();
    expect(lineOf(t1, '22900').note).toMatch(/T2200S or T2200/);
    // Schedule 1's lines add up
    const s1 = (n) => lineOf(t1, n, 'schedule1').amount || 0;
    expect(s1('30000') + s1('30800') + s1('31200') + s1('31260')).toBeCloseTo(s1('33500'), 1);
  });

  it('puts Quebec’s abatement on line 44000, with the same refund', () => {
    const result = taxOf('QC');
    const t1 = buildT1({ taxYear: 2025, province: 'QC', values, result });
    expect(lineOf(t1, '44000').amount).toBeGreaterThan(0);
    const last = t1.steps.at(-1).lines.at(-1);
    expect(last.amount).toBeCloseTo(Math.abs(result.refundOrOwing), 1);
  });

  it('leaves the identification blank, apart from the province', () => {
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values, result: taxOf('ON') });
    const json = JSON.parse(t1Json(t1, new Date('2026-03-01T00:00:00Z')));
    expect(json.form).toBe('T1');
    expect(json.identification['Social insurance number (SIN)']).toBeNull();
    expect(json.identification['Your province or territory of residence on December 31, 2025']).toBe('Ontario');
    expect(json.steps[0].lines[0]).toEqual({ line: '10100', description: 'Employment income (box 14 of all T4 slips)', amount: 70000 });
  });

  it('makes an Excel workbook with the T1 and identification sheets', () => {
    const t1 = buildT1({ taxYear: 2025, province: 'ON', values, result: taxOf('ON') });
    const files = unzipSync(buildT1Xlsx(t1));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', '[Content_Types].xml']));
    expect(strFromU8(files['xl/workbook.xml'])).toContain('name="Identification"');
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<v>70000</v>');
    expect(sheet).toContain('Step 6 – Refund or balance owing');
  });

  it('offers to save only when something changed', async () => {
    const { FilingHelperModal } = await import('@/components/tax/FilingHelperModal');
    const fetchMock = vi.fn(async () => Response.json({ details: { firstName: 'Sam', city: 'Testville' } }));
    vi.stubGlobal('fetch', fetchMock);
    render(<FilingHelperModal taxYear={2025} province="ON" values={values} result={taxOf('ON')} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview T1 worksheet as JSON' }));
    const form = await screen.findByRole('form', { name: 'Your details for 2025' });
    expect(screen.queryByRole('button', { name: 'Save and continue' })).toBeNull();
    fireEvent.change(within(form).getByLabelText('City'), { target: { value: 'Elsewhere' } });
    expect(screen.getAllByRole('button', { name: 'Save and continue' })[0]).toBeEnabled();
    fireEvent.change(within(form).getByLabelText('City'), { target: { value: 'Testville' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue' })[0]);
    await screen.findByLabelText('JSON preview');
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    vi.unstubAllGlobals();
  });

  it('skips the details and makes the worksheet with Step 1 blank', async () => {
    const { FilingHelperModal } = await import('@/components/tax/FilingHelperModal');
    const fetchMock = vi.fn(async () => Response.json({ details: {} }));
    vi.stubGlobal('fetch', fetchMock);
    render(<FilingHelperModal taxYear={2025} province="ON" values={values} result={taxOf('ON')} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview T1 worksheet as JSON' }));
    await screen.findByRole('form', { name: 'Your details for 2025' });
    fireEvent.click(screen.getByRole('button', { name: 'Skip details' }));
    const json = JSON.parse((await screen.findByLabelText('JSON preview')).textContent);
    expect(json.identification['First name']).toBeNull();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    vi.unstubAllGlobals();
  });

  it('skips for one export only: the next asks again and uses the saved details', async () => {
    const { FilingHelperModal } = await import('@/components/tax/FilingHelperModal');
    const fetchMock = vi.fn(async () => Response.json({ details: { firstName: 'Sam', city: 'Toronto' } }));
    vi.stubGlobal('fetch', fetchMock);
    render(<FilingHelperModal taxYear={2025} province="ON" values={values} result={taxOf('ON')} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview T1 worksheet as JSON' }));
    await screen.findByRole('form', { name: 'Your details for 2025' });
    fireEvent.click(screen.getByRole('button', { name: 'Skip details' }));
    expect(JSON.parse((await screen.findByLabelText('JSON preview')).textContent).identification['First name']).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview T1 worksheet as JSON' }));
    await screen.findByRole('form', { name: 'Your details for 2025' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue' })[0]);
    const json = JSON.parse((await screen.findByLabelText('JSON preview')).textContent);
    expect(json.identification['First name']).toBe('Sam');
    expect(json.identification.City).toBe('Toronto');
    vi.unstubAllGlobals();
  });

  it('asks about the spouse once married, starting with the linked spouse’s name', async () => {
    const { FilingHelperModal } = await import('@/components/tax/FilingHelperModal');
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const fetchMock = vi.fn(async (url, init) =>
      init?.method === 'PUT' ? Response.json({ details: {} }) : Response.json({ details: {} })
    );
    vi.stubGlobal('fetch', fetchMock);
    sessionStorage.clear();
    render(
      <FilingHelperModal taxYear={2025} province="ON" values={values} result={taxOf('ON')} spouseName="Arunima K" onClose={() => {}} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Preview T1 worksheet as JSON' }));
    const form = await screen.findByRole('form', { name: 'Your details for 2025' });
    expect(within(form).queryByLabelText('Their first name')).toBeNull();
    fireEvent.click(within(form).getByRole('button', { name: 'Marital status on December 31, 2025' }));
    fireEvent.click(screen.getByRole('option', { name: 'Married' }));
    expect(within(form).getByLabelText('Their first name')).toHaveValue('Arunima');
    fireEvent.change(within(form).getByLabelText('Their social insurance number'), { target: { value: '046 454 287' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save and continue' })[0]);
    // A SIN that fails CRA's check is caught before anything is saved
    expect(await within(form).findByRole('alert')).toHaveTextContent('Your spouse’s SIN doesn’t look right');
    fireEvent.change(within(form).getByLabelText('Their social insurance number'), { target: { value: '046 454 286' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save and continue' })[0]);
    const json = await screen.findByLabelText('JSON preview');
    expect(json.textContent).toContain('"Your spouse’s or common-law partner’s information: their first name": "Arunima"');
    // Saved without the SIN, which stays on this device for the session
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(put[1].body).details).toMatchObject({ maritalStatus: 'Married', spouseFirstName: 'Arunima' });
    expect(sessionStorage.getItem('uw_t1_spouse_sin_2025')).toBe('046454286');
  });

  it('previews, then downloads, from the Lines window', async () => {
    const { FilingHelperModal } = await import('@/components/tax/FilingHelperModal');
    const saved = [];
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      saved.push(this.download);
    });
    const fetchMock = vi.fn(async (url, init) =>
      init?.method === 'PUT' ? Response.json({ details: {} }) : Response.json({ details: { city: 'Testville' } })
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<FilingHelperModal taxYear={2025} province="ON" values={values} result={taxOf('ON')} onClose={() => {}} />);
    // The details come first, with what was saved for the year
    fireEvent.click(screen.getByRole('button', { name: 'Preview T1 worksheet as JSON' }));
    const form = await screen.findByRole('form', { name: 'Your details for 2025' });
    expect(within(form).getByLabelText('City')).toHaveValue('Testville');
    fireEvent.change(within(form).getByLabelText('First name'), { target: { value: 'Sam' } });
    fireEvent.change(within(form).getByLabelText('Social insurance number'), { target: { value: '046 454 286' } });
    // Date of birth by Year, Month and Day lists; a day past the month's end moves back
    const choose = (list, option) => {
      fireEvent.click(within(form).getByRole('button', { name: list }));
      fireEvent.click(screen.getByRole('option', { name: option }));
    };
    choose('Day of birth', '31');
    choose('Year of birth', '1988');
    choose('Month of birth', 'February');
    expect(within(form).getByRole('button', { name: 'Day of birth' })).toHaveTextContent('29');
    fireEvent.click(screen.getAllByRole('button', { name: 'Save and continue' })[0]);
    const json = await screen.findByLabelText('JSON preview');
    expect(json.textContent).toContain('"First name": "Sam"');
    expect(json.textContent).toContain('046 454 286');
    // Saved for the year, but not the SIN: that was not agreed to
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(put[1].body)).toEqual({ year: 2025, details: { firstName: 'Sam', city: 'Testville', birthDate: '1988-02-29', sin: '046454286' }, saveSin: false });
    expect(sessionStorage.getItem('uw_t1_sin_2025')).toBe('046454286');
    fireEvent.click(screen.getByRole('button', { name: 'Download JSON' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    // Asked once per window
    fireEvent.click(screen.getByRole('button', { name: 'Preview T1 worksheet as Excel' }));
    expect(await screen.findByText('Step 6 – Refund or balance owing')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download Excel' }));
    expect(saved).toEqual(['T1-2025-worksheet.json', 'T1-2025-worksheet.xlsx']);
    vi.unstubAllGlobals();
    click.mockRestore();
  });

  it('fills CRA’s own T1 and Schedule 3, each with its download', async () => {
    const { FilingHelperModal } = await import('@/components/tax/FilingHelperModal');
    const saved = [];
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      saved.push(this.download);
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ details: { firstName: 'Sam' } })));
    buildCraForms.mockResolvedValueOnce([
      { form: 't1', title: 'T1 2025', fileName: 'T1-2025-CRA.pdf', bytes: new Uint8Array([1]), missing: [] },
      { form: 's3', title: 'Schedule 3 2025', fileName: 'Schedule-3-2025-CRA.pdf', bytes: new Uint8Array([2]), missing: [] },
    ]);
    render(<FilingHelperModal taxYear={2025} province="ON" values={values} result={taxOf('ON')} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview CRA’s T1 for 2025, filled in' }));
    await screen.findByRole('form', { name: 'Your details for 2025' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue' })[0]);
    expect(await screen.findByText(/CRA’s own form, filled in with your numbers/)).toHaveTextContent('Schedule 3');
    expect(buildCraForms).toHaveBeenCalledWith(
      expect.objectContaining({ taxYear: 2025, province: 'ON', personal: expect.objectContaining({ firstName: 'Sam' }) })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download T1 2025' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download Schedule 3 2025' }));
    expect(saved).toEqual(['T1-2025-CRA.pdf', 'Schedule-3-2025-CRA.pdf']);
    vi.unstubAllGlobals();
    click.mockRestore();
  });

  it('says when canada.ca can’t be reached', async () => {
    const { FilingHelperModal } = await import('@/components/tax/FilingHelperModal');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ details: { firstName: 'Sam' } })));
    buildCraForms.mockRejectedValueOnce(new Error('offline'));
    render(<FilingHelperModal taxYear={2025} province="ON" values={values} result={taxOf('ON')} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview CRA’s T1 for 2025, filled in' }));
    await screen.findByRole('form', { name: 'Your details for 2025' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue' })[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not get CRA’s form from canada.ca');
    vi.unstubAllGlobals();
  });

  it('says which years CRA’s form works for, without asking for details', () => {
    return import('@/components/tax/FilingHelperModal').then(({ FilingHelperModal }) => {
      render(<FilingHelperModal taxYear={2026} province="ON" values={values} result={taxOf('ON')} onClose={() => {}} />);
      fireEvent.click(screen.getByRole('button', { name: 'Preview CRA’s T1 for 2026, filled in' }));
      expect(screen.getByRole('status')).toHaveTextContent('CRA’s 2026 T1 isn’t out yet. CRA publishes it in January 2027');
      expect(screen.queryByRole('form')).toBeNull();
    });
  });
});
