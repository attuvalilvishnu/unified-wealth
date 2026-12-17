'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Sparkline } from '@/components/charts/Sparkline';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { formatCurrency, formatPercent, formatSymbol } from '@/utils/format';
import styles from './HoldingsWatchStrip.module.css';

export function HoldingsWatchStrip({ holdings = [] }) {
  const scrollerRef = useRef(null);

  if (!holdings || holdings.length === 0) {
    return null;
  }

  const scrollBy = (offset) => {
    if (!scrollerRef.current) return;
    scrollerRef.current.scrollBy({ left: offset, behavior: 'smooth' });
  };

  return (
    <section className={styles.stripCard} aria-label="Positions watch">
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <h2 className={styles.title}>Positions Watch</h2>
          <span className={styles.subtitle}>Native currency prices & portfolio weights</span>
        </div>
        <div className={styles.arrows}>
          <button
            type="button"
            className={styles.arrowBtn}
            onClick={() => scrollBy(-260)}
            aria-label="Scroll positions left"
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            className={styles.arrowBtn}
            onClick={() => scrollBy(260)}
            aria-label="Scroll positions right"
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>

      <div className={styles.scroller} ref={scrollerRef}>
        {holdings.map((item) => {
          const hasChange = item.dayChangePct !== null && item.dayChangePct !== undefined;
          const isPositive = hasChange ? Number(item.dayChangePct) >= 0 : (item.unrealizedGainPct ?? 0) >= 0;

          return (
            <Link
              key={item.id}
              href={`/holdings/${encodeURIComponent(item.ticker)}`}
              className={styles.tickerTile}
            >
              <div className={styles.tileTop}>
                <div className={styles.symbolWrap}>
                  <InstrumentLogo
                    symbol={item.ticker}
                    assetType={item.assetType}
                    securityName={item.securityName}
                    size={30}
                    className={styles.tickerBadge}
                  />
                  <div>
                    <div className={styles.tickerCode} title={item.securityName || item.ticker}>
                      <span>{formatSymbol(item.ticker)}</span>
                      <span className={styles.currencyTag}>{item.currency}</span>
                    </div>
                    <div className={styles.company}>
                      {item.brokerageName}
                      {item.accountType
                        ? ` · ${item.accountType}`
                        : item.accountName
                          ? ` · ${item.accountName}`
                          : ''}
                    </div>
                  </div>
                </div>
                {Array.isArray(item.sparkline) && item.sparkline.length >= 2 && (
                  <Sparkline points={item.sparkline} positive={isPositive} width={68} height={24} />
                )}
              </div>

              <div className={styles.tileBottom}>
                <span className={`${styles.price} tabular-nums`}>
                  {item.currentPrice !== null
                    ? formatCurrency(item.currentPrice, item.currency)
                    : formatCurrency(item.marketValueNative, item.currency)}
                </span>
                {hasChange ? (
                  <span
                    className={`${
                      Number(item.dayChangePct) >= 0 ? styles.changePos : styles.changeNeg
                    } tabular-nums`}
                  >
                    {Number(item.dayChangePct) >= 0 ? '↑' : '↓'}{' '}
                    {formatPercent(Math.abs(Number(item.dayChangePct)))}
                  </span>
                ) : (
                  <span className={`${styles.changeNeutral} tabular-nums`}>
                    {formatPercent(item.weightPct, { decimals: 1 })} wt
                  </span>
                )}
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
