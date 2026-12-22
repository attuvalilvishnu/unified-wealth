'use client';

// Reads the text of a photo on the device, with the OCR engine served from this app
// (public/tesseract). The photo never leaves the device.

const PHOTO_TYPES = /^image\/(jpeg|png|webp|gif|bmp)$/i;
const PHOTO_NAMES = /\.(jpe?g|png|webp|gif|bmp)$/i;

/** Whether a file is a photo or screenshot, as opposed to a PDF or text. */
export function isPhotoFile(file) {
  return /^image\//i.test(file?.type || '') || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file?.name || '');
}

/** Whether the browser can read this photo (HEIC from an iPhone usually cannot be). */
export function isReadablePhoto(file) {
  return PHOTO_TYPES.test(file?.type || '') || PHOTO_NAMES.test(file?.name || '');
}

/**
 * The text in a photo. Read as a page first, then as scattered boxes when `enough(text)` says the
 * first reading missed something; the readings are joined. onProgress gets 0-100.
 */
export async function readPhotoText(file, { onProgress, enough } = {}) {
  const { createWorker } = await import('tesseract.js');
  let pass = 0;
  const passes = 2;
  const worker = await createWorker('eng', 1, {
    workerPath: '/tesseract/worker.min.js',
    corePath: '/tesseract/',
    langPath: '/tesseract',
    logger: (m) => {
      if (m?.status === 'recognizing text' && onProgress) {
        onProgress(Math.round(((pass + (m.progress || 0)) / passes) * 100));
      }
    },
  });
  try {
    const texts = [];
    // 3: a page of text. 11: sparse text, for a tilted or folded slip.
    for (const mode of ['3', '11']) {
      await worker.setParameters({ tessedit_pageseg_mode: mode });
      const { data } = await worker.recognize(file);
      texts.push(data?.text || '');
      pass += 1;
      if (enough && enough(texts.join('\n'))) break;
    }
    onProgress?.(100);
    return texts.join('\n');
  } finally {
    await worker.terminate();
  }
}
