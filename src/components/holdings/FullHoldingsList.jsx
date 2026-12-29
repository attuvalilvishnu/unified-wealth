'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, ExternalLink, Loader2, Search } from 'lucide-react';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { holdingLabel } from '@/lib/market/holdingLabel';
import { formatShortDate } from '@/utils/format';
import styles from './FullHoldingsList.module.css';
import { loadHoldings } from '@/lib/market/holdingsLoader';
import { shownIndex, withoutShown } from '@/lib/market/commonHoldings';

const PAGE = 10;

/** The search box above a fund's holdings: it searches every holding, the top rows included. */
export function HoldingsSearch({ value, onChange }) {
  return (
    <label className={styles.search}>
      <Search size={14} aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search every holding by name or ticker"
        aria-label="Search the holdings"
      />
    </label>
  );
}

/**
 * Every holding of a fund, loaded only when asked for: the market data gives the top 10 (the
 * latest), the fund company (or the SEC, for US funds) the whole list, which can be older. The
 * page keeps showing its own `topRows`; one "Show 10 more" button loads the list and adds the
 * stocks not among them, 10 a press, numbered on from them.
 * `query` comes from the page's search box (HoldingsSearch, above the top rows): typing loads
 * the list and shows the matches here, a top stock with its newer weight and place, while the
 * page hides its top rows so each stock shows once. `onOpen` tells the page the full list is
 * showing; `onUnavailable` that there is no full list, so it can show (and search) its top rows.
 * `renderRow` lets the page draw each row as it draws its top rows, so the list reads as one.
 */
