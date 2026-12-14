import styles from './Badge.module.css';

export function Badge({ tone = 'neutral', dot = false, className = '', children }) {
  return (
    <span className={`${styles.badge} ${styles[tone] || styles.neutral} ${className}`}>
      {dot && <span className={styles.dot} aria-hidden="true" />}
      {children}
    </span>
  );
}
