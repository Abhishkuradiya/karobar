import assert from 'node:assert/strict';
import test from 'node:test';
import { extractExplicitVoiceValues, extractSpokenLineItems, matchSelectOptionValue, mergeVoiceFormValues, normalizeSpokenDate, normalizeSpokenIndianState, normalizeVoiceItemDescription } from './voiceFormMapping.js';

test('extracts explicitly labelled values without assigning numbers by field order', () => {
  const fields = [
    { key: 'amount', name: 'amount', label: 'Amount', type: 'number' },
    { key: 'quantity', name: 'quantity', label: 'Qty', type: 'number' },
    { key: 'rate', name: 'unit_rate', label: 'Rate', type: 'number' },
  ];

  assert.deepEqual(
    extractExplicitVoiceValues('Add two packs at quantity 2 and rate 1250.50', fields),
    { quantity: '2', rate: '1250.50' },
  );
  assert.deepEqual(extractExplicitVoiceValues('Add two packs for 1250.50', fields), {});
});

test('keeps repeated line-item descriptions attached to their spoken row', () => {
  const fields = [
    { key: 'item_1', name: 'description', label: 'Item 1 description', type: 'text', group: 'line_item_1', context: 'Line item 1' },
    { key: 'item_2', name: 'description', label: 'Item 2 description', type: 'text', group: 'line_item_2', context: 'Line item 2' },
  ];

  assert.deepEqual(
    extractExplicitVoiceValues('Item 1 description Basmati rice, item 2 description Moong dal', fields),
    { item_1: 'Basmati rice', item_2: 'Moong dal' },
  );
  assert.deepEqual(extractExplicitVoiceValues('Add Basmati rice and Moong dal', fields), {});
});

test('maps spoken choice labels to their exact option values', () => {
  const fields = [{
    key: 'payment',
    name: 'payment_method',
    label: 'Payment method',
    type: 'select',
    options: [
      { value: 'cash', label: 'Cash' },
      { value: 'upi', label: 'UPI' },
    ],
  }];

  assert.deepEqual(extractExplicitVoiceValues('Payment method is UPI', fields), { payment: 'upi' });
});

test('removes surrounding sale commands from a mapped line-item description', () => {
  assert.equal(normalizeVoiceItemDescription('speaker beche uska uska entry karni hai'), 'Speaker');
  assert.equal(normalizeVoiceItemDescription('Please add one wireless speaker'), 'Wireless speaker');
});

test('extracts multiple line items from one sale or purchase transcript', () => {
  assert.deepEqual(
    extractSpokenLineItems('Item 1 description Rice quantity 2 rate 500, item 2 description Sugar quantity 3 rate 120'),
    [
      { description: 'Rice', quantity: '2', unit_rate: '500' },
      { description: 'Sugar', quantity: '3', unit_rate: '120' },
    ],
  );
  assert.deepEqual(
    extractSpokenLineItems('Speaker quantity 2 rate 500 and mouse quantity 3 rate 800'),
    [
      { description: 'Speaker', quantity: '2', unit_rate: '500' },
      { description: 'Mouse', quantity: '3', unit_rate: '800' },
    ],
  );
});

test('splits Hinglish sale transcript into separate named items and amounts', () => {
  assert.deepEqual(
    extractSpokenLineItems('Dinesh Kumar ke liye UPI se 3 items add karo phone detergent pack 120 ka, kitchen tissue roll 80 ka, dish soap 60 ka'),
    [
      { description: 'Phone detergent pack', unit_rate: '120' },
      { description: 'Kitchen tissue roll', unit_rate: '80' },
      { description: 'Dish soap', unit_rate: '60' },
    ],
  );
  assert.deepEqual(
    extractSpokenLineItems('3 items add karo phone detergent pack 120 ka kitchen tissue roll 80 ka dish soap 60 ka'),
    [
      { description: 'Phone detergent pack', unit_rate: '120' },
      { description: 'Kitchen tissue roll', unit_rate: '80' },
      { description: 'Dish soap', unit_rate: '60' },
    ],
  );
});

