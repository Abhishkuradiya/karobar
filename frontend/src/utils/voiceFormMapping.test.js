import assert from 'node:assert/strict';
import test from 'node:test';
import { extractExplicitVoiceValues, normalizeVoiceItemDescription } from './voiceFormMapping.js';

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
  assert.equal(normalizeVoiceItemDescription('speaker beche uska uska entry karni hai'), 'speaker');
  assert.equal(normalizeVoiceItemDescription('Please add one wireless speaker'), 'wireless speaker');
});
