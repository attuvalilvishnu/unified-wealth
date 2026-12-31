import styles from './DividendsView.module.css';

/** "Show all (n)" under a list cut to its first few, and "Show less" once open. */
export function ShowAllButton({ total, limit, open, onToggle }) {
  if (total <= limit) return null;
  return (
    <button type="button" className={styles.showAll} aria-expanded={open} onClick={onToggle}>
      {open ? 'Show less' : `Show all (${total})`}
    </button>
  );
}
