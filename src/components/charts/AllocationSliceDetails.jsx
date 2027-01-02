'use client';

import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { PositionLink } from '@/components/common/PositionLink';
import { profileFor } from '@/lib/market/profileFor';
import { useFundProfiles } from '@/lib/market/useFundProfiles';
import { formatPercent, formatSymbol } from '@/utils/format';
import styles from './AllocationSliceDetails.module.css';

// Stocks listed from inside the funds
const UNDERLYING_SHOWN = 15;

// Why a holding is in "Other", in the order the groups are shown
const OTHER_GROUPS = [
  {
    why: 'sector',
    title: 'Funds’ other sectors',
    note: 'Sectors each fund itself groups as other',
  },
  {
    why: 'unlisted',
    title: 'Part of a fund with no sector data',
    note: 'The share of the fund its published sectors do not cover',
  },
  { why: 'unknown', title: 'No sector data', note: 'Holdings the app has no sector split for' },
];

/**
 * The stocks inside the funds of a slice, from each fund's published top holdings (`profiles`, by
 * symbol, from live sources: see fundProfiles): your money in each stock through those funds,
 * added up across them. Only the top holdings are published, so this is the biggest stocks, not
 * all of them.
 */
export function underlyingStocks(parts = [], profiles = {}) {
  const stocks = new Map();
  let funds = 0;
  for (const part of parts) {
    if (part.kind !== 'holding' || !part.ticker) continue;
    const top = profileFor(profiles, part.ticker)?.topHoldings;
    if (!Array.isArray(top) || top.length === 0) continue;
    funds += 1;
    for (const stock of top) {
      const weight = Number(stock?.weightPct);
      if (!stock?.symbol || !(weight > 0)) continue;
      const key = formatSymbol(stock.symbol);
      const prev = stocks.get(key) || {
        symbol: key,
        ticker: stock.symbol,
        name: stock.name || null,
        value: 0,
        via: [],
      };
      prev.value += (part.value * weight) / 100;
      if (!prev.via.includes(part.label)) prev.via.push(part.label);
      stocks.set(key, prev);
    }
  }
  return {
    funds,
    stocks: Array.from(stocks.values()).sort((a, b) => b.value - a.value),
  };
}

function PartRow({ part, total, format }) {
  const share = total > 0 ? (part.value / total) * 100 : 0;
  const body = (
    <>
      {part.kind === 'holding' ? (
        <InstrumentLogo
          symbol={part.ticker || part.label}
          assetType={part.assetType}
          securityName={part.sub}
          size={32}
        />
      ) : (
        <span className={styles.cashIcon} aria-hidden="true">
          $
        </span>
      )}
      <span className={styles.text}>
        <span className={styles.label}>{part.label}</span>
        {part.sub && <span className={styles.sub}>{part.sub}</span>}
      </span>
      <span className={`${styles.values} tabular-nums`}>
        <span className={styles.value}>{format(part.value)}</span>
        <span className={styles.sub}>{formatPercent(share, { decimals: 1 })}</span>
      </span>
    </>
  );
  return (
    <li>
      {part.kind === 'holding' && part.ticker ? (
        <PositionLink ticker={part.ticker} className={styles.row}>
          {body}
        </PositionLink>
      ) : (
        <div className={styles.row}>{body}</div>
      )}
    </li>
  );
}

function Group({ title, note, children }) {
  return (
    <section className={styles.group} aria-label={title}>
      <h4 className={styles.heading}>{title}</h4>
      {note && <p className={styles.note}>{note}</p>}
      {children}
    </section>
  );
}

/**
 * What one slice of the allocation is made of: its holdings and cash, the stocks inside its
 * funds (when asked, for an asset class), and for "Other" by sector, why each part is there.
 */
export function AllocationSliceDetails({ slice, total, format, withUnderlying = false }) {
  const parts = slice.parts || [];
  const isOther = slice.label === 'Other' && parts.some((p) => p.why);
  // Each fund's top holdings, live (loaded only when this slice lists the stocks inside)
  const profiles = useFundProfiles(withUnderlying ? parts.map((p) => p.ticker) : []);
  const { funds, stocks } = withUnderlying ? underlyingStocks(parts, profiles) : { funds: 0, stocks: [] };
  const share = total > 0 ? (slice.value / total) * 100 : 0;
  // A row's share of this slice, as the holdings rows show it
  const sliceShare = (value) =>
    formatPercent(slice.value > 0 ? (value / slice.value) * 100 : 0, { decimals: 1 });

  return (
    <div className={styles.details}>
      <div className={`${styles.summary} tabular-nums`}>
        <span className={styles.summaryValue}>{format(slice.value)}</span>
        <span className={styles.sub}>{formatPercent(share, { decimals: 1 })} of the total</span>
      </div>

      {isOther ? (
        <>
          {slice.folded?.length > 0 && (
            <Group title="Smaller sectors" note="Too small to get a row of their own">
              <ul className={styles.list}>
                {slice.folded.map((f) => (
                  <li key={f.label} className={styles.row}>
                    <span className={styles.text}>
                      <span className={styles.label}>{f.label}</span>
                      {f.parts?.length > 0 && (
                        <span className={styles.sub}>
                          {f.parts
                            .slice(0, 3)
                            .map((p) => p.label)
                            .join(', ')}
                          {f.parts.length > 3 ? ` +${f.parts.length - 3}` : ''}
                        </span>
                      )}
                    </span>
                    <span className={`${styles.values} tabular-nums`}>
                      <span className={styles.value}>{format(f.value)}</span>
                      <span className={styles.sub}>{sliceShare(f.value)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Group>
          )}
          {OTHER_GROUPS.map(({ why, title, note }) => {
            const rows = parts.filter((p) => p.why === why);
            if (rows.length === 0) return null;
            return (
              <Group key={why} title={title} note={note}>
                <ul className={styles.list}>
                  {rows.map((p) => (
                    <PartRow key={p.key} part={p} total={slice.value} format={format} />
                  ))}
                </ul>
              </Group>
            );
          })}
        </>
      ) : (
        <Group title={`What’s in it (${parts.length})`}>
          <ul className={styles.list}>
            {parts.map((p) => (
              <PartRow key={p.key} part={p} total={slice.value} format={format} />
            ))}
          </ul>
        </Group>
      )}

      {stocks.length > 0 && (
        <Group
          title="Stocks inside these funds"
          note={`Your money in each stock through ${
            funds === 1 ? 'this fund' : `these ${funds} funds`
          }. From each fund’s published top holdings only, so the biggest stocks, not all of them.`}
        >
          <ul className={styles.list}>
            {stocks.slice(0, UNDERLYING_SHOWN).map((s) => (
              <li key={s.symbol}>
                <PositionLink ticker={s.ticker} className={styles.row}>
                  <InstrumentLogo symbol={s.ticker} securityName={s.name} size={32} />
                  <span className={styles.text}>
                    <span className={styles.label}>{s.symbol}</span>
                    <span className={styles.sub}>
                      {s.name ? `${s.name} · ` : ''}through {s.via.join(', ')}
                    </span>
                  </span>
                  <span className={`${styles.values} tabular-nums`}>
                    <span className={styles.value}>{format(s.value)}</span>
                    <span className={styles.sub}>{sliceShare(s.value)}</span>
                  </span>
                </PositionLink>
              </li>
            ))}
          </ul>
        </Group>
      )}
    </div>
  );
}
