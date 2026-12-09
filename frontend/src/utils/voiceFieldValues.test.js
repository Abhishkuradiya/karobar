import assert from 'node:assert/strict';
import test from 'node:test';
import { extractSpokenContactValues, normalizeSpokenEmail, normalizeSpokenGstin } from './voiceFieldValues.js';

const fields = [
  { key: 'name', name: 'customer_name', label: 'Customer name', type: 'text' },
  { key: 'email', name: 'email', label: 'Email address', type: 'email' },
  { key: 'gstin', name: 'gstin', label: 'GSTIN', type: 'text' },
];

test('maps spoken email punctuation and spaced GSTIN characters to their fields', () => {
  const transcript = 'Customer name Rahul email is Ravi dot Kumar at Gmail dot com and GSTIN is twenty seven A A P F U zero nine three nine F one Z V';

  assert.deepEqual(extractSpokenContactValues(transcript, fields), {
    email: 'Ravi.Kumar@Gmail.com',
    gstin: '27AAPFU0939F1ZV',
  });
});

test('normalizes standalone spoken email and GSTIN values', () => {
  assert.equal(normalizeSpokenEmail('ravi at gmail dot com'), 'ravi@gmail.com');
  assert.equal(normalizeSpokenGstin('GSTIN 27 AAPFU 0939 F 1 Z V'), '27AAPFU0939F1ZV');
});

test('finds an unlabelled spoken GSTIN in a direct sequence of form values', () => {
  const transcript = 'Amit 9876543210 30 15575 twenty seven A A P F U zero nine three nine F one Z V Delhi';

  assert.deepEqual(extractSpokenContactValues(transcript, fields), { gstin: '27AAPFU0939F1ZV' });
});

test('does not infer an invalid or incomplete GSTIN', () => {
  assert.equal(normalizeSpokenGstin('GSTIN 27 AAPFU 0939 F 1 Z'), '');
  assert.equal(normalizeSpokenGstin('Amit mobile 9876543210 credit limit 15575'), '');
  assert.deepEqual(extractSpokenContactValues('Customer name Rahul', fields), {});
  assert.deepEqual(
    extractSpokenContactValues('Customer name Rahul Ravi dot Kumar at Gmail dot com and GSTIN is 27 AAPFU 0939 F 1 Z V', fields),
    { gstin: '27AAPFU0939F1ZV' },
  );
});
