'use client';

import { useState } from 'react';
import styles from './TaxCalculatorClient.module.css';

// Money box: shows 95,000 when idle, plain digits while typing
export function MoneyInput({ value, onChange, error = false }) {
  const [focused, setFocused] = useState(false);
  const raw = value === null || value === undefined ? '' : String(value);
  const num = Number(raw);
  const shown =
    focused || raw === '' || !Number.isFinite(num)
      ? raw
      : num.toLocaleString('en-CA', { maximumFractionDigits: 2 });
  return (
    <div className={`${styles.inputWrap} ${error ? styles.inputWrapError : ''}`}>
      <span className={styles.prefix}>$</span>
      <input
        type="text"
        inputMode="decimal"
        className={`${styles.numberInput} tabular-nums`}
        value={shown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          const cleaned = e.target.value.replace(/[^0-9.]/g, '');
          const [whole, ...rest] = cleaned.split('.');
          onChange(rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole);
        }}
      />
    </div>
  );
}
