'use client';

import { isPhotoFile, isReadablePhoto, readPhotoText } from './readPhoto';

/**
 * The text of a receipt or certificate, read on this device: PDFs with pdf.js (unpdf), photos with
 * the OCR engine served from this app, text files as they are. Nothing is uploaded. Also gives the
 * file's SHA-256 fingerprint, so the same file isn't counted twice.
 */
export async function readDocumentFile(file, { onProgress } = {}) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  const name = String(file.name || '').toLowerCase();
  let text = '';
  if (name.endsWith('.txt') || file.type === 'text/plain') {
    text = new TextDecoder('utf-8').decode(bytes);
  } else if (name.endsWith('.pdf') || file.type === 'application/pdf' || String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-') {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(bytes.slice());
    // The PDF's text, and what was typed into its form fields (a filled-in T2202 page 2)
    const { text: pages } = await extractText(pdf, { mergePages: true });
    const fields = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      for (const annotation of await (await pdf.getPage(number)).getAnnotations()) {
        const value = annotation.fieldValue;
        if (typeof value === 'string' && value.trim()) fields.push(value.trim());
      }
    }
    text = [pages, ...fields].join('\n');
  } else if (isPhotoFile(file)) {
    if (!isReadablePhoto(file)) throw new Error('unreadable-photo');
    text = await readPhotoText(file, { onProgress });
  } else {
    throw new Error('unsupported');
  }
  return { text, fingerprint };
}
