'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Loader2 } from 'lucide-react';
import styles from './FilingHelperModal.module.css';

// Phones and tablets: their browsers don't show a PDF inside a page (iPhone shows part of the
// first page, Android nothing), so the pages are drawn as pictures there.
const SMALL_OR_TOUCH = '(max-width: 768px), (pointer: coarse)';
const subscribe = (onChange) => {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const query = window.matchMedia(SMALL_OR_TOUCH);
  query.addEventListener?.('change', onChange);
  return () => query.removeEventListener?.('change', onChange);
};
const isPhone = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(SMALL_OR_TOUCH).matches : false);

/** A PDF made in the browser (`url` is its blob address), shown so it reads on any screen. */
export function PdfPreview({ url, title }) {
  const phone = useSyncExternalStore(subscribe, isPhone, () => false);
  if (!phone) return <iframe className={styles.pdf} src={url} title={title} />;
  return <PdfPages key={url} url={url} title={title} />;
}

function PdfPages({ url, title }) {
  const [pages, setPages] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const data = new Uint8Array(await (await fetch(url)).arrayBuffer());
        // Loaded only here, when a phone opens a preview
        const { getDocumentProxy } = await import('unpdf');
        const pdf = await getDocumentProxy(data);
        const drawn = [];
        for (let number = 1; number <= pdf.numPages; number += 1) {
          // Drawn on a canvas at twice the size, so the text stays sharp when zoomed
          const page = await pdf.getPage(number);
          const viewport = page.getViewport({ scale: 2 });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
          drawn.push(canvas.toDataURL('image/png'));
          if (live) setPages([...drawn]);
        }
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [url]);

  if (failed) {
    return (
      <p className={styles.pdfFallback}>
        This phone can&apos;t show the preview here.{' '}
        <a href={url} target="_blank" rel="noreferrer">
          Open the PDF
        </a>
      </p>
    );
  }
  return (
    <div className={styles.pdfPages} role="document" aria-label={title} aria-busy={!pages}>
      {(pages || []).map((src, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={i} src={src} alt={`Page ${i + 1}`} className={styles.pdfPage} />
      ))}
      {!pages && (
        <span className={styles.pdfLoading}>
          <Loader2 size={16} className={styles.spin} aria-hidden="true" /> Drawing the pages…
        </span>
      )}
    </div>
  );
}