test('fills full Hinglish multi-item sale transcript accurately with customer, UPI, inventory match, GST, and notes', () => {
  const transcript = 'Customer2 ko UPI se sale hui hai. Ek item hai Basmati rice 25kg, quantity 2, rate 1200 rupaye, 5 percent GST. Aur dusra item 1 boat speaker hai 1600 rupaye ka, 18 percent GST ke saath. Note mein likh dena urgent delivery.';
  const fields = [
    {
      key: 'field_0',
      name: 'customer_id',
      label: 'Customer',
      type: 'select',
      options: [
        { value: '1', label: 'Customer1 · 9811111111' },
        { value: '2', label: 'Customer2 · 9822222222' },
      ],
    },
    {
      key: 'field_1',
      name: 'payment_method',
      label: 'Payment method',
      type: 'select',
      options: [
        { value: 'cash', label: 'Cash' },
        { value: 'upi', label: 'UPI' },
        { value: 'card', label: 'Card' },
        { value: 'bank', label: 'Bank' },
        { value: 'credit', label: 'Credit (udhaar)' },
      ],
    },
    { key: 'field_2', name: 'sale_date', label: 'Date', type: 'date' },
    { key: 'field_3', name: 'prices_include_gst', label: 'Prices include GST', type: 'checkbox' },
    {
      key: 'field_4',
      name: 'product_id',
      label: 'Product from inventory',
      type: 'select',
      group: 'line_item_1',
      options: [
        { value: '10', label: 'Basmati rice 25kg · 12 bag in stock' },
        { value: '11', label: 'boAt Speaker · 5 pcs in stock' },
      ],
    },
    { key: 'field_5', name: 'description', label: 'Item 1 description', type: 'text', group: 'line_item_1' },
    { key: 'field_6', name: 'quantity', label: 'Qty', type: 'number', group: 'line_item_1' },
    { key: 'field_7', name: 'unit_rate', label: 'Rate', type: 'number', group: 'line_item_1' },
    {
      key: 'field_8',
      name: 'gst_rate',
      label: 'GST %',
      type: 'select',
      group: 'line_item_1',
      options: ['0', '0.25', '3', '5', '12', '18', '28', '40'].map((rate) => ({ value: rate, label: `${rate}%` })),
    },
    {
      key: 'field_9',
      name: 'product_id',
      label: 'Product from inventory',
      type: 'select',
      group: 'line_item_2',
      options: [
        { value: '10', label: 'Basmati rice 25kg · 12 bag in stock' },
        { value: '11', label: 'boAt Speaker · 5 pcs in stock' },
      ],
    },
    { key: 'field_10', name: 'description', label: 'Item 2 description', type: 'text', group: 'line_item_2' },
    { key: 'field_11', name: 'quantity', label: 'Qty', type: 'number', group: 'line_item_2' },
    { key: 'field_12', name: 'unit_rate', label: 'Rate', type: 'number', group: 'line_item_2' },
    {
      key: 'field_13',
      name: 'gst_rate',
      label: 'GST %',
      type: 'select',
      group: 'line_item_2',
      options: ['0', '0.25', '3', '5', '12', '18', '28', '40'].map((rate) => ({ value: rate, label: `${rate}%` })),
    },
    { key: 'field_14', name: 'notes', label: 'Notes', type: 'textarea' },
  ];

  const spokenLineItems = extractSpokenLineItems(transcript);
  assert.deepEqual(spokenLineItems, [
    { description: 'Basmati rice 25kg', quantity: '2', unit_rate: '1200', gst_rate: '5' },
    { description: 'Boat speaker', quantity: '1', unit_rate: '1600', gst_rate: '18' },
  ]);

  const merged = mergeVoiceFormValues({
    fields,
    modelValues: { field_6: '25' }, // simulate weak LLM confusing 25kg with quantity 25
    explicitValues: extractExplicitVoiceValues(transcript, fields),
    contactValues: {},
    spokenLineItems,
  });

  assert.equal(merged.field_0, '2');
  assert.equal(merged.field_1, 'upi');
  assert.equal(merged.field_4, '10');
  assert.equal(merged.field_5, 'Basmati rice 25kg');
  assert.equal(merged.field_6, '2');
  assert.equal(merged.field_7, '1200');
  assert.equal(merged.field_8, '5');
  assert.equal(merged.field_9, '11');
  assert.equal(merged.field_10, 'boAt Speaker');
  assert.equal(merged.field_11, '1');
  assert.equal(merged.field_12, '1600');
  assert.equal(merged.field_13, '18');
  assert.equal(merged.field_14, 'urgent delivery');
});

