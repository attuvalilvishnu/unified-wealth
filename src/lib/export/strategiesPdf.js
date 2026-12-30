/**
 * Every strategy of a kind (swing or intraday) in one PDF, section by section: an overview (the
 * comparison), then each version with its start, each portfolio's figures, open and closed
 * trades, and its backtest. The page's own reports are turned into plain sections first
 * (`swingSections`, `intradaySections`), so the PDF never works anything out itself.
 */
import { V1_VARIANTS_NOTE } from '@/lib/swing/swingV2';

const pct = (n, { signed = true, digits = 1 } = {}) =>
  n === null || n === undefined || Number.isNaN(n)
    ? '—'
    : `${signed && n >= 0 ? '+' : n < 0 ? '-' : ''}${Math.abs(n).toFixed(digits)}%`;
// The PDF's built-in font has no true minus sign (it prints as a quote): use a plain hyphen
const clean = (v) => String(v ?? '').replace(/\u2212/g, '-');
const num = (n, digits = 2) => (n === null || n === undefined ? '—' : n.toFixed(digits));

/** The columns of one part ('paper' or 'estimate') for a kind of trading. */
export function compareColumns(kind, part) {
  const rate =
    part === 'estimate'
      ? [
          kind === 'intraday'
            ? { key: 'perMonthPct', mark: true, label: 'A month', value: (r) => pct(r.perMonthPct) }
            : { key: 'perYearPct', mark: true, label: 'A year', value: (r) => pct(r.perYearPct) },
        ]
      : [];
  return [
    ...rate,
    {
      key: 'returnPct',
      mark: true,
      label: 'Return',
      value: (r) => pct(r.returnPct, { digits: 2 }),
    },
    {
      key: 'rightPct',
      mark: true,
      label: 'Right',
      value: (r) => pct(r.rightPct, { signed: false, digits: 0 }),
    },
    {
      key: 'avgTradePct',
      mark: true,
      label: 'Avg trade',
      value: (r) => pct(r.avgTradePct, { digits: 2 }),
    },
    { key: 'worstDropPct', mark: true, label: 'Deepest fall', value: (r) => pct(r.worstDropPct) },
    { key: 'trades', label: 'Trades', value: (r) => String(r.trades ?? '—') },
    { key: 'profitFactor', mark: true, label: 'Profit factor', value: (r) => num(r.profitFactor) },
    {
      label: kind === 'intraday' ? 'Avg hold (min)' : 'Avg hold (days)',
      value: (r) => num(r.avgHold, 1),
    },
  ];
}

