
'use client';

import { useEffect, useRef, useState } from 'react';
import { formatCurrency, HIDDEN_AMOUNT } from '@/utils/format';
import { usePreferences } from '@/components/layout/PreferencesContext';

export function CurrencyValue({
  value,
  currency,
  options = {},
  className = '',
  fallback = '—',
  children,
  animate = true,
}) {
  const { displayCurrency, hideBalances } = usePreferences();
  const effectiveCurrency = currency || displayCurrency;
  const [isUpdating, setIsUpdating] = useState(false);
  const prevCurrencyRef = useRef(effectiveCurrency);

  useEffect(() => {
    if (!animate) return;
    if (prevCurrencyRef.current !== effectiveCurrency) {
      setIsUpdating(true);
      // Brief pause to show the transition
      const timer = setTimeout(() => {
        setIsUpdating(false);
      }, 220);
      prevCurrencyRef.current = effectiveCurrency;
      return () => clearTimeout(timer);
    }
  }, [effectiveCurrency, animate]);

  // If children provided, use it directly (for custom formatted content)
  if (children !== undefined) {
    return (
      <span
        className={`currency-value ${className} ${isUpdating ? 'is-updating' : ''}`}
        aria-live="polite"
      >
        {children}
      </span>
    );
  }

  const formatted = hideBalances
    ? HIDDEN_AMOUNT
    : formatCurrency(value, effectiveCurrency, options);

  // Determine if positive/negative for semantic coloring
  const num = Number(value);
  const isPositive = num > 0;
  const isNegative = num < 0;

  return (
    <span
      className={`currency-value tabular-nums ${className} ${isUpdating ? 'is-updating' : ''} ${
        isPositive ? 'is-positive' : isNegative ? 'is-negative' : ''
      }`}
      aria-live="polite"
    >
      {formatted || fallback}
    </span>
  );
}