import { formatSymbol } from '@/utils/format';

export const ANALYSE_RANGES = [
  { value: '1D', label: '1D', days: 1 },
  { value: '1M', label: '1M', days: 30 },
  { value: '3M', label: '3M', days: 90 },
  { value: '6M', label: '6M', days: 180 },
  { value: '1Y', label: '1Y', days: 365 },
  { value: '5Y', label: '5Y', days: 1825 },
  { value: '10Y', label: '10Y', days: 3650 },
  { value: 'MAX', label: 'MAX', days: null },
];

/**
 * Filters chart range buttons to only those for which the history has actual data.
 * Fixed ranges (1M..10Y) require at least ~95% of their span; MAX/ALL only appears
 * when full history extends at least 60 days beyond the longest shown fixed range.
 */
export function getAvailableChartRanges(
  ranges = ANALYSE_RANGES,
  history = [],
  { dateField = 'date', hasIntraday = true } = {}
) {
  if (!Array.isArray(history) || history.length < 2) {
    return hasIntraday ? ranges.filter((r) => r.days === 1) : [];
  }

  const firstRaw = String(history[0]?.[dateField] || '').slice(0, 10);
  const lastRaw = String(history[history.length - 1]?.[dateField] || '').slice(0, 10);
  const firstMs = Date.parse(`${firstRaw}T00:00:00Z`);
  const lastMs = Date.parse(`${lastRaw}T00:00:00Z`);
  const spanDays =
    Number.isFinite(firstMs) && Number.isFinite(lastMs)
      ? Math.max(0, (lastMs - firstMs) / (1000 * 60 * 60 * 24))
      : 0;

  const fixedEligible = ranges.filter((r) => {
    if (r.days == null) return false;
    if (r.days === 1) return hasIntraday || history.length >= 2;
    const minRequired = r.days - Math.min(90, Math.round(r.days * 0.05));
    return spanDays >= minRequired;
  });

  const maxFixedDays = fixedEligible.reduce(
    (max, r) => (r.days > 1 && r.days > max ? r.days : max),
    0
  );

  const includeFullRange =
    history.length >= 2 &&
    (maxFixedDays === 0 ? spanDays > 1 : spanDays >= maxFixedDays + 60);

  return ranges.filter((r) => {
    if (r.days == null) return includeFullRange;
    return fixedEligible.some((f) => f.value === r.value);
  });
}

export const SERIES_COLORS = [
  'var(--slice-1)',
  'var(--slice-2)',
  'var(--slice-3)',
  'var(--slice-4)',
  'var(--slice-5)',
];

function computeDownsampledIndices(length, maxPoints = 220) {
  if (length <= maxPoints) {
    return Array.from({ length }, (_, idx) => idx);
  }
  const indices = [];
  const step = (length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = i === maxPoints - 1 ? length - 1 : Math.round(i * step);
    if (indices[indices.length - 1] !== idx) {
      indices.push(idx);
    }
  }
  return indices;
}