test('handles STT variants for Customer2, Van board speaker, and preserves cleaner LLM description', () => {
  const transcript = 'Customer two ko Upi se Sel Hui Hai. Ek item hai basmati rice 25 kg, quantity 2, rate 1200 rupaye, 5 percent GST. Aur dusra item hai Van board speaker 1600 rupaye ka, 18 percent GST ke saath. Note mein likh dena urgent delivery.';
  const fields = [
    {
      key: 'customer',
      name: 'customer_id',
      label: 'Customer',
      type: 'select',
      options: [{ value: '2', label: 'Customer2 · 9822222222' }],
    },
    {
      key: 'payment',
      name: 'payment_method',
      label: 'Payment method',
      type: 'select',
      options: [{ value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }],
    },
    { key: 'p1', name: 'product_id', label: 'Product from inventory', type: 'select', group: 'line_item_1', options: [{ value: '10', label: 'Basmati rice 25kg · 12 bag in stock' }] },
    { key: 'd1', name: 'description', label: 'Item 1 description', type: 'text', group: 'line_item_1' },
    { key: 'q1', name: 'quantity', label: 'Qty', type: 'number', group: 'line_item_1' },
    { key: 'r1', name: 'unit_rate', label: 'Rate', type: 'number', group: 'line_item_1' },
    { key: 'g1', name: 'gst_rate', label: 'GST %', type: 'select', group: 'line_item_1', options: [{ value: '5', label: '5%' }, { value: '18', label: '18%' }] },
    { key: 'p2', name: 'product_id', label: 'Product from inventory', type: 'select', group: 'line_item_2', options: [{ value: '10', label: 'Basmati rice 25kg · 12 bag in stock' }] },
    { key: 'd2', name: 'description', label: 'Item 2 description', type: 'text', group: 'line_item_2' },
    { key: 'q2', name: 'quantity', label: 'Qty', type: 'number', group: 'line_item_2' },
    { key: 'r2', name: 'unit_rate', label: 'Rate', type: 'number', group: 'line_item_2' },
    { key: 'g2', name: 'gst_rate', label: 'GST %', type: 'select', group: 'line_item_2', options: [{ value: '5', label: '5%' }, { value: '18', label: '18%' }] },
    { key: 'notes', name: 'notes', label: 'Notes', type: 'textarea' },
  ];

  const spokenLineItems = extractSpokenLineItems(transcript);
  const merged = mergeVoiceFormValues({
    fields,
    modelValues: { d2: 'Boat speaker', q2: '1' },
    explicitValues: extractExplicitVoiceValues(transcript, fields),
    contactValues: {},
    spokenLineItems,
  });

  assert.equal(merged.customer, '2');
  assert.equal(merged.payment, 'upi');
  assert.equal(merged.p1, '10');
  assert.equal(merged.d1, 'Basmati rice 25kg');
  assert.equal(merged.q1, '2');
  assert.equal(merged.r1, '1200');
  assert.equal(merged.g1, '5');
  assert.equal(merged.p2, undefined);
  assert.equal(merged.d2, 'Boat speaker');
  assert.equal(merged.q2, '1');
  assert.equal(merged.r2, '1600');
  assert.equal(merged.g2, '18');
  assert.equal(merged.notes, 'urgent delivery');
});

