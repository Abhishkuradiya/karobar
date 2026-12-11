import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import {
  extractSpreadsheetText,
  extractTextFromDocumentXml,
  prepareClientAttachment,
  stripRtfText,
  uint8ArrayToDataUrl,
} from './documentAttachment.js';

test('extracts multi-sheet Excel workbooks to structured CSV text', async () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Customer', 'Item', 'Qty', 'Rate', 'GST'],
    ['Customer2', 'Basmati Rice 25kg', 2, 1200, 5],
    ['Customer2', 'Boat Speaker', 1, 1600, 18],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Sales');
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const text = await extractSpreadsheetText(new Uint8Array(buffer));

  assert.match(text, /\[Sheet: Sales\]/);
  assert.match(text, /Basmati Rice 25kg,2,1200,5/);
  assert.match(text, /Boat Speaker,1,1600,18/);
});

test('extracts paragraphs and tables from Word XML and RTF documents', () => {
  const docxXml = `
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>Invoice #INV-90</w:t></w:r></w:p>
        <w:tbl>
          <w:tr><w:tc><w:p><w:r><w:t>Keyboard</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1200</w:t></w:r></w:p></w:tc></w:tr>
        </w:tbl>
      </w:body>
    </w:document>
  `;
  const docxText = extractTextFromDocumentXml(docxXml, 'docx');
  assert.match(docxText, /Invoice #INV-90/);
  assert.match(docxText, /Keyboard \| 1200/);

  const rtf = '{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\pard Paid Rs 950\\par Fuel expense\\line}';
  const plainRtf = stripRtfText(rtf);
  assert.match(plainRtf, /Paid Rs 950/);
  assert.match(plainRtf, /Fuel expense/);
});

test('encodes byte arrays cleanly and prepares Excel/PDF/text File objects', async () => {
  const encoded = uint8ArrayToDataUrl(new Uint8Array([37, 80, 68, 70, 45]), 'application/pdf');
  assert.equal(encoded, 'data:application/pdf;base64,JVBERi0=');

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Item', 'Amount'], ['Toner', 850]]), 'Bill');
  const xlsxBytes = new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  const xlsxFile = new File([xlsxBytes], 'vendor-bill.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const preparedXlsx = await prepareClientAttachment(xlsxFile);
  assert.equal(preparedXlsx.kind, 'document');
  assert.match(preparedXlsx.text, /Toner,850/);

  const pdfFile = new File([new TextEncoder().encode('%PDF-1.4\n%%EOF')], 'bill.pdf', { type: 'application/pdf' });
  const preparedPdf = await prepareClientAttachment(pdfFile);
  assert.equal(preparedPdf.kind, 'document');
  assert.equal(preparedPdf.mimeType, 'application/pdf');
  assert.ok(preparedPdf.data.startsWith('data:application/pdf;base64,'));

  await assert.rejects(
    prepareClientAttachment(new File([], 'empty.pdf', { type: 'application/pdf' })),
    /empty/i,
  );
  await assert.rejects(
    prepareClientAttachment(new File([new Uint8Array([1, 2, 3])], 'archive.zip', { type: 'application/zip' })),
    /Unsupported document type/i,
  );
});
