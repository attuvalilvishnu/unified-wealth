export function maskAccountNumber(accountNumber) {
  if (!accountNumber) return '';
  const s = String(accountNumber);
  // Already masked — return as-is
  if (/^\*+/.test(s)) return s;
  // Keep last 4 digits visible, mask the rest with '*'
  if (s.length <= 4) return s;
  return '*'.repeat(Math.max(0, s.length - 4)) + s.slice(-4);
}