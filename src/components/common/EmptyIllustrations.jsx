
'use client';

// Simple, lightweight SVG illustrations for empty states
// All SVGs are inline and ~1KB each

export function BrokerageIllustration() {
  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ opacity: 0.5 }}
    >
      <rect x="10" y="30" width="100" height="60" rx="8" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.4"/>
      <rect x="10" y="30" width="100" height="18" rx="8" fill="currentColor" fillOpacity="0.15"/>
      <circle cx="30" cy="48" r="4" fill="currentColor" fillOpacity="0.3"/>
      <rect x="50" y="55" width="40" height="8" rx="2" fill="currentColor" fillOpacity="0.25"/>
      <rect x="50" y="68" width="25" height="6" rx="2" fill="currentColor" fillOpacity="0.15"/>
      <path d="M25 95 L60 60 L95 95" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.3" strokeLinecap="round" strokeLinejoin="round"/>
      <circle cx="60" cy="60" r="8" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.3" fill="none"/>
      <path d="M60 54 V60 L64 64" stroke="var(--accent-emerald)" strokeWidth="2" strokeLinecap="round"/>
    </svg>
  );
}

export function HoldingsIllustration() {
  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ opacity: 0.5 }}
    >
      <rect x="15" y="25" width="90" height="70" rx="8" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.4"/>
      <path d="M30 55 L50 35 L70 55 L90 35" stroke="var(--accent-emerald)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" opacity="0.8"/>
      <circle cx="50" cy="35" r="4" fill="var(--accent-emerald)" opacity="0.8"/>
      <circle cx="70" cy="55" r="4" fill="var(--accent-blue)" opacity="0.8"/>
      <circle cx="90" cy="35" r="4" fill="var(--accent-purple)" opacity="0.8"/>
      <rect x="30" y="70" width="12" height="12" rx="2" fill="currentColor" fillOpacity="0.15"/>
      <rect x="45" y="70" width="12" height="12" rx="2" fill="currentColor" fillOpacity="0.15"/>
      <rect x="60" y="70" width="12" height="12" rx="2" fill="currentColor" fillOpacity="0.15"/>
    </svg>
  );
}

export function TransactionsIllustration() {
  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ opacity: 0.5 }}
    >
      <rect x="15" y="20" width="90" height="80" rx="8" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.4"/>
      <rect x="25" y="30" width="70" height="10" rx="2" fill="currentColor" fillOpacity="0.15"/>
      <rect x="25" y="45" width="55" height="8" rx="2" fill="currentColor" fillOpacity="0.12"/>
      <rect x="25" y="58" width="65" height="8" rx="2" fill="currentColor" fillOpacity="0.12"/>
      <rect x="25" y="71" width="45" height="8" rx="2" fill="currentColor" fillOpacity="0.1"/>
      <path d="M50 30 L50 85" stroke="var(--accent-emerald)" strokeWidth="2" strokeLinecap="round" opacity="0.8"/>
      <path d="M85 50 L55 50" stroke="var(--accent-emerald)" strokeWidth="2" strokeLinecap="round" opacity="0.8"/>
      <circle cx="50" cy="50" r="6" stroke="var(--accent-emerald)" strokeWidth="2" fill="none" opacity="0.8"/>
      <path d="M46 50 L50 54 L54 46" stroke="var(--accent-emerald)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity="0.8"/>
    </svg>
  );
}

export function PortfolioIllustration() {
  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ opacity: 0.5 }}
    >
      <circle cx="60" cy="55" r="35" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.3"/>
      <path d="M60 20 L60 50 L85 50" stroke="var(--accent-emerald)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.8"/>
      <circle cx="85" cy="50" r="4" fill="var(--accent-emerald)" opacity="0.8"/>
      <ellipse cx="60" cy="85" rx="30" ry="12" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.2"/>
      <path d="M30 85 L90 85" stroke="currentColor" strokeWidth="1" strokeOpacity="0.15" strokeDasharray="4 4"/>
    </svg>
  );
}

export function CsvIllustration() {
  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ opacity: 0.5 }}
    >
      <rect x="15" y="25" width="90" height="70" rx="8" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.4"/>
      <rect x="15" y="25" width="90" height="22" rx="8" fill="currentColor" fillOpacity="0.12"/>
      <text x="60" y="40" textAnchor="middle" dominantBaseline="middle" fontSize="10" fill="currentColor" fillOpacity="0.3" fontFamily="monospace">CSV</text>
      <rect x="30" y="55" width="60" height="8" rx="2" fill="currentColor" fillOpacity="0.18"/>
      <rect x="30" y="68" width="45" height="8" rx="2" fill="currentColor" fillOpacity="0.12"/>
      <rect x="30" y="81" width="55" height="8" rx="2" fill="currentColor" fillOpacity="0.12"/>
      <path d="M75 40 L75 80" stroke="var(--accent-emerald)" strokeWidth="2" strokeLinecap="round" opacity="0.8"/>
      <path d="M50 55 L100 55" stroke="var(--accent-emerald)" strokeWidth="2" strokeLinecap="round" opacity="0.8"/>
    </svg>
  );
}