/**
 * Escapes a single CSV cell value (handling quotes, commas, newlines, and formula prefixes).
 */
export function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serializes rows to CSV and triggers a browser file download.
 */
export function downloadCsv(filename, headers, rows) {
  const headerLine = headers.map((h) => escapeCsvCell(h.label)).join(',');
  const bodyLines = rows.map((row) =>
    headers.map((h) => escapeCsvCell(typeof h.value === 'function' ? h.value(row) : row[h.key])).join(',')
  );
  const csv = [headerLine, ...bodyLines].join('\n');

  if (typeof window === 'undefined' || typeof Blob === 'undefined') return csv;

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return csv;
}
