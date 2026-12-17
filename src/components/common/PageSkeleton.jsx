import styles from './PageSkeleton.module.css';

export function PageSkeleton() {
  return (
    <div className={styles.page} aria-busy="true" aria-label="Loading page">
      <div className={styles.header}>
        <div className={`${styles.shimmer} ${styles.titleBar}`} />
        <div className={`${styles.shimmer} ${styles.subBar}`} />
      </div>

      <div className={styles.kpiGrid}>
        <div className={`${styles.shimmer} ${styles.kpiCard}`} />
        <div className={`${styles.shimmer} ${styles.kpiCard}`} />
        <div className={`${styles.shimmer} ${styles.kpiCard}`} />
        <div className={`${styles.shimmer} ${styles.kpiCard}`} />
      </div>

      <div className={styles.chartRow}>
        <div className={`${styles.shimmer} ${styles.chartCard}`} />
        <div className={`${styles.shimmer} ${styles.chartCard}`} />
      </div>
    </div>
  );
}