const money = (n, { signed = false } = {}) => {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const text = `$${Math.abs(n).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return signed ? `${n >= 0 ? '+' : '-'}${text}` : n < 0 ? `-${text}` : text;
};
const usd = (n) => (n === null || n === undefined ? '—' : `$${Number(n).toFixed(2)}`);
const tick = (s) => s.replace(/\.TO$/, '');
const clock = (iso) =>
  iso
    ? new Date(iso).toLocaleString('en-CA', {
        timeZone: 'America/New_York',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';
const dateOf = (day) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
const dayOf = (day) =>
  day
    ? new Date(`${day}T12:00:00Z`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })
    : '—';
const since = (start) =>
  !start
    ? 'Not started'
    : /^\d{4}-\d{2}-\d{2}$/.test(start)
      ? `Since ${dateOf(start)}`
      : `Since ${clock(start)} New York time`;
const REASON = {
  bounce: 'bounced',
  time: 'time up',
  stop: 'stop',
  trail: 'trailing stop',
  target: 'target',
  close: 'at the close',
  limit: 'loss limit',
};

/** V2 portfolio figures as label and value pairs. */
function v2Figures(sum) {
  return [
    ['Start', money(sum.startCapital)],
    ['Value now', money(sum.value)],
    [
      'Result',
      `${money(sum.value - sum.startCapital, { signed: true })} (${pct(sum.returnPct, { digits: 2 })})`,
    ],
    ['Cash', money(sum.cash)],
    ['In trades', money(sum.invested)],
    ['Realised', money(sum.realised, { signed: true })],
    ['Unrealised', money(sum.unrealised, { signed: true })],
    ['Trades closed', String(sum.trades)],
    ['Right', pct(sum.rightPct, { signed: false, digits: 0 })],
    ['Avg win / loss', `${pct(sum.avgWinPct)} / ${pct(sum.avgLossPct)}`],
    ['Deepest fall', pct(sum.worstDropPct)],
    ['Profit factor', sum.profitFactor == null ? '—' : sum.profitFactor.toFixed(2)],
  ];
}

const V2_OPEN = [
  { label: 'Stock', value: (t) => tick(t.symbol) },
  {
    label: 'Bought',
    value: (t) => `${t.buyDay ? dayOf(t.buyDay) : clock(t.buyTime)} ${usd(t.buyPrice)}`,
  },
  { label: 'Now', value: (t) => usd(t.price), align: 'right' },
  { label: 'Shares', value: (t) => t.qty.toFixed(3), align: 'right' },
  {
    label: 'Result',
    value: (t) => `${pct(t.returnPct)} ${money(t.pnl, { signed: true })}`,
    align: 'right',
  },
  {
    label: 'Stop',
    value: (t) => `${usd(t.stop)}${t.trailOn ? ' (trailing)' : ''}`,
    align: 'right',
  },
  { label: 'Target', value: (t) => usd(t.target), align: 'right' },
];

const v2Closed = (intraday) => [
  { label: 'Stock', value: (t) => tick(t.symbol) },
  {
    label: 'Bought',
    value: (t) => `${intraday ? clock(t.buyTime) : dayOf(t.buyDay)} ${usd(t.buyPrice)}`,
  },
  {
    label: 'Sold',
    value: (t) => `${intraday ? clock(t.sellTime) : dayOf(t.sellDay)} ${usd(t.sellPrice)}`,
  },
  {
    label: 'Why',
    value: (t) => `${REASON[t.reason] || t.reason}${t.gap ? ' (opened past it)' : ''}`,
  },
  {
    label: intraday ? 'Minutes' : 'Days',
    value: (t) => String(intraday ? t.minutes : t.days),
    align: 'right',
  },
  { label: 'Shares', value: (t) => t.qty.toFixed(3), align: 'right' },
  { label: 'Fees', value: (t) => money(t.fees), align: 'right' },
  { label: 'Net', value: (t) => money(t.net, { signed: true }), align: 'right' },
  { label: 'Return', value: (t) => pct(t.returnPct), align: 'right' },
];

/**
 * The swing sections from the page's reports: v1 is GET /api/swing, v2 is { key: report } of
 * GET /api/swing/v2. Returns [{ title, lines, portfolios: [{ label, figures, open, closed,
 * extra }] }].
 */
export function swingSections(v1, v2) {
  const sections = [];
  const amount = v1.settings.amount;
  sections.push({
    title: 'Swing V1: sells on the bounce',
    lines: [
      `${since(v1.settings.start)} · ${money(amount)} per list`,
      'Buys at the close when the price is above its 200-day average and the 2-day RSI is under 10; sells on a close above the 5-day average or after 5 trading days.',
    ],
    portfolios: Object.values(v1.strategies).map((s) => {
      const est = v1.estimates?.[s.key];
      const part = amount / s.slots;
      return {
        label: `${s.label} risk`,
        accent: s.key,
        stocks: s.symbols.map(tick).join(', '),
        figures: s.summary
          ? [
              [
                'Result',
                `${money((amount * s.summary.returnPct) / 100, { signed: true })} (${pct(s.summary.returnPct, { digits: 2 })})`,
              ],
              ['Trades closed', String(s.summary.trades)],
              ['Right', pct(s.summary.rightPct, { signed: false, digits: 0 })],
              ['Avg win / loss', `${pct(s.summary.avgWinPct)} / ${pct(s.summary.avgLossPct)}`],
              ['Deepest fall', pct(s.summary.worstDropPct)],
            ]
          : [],
        open: {
          columns: [
            { label: 'Stock', value: (t) => tick(t.symbol) },
            { label: 'Bought', value: (t) => `${dayOf(t.buyDate)} ${usd(t.buyPrice)}` },
            { label: 'Now', value: (t) => usd(t.price), align: 'right' },
            {
              label: 'Result',
              value: (t) =>
                `${pct(t.returnPct)} ${money((part * t.returnPct) / 100, { signed: true })}`,
              align: 'right',
            },
            { label: 'Sell by', value: (t) => dayOf(t.sellBy), align: 'right' },
          ],
          rows: s.open,
        },
        closed: {
          columns: [
            { label: 'Stock', value: (t) => tick(t.symbol) },
            { label: 'Bought', value: (t) => `${dayOf(t.buyDate)} ${usd(t.buyPrice)}` },
            { label: 'Sold', value: (t) => `${dayOf(t.sellDate)} ${usd(t.sellPrice)}` },
            { label: 'Why', value: (t) => REASON[t.reason] || t.reason },
            { label: 'Days', value: (t) => String(t.days), align: 'right' },
            {
              label: 'Result',
              value: (t) =>
                `${pct(t.returnPct)} ${money((part * t.returnPct) / 100, { signed: true })}`,
              align: 'right',
            },
          ],
          rows: s.trades,
        },
        extra: est
          ? [
              `10-year backtest (since ${dateOf(est.since)}): ${pct(est.perYearPct)} a year, right ${pct(est.rightPct, { signed: false, digits: 0 })} of ${est.trades} trades, deepest fall ${pct(est.worstDropPct)}.`,
            ]
          : [],
      };
    }),
  });
  for (const r of Object.values(v2)) {
    const run = r.settings;
    sections.push({
      title: `Swing ${r.label}: ${r.name.toLowerCase()}`,
      lines: [
        `${since(run.start)} · ${money(run.amount)} per list${run.paused ? ' · new buys paused' : ''}`,
        `${r.description}. Buys at the next day's open; 0.05% each way for spread and slippage.`,
      ],
      portfolios: Object.entries(r.portfolios).map(([k, p]) => {
        const e = r.estimates?.[r.key]?.[k];
        return {
          label: `${p.label} risk`,
          accent: k,
          stocks: p.symbols.map(tick).join(', '),
          figures: p.summary ? v2Figures(p.summary) : [],
          open: { columns: V2_OPEN, rows: p.open },
          closed: { columns: v2Closed(false), rows: p.trades },
          extra: [
            ...(p.pending?.length
              ? [`Buys at the next open: ${p.pending.map((x) => tick(x.symbol)).join(', ')}`]
              : []),
            ...(p.candidates?.length
              ? [
                  `Waiting for a recovery (not bought): ${p.candidates.map((c) => `${tick(c.symbol)} (${c.sessionsLeft} days left)`).join(', ')}`,
                ]
              : []),
            ...(e
              ? [
                  `10-year backtest (since ${dateOf(e.since)}): ${pct(e.all.perYearPct)} a year, right ${pct(e.all.rightPct, { signed: false, digits: 0 })} of ${e.all.trades} trades, deepest fall ${pct(e.all.worstDropPct)}.`,
                ]
              : []),
          ],
        };
      }),
    });
  }
  return sections;
}

