'use client';

import Image from 'next/image';
import { useState } from 'react';
import { formatSymbol } from '@/utils/format';
import styles from './InstrumentLogo.module.css';

const VALID_SYMBOL_RE = /^[A-Z0-9][A-Z0-9.-]{0,24}$/;
const SKIP_LOGO_SYMBOLS = new Set(['CASH', 'CAD', 'USD', 'OTHER']);

export function getCandidateLogoUrls(symbol, assetType) {
  const rawSymbol = String(symbol || '').trim().toUpperCase();
  const baseSymbol = formatSymbol(rawSymbol);
  const kind = String(assetType || '').trim().toLowerCase();

  if (kind === 'cash' || SKIP_LOGO_SYMBOLS.has(baseSymbol) || SKIP_LOGO_SYMBOLS.has(rawSymbol)) {
    return [];
  }

  if (kind === 'crypto') {
    const cryptoSymbol = rawSymbol.split(/[/-]/)[0];
    if (!VALID_SYMBOL_RE.test(cryptoSymbol)) return [];
    return [`https://logoapi.sh/crypto/${encodeURIComponent(cryptoSymbol)}.svg`];
  }

  const candidates = [];
  if (VALID_SYMBOL_RE.test(rawSymbol)) {
    candidates.push(`https://logoapi.sh/ticker/${encodeURIComponent(rawSymbol)}.svg`);
  }
  if (baseSymbol && baseSymbol !== rawSymbol && VALID_SYMBOL_RE.test(baseSymbol)) {
    candidates.push(`https://logoapi.sh/ticker/${encodeURIComponent(baseSymbol)}.svg`);
  }
  return candidates;
}

export function InstrumentLogo({
  symbol,
  assetType,
  securityName,
  size = 40,
  className = '',
  useExternalLogo = true,
}) {
  const candidates = useExternalLogo ? getCandidateLogoUrls(symbol, assetType) : [];
  const candidateKey = candidates.join('|');
  const [attempt, setAttempt] = useState({ key: '', index: 0 });
  const [loadedUrl, setLoadedUrl] = useState('');
  const activeIndex = attempt.key === candidateKey ? attempt.index : 0;
  const logoUrl = candidates[activeIndex] || null;
  const isImageLoaded = Boolean(logoUrl) && loadedUrl === logoUrl;
  const ticker = formatSymbol(symbol);
  const label = securityName || ticker || 'Investment';
  const fallbackText = (ticker || '?').slice(0, 4);
  const fallbackFontSize =
    fallbackText.length >= 4
      ? Math.max(7, Math.min(10, Math.round(size * 0.25)))
      : fallbackText.length === 3
        ? Math.max(8, Math.min(11, Math.round(size * 0.3)))
        : Math.max(9, Math.min(12, Math.round(size * 0.36)));

  return (
    <span
      className={`${styles.logo} ${isImageLoaded ? styles.logoWithImage : ''} ${className}`.trim()}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${label} logo`}
      title={label}
    >
      {!isImageLoaded && (
        <span
          className={styles.fallback}
          style={{ fontSize: fallbackFontSize }}
          aria-hidden="true"
        >
          {fallbackText}
        </span>
      )}
      {logoUrl && (
        <Image
          // A fresh image for each try, so a failed one does not stop the next from loading
          key={logoUrl}
          src={logoUrl}
          alt=""
          fill
          sizes={`${size}px`}
          unoptimized
          className={`${styles.image} ${isImageLoaded ? styles.imageLoaded : ''}`.trim()}
          onLoad={() => setLoadedUrl(logoUrl)}
          onError={() => setAttempt({ key: candidateKey, index: activeIndex + 1 })}
        />
      )}
    </span>
  );
}
