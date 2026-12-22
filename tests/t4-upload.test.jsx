import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  parseTaxPhotoText,
  readT4FromOcrText,
  readT4FromBoxNumbers,
  readT4FromPositions,
  withT4Positions,
  parseTaxDocumentText,
} from '@/lib/tax/t4Parser';

vi.mock('@/lib/tax/readPhoto', () => ({
  isPhotoFile: (file) => /^image\//.test(file.type),
  isReadablePhoto: (file) => file.type !== 'image/heic',
  readPhotoText: vi.fn(async () => 'T4 2025\n14\n30000\n00\n22\n4500\n00\n16\n1500\n00\n18\n500\n00'),
}));

const { TaxCalculatorClient } = await import('@/components/tax/TaxCalculatorClient');

// A CRA T4 page as text items: the year, and amounts where the form's boxes are
function craPage(year, amounts) {
  const at = { box14: [38, 'L'], box22: [38, 'R'], box16: [71, 'L'], box16a: [110, 'L'], box18: [174, 'L'], box44: [174, 'R'], box20: [206, 'L'], box52: [238, 'L'] };
  const items = [{ str: String(year), x: 308, y: 744, width: 20 }];
  for (const [box, str] of Object.entries(amounts)) {
    const [dy, side] = at[box];
    const end = 308 + (side === 'L' ? 133 : 267);
    items.push({ str, x: end - 40, y: 744 - dy, width: 40 });
  }
  return items;
}

describe('reading T4 slips', () => {
  it('reads boxes from where the amounts sit on the CRA form', () => {
    const read = readT4FromPositions([craPage(2025, { box14: '71,234.50', box22: '12,000.10', box16: '3,800.00', box18: '1,000.25', box52: '900.00' })]);
    expect(read.taxYear).toBe(2025);
    expect(read.boxes).toMatchObject({ box14: 71234.5, box22: 12000.1, box16: 3800, box18: 1000.25, box52: 900, box20: null });
    const merged = withT4Positions(parseTaxDocumentText('71,234.50 12,000.10'), read);
    expect(merged.docType).toBe('T4');
    expect(merged.boxes.box14).toBe(71234.5);
    expect(merged.warnings).toEqual([]);
    expect(readT4FromPositions([craPage(2025, { box22: '1.00' })])).toBeNull();
  });

  it('reads box numbers and amounts with separate cents from photo text', () => {
    const lines = 'Year 2025 T4\nEmployment income 14 | 61234 | 56  Income tax deducted 22 12345 67\n16 3456 78\n18 1 077 48\n44 210,00';
    expect(readT4FromOcrText(lines).boxes).toMatchObject({ box14: 61234.56, box22: 12345.67, box16: 3456.78, box18: 1077.48, box44: 210 });
    const sparse = 'Employment income\n14\n61234\n56\nIncome tax deducted\n22\n12345\n67\nEI insurable earnings\n24\n65700\n00';
    const photo = parseTaxPhotoText(sparse);
    expect(photo.docType).toBe('T4');
    expect(photo.boxes).toMatchObject({ box14: 61234.56, box22: 12345.67 });
    expect(photo.warnings[0]).toMatch(/check each amount/);
    expect(parseTaxPhotoText('a blurry photo').warnings[0]).toMatch(/Could not read the boxes/);
  });

  it('copes with a real photo: box numbers side by side, noise words and cents stuck on', () => {
    // The box 14 and 22 labels read as "14 22 41" must not make box 14 $22.41
    const text = [
      '61111 14 22 41 7',
      'Employment income 14 61111 41 Z 7777 96 Employee\'s CPP',
      '16 2222 27 17 account number',
      'EI 18 love 666 22 52 5',
      '52 538 155 55 58',
      'Year 2025',
    ].join('\n');
    expect(readT4FromOcrText(text).boxes).toMatchObject({
      box14: 61111.41,
      box22: 7777.96,
      box16: 2222.27,
      box18: 666.22,
      box52: null,
    });
    // Cents stuck to the dollars, read only when nothing better is there
    expect(readT4FromOcrText('14 22 Cl 6111141 7777 96').boxes).toMatchObject({ box14: 61111.41, box22: 7777.96 });
  });

  it('reads a form whose box numbers are text, the dollars and cents apart in each box', () => {
    // Box numbers at the left of each box, the amount on their line: "14 · 70123 · 45"
    const box = (code, x, y, dollars, cents) => [
      { str: code, x, y: y + 4, width: 6 },
      ...(dollars ? [{ str: dollars, x: x + 40, y, width: 30 }, { str: cents, x: x + 84, y, width: 12 }] : []),
    ];
    const copy = (dy) => [
      { str: '2024', x: 359, y: 736 - dy, width: 24 },
      ...box('14', 343, 703 - dy, '70123', '45'),
      ...box('22', 464, 703 - dy, '11000', '10'),
      ...box('16', 343, 672 - dy, '3867', '50'),
      ...box('16A', 342, 634 - dy, '188', '00'),
      ...box('18', 344, 571 - dy, '1049', '12'),
      ...box('44', 465, 571 - dy),
    ];
    const read = readT4FromBoxNumbers([[...copy(0), ...copy(381)]]);
    expect(read.taxYear).toBe(2024);
    expect(read.boxes).toMatchObject({ box14: 70123.45, box22: 11000.1, box16: 3867.5, box16a: 188, box18: 1049.12, box44: null });
    // The CRA form with drawn box numbers is not this kind
    expect(readT4FromBoxNumbers([craPage(2025, { box14: '71,234.50' })])).toBeNull();
  });

  it('reads amounts without commas in full', () => {
    expect(parseTaxDocumentText('T4 2025\nBox 14 Employment income 48210.37\nBox 22 Income tax deducted 9744.20').boxes)
      .toMatchObject({ box14: 48210.37, box22: 9744.2 });
  });
});