test('fills purchase form fields including supplier, bill details, checkboxes, line items, and notes', () => {
  const transcript = 'Supplier1 se credit pe purchase hui hai, supplier bill number BILL-45, supplier bill date 08-12-2026. Pehla item Tata Salt 1kg, quantity 10, rate 20 rupaye, 0 percent GST. Dusra item Sugar 5kg, quantity 5, rate 200 rupaye, 5 percent GST. Prices include GST hai, claim input tax credit. Note mein likh dena morning delivery.';
  const fields = [
    { key: 'supplier', name: 'supplier_id', label: 'Supplier', type: 'select', options: [{ value: '4', label: 'Supplier1 · 9988776655' }] },
    { key: 'payment', name: 'payment_method', label: 'Payment method', type: 'select', options: [{ value: 'cash', label: 'Cash' }, { value: 'credit', label: 'Credit' }] },
    { key: 'bill_no', name: 'supplier_bill_number', label: 'Supplier bill no.', type: 'text' },
    { key: 'bill_date', name: 'supplier_bill_date', label: 'Supplier bill date', type: 'date' },
    { key: 'inc_gst', name: 'prices_include_gst', label: 'Prices include GST', type: 'checkbox' },
    { key: 'p1', name: 'product_id', label: 'Product from inventory', type: 'select', group: 'line_item_1', options: [{ value: '21', label: 'Tata Salt 1kg · 50 pkt in stock' }] },
    { key: 'd1', name: 'description', label: 'Item 1 description', type: 'text', group: 'line_item_1' },
    { key: 'q1', name: 'quantity', label: 'Qty', type: 'number', group: 'line_item_1' },
    { key: 'r1', name: 'unit_rate', label: 'Rate', type: 'number', group: 'line_item_1' },
    { key: 'g1', name: 'gst_rate', label: 'GST %', type: 'select', group: 'line_item_1', options: [{ value: '0', label: '0%' }, { value: '5', label: '5%' }] },
    { key: 'p2', name: 'product_id', label: 'Product from inventory', type: 'select', group: 'line_item_2', options: [{ value: '21', label: 'Tata Salt 1kg · 50 pkt in stock' }] },
    { key: 'd2', name: 'description', label: 'Item 2 description', type: 'text', group: 'line_item_2' },
    { key: 'q2', name: 'quantity', label: 'Qty', type: 'number', group: 'line_item_2' },
    { key: 'r2', name: 'unit_rate', label: 'Rate', type: 'number', group: 'line_item_2' },
    { key: 'g2', name: 'gst_rate', label: 'GST %', type: 'select', group: 'line_item_2', options: [{ value: '0', label: '0%' }, { value: '5', label: '5%' }] },
    { key: 'notes', name: 'notes', label: 'Notes', type: 'textarea' },
    { key: 'itc', name: 'claim_input_tax_credit', label: 'Claim input tax credit', type: 'checkbox' },
  ];

  const spokenLineItems = extractSpokenLineItems(transcript);
  const merged = mergeVoiceFormValues({
    fields,
    modelValues: {},
    explicitValues: extractExplicitVoiceValues(transcript, fields),
    contactValues: {},
    spokenLineItems,
  });

  assert.equal(merged.supplier, '4');
  assert.equal(merged.payment, 'credit');
  assert.equal(merged.bill_no, 'BILL-45');
  assert.equal(merged.bill_date, '2026-12-08');
  assert.equal(merged.inc_gst, true);
  assert.equal(merged.itc, true);
  assert.equal(merged.p1, '21');
  assert.equal(merged.d1, 'Tata Salt 1kg');
  assert.equal(merged.q1, '10');
  assert.equal(merged.r1, '20');
  assert.equal(merged.g1, '0');
  assert.equal(merged.p2, undefined);
  assert.equal(merged.d2, 'Sugar 5kg');
  assert.equal(merged.q2, '5');
  assert.equal(merged.r2, '200');
  assert.equal(merged.g2, '5');
  assert.equal(merged.notes, 'morning delivery');
});

test('does not invent line items from note-only transcripts and normalizes dates & options', () => {
  assert.deepEqual(extractSpokenLineItems('Note mein likh dena urgent delivery'), []);
  assert.equal(normalizeSpokenDate('08-12-2026'), '2026-12-08');
  assert.equal(
    matchSelectOptionValue([{ value: '11', label: 'boAt Speaker · 5 pcs in stock' }], 'Van board speaker', { name: 'product_id', label: 'Product from inventory' }),
    '11',
  );
});

