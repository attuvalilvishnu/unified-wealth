import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const saved = [];
const tables = [];
vi.mock('jspdf', () => ({
  jsPDF: class {
    constructor() {
      this.internal = { pageSize: { getWidth: () => 842, getHeight: () => 595 } };
    }
    setFont() {}
    setFontSize() {}
    setTextColor() {}
    text() {}
    getCurrentPageInfo() {
      return { pageNumber: 1 };
    }
    save(name) {
      saved.push(name);
    }
  },
}));
vi.mock('jspdf-autotable', () => ({
  autoTable: (_doc, options) => {
    tables.push(options);
    options.didDrawPage?.();
  },
}));

import { ExportButton } from '@/components/common/ExportButton';
import { downloadTablePdf } from '@/lib/export/tablePdf';

describe('Export', () => {
  it('is one icon that offers PDF first, then CSV', async () => {
    const onPdf = vi.fn();
    const onCsv = vi.fn();
    render(<ExportButton label="Export transactions" onPdf={onPdf} onCsv={onCsv} />);
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Export transactions' }));
    const items = screen.getAllByRole('menuitem');
    expect(items[0]).toHaveTextContent(/PDF\s*Default/);
    expect(items[1]).toHaveTextContent('CSV');

    await act(async () => fireEvent.click(items[0]));
    expect(onPdf).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Export transactions' }));
    await act(async () => fireEvent.click(screen.getAllByRole('menuitem')[1]));
    expect(onCsv).toHaveBeenCalledTimes(1);
  });

  it('makes a PDF with a row per item and the columns given', async () => {
    await downloadTablePdf({
      filename: 'transactions.pdf',
      title: 'Transactions',
      notes: ['2 transactions'],
      columns: [
        { label: 'Symbol', value: (row) => row.symbol },
        { label: 'Total', value: (row) => row.total, align: 'right' },
      ],
      rows: [
        { symbol: 'XEQT', total: '$100.00' },
        { symbol: 'VFV', total: '$50.00' },
      ],
    });
    expect(saved).toEqual(['transactions.pdf']);
    expect(tables[0].head).toEqual([['Symbol', 'Total']]);
    expect(tables[0].body).toEqual([
      ['XEQT', '$100.00'],
      ['VFV', '$50.00'],
    ]);
    expect(tables[0].columnStyles[1]).toEqual({ halign: 'right' });
  });
});