export function FullHoldingsList({
  symbol,
  query = '',
  onOpen,
  onUnavailable,
  topRows = [],
  renderRow = null,
}) {
  const startAt = topRows.length;
  const [state, setState] = useState({ status: 'idle', data: null, error: '' });
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);

  const apply = (data, openAfter) => {
    if (!Array.isArray(data?.holdings) || data.holdings.length === 0) {
      setState({
        status: 'error',
        data: null,
        error: 'The full list is not available for this fund.',
      });
      onUnavailable?.();
      return;
    }
    setState({ status: 'ready', data, error: '' });
    if (openAfter) {
      setOpen(true);
      setShown(PAGE);
      onOpen?.(true);
    }
  };

  const showMore = async () => {
    if (state.status === 'ready') {
      setOpen(true);
      setShown(PAGE);
      onOpen?.(true);
      return;
    }
    setState({ status: 'loading', data: null, error: '' });
    apply(await loadHoldings(symbol), true);
  };

  // A search loads the list (once; the loads are shared), without opening it
  const searching = query.trim() !== '';
  useEffect(() => {
    if (!searching || state.status !== 'idle') return undefined;
    let live = true;
    loadHoldings(symbol).then((data) => {
      if (live) apply(data, false);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, state.status, symbol]);

  const close = () => {
    setOpen(false);
    setShown(PAGE);
    onOpen?.(false);
  };

  // Which stocks are on top, as text, so a new array each render does not redo the work
  const topKey = topRows
    .map((row) => `${row.symbol}|${row.name}|${row.weightPct ?? ''}`)
    .join('\n');
  const rows = useMemo(() => {
    const top = topKey
      ? topKey.split('\n').map((line) => {
          const [symbol, name, weight] = line.split('|');
          return { symbol, name, weightPct: weight === '' ? null : Number(weight) };
        })
      : [];
    const list = state.data?.holdings || [];
    const q = query.trim().toLowerCase();
    // Numbered on from the top rows, as the list shows them
    const rest = withoutShown(list, top).map((row, i) => ({ ...row, rank: top.length + i + 1 }));
    if (!q) return rest;
    const restRank = new Map(rest.map((row) => [`${row.symbol}|${row.name}`, row.rank]));
    return list
      .filter(
        (row) =>
          String(row.symbol || '')
            .toLowerCase()
            .includes(q) ||
          String(row.name || '')
            .toLowerCase()
            .includes(q),
      )
      .map((row) => {
        // A stock among the top rows shows their newer weight and place, not this list's
        const at = shownIndex(row, top);
        if (at === -1) return { ...row, rank: restRank.get(`${row.symbol}|${row.name}`) ?? null };
        const weight = top[at].weightPct;
        return {
          ...row,
          rank: at + 1,
          weightPct: Number.isFinite(weight) ? weight : row.weightPct,
        };
      })
      .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
  }, [state.data, query, topKey]);

  if (state.status === 'error') {
    // A search then goes through the page's own top rows
    if (searching) return null;
    return (
      <p className={styles.note} role="status">
        {state.error} The fund company does not publish it in a form the app can read, so its top
        holdings are shown.
      </p>
    );
  }
  if (searching && state.status !== 'ready') {
    return (
      <p className={styles.note} role="status">
        <Loader2 size={12} className={styles.spin} aria-hidden="true" /> Searching every holding…
      </p>
    );
  }
  if (state.status !== 'ready' || (!open && !searching)) {
    return (
      <div className={styles.ask}>
        <button
          type="button"
          className={styles.askButton}
          onClick={showMore}
          disabled={state.status === 'loading'}
        >
          {state.status === 'loading' ? (
            <>
              <Loader2 size={14} className={styles.spin} aria-hidden="true" /> Loading…
            </>
          ) : (
            `Show ${PAGE} more`
          )}
        </button>
      </div>
    );
  }

  const { data } = state;
  const count = data.holdings.length;
  const visible = rows.slice(0, shown);
  const source = (
    <p className={styles.sourceNote}>
      {startAt > 0 && !searching
        ? `From ${startAt + 1} on, from the full list of all ${count.toLocaleString('en-CA')} holdings`
        : `All ${count.toLocaleString('en-CA')} holdings`}
      {data.funds?.length ? `, through the ${data.funds.length} funds it holds` : ''}:{' '}
      <a href={data.sourceUrl} target="_blank" rel="noopener noreferrer">
        {data.source}
        <ExternalLink size={11} aria-hidden="true" />
      </a>
      {data.asOf ? `, as of ${formatShortDate(data.asOf)}` : ''}.
      {startAt > 0 && ` The top ${startAt} are the latest, from the market data.`}
      {data.partial?.length
        ? ` ${data.partial
            .map(
              (p) =>
                `${p.fund}: only its largest ${p.listed.toLocaleString('en-CA')} of ${p.total.toLocaleString('en-CA')} holdings`,
            )
            .join('; ')} (the most Vanguard gives).`
        : ''}
    </p>
  );

  return (
    <div className={styles.full} aria-label="Every holding">
      {searching && rows.length > 0 && (
        <p className={styles.matchNote}>
          {rows.length.toLocaleString('en-CA')}{' '}
          {rows.length === 1 ? 'holding matches' : 'holdings match'} “{query.trim()}”
        </p>
      )}
      {rows.length === 0 ? (
        <p className={styles.note}>No holding matches “{query.trim()}”.</p>
      ) : renderRow ? (
        <div className={styles.rows}>
          {visible.map((row, i) => {
            const label = holdingLabel(row);
            return renderRow({
              key: `full-${row.symbol || ''}-${row.name}-${i}`,
              rank: row.rank ?? i + 1,
              logoSymbol: row.link || row.symbol || row.name,
              title: label.title,
              tag: row.sector,
              name: label.name,
              weightPct: row.weightPct,
              href: row.link ? `/positions/${encodeURIComponent(row.link)}` : null,
            });
          })}
        </div>
      ) : (
        <ol className={`${styles.list} tabular-nums`}>
          {visible.map((row, i) => {
            const label = holdingLabel(row);
            const body = (
              <>
                <span className={styles.rank}>{row.rank ?? i + 1}</span>
                <InstrumentLogo
                  symbol={row.link || row.symbol || row.name}
                  assetType={/cash/i.test(row.sector || '') ? 'Cash' : 'Equity'}
                  securityName={row.name}
                  size={30}
                />
                <span className={styles.name}>
                  <strong>{label.title}</strong>
                  {label.name && <small>{label.name}</small>}
                </span>
                {row.sector && <span className={styles.tag}>{row.sector}</span>}
                <span className={styles.weight}>{row.weightPct.toFixed(2)}%</span>
                {row.link && <ChevronRight size={14} aria-hidden="true" className={styles.chev} />}
              </>
            );
            return (
              <li key={`${row.symbol || ''}-${row.name}-${i}`}>
                {row.link ? (
                  <Link href={`/positions/${encodeURIComponent(row.link)}`} className={styles.row}>
                    {body}
                  </Link>
                ) : (
                  <div className={styles.row}>{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <div className={styles.moreRow}>
        {rows.length > shown && (
          <button type="button" className={styles.more} onClick={() => setShown((n) => n + PAGE)}>
            Show {Math.min(PAGE, rows.length - shown)} more
          </button>
        )}
        {!searching && (
          <button type="button" className={styles.more} onClick={close}>
            Show fewer
          </button>
        )}
        <span className={styles.count}>
          {((searching ? 0 : startAt) + Math.min(shown, rows.length)).toLocaleString('en-CA')} of{' '}
          {((searching ? 0 : startAt) + rows.length).toLocaleString('en-CA')}
        </span>
      </div>
      {source}
    </div>
  );
}