function buildAlignedIntradaySeries(items = []) {
  const validItems = items
    .map((item) => {
      const rawIntraday =
        Array.isArray(item?.intradayHistory) && item.intradayHistory.length >= 2
          ? item.intradayHistory
          : Array.isArray(item?.history) && item.history.length >= 2
            ? item.history.slice(-2).map((pt) => ({
                timestamp: pt.date,
                close: pt.close,
              }))
            : [];

      const sorted = [...rawIntraday]
        .filter((pt) => pt?.timestamp && Number(pt?.close) > 0)
        .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));

      return { ...item, sortedIntraday: sorted };
    })
    .filter((item) => item.sortedIntraday.length >= 2);

  if (validItems.length === 0) {
    return { dates: [], commonStartDate: null, commonEndDate: null, isIntraday: true, series: [] };
  }

  let commonStart = validItems[0].sortedIntraday[0].timestamp;
  let commonEnd = validItems[0].sortedIntraday[validItems[0].sortedIntraday.length - 1].timestamp;

  for (const item of validItems) {
    const firstTs = item.sortedIntraday[0].timestamp;
    const lastTs = item.sortedIntraday[item.sortedIntraday.length - 1].timestamp;
    if (firstTs > commonStart) commonStart = firstTs;
    if (lastTs > commonEnd) commonEnd = lastTs;
  }

  if (commonStart >= commonEnd) {
    return { dates: [], commonStartDate: null, commonEndDate: null, isIntraday: true, series: [] };
  }

  const unionTsSet = new Set();
  for (const item of validItems) {
    for (const pt of item.sortedIntraday) {
      if (pt.timestamp >= commonStart && pt.timestamp <= commonEnd) {
        unionTsSet.add(pt.timestamp);
      }
    }
  }

  const allTimestamps = Array.from(unionTsSet).sort();
  if (allTimestamps.length < 2) {
    return { dates: [], commonStartDate: null, commonEndDate: null, isIntraday: true, series: [] };
  }

  const sampledIndices = computeDownsampledIndices(allTimestamps.length, 220);
  const sampledDates = sampledIndices.map((idx) => allTimestamps[idx]);

  const series = validItems.map((item, seriesIndex) => {
    const hist = item.sortedIntraday;
    let ptr = 0;
    while (ptr + 1 < hist.length && hist[ptr + 1].timestamp <= commonStart) {
      ptr += 1;
    }
    let lastClose = hist[ptr].close;

    const prevCloseVal = Number(item.previousClose);
    const baseClose =
      Number.isFinite(prevCloseVal) && prevCloseVal > 0 ? prevCloseVal : lastClose;

    const fullAligned = [];
    let peak = baseClose;
    let maxDrawdownPct = 0;

    for (const ts of allTimestamps) {
      while (ptr < hist.length && hist[ptr].timestamp <= ts) {
        lastClose = hist[ptr].close;
        ptr += 1;
      }
      fullAligned.push({ date: ts, close: lastClose });
      if (lastClose > peak) peak = lastClose;
      if (peak > 0) {
        const dd = ((lastClose - peak) / peak) * 100;
        if (dd < maxDrawdownPct) maxDrawdownPct = dd;
      }
    }

    const endClose = fullAligned[fullAligned.length - 1].close;
    const returnPct = baseClose > 0 ? ((endClose - baseClose) / baseClose) * 100 : 0;
    const endValue10k = baseClose > 0 ? 10000 * (endClose / baseClose) : 10000;

    const points = sampledIndices.map((idx) => {
      const pt = fullAligned[idx];
      const pctReturn = baseClose > 0 ? ((pt.close - baseClose) / baseClose) * 100 : 0;
      const growth10k = baseClose > 0 ? 10000 * (pt.close / baseClose) : 10000;
      return {
        date: pt.date,
        close: pt.close,
        pctReturn,
        growth10k,
      };
    });

    return {
      symbol: item.symbol,
      color: item.color || SERIES_COLORS[seriesIndex % SERIES_COLORS.length],
      baseClose,
      endClose,
      returnPct,
      endValue10k,
      cagrPct: null,
      maxDrawdownPct,
      volatilityPct: null,
      points,
    };
  });

  return {
    dates: sampledDates,
    commonStartDate: allTimestamps[0],
    commonEndDate: allTimestamps[allTimestamps.length - 1],
    isIntraday: true,
    series,
  };
}

/**
 * Aligns 2+ price histories onto a common overlapping date window, forward-filling
 * exchange holidays and calculating normalized % return, $10k growth, CAGR,
 * max drawdown, and annualized volatility.
 */