/** The intraday sections: v1 is GET /api/swing/intraday, v2 is GET /api/swing/v2?key=intraday-v2. */
export function intradaySections(v1, v2) {
  const r1 = v1.report;
  const amount = v1.settings.intradayAmount;
  const part = amount / r1.slots;
  const e1 = r1.estimate;
  const r2 = v2.report;
  const e2 = r2.estimate;
  return [
    {
      title: 'Intraday V1: opening-range breakout',
      lines: [
        `${since(v1.settings.intradayStart)} · ${money(amount)}`,
        "Buys on the first 5-minute close above the first 30 minutes' high; sells at that range's low or at the close.",
      ],
      portfolios: [
        {
          label: 'One portfolio',
          accent: 'intraday',
          stocks: r1.symbols.join(', '),
          figures: r1.summary
            ? [
                [
                  'Result',
                  `${money((amount * r1.summary.returnPct) / 100, { signed: true })} (${pct(r1.summary.returnPct, { digits: 2 })})`,
                ],
                ['Trades closed', String(r1.summary.trades)],
                ['Right', pct(r1.summary.rightPct, { signed: false, digits: 0 })],
                ['Avg win / loss', `${pct(r1.summary.avgWinPct)} / ${pct(r1.summary.avgLossPct)}`],
                ['Deepest fall', pct(r1.summary.worstDropPct)],
              ]
            : [],
          open: {
            columns: [
              { label: 'Stock', value: (t) => t.symbol },
              { label: 'Bought', value: (t) => `${clock(t.buyTime)} ${usd(t.buyPrice)}` },
              { label: 'Now', value: (t) => usd(t.price), align: 'right' },
              { label: 'Stop', value: (t) => usd(t.stop), align: 'right' },
              { label: 'Result', value: (t) => pct(t.returnPct, { digits: 2 }), align: 'right' },
            ],
            rows: r1.open,
          },
          closed: {
            columns: [
              { label: 'Stock', value: (t) => t.symbol },
              { label: 'Bought', value: (t) => `${clock(t.buyTime)} ${usd(t.buyPrice)}` },
              { label: 'Sold', value: (t) => `${clock(t.sellTime)} ${usd(t.sellPrice)}` },
              { label: 'Why', value: (t) => REASON[t.reason] || t.reason },
              {
                label: 'Result',
                value: (t) =>
                  `${pct(t.returnPct, { digits: 2 })} ${money((part * t.returnPct) / 100, { signed: true })}`,
                align: 'right',
              },
            ],
            rows: r1.trades,
          },
          extra: e1
            ? [
                `Backtest, last ${e1.days} trading days (since ${dateOf(r1.since)}): ${pct(e1.perMonthPct, { digits: 2 })} a month, right ${pct(e1.rightPct, { signed: false, digits: 0 })} of ${e1.trades} trades, deepest fall ${pct(e1.worstDropPct)}.`,
              ]
            : [],
        },
      ],
    },
    {
      title: 'Intraday V2: breakout with VWAP and volume',
      lines: [
        `${since(r2.settings.start)} · ${money(r2.settings.amount)}${r2.settings.paused ? ' · new buys paused' : ''}`,
        'Buys at the next bar after a breakout with volume above VWAP; 1% stop, 2% target, 1% trailing stop, 2% daily loss limit; 0.05% each way.',
      ],
      portfolios: [
        {
          label: 'One portfolio',
          accent: 'intraday',
          stocks: r2.symbols.join(', '),
          figures: r2.summary ? v2Figures(r2.summary) : [],
          open: { columns: V2_OPEN, rows: r2.open },
          closed: { columns: v2Closed(true), rows: r2.trades },
          extra: e2
            ? [
                `Backtest, last ${e2.days} trading days (since ${dateOf(e2.since)}): ${pct(e2.perMonthPct, { digits: 2 })} a month, right ${pct(e2.rightPct, { signed: false, digits: 0 })} of ${e2.trades} trades, deepest fall ${pct(e2.worstDropPct)}.`,
              ]
            : [],
        },
      ],
    },
  ];
}

