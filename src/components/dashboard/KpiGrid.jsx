'use client';

import { DollarSign, Layers, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { formatPercent, formatSignedCurrency, formatSymbol } from '@/utils/format';
import { CurrencyValue } from '@/components/common/CurrencyValue';
import styles from './KpiGrid.module.css';

export function KpiGrid({ summary, estimatedTotalReturn = null }) {
  const { totals, displayCurrency, holdings = [] } = summary;
  const uniqueHoldingsCount = new Set(
    holdings.map((h) => formatSymbol(h.ticker)).filter((s) => s && s !== '—')
  ).size;
  const secondaryCurrency = displayCurrency === 'CAD' ? 'USD' : 'CAD';
  const secondaryTotal =
    secondaryCurrency === 'USD' ? totals.totalPortfolioUsd : totals.totalPortfolioCad;

  const cards = [
    {
      id: 'total-value',
      label: 'Total Portfolio Value',
      value:
        totals.totalPortfolioDisplay !== null
          ? totals.totalPortfolioDisplay
          : null,
      valueCurrency: displayCurrency,
      tone: 'emerald',
      icon: Wallet,
      delta:
        totals.snapshotChangePct !== null
          ? `${totals.snapshotChangePct >= 0 ? '↑' : '↓'} ${formatPercent(
              Math.abs(totals.snapshotChangePct)
            )}`
          : null,
      deltaPositive: totals.snapshotChangePct !== null ? totals.snapshotChangePct >= 0 : true,
      meta:
        secondaryTotal !== null
          ? secondaryTotal
          : null,
      metaCurrency: secondaryTotal !== null ? secondaryCurrency : 'CAD',
      metaCurrency2: secondaryTotal === null ? 'USD' : null,
      holdingsCadNative: totals.holdingsCadNative ?? 0,
      holdingsUsdNative: totals.holdingsUsdNative ?? 0,
    },
    {
      id: 'total-return',
      label: 'Total Return',
      value: estimatedTotalReturn?.totalReturnValue ?? null,
      valueCurrency: displayCurrency,
      signedValue: true,
      tone: (estimatedTotalReturn?.totalReturnValue ?? 0) < 0 ? 'amber' : 'blue',
      icon: (estimatedTotalReturn?.totalReturnValue ?? 0) < 0 ? TrendingDown : TrendingUp,
      delta:
        estimatedTotalReturn !== null
          ? `${estimatedTotalReturn.totalReturnPct >= 0 ? '↑' : '↓'} ${formatPercent(
              Math.abs(estimatedTotalReturn.totalReturnPct)
            )}`
          : null,
      deltaPositive: (estimatedTotalReturn?.totalReturnValue ?? 0) >= 0,
      meta: estimatedTotalReturn
        ? 'Based on synced net cash flows'
        : 'Transaction history unavailable',
    },
    {
      id: 'invested-capital',
      label: 'Invested Capital',
      value:
        totals.investedDisplay !== null
          ? totals.investedDisplay
          : null,
      valueCurrency: displayCurrency,
      tone: 'purple',
      icon: Layers,
      delta: null,
      deltaPositive: true,
      meta:
        totals.totalHoldingsCount === 0
          ? 'No holdings imported yet'
          : uniqueHoldingsCount > 0 && uniqueHoldingsCount !== totals.totalHoldingsCount
            ? `${uniqueHoldingsCount} unique · ${totals.totalHoldingsCount} active positions`
            : `${totals.totalHoldingsCount} active positions`,
    },
    {
      id: 'cash-balance',
      label: 'Cash Balance',
      value:
        totals.totalCashDisplay !== null
          ? totals.totalCashDisplay
          : null,
      valueCurrency: displayCurrency,
      tone: 'amber',
      icon: DollarSign,
      delta: null,
      deltaPositive: true,
      meta: null,
      cashCadNative: totals.cashCadNative,
      cashUsdNative: totals.cashUsdNative,
    },
  ];

  return (
    <div className={styles.kpiGrid}>
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <article key={card.id} className={styles.kpiCard}>
            <div className={styles.topRow}>
              <span className={styles.label}>{card.label}</span>
              <span className={`${styles.iconBox} ${styles[card.tone]}`} aria-hidden="true">
                <Icon size={17} />
              </span>
            </div>
            <div className={`${styles.primaryValue} tabular-nums`}>
              {card.value !== null && card.value !== undefined ? (
                card.signedValue ? (
                  formatSignedCurrency(card.value, card.valueCurrency)
                ) : (
                  <CurrencyValue value={card.value} currency={card.valueCurrency} animate />
                )
              ) : (
                card.value === null ? 'Unavailable' : 'FX Unavailable'
              )}
            </div>
            <div className={styles.metaRow}>
              {card.delta && (
                <span className={`${card.deltaPositive ? styles.pos : styles.neg} tabular-nums`}>
                  {card.delta}
                </span>
              )}
              <span className="tabular-nums">
                {card.meta ? (
                  card.meta
                ) : card.cashCadNative !== undefined && card.cashUsdNative !== undefined ? (
                  <>
                    <CurrencyValue
                      value={card.cashCadNative}
                      currency="CAD"
                      options={{ showCode: true }}
                      className="mr-1"
                    />
                    <CurrencyValue
                      value={card.cashUsdNative}
                      currency="USD"
                      options={{ showCode: true }}
                    />
                  </>
                ) : card.metaCurrency ? (
                  <>
                    <CurrencyValue
                      value={card.metaCurrency === 'CAD' ? card.holdingsCadNative : card.holdingsUsdNative}
                      currency={card.metaCurrency}
                      options={{ showCode: true }}
                      className="mr-1"
                    />
                    {card.metaCurrency2 && (
                      <CurrencyValue
                        value={card.metaCurrency2 === 'CAD' ? card.holdingsCadNative : card.holdingsUsdNative}
                        currency={card.metaCurrency2}
                        options={{ showCode: true }}
                      />
                    )}
                  </>
                ) : (
                  ''
                )}
              </span>
            </div>
          </article>
        );
      })}
    </div>
  );
}
