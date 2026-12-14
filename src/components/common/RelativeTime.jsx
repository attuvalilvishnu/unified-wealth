'use client';

import { useSyncExternalStore } from 'react';
import { formatRelativeTime } from '@/utils/format';

let currentNow = Date.now();
const listeners = new Set();
let timer = null;

function subscribe(callback) {
  listeners.add(callback);
  if (!timer && typeof window !== 'undefined') {
    currentNow = Date.now();
    timer = window.setInterval(() => {
      currentNow = Date.now();
      listeners.forEach((fn) => fn());
    }, 60000);
  }
  return () => {
    listeners.delete(callback);
    if (listeners.size === 0 && timer) {
      window.clearInterval(timer);
      timer = null;
    }
  };
}

function getSnapshot() {
  return currentNow;
}

function getServerSnapshot() {
  return null;
}

export function RelativeTime({ date }) {
  const nowMs = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return <span>{formatRelativeTime(date, nowMs)}</span>;
}
