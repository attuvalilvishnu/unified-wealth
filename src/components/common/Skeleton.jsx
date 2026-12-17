
'use client';

import styles from './Skeleton.module.css';

export function Skeleton({ className = '', variant = 'text', width, height }) {
  const baseClass = `${styles.skeleton} ${styles[variant]} ${className}`;
  const style = { width, height };
  return <div className={baseClass} style={style} aria-hidden="true" />;
}

export function SkeletonText({ lines = 1, className = '', width }) {
  return (
    <div className={`${styles.textWrapper} ${className}`} style={{ width }} aria-hidden="true">
      {Array.from({ length: lines }).map((_, i) => (
        <div key={i} className={`${styles.skeleton} ${styles.textLine}`} />
      ))}
    </div>
  );
}

export function SkeletonCard({ className = '', height = 120 }) {
  return (
    <div className={`${styles.skeleton} ${styles.card} ${className}`} style={{ height }} aria-hidden="true" />
  );
}

export function SkeletonAvatar({ className = '', size = 40 }) {
  return (
    <div
      className={`${styles.skeleton} ${styles.avatar} ${className}`}
      style={{ width: size, height: size, borderRadius: '50%' }}
      aria-hidden="true"
    />
  );
}

export function SkeletonTableRow({ columns = 4, className = '' }) {
  return (
    <div className={`${styles.tableRow} ${className}`} aria-hidden="true">
      {Array.from({ length: columns }).map((_, i) => (
        <div key={i} className={`${styles.skeleton} ${styles.tableCell}`} />
      ))}
    </div>
  );
}