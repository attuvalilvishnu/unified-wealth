'use client';

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { usePageScrollLock } from '@/lib/hooks/usePageScrollLock';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import styles from './SettingsPopup.module.css';

const loadView = () => import('./SettingsView').then((module) => ({ default: module.SettingsView }));
const SettingsView = lazy(loadView);

const isPlainClick = (event) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/**
 * Settings as a window over the page in use, which stays as it is behind it. Put `onClickCapture`
 * around the links to /settings, and render `popup`. A new tab still gets the /settings page.
 */
export function useSettingsPopup() {
  const router = useRouter();
  const { user, userLoading, saveProfile } = usePreferences();
  // The id of the part to show first, '' for the top; null while closed.
  const [section, setSection] = useState(null);
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const dialogRef = useRef(null);
  const openedFrom = useRef(null);
  const isOpen = section !== null;

  // Fetched ahead, so that the first tap opens it at once.
  useEffect(() => {
    if (userLoading) return undefined;
    const timer = setTimeout(() => loadView().catch(() => {}), 1500);
    return () => clearTimeout(timer);
  }, [userLoading]);

  const close = useCallback(() => {
    setSection(null);
    if (window.history.state?.uwSettings) window.history.back();
  }, []);

  // The page under it stays still; only the window scrolls
  usePageScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) return undefined;
    const origin = openedFrom.current;
    const onKey = (event) => {
      if (event.key === 'Escape') close();
    };
    // The back button or gesture closes the window, and stays on the page.
    const onBack = () => setSection(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('popstate', onBack);
    dialogRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('popstate', onBack);
      if (origin?.isConnected) origin.focus();
    };
  }, [isOpen, close]);

  const open = (nextSection) => {
    openedFrom.current = document.activeElement;
    window.history.pushState({ uwSettings: true }, '', window.location.href);
    setSection(nextSection);
    setFailed(false);
    // What was loaded before is shown meanwhile.
    fetch('/api/settings')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Not loaded'))))
      .then(setData)
      .catch(() => setFailed(true));
  };

  const onClickCapture = (event) => {
    const link = event.target.closest?.('a[href^="/settings"]');
    if (!link || userLoading || !isPlainClick(event)) return;
    if (window.location.pathname === '/settings') return;
    // The link does not navigate then, but its own click handler still runs.
    event.preventDefault();
    open(link.hash.slice(1));
  };

  /** A link in the window closes it, and takes its place in the history. */
  const followLink = (event) => {
    const link = event.target.closest?.('a[href^="/"]');
    if (!link || !isPlainClick(event)) return;
    event.preventDefault();
    setSection(null);
    router.replace(link.getAttribute('href'));
  };

  const popup = isOpen
    ? createPortal(
        <div
          className={styles.backdrop}
          onClick={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div
            ref={dialogRef}
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-label="Settings"
            tabIndex={-1}
            onClickCapture={followLink}
          >
            <Suspense
              fallback={
                <div className={styles.loading}>
                  <span role="status">Loading…</span>
                  <button type="button" onClick={close} aria-label="Close settings">
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>
              }
            >
              <SettingsView
                connections={data?.connections}
                csvHistory={data?.csvHistory}
                craImports={data?.craImports}
                loadingNote={data ? '' : failed ? 'Could not load. Close and try again.' : 'Loading…'}
                section={section}
                onClose={close}
                onSavePreferences={user?.id ? saveProfile : undefined}
              />
            </Suspense>
          </div>
        </div>,
        document.body
      )
    : null;

  return { onClickCapture, popup };
}
