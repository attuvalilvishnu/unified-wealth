import { PageHeader } from './PageHeader';
import styles from './PageSkeleton.module.css';

/** A turning circle, for a part of a page that is still loading. */
export function LoadingSpinner({ label = 'Loading', size = 'small' }) {
  return (
    <div className={`${styles.spinnerArea} ${styles[size]}`} role="progressbar" aria-label={label}>
      <span className={styles.spinner} />
    </div>
  );
}

/**
 * Shown while a page loads: its own title and a turning circle, no grey boxes.
 * Without a title (a page whose name is in its data) only the circle shows.
 */
export function PageSkeleton({ title, subtitle }) {
  return (
    <div
      className={styles.page}
      aria-busy="true"
      aria-label={title ? `Loading ${title}` : 'Loading page'}
    >
      {title && <PageHeader title={title} subtitle={subtitle} />}
      <LoadingSpinner size="large" />
    </div>
  );
}