export function buildAlignedComparisonSeries(items = [], rangeKey = '1Y') {
  if (rangeKey === '1D') {
    return buildAlignedIntradaySeries(items);
  }

  const validItems = items
    .filter((item) => item && Array.isArray(item.history) && item.history.length >= 2)
    .map((item) => ({
      ...item,
      sortedHistory: [...item.history]
        .filter((pt) => pt?.date && Number(pt?.close) > 0)
        .sort((a, b) => String(a.date).localeCompare(String(b.date))),
    }))
    .filter((item) => item.sortedHistory.length >= 2);

  if (validItems.length === 0) {
    return { dates: [], commonStartDate: null, commonEndDate: null, isIntraday: false, series: [] };
  }

  const cfg = ANALYSE_RANGES.find((r) => r.value === rangeKey) || ANALYSE_RANGES[4];

  let globalEndDate = validItems[0].sortedHistory[validItems[0].sortedHistory.length - 1].date;
  for (const item of validItems) {
    const last = item.sortedHistory[item.sortedHistory.length - 1].date;
    if (last > globalEndDate) globalEndDate = last;
  }

  let targetCutoffStr = '';
  if (cfg.days) {
    const cutoffDt = new Date(`${globalEndDate}T00:00:00Z`);
    cutoffDt.setUTCDate(cutoffDt.getUTCDate() - cfg.days);
    targetCutoffStr = cutoffDt.toISOString().slice(0, 10);
  }

  // Common start date = latest among each series' first available date >= targetCutoffStr
  let commonStartDate = targetCutoffStr;
  for (const item of validItems) {
    const firstEligible =
      (targetCutoffStr
        ? item.sortedHistory.find((pt) => pt.date >= targetCutoffStr)
        : item.sortedHistory[0]) || item.sortedHistory[0];
    if (firstEligible.date > commonStartDate) {
      commonStartDate = firstEligible.date;
    }
  }

  // Ensure every series actually has at least 2 points on or after commonStartDate
  // (if a series ended earlier than commonStartDate, skip/adjust safely)
  const commonEndDate = globalEndDate;
  if (commonStartDate >= commonEndDate) {
    return { dates: [], commonStartDate: null, commonEndDate: null, series: [] };
  }

  const unionDatesSet = new Set();
  for (const item of validItems) {
    for (const pt of item.sortedHistory) {
      if (pt.date >= commonStartDate && pt.date <= commonEndDate) {
        unionDatesSet.add(pt.date);
      }
    }
  }

  const allDates = Array.from(unionDatesSet).sort();
  if (allDates.length < 2) {
    return { dates: [], commonStartDate: null, commonEndDate: null, series: [] };
  }

  const sampledIndices = computeDownsampledIndices(allDates.length, 220);
  const sampledDates = sampledIndices.map((idx) => allDates[idx]);

  const series = validItems.map((item, seriesIndex) => {
    const hist = item.sortedHistory;
    // Seed initial close on or before commonStartDate
    let ptr = 0;
    while (ptr + 1 < hist.length && hist[ptr + 1].date <= commonStartDate) {
      ptr += 1;
    }
    let lastClose = hist[ptr].close;
    const baseClose = lastClose;

    const fullAligned = [];
    let peak = baseClose;
    let maxDrawdownPct = 0;

    for (const date of allDates) {
      while (ptr < hist.length && hist[ptr].date <= date) {
        lastClose = hist[ptr].close;
        ptr += 1;
      }
      fullAligned.push({ date, close: lastClose });
      if (lastClose > peak) peak = lastClose;
      if (peak > 0) {
        const dd = ((lastClose - peak) / peak) * 100;
        if (dd < maxDrawdownPct) maxDrawdownPct = dd;
      }
    }

    // Annualized volatility over the series' native daily closes inside the window
    const windowNative = hist.filter(
      (pt) => pt.date >= commonStartDate && pt.date <= commonEndDate
    );
    let volatilityPct = null;
    if (windowNative.length >= 3) {
      const returns = [];
      for (let i = 1; i < windowNative.length; i += 1) {
        const prev = windowNative[i - 1].close;
        const curr = windowNative[i].close;
        if (prev > 0) returns.push((curr - prev) / prev);
      }
      if (returns.length >= 2) {
        const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
        const variance =
          returns.reduce((s, r) => s + (r - mean) ** 2, 0) / (returns.length - 1);
        volatilityPct = Math.sqrt(variance) * Math.sqrt(252) * 100;
      }
    }

    const endClose = fullAligned[fullAligned.length - 1].close;
    const returnPct = baseClose > 0 ? ((endClose - baseClose) / baseClose) * 100 : 0;
    const endValue10k = baseClose > 0 ? 10000 * (endClose / baseClose) : 10000;

    const startMs = new Date(`${allDates[0]}T00:00:00Z`).getTime();
    const endMs = new Date(`${allDates[allDates.length - 1]}T00:00:00Z`).getTime();
    const spanDays = (endMs - startMs) / (1000 * 60 * 60 * 24);
    const cagrPct =
      spanDays >= 180 && baseClose > 0 && endClose > 0
        ? (Math.pow(endClose / baseClose, 365.25 / spanDays) - 1) * 100
        : null;

    const points = sampledIndices.map((idx) => {
      const pt = fullAligned[idx];
      const pctReturn = baseClose > 0 ? ((pt.close - baseClose) / baseClose) * 100 : 0;
      const growth10k = baseClose > 0 ? 10000 * (pt.close / baseClose) : 10000;
      return {
        date: pt.date,
        close: pt.close,
        pctReturn,
        growth10k,
      };
    });

    return {
      symbol: item.symbol,
      color: item.color || SERIES_COLORS[seriesIndex % SERIES_COLORS.length],
      baseClose,
      endClose,
      returnPct,
      endValue10k,
      cagrPct,
      maxDrawdownPct,
      volatilityPct,
      points,
    };
  });

  return {
    dates: sampledDates,
    commonStartDate: allDates[0],
    commonEndDate: allDates[allDates.length - 1],
    isIntraday: false,
    series,
  };
}

