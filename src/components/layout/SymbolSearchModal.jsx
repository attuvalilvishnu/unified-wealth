'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Loader2, Search } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { formatCurrency, formatSymbol } from '@/utils/format';
import styles from './SymbolSearchModal.module.css';

export function SymbolSearchModal({ open, onClose }) {
  const router = useRouter();
  const inputRef = useRef(null);
  const [query, setQuery] = useState('');
  const [holdings, setHoldings] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const loading = open && !loaded;

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 10);

    if (!loaded && typeof fetch === 'function') {
      let cancelled = false;
      fetch('/api/portfolio')
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled) return;
          if (Array.isArray(data?.holdings)) {
            setHoldings(data.holdings);
          }
          setLoaded(true);
        })
        .catch(() => {
          if (!cancelled) setLoaded(true);
        });
      return () => {
        cancelled = true;
        clearTimeout(t);
      };
    }

    return () => clearTimeout(t);
  }, [open, loaded]);

  const handleClose = () => {
    setQuery('');
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setQuery('');
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const uniqueHoldings = useMemo(() => {
    const map = new Map();
    for (const h of holdings) {
      if (!h?.ticker) continue;
      const sym = formatSymbol(h.ticker);
      const existing = map.get(sym);
      const mv = Number(h.marketValue || 0);
      if (existing) {
        existing.marketValue += mv;
      } else {
        map.set(sym, {
          ticker: h.ticker,
          symbol: sym,
          name: h.securityName || h.name || sym,
          assetType: h.assetType || null,
          currency: h.currency || 'CAD',
          marketValue: mv,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.marketValue - a.marketValue);
  }, [holdings]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return uniqueHoldings.slice(0, 12);
    return uniqueHoldings.filter(
      (item) =>
        item.symbol.toLowerCase().includes(q) ||
        item.ticker.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q)
    );
  }, [uniqueHoldings, query]);

  const directTicker = useMemo(() => {
    const cleaned = query.trim().toUpperCase().replace(/\s+/g, '');
    if (!cleaned || !/^[A-Z0-9.-]{1,12}$/.test(cleaned)) return null;
    const alreadyExact = filtered.some(
      (f) => f.symbol.toUpperCase() === cleaned || f.ticker.toUpperCase() === cleaned
    );
    return alreadyExact ? null : cleaned;
  }, [query, filtered]);

  const navigateToSymbol = (ticker) => {
    handleClose();
    router.push(`/positions/${encodeURIComponent(ticker)}`);
  };

  if (!open) return null;

  return (
    <div
      className={styles.backdrop}
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label="Search symbols"
    >
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <form
          className={styles.inputRow}
          onSubmit={(e) => {
            e.preventDefault();
            if (filtered.length > 0) {
              navigateToSymbol(filtered[0].ticker);
            } else if (directTicker) {
              navigateToSymbol(directTicker);
            }
          }}
        >
          <Search size={17} className={styles.searchIcon} />
          <input
            ref={inputRef}
            type="text"
            className={styles.input}
            placeholder="Search symbol or company (e.g. XEQT, VFV, AAPL)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search symbol"
          />
          <button type="button" className={styles.closeBtn} onClick={handleClose}>
            Esc
          </button>
        </form>

        <div className={styles.results}>
          {loading && uniqueHoldings.length === 0 ? (
            <div className={styles.empty} role="status" aria-label="Loading holdings">
              <Loader2 size={18} className={styles.spinIcon} />
              <span>Loading your holdings…</span>
            </div>
          ) : (
            <>
              {filtered.length > 0 && (
                <>
                  <div className={styles.sectionLabel}>
                    {query.trim() ? 'Matching holdings' : 'Your holdings'}
                  </div>
                  {filtered.map((item) => (
                    <button
                      key={item.symbol}
                      type="button"
                      className={styles.itemBtn}
                      onClick={() => navigateToSymbol(item.ticker)}
                    >
                      <div className={styles.itemLeft}>
                        <InstrumentLogo
                          symbol={item.ticker}
                          assetType={item.assetType}
                          securityName={item.name}
                          size={30}
                        />
                        <div className={styles.itemText}>
                          <span className={styles.itemSymbol}>{item.symbol}</span>
                          <span className={styles.itemName}>{item.name}</span>
                        </div>
                      </div>
                      <div className={styles.itemRight}>
                        <Badge tone="neutral">{item.currency}</Badge>
                        {item.marketValue > 0 && (
                          <span className="tabular-nums">
                            {formatCurrency(item.marketValue, item.currency)}
                          </span>
                        )}
                        <ArrowRight size={14} />
                      </div>
                    </button>
                  ))}
                </>
              )}

              {directTicker && (
                <>
                  <div className={styles.sectionLabel}>Lookup symbol</div>
                  <button
                    type="button"
                    className={styles.itemBtn}
                    onClick={() => navigateToSymbol(directTicker)}
                  >
                    <div className={styles.itemLeft}>
                      <InstrumentLogo symbol={directTicker} size={30} />
                      <div className={styles.itemText}>
                        <span className={styles.itemSymbol}>{directTicker}</span>
                        <span className={styles.itemName}>Open symbol details page</span>
                      </div>
                    </div>
                    <div className={styles.itemRight}>
                      <ArrowRight size={14} />
                    </div>
                  </button>
                </>
              )}

              {filtered.length === 0 && !directTicker && (
                <div className={styles.empty}>
                  Type any ticker symbol (e.g. VFV.TO, AAPL, XEQT) to open its details.
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
