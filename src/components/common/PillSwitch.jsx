import styles from './PillSwitch.module.css';

/** A choice between a few short options: [[value, label]], or [value, label, count] for a count beside it. */
export function PillSwitch({ label, value, options, onChange, disabled = false, className = '' }) {
  return (
    <div className={`${styles.switch} ${className}`} role="group" aria-label={label}>
      {options.map(([option, text, count]) => (
        <button
          key={text}
          type="button"
          aria-pressed={value === option}
          disabled={disabled}
          className={`${styles.option} ${value === option ? styles.active : ''}`}
          onClick={() => {
            if (value !== option) onChange(option);
          }}
        >
          {text}
          {count != null && <span className={`${styles.count} tabular-nums`}>{count}</span>}
        </button>
      ))}
    </div>
  );
}