test('handles wholesale credit sale with Prices include GST, HSN, zero discount, Export under LUT, and untick commands', () => {
  const transcript = 'Customer2 ke liye udhaar yani credit pe ek sale entry karo. Prices include GST option tick kar dena. Export / SEZ under LUT tick kar dena. Pehla item hai Samsung 24 inch Monitor, HSN 8528, quantity 2, rate 11800 rupaye, discount 500 rupaye, 18 percent GST. Dusra item hai Logitech Keyboard, HSN 8471, quantity 4, rate 1180 rupaye, zero discount, aur 18 percent GST. Notes mein daal do 15 din mein payment clear hogi.';
  const fields = [
    { key: 'customer', name: 'customer_id', label: 'Customer', type: 'select', options: [{ value: '2', label: 'customer2 · 8564546544' }] },
    { key: 'payment', name: 'payment_method', label: 'Payment method', type: 'select', options: [{ value: 'cash', label: 'Cash' }, { value: 'credit', label: 'Credit (udhaar)' }] },
    { key: 'inc_gst', name: 'prices_include_gst', label: 'Prices include GST', type: 'checkbox' },
    { key: 'd1', name: 'description', label: 'Item 1 description', type: 'text', group: 'line_item_1' },
    { key: 'q1', name: 'quantity', label: 'Qty', type: 'number', group: 'line_item_1' },
    { key: 'r1', name: 'unit_rate', label: 'Rate', type: 'number', group: 'line_item_1' },
    { key: 'g1', name: 'gst_rate', label: 'GST %', type: 'select', group: 'line_item_1', options: [{ value: '18', label: '18%' }] },
    { key: 'disc1', name: 'discount', label: 'Discount', type: 'number', group: 'line_item_1' },
    { key: 'hsn1', name: 'hsn_sac', label: 'HSN/SAC', type: 'text', group: 'line_item_1' },
    { key: 'd2', name: 'description', label: 'Item 2 description', type: 'text', group: 'line_item_2' },
    { key: 'q2', name: 'quantity', label: 'Qty', type: 'number', group: 'line_item_2' },
    { key: 'r2', name: 'unit_rate', label: 'Rate', type: 'number', group: 'line_item_2' },
    { key: 'g2', name: 'gst_rate', label: 'GST %', type: 'select', group: 'line_item_2', options: [{ value: '18', label: '18%' }] },
    { key: 'disc2', name: 'discount', label: 'Discount', type: 'number', group: 'line_item_2' },
    { key: 'hsn2', name: 'hsn_sac', label: 'HSN/SAC', type: 'text', group: 'line_item_2' },
    { key: 'notes', name: 'notes', label: 'Notes', type: 'textarea' },
    { key: 'lut', name: 'export_under_lut', label: 'Export / SEZ under LUT Zero-rated supply without payment of IGST', type: 'checkbox' },
  ];

  const spokenLineItems = extractSpokenLineItems(transcript);
  const merged = mergeVoiceFormValues({
    fields,
    modelValues: {},
    explicitValues: extractExplicitVoiceValues(transcript, fields),
    contactValues: {},
    spokenLineItems,
  });

  assert.equal(merged.customer, '2');
  assert.equal(merged.payment, 'credit');
  assert.equal(merged.inc_gst, true);
  assert.equal(merged.lut, true);
  assert.equal(merged.d1, 'Samsung 24 inch Monitor');
  assert.equal(merged.hsn1, '8528');
  assert.equal(merged.q1, '2');
  assert.equal(merged.r1, '11800');
  assert.equal(merged.disc1, '500');
  assert.equal(merged.g1, '18');
  assert.equal(merged.d2, 'Logitech Keyboard');
  assert.equal(merged.hsn2, '8471');
  assert.equal(merged.q2, '4');
  assert.equal(merged.r2, '1180');
  assert.equal(merged.disc2, '0');
  assert.equal(merged.g2, '18');
  assert.equal(merged.notes, '15 din mein payment clear hogi');

  const offFields = [
    { key: 'inc_gst', name: 'prices_include_gst', label: 'Prices include GST', type: 'checkbox' },
    { key: 'lut', name: 'export_under_lut', label: 'Export / SEZ under LUT', type: 'checkbox' },
    { key: 'itc', name: 'claim_input_tax_credit', label: 'Claim input tax credit', type: 'checkbox' },
    { key: 'rcm', name: 'reverse_charge', label: 'Reverse charge (RCM)', type: 'checkbox' },
  ];
  assert.deepEqual(
    extractExplicitVoiceValues('Prices include GST untick kar do, Export under LUT off karo, ITC band kar do, reverse charge nahi lagana', offFields),
    { inc_gst: false, lut: false, itc: false, rcm: false },
  );
});

