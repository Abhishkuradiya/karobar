import { extractPdfClientContent } from './pdfAttachment.js';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_CHARS = 120000;
const MAX_IMAGE_DIMENSION = 2000;
const VISION_SAFE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'svg', 'ico', 'jfif', 'tif', 'tiff', 'heic', 'heif']);
const SPREADSHEET_EXTENSIONS = new Set(['xlsx', 'xls', 'xlsm', 'xlsb', 'ods']);
const ZIP_DOC_EXTENSIONS = new Set(['docx', 'odt']);
const TEXT_EXTENSIONS = new Set(['txt', 'csv', 'tsv', 'json', 'md', 'xml', 'html', 'htm', 'log', 'eml']);

const SPREADSHEET_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.ms-excel.sheet.macroenabled.12',
  'application/vnd.ms-excel.sheet.binary.macroenabled.12',
  'application/vnd.oasis.opendocument.spreadsheet',
]);

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ODT_MIME = 'application/vnd.oasis.opendocument.text';

export function uint8ArrayToBase64(bytes) {
  const chunkSize = 0x2000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function uint8ArrayToDataUrl(bytes, mimeType = 'application/octet-stream') {
  return `data:${mimeType};base64,${uint8ArrayToBase64(bytes)}`;
}

export async function readFileBytes(file) {
  if (typeof file?.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result));
    reader.onerror = () => reject(reader.error || new Error('Could not read the selected file.'));
    reader.readAsArrayBuffer(file);
  });
}

export function stripRtfText(rtf) {
  let text = String(rtf || '');
  text = text.replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|header|footer|headerl|headerr|headerf|footerl|footerr|footerf)[\s\S]*?\}/gi, ' ');
  text = text.replace(/\\par[d]?|\\line\b/gi, '\n');
  text = text.replace(/\\tab\b/gi, '\t');
  text = text.replace(/\\'([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  text = text.replace(/\\u(-?\d+)\??/gi, (_, code) => {
    const num = Number(code);
    return String.fromCharCode(num < 0 ? num + 65536 : num);
  });
  text = text.replace(/\\[a-z]+-?\d* ?/gi, '');
  text = text.replace(/[{}]/g, '');
  text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  return text.trim();
}

export async function extractSpreadsheetText(bytes) {
  const XLSX = await import('xlsx');
  const workbook = XLSX.read(bytes, { type: 'array', cellDates: true, raw: false });
  const parts = [];

  workbook.SheetNames.slice(0, 10).forEach((sheetName) => {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) return;
    const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).trim();
    if (csv) {
      parts.push(`[Sheet: ${sheetName}]\n${csv}`);
    }
  });

  return parts.join('\n\n').slice(0, MAX_TEXT_CHARS);
}

function readZipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return [];

  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const decoder = new TextDecoder('utf-8');
  const entries = [];
  let cursor = cdOffset;

  for (let idx = 0; idx < totalEntries && cursor + 46 <= bytes.length; idx += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const fileNameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + fileNameLen));

    cursor += 46 + fileNameLen + extraLen + commentLen;
    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      continue;
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const payload = bytes.subarray(dataStart, dataStart + compressedSize);
    entries.push({ name, compressionMethod, payload });
  }

  return entries;
}

async function inflateZipEntry(entry) {
  if (entry.compressionMethod === 0) {
    return new TextDecoder('utf-8').decode(entry.payload);
  }
  if (entry.compressionMethod === 8 && typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([entry.payload]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).text();
  }
  return '';
}

