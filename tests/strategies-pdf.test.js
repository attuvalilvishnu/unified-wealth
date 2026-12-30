import { describe, expect, it } from 'vitest';
import {
  buildStrategiesPdf,
  compareColumns,
  intradaySections,
  swingSections,
} from '@/lib/export/strategiesPdf';
import { guideBlocks } from '@/lib/export/guideBlocks';

const sum = {
  startCapital: 2000,
  value: 1931.2,
  cash: 1931.2,
  invested: 0,
  realised: -75.69,
  unrealised: 0,
  returnPct: -3.44,
  trades: 3,
  rightPct: 33,
  avgWinPct: 3.9,
  avgLossPct: -3.1,
  worstDropPct: -7.3,
  profitFactor: 0.62,
};
const trade = {
  symbol: 'AAPL',
  buyDay: '2026-12-09',
  sellDay: '2026-12-10',
  buyPrice: 100,
  sellPrice: 96.9,
  reason: 'stop',
  days: 2,
  qty: 6.6,
  fees: 0.64,
  net: -19.92,
  returnPct: -3.1,
};
const portfolio = (label) => ({
  label,
  symbols: ['AAPL', 'RY.TO'],
  summary: sum,
  open: [],
  trades: [trade],
  pending: [],
  candidates: [{ symbol: 'MSFT', sessionsLeft: 4 }],
});
const v2report = (key, label) => ({
  key,
  label,
  name: 'Recovery hybrid',
  description: 'Waits for a recovery',
  version: { key: key.replace('swing-', '') },
  settings: { start: '2026-10-01T20:00:00.000Z', amount: 2000 },
  portfolios: { medium: portfolio('Medium'), higher: portfolio('Higher') },
  estimates: {},
});
const v1 = {
  settings: { start: '2026-11-02', amount: 2000 },
  estimates: {},
  strategies: {
    medium: {
      key: 'medium',
      label: 'Medium',
      slots: 3,
      symbols: ['AAPL'],
      summary: sum,
      open: [],
      trades: [{ ...trade, buyDate: '2026-12-09', sellDate: '2026-12-10', reason: 'bounce' }],
    },
  },
};

describe('strategies PDF', () => {
  it('makes a section per swing version, each with its rules', () => {
    const sections = swingSections(v1, { 'swing-v2d': v2report('swing-v2d', 'V2D') });
    expect(sections.map((s) => s.title)).toEqual([
      'Swing V1: sells on the bounce',
      'Swing V2D: recovery hybrid',
    ]);
    expect(sections[1].portfolios[0]).toMatchObject({ label: 'Medium risk', accent: 'medium' });
    expect(sections[1].portfolios[0].extra.join(' ')).toMatch(/MSFT \(4 days left\)/);
  });

  it('makes the two intraday sections', () => {
    const r2 = {
      settings: { start: null, amount: 2000 },
      symbols: ['SPY'],
      summary: null,
      open: [],
      trades: [],
      estimate: null,
    };
    const sections = intradaySections(
      {
        settings: { intradayStart: null, intradayAmount: 2000 },
        report: { slots: 3, symbols: ['SPY'], summary: null, open: [], trades: [], estimate: null },
      },
      { report: r2 },
    );
    expect(sections).toHaveLength(2);
    expect(sections[1].title).toMatch(/VWAP/);
  });

  it("reads a page's guide as headings, bold runs and list items", () => {
    const box = document.createElement('div');
    box.innerHTML = `<div><p class="x_lead">The app does <strong>all</strong> of it.</p>
      <section><h4><span class="m_mark m_emerald" aria-hidden="true"></span>When to buy</h4>
      <ol><li><strong>The dip:</strong> a signal.</li></ol></section>
      <ul class="g_symbols"><li><strong>VFV</strong> <span>S&amp;P 500 ETF</span></li><li><strong>XIC</strong> <span>TSX</span></li></ul>
      <p class="g_note">Past results are no promise.</p></div>`;
    const blocks = guideBlocks(box);
    expect(blocks[0]).toEqual({
      type: 'lead',
      runs: [
        { text: 'The app does ', bold: false },
        { text: 'all', bold: true },
        { text: ' of it.', bold: false },
      ],
    });
    expect(blocks[1]).toEqual({ type: 'h', text: 'When to buy', tone: 'emerald' });
    expect(blocks[2]).toMatchObject({ type: 'li', ordered: true, n: 1 });
    expect(blocks[3].runs.map((r) => r.text).join('')).toBe('VFV S&P 500 ETF · XIC TSX');
    expect(blocks[4].type).toBe('note');
  });

  it('leaves out what the page hides, numbering only the steps it shows', () => {
    const box = document.createElement('div');
    box.innerHTML = `<div><ol><li>Watch</li><li hidden>Buy at the close</li><li>Buy at the open</li></ol>
      <p hidden>Hidden note</p><p>Shown <span hidden>secret </span>note</p></div>`;
    const blocks = guideBlocks(box);
    expect(blocks.filter((b) => b.type === 'li').map((b) => b.n)).toEqual([1, 2]);
    const text = JSON.stringify(blocks);
    expect(text).not.toMatch(/close|Hidden|secret/);
    expect(text).toMatch(/Buy at the open/);
  });

  it('marks the best of each group in the overview columns', () => {
    const cols = compareColumns('swing', 'estimate');
    expect(cols[0]).toMatchObject({ key: 'perYearPct', mark: true });
    expect(cols.find((c) => c.key === 'trades').mark).toBeUndefined();
  });

  it('prints minus signs as plain hyphens, which the PDF font has', async () => {
    const row = (name, returnPct) => ({
      name,
      portfolio: 'medium',
      portfolioLabel: 'Medium risk',
      since: '2026-11-02',
      paper: { returnPct, worstDropPct: -18.4, trades: 3 },
      estimate: null,
    });
    const doc = await buildStrategiesPdf({
      kind: 'swing',
      rows: [row('A', 2), row('B', -1)],
      sections: swingSections(v1, { 'swing-v2d': v2report('swing-v2d', 'V2D') }),
      made: new Date('2026-12-29T12:00:00Z'),
    });
    const raw = doc.output();
    expect(raw).toContain('-18.4%');
    expect(raw).not.toContain('\u2212');
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(3);
  });
});
