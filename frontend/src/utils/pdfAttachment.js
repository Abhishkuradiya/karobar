const MAX_EXTRACTED_TEXT_LENGTH = 100000;
const MAX_RENDERED_PAGES = 3;
const MAX_PAGE_WIDTH = 1400;

function formatPdfTextItems(items = []) {
  const lines = [];
  let currentLine = '';

  items.forEach((item) => {
    const str = typeof item?.str === 'string' ? item.str : '';
    if (str) {
      currentLine += currentLine && !currentLine.endsWith(' ') && !str.startsWith(' ') ? ` ${str}` : str;
    }
    if (item?.hasEOL) {
      const trimmed = currentLine.trim();
      if (trimmed) lines.push(trimmed);
      currentLine = '';
    }
  });

  if (currentLine.trim()) {
    lines.push(currentLine.trim());
  }

  return lines.join('\n');
}

async function toUint8Array(input) {
  if (!input) return null;
  if (input instanceof Uint8Array) return input.slice();
  if (input instanceof ArrayBuffer) return new Uint8Array(input.slice(0));
  if (typeof input.arrayBuffer === 'function') {
    return new Uint8Array(await input.arrayBuffer());
  }
  return null;
}

/**
 * Extract readable text and rendered JPEG page images from a PDF File or byte array in the browser.
 * Falls back cleanly to empty output if PDF.js cannot run or the PDF fails to parse.
 */
export async function extractPdfClientContent(input) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !input) {
    return { text: '', pageImages: [] };
  }

  let loadingTask = null;
  let pdfDocument = null;
  try {
    const [pdfjsLib, workerModule, bytes] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.min.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
      toUint8Array(input),
    ]);

    if (!bytes?.byteLength) {
      return { text: '', pageImages: [] };
    }

    if (workerModule?.default) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
    }

    loadingTask = pdfjsLib.getDocument({
      data: bytes,
      useSystemFonts: true,
    });
    pdfDocument = await loadingTask.promise;

    const totalPages = Math.min(pdfDocument.numPages || 0, 8);
    const textPages = [];
    const pageImages = [];

    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
      const page = await pdfDocument.getPage(pageNumber);
      try {
        const textContent = await page.getTextContent();
        const pageText = formatPdfTextItems(textContent?.items);
        if (pageText) {
          textPages.push(`[Page ${pageNumber}]\n${pageText}`);
        }

        if (pageNumber <= MAX_RENDERED_PAGES) {
          const baseViewport = page.getViewport({ scale: 1 });
          const scale = baseViewport.width > 0
            ? Math.min(2, Math.max(1, MAX_PAGE_WIDTH / baseViewport.width))
            : 1.5;
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(viewport.width));
          canvas.height = Math.max(1, Math.round(viewport.height));

          const context = canvas.getContext('2d', { alpha: false });
          if (context) {
            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, canvas.width, canvas.height);
          }

          await page.render({ canvas, viewport }).promise;
          const jpegUrl = canvas.toDataURL('image/jpeg', 0.85);
          if (jpegUrl.startsWith('data:image/jpeg;base64,')) {
            pageImages.push(jpegUrl);
          }
          canvas.width = 0;
          canvas.height = 0;
        }
      } finally {
        if (typeof page?.cleanup === 'function') {
          page.cleanup();
        }
      }
    }

    return {
      text: textPages.join('\n\n').slice(0, MAX_EXTRACTED_TEXT_LENGTH),
      pageImages,
    };
  } catch {
    return { text: '', pageImages: [] };
  } finally {
    try {
      if (typeof pdfDocument?.cleanup === 'function') {
        await Promise.resolve(pdfDocument.cleanup()).catch(() => {});
      }
      if (typeof loadingTask?.destroy === 'function') {
        await Promise.resolve(loadingTask.destroy()).catch(() => {});
      }
    } catch {
      // Never allow PDF resource cleanup to reject an already-extracted document.
    }
  }
}
