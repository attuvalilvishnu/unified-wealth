import styles from './CurrencySwitch.module.css';

/** CAD / USD switch for the amounts on a page. */
export function CurrencySwitch({ value, onChange }) {
  return (
    <div className={styles.switch} role="group" aria-label="Display currency">
      {['CAD', 'USD'].map((currency) => (
        <button
          key={currency}
          type="button"
          aria-pressed={value === currency}
          className={`${styles.option} ${value === currency ? styles.active : ''}`}
          onClick={() => onChange(currency)}
        >
          {currency}
        </button>
      ))}
    </div>
  );
}