const INK = [17, 24, 39];
const MUTED = [107, 114, 128];
const LINE = [229, 231, 235];
const UP = [5, 150, 105];
const DOWN = [220, 38, 38];
const TONE = {
  emerald: [16, 185, 129],
  blue: [59, 130, 246],
  red: [239, 68, 68],
  purple: [139, 92, 246],
  amber: [245, 158, 11],
  neutral: [156, 163, 175],
};
const ACCENT = { medium: TONE.blue, higher: TONE.purple, intraday: TONE.emerald };
const signed = (v) => (/^\+/.test(v) ? UP : /^-\$?\d/.test(v) ? DOWN : null);

/**
 * The combined PDF, portrait A4: the overview (every portfolio side by side, the best of each
 * group in green), then each strategy from a new page: how it works, in the page's own words
 * (`guide`, from guideBlocks), then each portfolio's figures and trades.
 */
export async function buildStrategiesPdf({ kind, rows, sections, made = new Date() }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 40;
  const width = W - M * 2;
  const bottom = H - M - 18;
  let y = M;

  const font = (size, bold = false, color = INK) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const newPage = () => {
    doc.addPage();
    y = M;
  };
  const room = (need) => {
    if (y + need > bottom) newPage();
  };
  /** Wrapped text with bold runs, as the page shows <strong>; returns nothing, moves y. */
  const runs = (list, { x = M, w = width, size = 9.5, color = INK, gap = 1.45 } = {}) => {
    const lh = size * gap;
    const words = [];
    for (const r of list) {
      for (const part of clean(r.text).split(/(\s+)/)) if (part) words.push({ part, bold: r.bold });
    }
    // Lay the words out in lines, then draw each line as runs of same-style text, so the spaces
    // are part of the text and every viewer spaces the words with its own font
    const lines = [[]];
    let cx = 0;
    let space = false;
    for (const { part, bold } of words) {
      if (/^\s+$/.test(part)) {
        space = cx > 0;
        continue;
      }
      font(size, bold);
      const sw = space ? doc.getTextWidth(' ') : 0;
      const ww = doc.getTextWidth(part);
      if (cx + sw + ww > w && cx > 0) {
        lines.push([{ part, bold }]);
        cx = ww;
      } else {
        lines.at(-1).push({ part: space ? ` ${part}` : part, bold });
        cx += sw + ww;
      }
      space = false;
    }
    for (const line of lines) {
      room(lh);
      let lx = x;
      const segs = [];
      for (const word of line) {
        const last = segs.at(-1);
        if (last && last.bold === word.bold) last.text += word.part;
        else segs.push({ text: word.part, bold: word.bold });
      }
      for (const seg of segs) {
        font(size, seg.bold, color);
        doc.text(seg.text, lx, y);
        lx += doc.getTextWidth(seg.text);
      }
      y += lh;
    }
  };
  const plain = (text, opts = {}) => runs([{ text, bold: false }], opts);
  const heading = (text, size = 12) => {
    room(size * 3);
    y += size * 0.6;
    doc.setFillColor(...TONE.emerald);
    doc.rect(M, y - size * 0.8, 3, size, 'F');
    font(size, true);
    doc.text(clean(text), M + 10, y);
    y += size * 1.5;
  };

  const table = (head, body, opts = {}) => {
    autoTable(doc, {
      startY: y,
      margin: { left: M, right: M, bottom: M + 18, top: M },
      head: head ? [head.map(clean)] : undefined,
      body: body.map((row) =>
        row.map((c) =>
          c && typeof c === 'object' ? { ...c, content: clean(c.content) } : clean(c),
        ),
      ),
      theme: 'plain',
      styles: {
        font: 'helvetica',
        fontSize: 8,
        cellPadding: { top: 5, bottom: 5, left: 4, right: 4 },
        textColor: INK,
        lineColor: LINE,
        lineWidth: { bottom: 0.6 },
      },
      headStyles: { textColor: MUTED, fontStyle: 'bold', fontSize: 7.5, lineWidth: { bottom: 1 } },
      ...opts,
    });
    y = doc.lastAutoTable.finalY + 14;
  };

  /** A portfolio's figures as the page's stat grid: a small label over a bold value. */
  const figures = (list) => {
    const cols = 4;
    const cw = width / cols;
    for (let i = 0; i < list.length; i += cols) {
      room(34);
      list.slice(i, i + cols).forEach(([label, value], c) => {
        const x = M + c * cw;
        font(7.5, false, MUTED);
        doc.text(clean(label), x, y);
        const v = clean(value);
        font(10.5, true, signed(v) ?? INK);
        doc.text(v, x, y + 14);
      });
      y += 32;
    }
  };

  /** A guide block, styled like the page's "How it works". */
  const guide = (blocks) => {
    for (const b of blocks) {
      if (b.type === 'lead') {
        runs(b.runs, { size: 10, color: [75, 85, 99] });
        y += 4;
      } else if (b.type === 'h') {
        room(30);
        y += 8;
        doc.setFillColor(...(TONE[b.tone] ?? TONE.emerald));
        doc.circle(M + 3.5, y - 3.5, 3.5, 'F');
        font(10.5, true);
        doc.text(clean(b.text), M + 13, y);
        y += 15;
      } else if (b.type === 'li') {
        room(14);
        font(9.5, b.ordered, b.ordered ? TONE.emerald : MUTED);
        doc.text(b.ordered ? `${b.n}.` : '•', M + 13, y);
        runs(b.runs, { x: M + 26, w: width - 26 });
        y += 2;
      } else if (b.type === 'sub') {
        y += 2;
        runs(b.runs, { x: M + 13, w: width - 13, size: 9.5 });
      } else if (b.type === 'note') {
        y += 6;
        runs(b.runs, { size: 8.5, color: MUTED });
      } else {
        runs(b.runs, { x: M + 13, w: width - 13 });
        y += 2;
      }
    }
  };

  // The cover band and the overview
  doc.setFillColor(6, 78, 59);
  doc.rect(0, 0, W, 92, 'F');
  font(22, true, [255, 255, 255]);
  doc.text(kind === 'intraday' ? 'Intraday strategies' : 'Swing strategies', M, 44);
  font(9, false, [209, 250, 229]);
  doc.text(
    `Made ${made.toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })} · paper trading by rules: pretend trades, no real money · not financial advice`,
    M,
    66,
  );
  y = 124;
  plain(
    'Each portfolio has its own money; none are added together. The overview compares them; each strategy then has its own pages: how it works, its results and its trades.',
    { color: MUTED },
  );
  if (kind === 'swing') {
    y += 4;
    plain(
      `How these results are worked out. Backtest rows cover the same days, and yearly rates are by calendar time. V1 (original) buys and sells at the signal's close and pays no costs; V2 buys at the next open and pays 0.05% each way; V1 normalised runs V1's rules on V2's terms and is a comparison, not a portfolio. ${V1_VARIANTS_NOTE} Stops and targets use hourly prices from Feb 1, 2024 and only daily open, high, low and close before that, so where a day touched both, the stop is assumed and the trade is flagged ambiguous. Unused cash earns 2.5% a year; dividends are counted. A result marked incomplete was worked out while some hourly prices could not be read. The stock lists were chosen knowing which companies did well, which flatters every backtest.`,
      { color: MUTED },
    );
  } else {
    y += 4;
    plain(
      "How these results are worked out. V1 (original) buys at the breakout bar's close and pays 0.03% each way; V2 buys at the next bar's open and pays 0.05%. Two comparison rows run V1's rules at 0.05%, one buying at the close and one at the next bar's open; they are not portfolios. Each day uses the market's own hours, so a half day ends at 1:00 PM, and a stock missing a price between 9:30 and 10:00 is not traded that day. The backtests do not model prices arriving late. 60 days is a short test.",
      { color: MUTED },
    );
  }

  for (const [part, title] of [
    ['paper', 'Paper trading since each start'],
    [
      'estimate',
      kind === 'intraday' ? 'Backtest: the last 60 trading days' : 'Backtest: 10 years of prices',
    ],
  ]) {
    const columns = compareColumns(kind, part);
    // A comparison-only row (V1 normalised) has no paper trading: the backtest table only
    const shown = part === 'paper' ? rows.filter((r) => !r.comparison) : rows;
    const groups =
      kind === 'swing'
        ? ['medium', 'higher'].map((g) => shown.filter((r) => r.portfolio === g))
        : [shown];
    const body = [];
    const green = new Set();
    const groupRows = new Map();
    const subs = new Map();
    for (const list of groups) {
      if (!list.length) continue;
      if (kind === 'swing') {
        groupRows.set(body.length, ACCENT[list[0].portfolio]);
        body.push([{ content: list[0].portfolioLabel, colSpan: columns.length + 1 }]);
      }
      const best = {};
      for (const c of columns.filter((c) => c.mark)) {
        // A comparison-only row (V1 normalised) is shown, never marked best
        // Nor is one on incomplete prices
        const values = list
          .filter((r) => !r.comparison && !r[part]?.incomplete)
          .map((r) => r[part]?.[c.key])
          .filter((v) => v != null);
        if (values.length >= 2) best[c.key] = Math.max(...values);
      }
      for (const r of list) {
        columns.forEach((c, i) => {
          const v = r[part]?.[c.key];
          if (c.mark && !r.comparison && !r[part]?.incomplete && v != null && v === best[c.key])
            green.add(`${body.length}:${i + 1}`);
        });
        const from = part === 'paper' ? r.since : r.estimate?.since;
        subs.set(
          body.length,
          from
            ? `since ${/^\d{4}-\d{2}-\d{2}$/.test(from) ? dateOf(from) : clock(from)}${part === 'estimate' && r.estimate?.incomplete ? ' · incomplete prices' : ''}${part === 'estimate' && r.estimate?.ambiguous ? ` · ${r.estimate.ambiguous} stop${r.estimate.ambiguous === 1 ? '' : 's'} assumed first` : ''}`
            : part === 'paper'
              ? 'not started'
              : '',
        );
        // An empty second line keeps room for the grey 'since …', drawn after the cell
        body.push([`${r.name}\n `, ...columns.map((c) => (r[part] ? c.value(r[part]) : '—'))]);
      }
    }
    // The backtest starts its own page, so neither table is split across two
    if (part === 'estimate' && kind === 'swing') newPage();
    heading(title);
    font(8.5, false, MUTED);
    doc.text('Green marks the best of each group.', M, y);
    y += 8;
    table(['Strategy', ...columns.map((c) => c.label)], body, {
      styles: {
        font: 'helvetica',
        fontSize: 7.5,
        cellPadding: { top: 5, bottom: 5, left: 3, right: 3 },
        textColor: INK,
        lineColor: LINE,
        lineWidth: { bottom: 0.6 },
      },
      columnStyles: {
        0: { cellWidth: 150 },
        ...Object.fromEntries(columns.map((_, i) => [i + 1, { halign: 'right' }])),
      },
      didParseCell: (cell) => {
        if (cell.section !== 'body') return;
        if (groupRows.has(cell.row.index)) {
          cell.cell.styles.fontStyle = 'bold';
          cell.cell.styles.fontSize = 9;
          cell.cell.styles.textColor = groupRows.get(cell.row.index) ?? INK;
          cell.cell.styles.cellPadding = { top: 10, bottom: 4, left: 3, right: 3 };
        } else if (green.has(`${cell.row.index}:${cell.column.index}`)) {
          cell.cell.styles.textColor = UP;
          cell.cell.styles.fontStyle = 'bold';
        }
      },
      didDrawCell: (cell) => {
        // The strategy's start in grey under its name, as on the page
        const sub = cell.section === 'body' && cell.column.index === 0 && subs.get(cell.row.index);
        if (!sub) return;
        const lineH = cell.cell.styles.fontSize * 1.15;
        font(7, false, MUTED);
        doc.text(sub, cell.cell.x + 3, cell.cell.y + 5 + lineH * (cell.cell.text.length - 1), {
          baseline: 'top',
        });
      },
    });
  }

  // Each strategy from a new page
  for (const section of sections) {
    newPage();
    font(8, true, TONE.emerald);
    doc.text(kind === 'intraday' ? 'INTRADAY' : 'SWING', M, y);
    y += 20;
    font(18, true);
    doc.text(clean(section.title), M, y);
    y += 18;
    for (const line of section.lines.slice(0, 1)) plain(line, { color: MUTED, size: 9 });
    y += 6;

    if (section.guide?.length) {
      heading('How it works');
      guide(section.guide);
      y += 6;
    }

    heading('Results');
    for (const p of section.portfolios) {
      room(90);
      y += 6;
      doc.setFillColor(...(ACCENT[p.accent] ?? TONE.emerald));
      doc.rect(M, y - 9, width, 2, 'F');
      y += 8;
      font(11.5, true);
      doc.text(clean(p.label), M, y);
      y += 13;
      if (p.stocks) plain(p.stocks, { size: 8, color: MUTED });
      y += 6;
      if (p.figures.length) figures(p.figures);
      else plain('Not started: nothing recorded yet.', { color: MUTED });
      for (const line of p.extra) plain(line, { size: 8.5, color: [75, 85, 99] });
      y += 4;
      for (const [name, t] of [
        ['Open trades', p.open],
        ['Closed trades', p.closed],
      ]) {
        if (!t.rows.length) continue;
        room(60);
        font(9.5, true);
        doc.text(`${name} (${t.rows.length})`, M, y);
        y += 6;
        const tones = t.columns.flatMap((c, i) =>
          ['Result', 'Net', 'Return'].includes(c.label) ? [i] : [],
        );
        table(
          t.columns.map((c) => c.label),
          t.rows.map((row) => t.columns.map((c) => String(c.value(row) ?? ''))),
          {
            columnStyles: Object.fromEntries(
              t.columns.map((c, i) => [i, c.align === 'right' ? { halign: 'right' } : {}]),
            ),
            didParseCell: (cell) => {
              if (cell.section !== 'body' || !tones.includes(cell.column.index)) return;
              const tone = signed(String(cell.cell.raw ?? ''));
              if (tone) cell.cell.styles.textColor = tone;
            },
          },
        );
      }
    }
  }

  // A footer on every page, with the page count
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.6);
    doc.line(M, H - M + 2, W - M, H - M + 2);
    font(7.5, false, MUTED);
    doc.text('Paper trading by rules · not financial advice', M, H - M + 14);
    doc.text(`${i} / ${pages}`, W - M, H - M + 14, { align: 'right' });
  }
  return doc;
}