describe('the T4 slips of a year', () => {
  beforeEach(() => {
    window.localStorage.clear();
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        docType: 'T4', taxYear: 2025, detectedCount: 3, warnings: [], receipts: {},
        boxes: { box14: 50000, box22: 8000, box16: 2500, box16a: null, box18: 800, box20: null, box44: null, box52: null },
      }),
    }));
  });

  it('adds a PDF and a photo up, and takes a removed slip out of the total', async () => {
    render(<TaxCalculatorClient accounts={[]} transactions={[]} contributionEntries={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    const input = document.querySelector('input[type="file"]');
    expect(input.getAttribute('accept')).toMatch(/image\/\*/);

    const pdf = new File(['%PDF'], 'first-employer.pdf', { type: 'application/pdf' });
    const photo = new File(['jpg'], 'second-employer.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [pdf, photo] } });

    const list = await screen.findByRole('list', { name: 'T4 slips for 2025' });
    await waitFor(() => expect(list.querySelectorAll('li').length).toBe(3));
    expect(screen.getByText(/total of these 2 slips/)).toBeTruthy();
    expect(screen.getByText('Photo · check')).toBeTruthy();
    expect(screen.getByDisplayValue('80,000')).toBeTruthy(); // box 14
    expect(screen.getByDisplayValue('12,500')).toBeTruthy(); // box 22
    expect(screen.getByDisplayValue('4,000')).toBeTruthy(); // CPP
    expect(screen.getByRole('button', { name: 'Tax year' }).textContent).toMatch(/2025/);

    // The same slip again is not counted twice
    fireEvent.change(input, { target: { files: [pdf] } });
    expect(await screen.findByText(/already in the list/)).toBeTruthy();
    expect(screen.getByDisplayValue('80,000')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove second-employer.jpg' }));
    expect(screen.getByDisplayValue('50,000')).toBeTruthy();
    expect(screen.getByDisplayValue('8,000')).toBeTruthy();
    expect(screen.queryByText(/total of these/)).toBeNull();
  });

  it('says when a photo format cannot be read', async () => {
    render(<TaxCalculatorClient accounts={[]} transactions={[]} contributionEntries={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    const input = document.querySelector('input[type="file"]');
    fireEvent.change(input, { target: { files: [new File(['x'], 'slip.heic', { type: 'image/heic' })] } });
    expect(await screen.findByText(/save the photo as JPG/)).toBeTruthy();
  });
});
