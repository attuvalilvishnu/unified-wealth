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
 * Serializes rows to CSV and triggers a browser file download. `lead` is optional lines (arrays
 * of cells) written before the table, such as the details of what it is about.
 */
export function downloadCsv(filename, headers, rows, lead = []) {
  const headerLine = headers.map((h) => escapeCsvCell(h.label)).join(',');
  const bodyLines = rows.map((row) =>
    headers.map((h) => escapeCsvCell(typeof h.value === 'function' ? h.value(row) : row[h.key])).join(',')
  );
  const leadLines = lead.map((cells) => cells.map(escapeCsvCell).join(','));
  const csv = [...leadLines, headerLine, ...bodyLines].join('\n');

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
