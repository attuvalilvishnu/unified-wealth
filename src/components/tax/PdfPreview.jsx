'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Loader2, Maximize2, Minimize2, MoveHorizontal, RectangleVertical, ZoomIn, ZoomOut } from 'lucide-react';
import styles from './FilingHelperModal.module.css';

/**
 * A PDF made in the browser (`url` is its blob address), drawn as pictures, with page thumbnails
 * on the left (not on phones) and zoom. Browsers' own viewers don't read well inside the window:
 * phones show part of the first page or nothing, and desktop ones open too small to read.
 */
export function PdfPreview({ url, title }) {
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
        // Loaded only here, when a preview opens
        const { getDocumentProxy } = await import('unpdf');
        const pdf = await getDocumentProxy(data);
        const drawn = [];
        for (let number = 1; number <= pdf.numPages; number += 1) {
          // Drawn on a canvas at three times the size, so the text stays sharp when zoomed in
          const page = await pdf.getPage(number);
          const viewport = page.getViewport({ scale: 3 });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          // annotationMode 1 (ENABLE) draws filled form fields too, as CRA's forms have them
          await page.render({ canvasContext: canvas.getContext('2d'), viewport, annotationMode: 1 }).promise;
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
        This browser can&apos;t show the preview here.{' '}
        <a href={url} target="_blank" rel="noreferrer">
          Open the PDF
        </a>
      </p>
    );
  }
  return <PdfViewer pages={pages} title={title} />;
}

// 100% fits the page to the width of the window.
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

function PdfViewer({ pages, title }) {
  const scroller = useRef(null);
  const viewer = useRef(null);
  const [zoom, setZoom] = useState(1);
  // 'width' fits a page to the window's width, 'page' shows a whole page; null after zooming by hand
  const [fit, setFit] = useState('width');
  const [full, setFull] = useState(false);
  const [current, setCurrent] = useState(0);
  // Where the reader was, as a share of the whole, so zooming keeps the same place in view.
  const place = useRef(null);
  const zoomTo = (next) => {
    const box = scroller.current;
    if (box) place.current = { top: box.scrollTop / (box.scrollHeight || 1), left: box.scrollLeft / (box.scrollWidth || 1) };
    setZoom(next);
  };
  // The zoom at which a whole page fits in view: the page's height to the window's
  const pageZoom = () => {
    const box = scroller.current;
    const img = box?.querySelector('[data-page]');
    if (!box || !img?.naturalWidth) return 1;
    const aspect = img.naturalWidth / img.naturalHeight;
    return Math.min(1, ((box.clientHeight - 4) * aspect) / box.clientWidth);
  };
  const fitPage = () => {
    setFit('page');
    zoomTo(pageZoom());
    const el = pageEls()[current];
    if (el && scroller.current) scroller.current.scrollTop = el.offsetTop - scroller.current.offsetTop;
  };
  const fitWidth = () => {
    setFit('width');
    zoomTo(1);
  };
  const zoomBy = (direction) => {
    setFit(null);
    const next = direction > 0 ? ZOOMS.find((z) => z > zoom + 0.001) : [...ZOOMS].reverse().find((z) => z < zoom - 0.001);
    if (next) zoomTo(next);
  };
  // A whole page stays whole when the window changes size, or goes full screen
  useEffect(() => {
    const box = scroller.current;
    if (fit !== 'page' || !box || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setZoom(pageZoom()));
    observer.observe(box);
    return () => observer.disconnect();
  }, [fit, pages]);
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === viewer.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const canFullScreen = typeof document !== 'undefined' && Boolean(document.documentElement?.requestFullscreen);
  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else viewer.current?.requestFullscreen?.().catch(() => {});
  };
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || !place.current) return;
    box.scrollTop = place.current.top * box.scrollHeight;
    box.scrollLeft = place.current.left * box.scrollWidth;
    place.current = null;
  }, [zoom]);

  const pageEls = () => [...(scroller.current?.querySelectorAll('[data-page]') || [])];
  const onScroll = () => {
    const box = scroller.current;
    if (!box) return;
    const line = box.getBoundingClientRect().top + box.clientHeight / 3;
    const seen = pageEls().filter((el) => el.getBoundingClientRect().top <= line).length;
    setCurrent(Math.max(0, seen - 1));
  };
  const goTo = (index) => {
    const box = scroller.current;
    const el = pageEls()[index];
    if (!box || !el) return;
    box.scrollTo({ top: el.offsetTop - box.offsetTop - 12, behavior: 'smooth' });
    setCurrent(index);
  };

  const count = pages?.length || 0;
  return (
    <div ref={viewer} className={styles.viewer} role="document" aria-label={title} aria-busy={!pages}>
      <div className={styles.viewerBar}>
        <span className={styles.viewerPage} aria-live="polite">
          {count ? `Page ${current + 1} of ${count}` : ''}
        </span>
        <div className={styles.viewerZoom} role="group" aria-label="Zoom">
          <button type="button" onClick={() => zoomBy(-1)} disabled={zoom <= ZOOMS[0] + 0.001} aria-label="Zoom out">
            <ZoomOut size={16} aria-hidden="true" />
          </button>
          <span className={styles.viewerPercent}>{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => zoomBy(1)} disabled={zoom >= ZOOMS[ZOOMS.length - 1] - 0.001} aria-label="Zoom in">
            <ZoomIn size={16} aria-hidden="true" />
          </button>
          <button type="button" onClick={fitPage} aria-pressed={fit === 'page'} disabled={!count} aria-label="Whole page" title="Whole page">
            <RectangleVertical size={15} aria-hidden="true" />
          </button>
          <button type="button" onClick={fitWidth} aria-pressed={fit === 'width'} aria-label="Fit to width" title="Fit to width">
            <MoveHorizontal size={15} aria-hidden="true" />
          </button>
          {canFullScreen && (
            <button type="button" onClick={toggleFull} aria-pressed={full} aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen' : 'Full screen'}>
              {full ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>
      <div className={styles.viewerBody}>
        {count > 1 && (
          <nav className={styles.thumbs} aria-label="Pages">
            {pages.map((src, i) => (
              <button
                key={i}
                type="button"
                className={styles.thumb}
                aria-current={i === current ? 'page' : undefined}
                aria-label={`Go to page ${i + 1}`}
                onClick={() => goTo(i)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt="" />
                <span>{i + 1}</span>
              </button>
            ))}
          </nav>
        )}
        <div ref={scroller} className={styles.pdfPages} onScroll={onScroll}>
          <div className={styles.pdfStack} style={{ width: `${zoom * 100}%` }}>
            {(pages || []).map((src, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} data-page={i} src={src} alt={`Page ${i + 1}`} className={styles.pdfPage} />
            ))}
            {!pages && (
              <span className={styles.pdfLoading}>
                <Loader2 size={16} className={styles.spin} aria-hidden="true" /> Drawing the pages…
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
