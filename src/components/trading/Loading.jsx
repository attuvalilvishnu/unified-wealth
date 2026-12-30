'use client';

import { Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { SkeletonCard } from '@/components/common/Skeleton';
import styles from './Loading.module.css';

// A wait shorter than this shows nothing: a loader that flashes for a moment looks worse than none
const DELAY_MS = 1000;

function useShown(delay = DELAY_MS) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(true), delay);
    return () => window.clearTimeout(timer);
  }, [delay]);
  return shown;
}

/** What the page is reading, with a spinner and the shape of what is coming (two cards). */
export function Loading({ text, cards = 2 }) {
  const shown = useShown();
  if (!shown) return null;
  return (
    <div className={styles.loading}>
      <p className={styles.status} role="status">
        <Loader2 size={16} className={styles.spin} aria-hidden="true" />
        {text}
      </p>
      <div className={cards > 1 ? styles.cards : undefined}>
        {Array.from({ length: cards }, (_, i) => (
          <SkeletonCard key={i} height={260} />
        ))}
      </div>
    </div>
  );
}

/** A small "Updating…" beside the version switch while a version's latest figures load. */
export function Updating() {
  const shown = useShown();
  if (!shown) return null;
  return (
    <span className={styles.updating} role="status">
      <Loader2 size={14} className={styles.spin} aria-hidden="true" />
      Updating…
    </span>
  );
}

/** A spinner with a line of text, for a short wait inside a panel. */
export function Busy({ text }) {
  const shown = useShown();
  if (!shown) return null;
  return (
    <span className={styles.status} role="status">
      <Loader2 size={16} className={styles.spin} aria-hidden="true" />
      {text}
    </span>
  );
}