export function extractTextFromDocumentXml(xmlText, format = 'docx') {
  const xml = String(xmlText || '');
  if (!xml) return '';

  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(xml, 'text/xml');
      if (format === 'docx') {
        const blocks = [];
        const walk = (node) => {
          if (!node || node.nodeType !== 1) return;
          const local = node.localName;
          if (local === 'tbl') {
            const rows = Array.from(node.children).filter((child) => child.localName === 'tr');
            rows.forEach((row) => {
              const cells = Array.from(row.children)
                .filter((child) => child.localName === 'tc')
                .map((cell) => (cell.textContent || '').replace(/\s+/g, ' ').trim())
                .filter(Boolean);
              if (cells.length) blocks.push(cells.join(' | '));
            });
            return;
          }
          if (local === 'p') {
            const line = (node.textContent || '').replace(/\s+/g, ' ').trim();
            if (line) blocks.push(line);
            return;
          }
          Array.from(node.children).forEach(walk);
        };
        walk(doc.documentElement);
        if (blocks.length) return blocks.join('\n');
      } else {
        const lines = Array.from(doc.getElementsByTagName('*'))
          .filter((el) => el.localName === 'p' || el.localName === 'h' || el.localName === 'table-row')
          .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
          .filter(Boolean);
        if (lines.length) return lines.join('\n');
      }
    } catch {
      // Fallback to tag-stripping below if DOMParser rejects malformed XML.
    }
  }

  return xml
    .replace(/<\/(?:w:p|text:p|text:h)>\s*(?=<\/(?:w:tc|table:table-cell)>)/gi, '')
    .replace(/<\/(?:w:tc|table:table-cell)>\s*(?=<\/(?:w:tr|table:table-row)>)/gi, '')
    .replace(/<\/(?:w:tc|table:table-cell)>/gi, ' | ')
    .replace(/<\/(?:w:p|w:tr|text:p|text:h|table:table-row)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+|[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function extractWordDocumentText(bytes, ext) {
  const entries = readZipEntries(bytes);
  const targets = ext === 'odt'
    ? entries.filter((entry) => entry.name === 'content.xml')
    : entries.filter((entry) => /^word\/(?:document|header\d*|footer\d*)\.xml$/i.test(entry.name));

  const chunks = [];
  for (const entry of targets) {
    const xml = await inflateZipEntry(entry);
    const extracted = extractTextFromDocumentXml(xml, ext);
    if (extracted) chunks.push(extracted);
  }
  return chunks.join('\n\n').slice(0, MAX_TEXT_CHARS);
}

async function rasterizeImageBlobToCanvas(blob, preferPng = false) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: preferPng });
  let source = null;
  let objectUrl = '';

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        source = await createImageBitmap(blob);
      } catch {
        source = null;
      }
    }

    if (!source) {
      objectUrl = URL.createObjectURL(blob);
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Image decode failed.'));
        img.src = objectUrl;
      });
    }

    const naturalWidth = source.width || source.naturalWidth || 0;
    const naturalHeight = source.height || source.naturalHeight || 0;
    if (!naturalWidth || !naturalHeight) {
      throw new Error('Image dimensions could not be read.');
    }

    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(naturalWidth, naturalHeight));
    canvas.width = Math.max(1, Math.round(naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(naturalHeight * scale));

    if (!preferPng && context) {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context?.drawImage(source, 0, 0, canvas.width, canvas.height);

    const pngUrl = preferPng ? canvas.toDataURL('image/png') : '';
    if (pngUrl && pngUrl.length < 3_500_000) {
      return { mimeType: 'image/png', data: pngUrl };
    }
    return { mimeType: 'image/jpeg', data: canvas.toDataURL('image/jpeg', 0.9) };
  } finally {
    if (typeof source?.close === 'function') {
      source.close();
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}

function guessMimeFromExtension(ext, fallback = 'application/octet-stream') {
  const map = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    jfif: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    avif: 'image/avif',
    bmp: 'image/bmp',
    svg: 'image/svg+xml',
    pdf: 'application/pdf',
    csv: 'text/csv',
    tsv: 'text/tab-separated-values',
    txt: 'text/plain',
    json: 'application/json',
    xml: 'application/xml',
    html: 'text/html',
    htm: 'text/html',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xls: 'application/vnd.ms-excel',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    docx: DOCX_MIME,
    odt: ODT_MIME,
    rtf: 'application/rtf',
  };
  return map[ext] || fallback;
}

export async function prepareClientAttachment(file) {
  if (!file) {
    throw new Error('Select a file to attach.');
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error('Upload a document or image under 8 MB.');
  }
  if (file.size === 0) {
    throw new Error('The selected file is empty.');
  }

  const mime = (file.type || '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const bytes = await readFileBytes(file);
  if (!bytes?.byteLength) {
    throw new Error('The selected file could not be read.');
  }

  const isPdf = mime === 'application/pdf' || ext === 'pdf';
  if (isPdf) {
    const dataUrl = uint8ArrayToDataUrl(bytes, 'application/pdf');
    const pdfContent = await extractPdfClientContent(bytes);
    return {
      kind: 'document',
      name: file.name,
      mimeType: 'application/pdf',
      data: dataUrl,
      text: pdfContent.text,
      pageImages: pdfContent.pageImages,
    };
  }

  const isImage = mime.startsWith('image/') || IMAGE_EXTENSIONS.has(ext);
  if (isImage) {
    const effectiveMime = guessMimeFromExtension(ext, mime || 'image/jpeg');
    if (VISION_SAFE_MIMES.has(effectiveMime) && bytes.byteLength <= 3 * 1024 * 1024) {
      return {
        kind: 'image',
        name: file.name,
        mimeType: effectiveMime,
        data: uint8ArrayToDataUrl(bytes, effectiveMime),
      };
    }
    try {
      const converted = await rasterizeImageBlobToCanvas(new Blob([bytes], { type: effectiveMime }), effectiveMime === 'image/png' || effectiveMime === 'image/svg+xml');
      return {
        kind: 'image',
        name: file.name,
        mimeType: converted.mimeType,
        data: converted.data,
      };
    } catch {
      throw new Error(`Your browser cannot decode "${file.name}". Please convert it to JPG, PNG, WebP, or PDF and try again.`);
    }
  }

  const isSpreadsheet = SPREADSHEET_MIMES.has(mime) || SPREADSHEET_EXTENSIONS.has(ext);
  if (isSpreadsheet) {
    const text = await extractSpreadsheetText(bytes);
    if (!text) {
      throw new Error('The uploaded spreadsheet has no readable rows or cells.');
    }
    return {
      kind: 'document',
      name: file.name,
      mimeType: guessMimeFromExtension(ext, mime || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
      text,
    };
  }

  const isZipDoc = mime === DOCX_MIME || mime === ODT_MIME || ZIP_DOC_EXTENSIONS.has(ext);
  if (isZipDoc) {
    const text = await extractWordDocumentText(bytes, ext || (mime === ODT_MIME ? 'odt' : 'docx'));
    if (text) {
      return {
        kind: 'document',
        name: file.name,
        mimeType: guessMimeFromExtension(ext, mime || DOCX_MIME),
        text,
      };
    }
    return {
      kind: 'document',
      name: file.name,
      mimeType: guessMimeFromExtension(ext, mime || DOCX_MIME),
      data: uint8ArrayToDataUrl(bytes, guessMimeFromExtension(ext, mime || DOCX_MIME)),
    };
  }

  const isRtf = mime === 'application/rtf' || mime === 'text/rtf' || ext === 'rtf';
  if (isRtf) {
    const raw = new TextDecoder('utf-8').decode(bytes);
    const text = stripRtfText(raw).slice(0, MAX_TEXT_CHARS);
    if (!text) {
      throw new Error('The uploaded RTF document has no readable text.');
    }
    return {
      kind: 'document',
      name: file.name,
      mimeType: 'text/plain',
      text,
    };
  }

  const isText = mime.startsWith('text/')
    || ['application/json', 'application/csv', 'application/xml'].includes(mime)
    || TEXT_EXTENSIONS.has(ext);
  if (isText) {
    const text = new TextDecoder('utf-8').decode(bytes).trim().slice(0, MAX_TEXT_CHARS);
    if (!text) {
      throw new Error('The uploaded document has no readable text.');
    }
    return {
      kind: 'document',
      name: file.name,
      mimeType: guessMimeFromExtension(ext, mime || 'text/plain'),
      text,
    };
  }

  throw new Error('Unsupported document type. Upload an image (JPG, PNG, WebP, AVIF, GIF, BMP, SVG), PDF, Excel (.xlsx/.xls/.ods), Word (.docx/.odt/.rtf), CSV, TXT, or JSON file.');
}