test('parses English and Hinglish spoken dates for sale date, purchase date, and supplier bill date', () => {
  const saleFields = [
    { key: 'sale_date', name: 'sale_date', label: 'Date', type: 'date' },
    { key: 'notes', name: 'notes', label: 'Notes', type: 'textarea' },
  ];
  const currentYear = new Date().getFullYear();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayIso = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;

  assert.equal(
    extractExplicitVoiceValues('Date 5 December kar do', saleFields).sale_date,
    `${currentYear}-12-05`,
  );
  assert.equal(
    extractExplicitVoiceValues('Kal ki date rakh do', saleFields).sale_date,
    yesterdayIso,
  );
  assert.equal(
    extractExplicitVoiceValues('Date 08 12 2026', saleFields).sale_date,
    '2026-12-08',
  );
  assert.equal(
    extractExplicitVoiceValues('5 December ki sale hui hai. Notes mein daal do 15 din mein payment clear hogi', saleFields).sale_date,
    `${currentYear}-12-05`,
  );
  assert.equal(
    extractExplicitVoiceValues('Notes mein daal do 15 din mein payment clear hogi', saleFields).sale_date,
    undefined,
  );

  const purchaseFields = [
    { key: 'purchase_date', name: 'purchase_date', label: 'Date', type: 'date' },
    { key: 'bill_date', name: 'supplier_bill_date', label: 'Supplier bill date', type: 'date' },
  ];
  assert.deepEqual(
    extractExplicitVoiceValues('Supplier bill date 01-12-2026, purchase date kal ki kar do', purchaseFields),
    { bill_date: '2026-12-01', purchase_date: yesterdayIso },
  );
});

test('handles cash purchase with input tax credit, bank transfer, batch/expiry, and reverse charge without confusing credit payment', () => {
  const purchaseFields = [
    { key: 'supplier', name: 'supplier_id', label: 'Supplier', type: 'select', options: [{ value: '7', label: 'Metro Traders · 9900112233' }] },
    { key: 'payment', name: 'payment_method', label: 'Payment method', type: 'select', options: [{ value: 'cash', label: 'Cash' }, { value: 'bank', label: 'Bank' }, { value: 'credit', label: 'Credit' }] },
    { key: 'bank', name: 'bank_account_id', label: 'Bank account', type: 'select', options: [{ value: '3', label: 'Main Current · HDFC Bank ·••4321' }] },
    { key: 'purchase_date', name: 'purchase_date', label: 'Date', type: 'date' },
    { key: 'bill_no', name: 'supplier_bill_number', label: 'Supplier bill no.', type: 'text' },
    { key: 'bill_date', name: 'supplier_bill_date', label: 'Supplier bill date', type: 'date' },
    { key: 'inc_gst', name: 'prices_include_gst', label: 'Prices include GST', type: 'checkbox' },
    { key: 'p1', name: 'product_id', label: 'Product from inventory', type: 'select', group: 'line_item_1', options: [{ value: '30', label: 'Paracetamol Strip · 20 pkt in stock' }] },
    { key: 'd1', name: 'description', label: 'Item 1 description', type: 'text', group: 'line_item_1' },
    { key: 'q1', name: 'quantity', label: 'Qty', type: 'number', group: 'line_item_1' },
    { key: 'r1', name: 'unit_rate', label: 'Rate', type: 'number', group: 'line_item_1' },
    { key: 'g1', name: 'gst_rate', label: 'GST %', type: 'select', group: 'line_item_1', options: [{ value: '12', label: '12%' }] },
    { key: 'batch1', name: 'batch_number', label: 'Batch number', type: 'text', group: 'line_item_1' },
    { key: 'exp1', name: 'expiry_date', label: 'Expiry date', type: 'date', group: 'line_item_1' },
    { key: 'notes', name: 'notes', label: 'Notes', type: 'textarea' },
    { key: 'itc', name: 'claim_input_tax_credit', label: 'Claim input tax credit', type: 'checkbox' },
    { key: 'rcm', name: 'reverse_charge', label: 'Reverse charge (RCM)', type: 'checkbox' },
  ];

  const cashItcTranscript = 'Metro Traders se cash mein purchase hui hai, bill number MT-99 hai, bill date 04-12-2026, purchase date 06-12-2026. Pehla item Paracetamol Strip, batch B77, expiry 15 March 2027, quantity 10, rate 45, 12 percent GST. Claim input tax credit. Note mein likh dena stock checked.';
  const cashMerged = mergeVoiceFormValues({
    fields: purchaseFields,
    modelValues: {},
    explicitValues: extractExplicitVoiceValues(cashItcTranscript, purchaseFields),
    contactValues: {},
    spokenLineItems: extractSpokenLineItems(cashItcTranscript),
  });

  assert.equal(cashMerged.supplier, '7');
  assert.equal(cashMerged.payment, 'cash');
  assert.equal(cashMerged.itc, true);
  assert.equal(cashMerged.purchase_date, '2026-12-06');
  assert.equal(cashMerged.bill_no, 'MT-99');
  assert.equal(cashMerged.bill_date, '2026-12-04');
  assert.equal(cashMerged.p1, '30');
  assert.equal(cashMerged.batch1, 'B77');
  assert.equal(cashMerged.exp1, '2027-03-15');
  assert.equal(cashMerged.q1, '10');
  assert.equal(cashMerged.r1, '45');
  assert.equal(cashMerged.g1, '12');
  assert.equal(cashMerged.notes, 'stock checked');

  const bankRcmTranscript = 'Metro Traders se bank transfer HDFC Bank se purchase hui hai, reverse charge tick kar do';
  const bankMerged = mergeVoiceFormValues({
    fields: purchaseFields,
    modelValues: {},
    explicitValues: extractExplicitVoiceValues(bankRcmTranscript, purchaseFields),
    contactValues: {},
    spokenLineItems: extractSpokenLineItems(bankRcmTranscript),
  });
  assert.equal(bankMerged.payment, 'bank');
  assert.equal(bankMerged.bank, '3');
  assert.equal(bankMerged.rcm, true);
});

