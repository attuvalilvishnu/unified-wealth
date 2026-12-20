export function cleanAccountLabel(acct) {
  if (acct?.nickname && String(acct.nickname).trim()) {
    return String(acct.nickname).trim();
  }
  const rawType = String(acct.accountType || '').trim();
  const upper = rawType.toUpperCase();
  if (upper === 'TFSA' || upper === 'RRSP' || upper === 'FHSA' || upper === 'RESP') {
    return upper;
  }
  if (upper === 'PERSONAL') return 'Personal';
  if (upper === 'MSB') return 'Cash & Save';
  if (upper === 'CRYPTO') return 'Crypto';
  const stripped = String(acct.accountName || '')
    .replace(/^Wealthsimple\s+Trade\s+/i, '')
    .replace(/^Individual\s+/i, '')
    .trim();
  return stripped || rawType || 'Investment';
}

export function formatAccountBrokerLabel(acct) {
  const broker = acct?.brokerageName || acct?.brokerage || 'Unknown broker';
  const accountType = acct?.accountType || 'Investment account';
  return `${broker} - ${accountType}`;
}