/**
 * Computes underlying holdings appearing in 2 or more selected instruments.
 */
export function computeHoldingsOverlap(instruments = []) {
  const etfHolders = instruments.filter(
    (inst) => Array.isArray(inst?.topHoldings) && inst.topHoldings.length > 0
  );

  if (etfHolders.length < 2) {
    return { etfCount: etfHolders.length, overlaps: [] };
  }

  const byBareSymbol = new Map();

  for (const inst of etfHolders) {
    const instKey = inst.symbol;
    for (const h of inst.topHoldings) {
      const bare = formatSymbol(h.symbol);
      if (!bare || bare === '—') continue;
      const weight = Number(h.weightPct || 0);
      if (weight <= 0) continue;

      const existing = byBareSymbol.get(bare) || {
        symbol: bare,
        rawSymbol: h.symbol,
        name: h.name || bare,
        weightsByInstrument: {},
      };

      existing.weightsByInstrument[instKey] =
        (existing.weightsByInstrument[instKey] || 0) + weight;
      if (!existing.name && h.name) existing.name = h.name;
      byBareSymbol.set(bare, existing);
    }
  }

  const overlaps = [];
  for (const entry of byBareSymbol.values()) {
    const keys = Object.keys(entry.weightsByInstrument);
    if (keys.length >= 2) {
      const sumWeights = keys.reduce((s, k) => s + entry.weightsByInstrument[k], 0);
      overlaps.push({
        ...entry,
        count: keys.length,
        avgWeight: sumWeights / keys.length,
      });
    }
  }

  overlaps.sort((a, b) => b.count - a.count || b.avgWeight - a.avgWeight);

  return {
    etfCount: etfHolders.length,
    overlaps,
  };
}

/**
 * Builds top 8 side-by-side sectors sorted by average weight across instruments.
 */
export function buildSectorComparison(instruments = []) {
  const withSectors = instruments.filter(
    (inst) => Array.isArray(inst?.sectorAllocation) && inst.sectorAllocation.length > 0
  );
  if (withSectors.length === 0) return [];

  const bySector = new Map();
  for (const inst of withSectors) {
    for (const sec of inst.sectorAllocation) {
      const name = String(sec?.name || '').trim();
      const weight = Number(sec?.weightPct || 0);
      if (!name || weight <= 0) continue;

      const existing = bySector.get(name) || {
        name,
        weightsByInstrument: {},
        totalWeight: 0,
      };
      existing.weightsByInstrument[inst.symbol] = weight;
      existing.totalWeight += weight;
      bySector.set(name, existing);
    }
  }

  return Array.from(bySector.values())
    .sort((a, b) => b.totalWeight / withSectors.length - a.totalWeight / withSectors.length)
    .slice(0, 8)
    .map(({ name, weightsByInstrument }) => ({ name, weightsByInstrument }));
}