test('extracts spoken date after notes clause and STT sel ki date hamari phrasing', () => {
  const saleDateFields = [
    {
      key: 'payment',
      name: 'payment_method',
      label: 'Payment',
      type: 'choice',
      options: [
        { value: 'cash', label: 'Cash' },
        { value: 'upi', label: 'UPI' },
        { value: 'credit', label: 'Credit (udhaar)' },
      ],
    },
    { key: 'sale_date', name: 'sale_date', label: 'Date', type: 'date' },
    { key: 'notes', name: 'notes', label: 'Notes', type: 'textarea' },
  ];

  const transcript = 'Mujhe ismein notes mein dalna hai ki yah Sel Hui Hai Udhar Mein Hui Hai and iski payment UPI Se Ki gai hai and Sel ki date hai Hamari 14 December 2026';
  const explicit = extractExplicitVoiceValues(transcript, saleDateFields);
  assert.equal(explicit.sale_date, '2026-12-14');
  assert.equal(explicit.payment, 'upi');

  const expiryFields = [
    { key: 'opening_expiry_date', name: 'opening_expiry_date', label: 'Expiry date', type: 'date' },
  ];
  const expiryExplicit = extractExplicitVoiceValues('expiry date hai 14 December 2026', expiryFields);
  assert.equal(expiryExplicit.opening_expiry_date, '2026-12-14');
});

test('does not overwrite business name when only legal name is spoken and cleans state text fields', () => {
  const settingsFields = [
    { key: 'name', name: 'name', label: 'Business name *', type: 'text' },
    { key: 'legal_name', name: 'legal_name', label: 'Legal name', type: 'text' },
    { key: 'address', name: 'address', label: 'Address', type: 'text' },
    { key: 'city', name: 'city', label: 'City', type: 'text' },
    { key: 'state', name: 'state', label: 'State *', type: 'text' },
    { key: 'postal_code', name: 'postal_code', label: 'PIN code', type: 'text' },
    { key: 'phone', name: 'phone', label: 'Business phone', type: 'tel' },
  ];

  const transcript = 'Legal name Abhishek address B Block Mangolpur New Delhi city New Delhi state kardo Delhi pin code 110083 business phone 8588908933';
  const explicit = extractExplicitVoiceValues(transcript, settingsFields);

  assert.equal(explicit.name, undefined);
  assert.equal(explicit.legal_name, 'Abhishek');
  assert.equal(explicit.city, 'New Delhi');
  assert.equal(explicit.state, 'Delhi');
  assert.equal(explicit.postal_code, '110083');
  assert.equal(explicit.phone, '8588908933');

  const merged = mergeVoiceFormValues({
    fields: settingsFields,
    modelValues: { name: 'Abhishek', legal_name: 'Abhishek', state: 'kardo Delhi pin code 110083' },
    explicitValues: explicit,
    contactValues: {},
    spokenLineItems: [],
  });

  assert.equal(merged.name, undefined);
  assert.equal(merged.legal_name, 'Abhishek');
  assert.equal(merged.state, 'Delhi');
  assert.equal(normalizeSpokenIndianState('kardo Uttar Pradesh pin code 201301'), 'Uttar Pradesh');
});
