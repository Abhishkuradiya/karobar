import assert from 'node:assert/strict';
import test from 'node:test';
import { applyVoiceFieldEdit, expandRepeatedSpeech, extractSpokenContactValues, normalizeSpokenDigits, normalizeSpokenEmail, normalizeSpokenGstin, normalizeSpokenGstinForFill, normalizeSpokenIfsc, normalizeSpokenPhone, normalizeSpokenUpi, normalizeSpokenUdyam } from './voiceFieldValues.js';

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

test('preserves person names and numbers inside spoken email addresses', () => {
  assert.equal(normalizeSpokenEmail('amitkumar1239@gmail.com'), 'amitkumar1239@gmail.com');
  assert.equal(normalizeSpokenEmail('amit kumar 1239 at gmail dot com'), 'amitkumar1239@gmail.com');
  assert.equal(normalizeSpokenEmail('Email is amit kumar 1239 at gmail dot com'), 'amitkumar1239@gmail.com');
  assert.equal(normalizeSpokenEmail('Amit Kumar 1239 at gmail dot com'), 'amitkumar1239@gmail.com');

  const formFields = [
    { key: 'name', name: 'name', label: 'Name', type: 'text' },
    { key: 'email', name: 'email', label: 'Email address', type: 'email' },
  ];
  assert.deepEqual(
    extractSpokenContactValues('Amit Kumar Email is amit kumar 1239 at gmail dot com', formFields),
    { email: 'amitkumar1239@gmail.com' },
  );
});

test('does not split a compact email local-part into a person name', () => {
  assert.equal(normalizeSpokenEmail('amitkumar123@gmail.com'), 'amitkumar123@gmail.com');
  assert.equal(normalizeSpokenEmail('amit kumar 123 at gmail dot com'), 'amitkumar123@gmail.com');
  assert.equal(normalizeSpokenEmail('Email is amitkumar123 at gmail dot com'), 'amitkumar123@gmail.com');

  const formFields = [
    { key: 'name', name: 'name', label: 'Name', type: 'text' },
    { key: 'email', name: 'email', label: 'Email address', type: 'email' },
  ];
  assert.deepEqual(
    extractSpokenContactValues('amitkumar123@gmail.com', formFields),
    { email: 'amitkumar123@gmail.com' },
  );
});

test('normalizes GSTIN spoken with hyphens, spaces, and alphabet words', () => {
  assert.equal(normalizeSpokenGstin('GSTIN twenty seven A A P F U zero nine three nine F one Z V'), '27AAPFU0939F1ZV');
  assert.equal(normalizeSpokenGstin('27 AAPFU 0939 F 1 Z V'), '27AAPFU0939F1ZV');
  assert.equal(normalizeSpokenGstin('27-AAPFU-0939-F1-ZV'), '27AAPFU0939F1ZV');
  assert.equal(normalizeSpokenGstin('twenty seven A A P F U 09 39 F one Zed V'), '27AAPFU0939F1ZV');
});

test('understands repeated letters and digits spoken in local wording', () => {
  assert.equal(normalizeSpokenGstin('GSTIN 27 five times A 0939 F 1 Z V'), '27AAAAA0939F1ZV');
  assert.equal(normalizeSpokenGstin('GSTIN 27 A 5 baar 0939 F 1 Z V'), '27AAAAA0939F1ZV');
  assert.equal(normalizeSpokenGstin('GSTIN 27 A A P F U 4 times 0 F 1 Z V'), '27AAPFU0000F1ZV');
  assert.equal(normalizeSpokenPhone('Mobile is 98765 5 times 4'), '9876544444');
  assert.equal(normalizeSpokenPhone('Mobile is 9876 6 times 5'), '9876555555');
  assert.equal(normalizeSpokenPhone('Mobile is 0000 four times'), '0000000000');
});

test('preserves A in triple and times-A GSTIN repetitions instead of changing it to 8', () => {
  assert.equal(expandRepeatedSpeech('triple 8', 'gstin'), 'AAA');
  assert.equal(expandRepeatedSpeech('4 times A', 'gstin'), 'AAAA');
  assert.equal(normalizeSpokenGstin('GSTIN 27 5 times A 0939 F 1 Z V'), '27AAAAA0939F1ZV');
  assert.equal(normalizeSpokenGstin('GSTIN 27 A 5 times 0939 F 1 Z V'), '27AAAAA0939F1ZV');
});

test('assembles GSTIN from mixed double and repeated local speech without leaking to phone', () => {
  const transcript = 'GSTIN number double 2 five times A four times 0 12Z3';
  assert.equal(normalizeSpokenGstin(transcript), '22AAAAA000012Z3');

  const formFields = [
    { key: 'mobile', name: 'mobile', label: 'Mobile', type: 'tel' },
    { key: 'gstin', name: 'gstin', label: 'GSTIN', type: 'text' },
  ];
  assert.deepEqual(extractSpokenContactValues(transcript, formFields), {
    gstin: '22AAAAA000012Z3',
  });

  test('understands collapsed speech for four times zero and other repeated phrases', () => {
    assert.equal(normalizeSpokenGstin('GSTIN 22 AAP FU fortimezero 12 Z 3'), '22AAPFU000012Z3');
    assert.equal(normalizeSpokenGstin('GSTIN 22 AAP FU fourtimezero 12 Z 3'), '22AAPFU000012Z3');
    assert.equal(normalizeSpokenGstin('GSTIN 22 AAP FU four times zero 12 Z 3'), '22AAPFU000012Z3');
    assert.equal(normalizeSpokenGstin('GSTIN 22 AAP FU for time zero 12 Z 3'), '22AAPFU000012Z3');
    assert.equal(normalizeSpokenGstin('GSTIN 22 five times A 0939 F 1 Z V'), '22AAAAA0939F1ZV');
  });
});

test('expands double-letter GSTIN phrases instead of storing the word double', () => {
  assert.equal(expandRepeatedSpeech('36 DOUBLE A BCYUN9', 'gstin').replace(/\s+/g, ' ').trim(), '36 AA BCYUN9');
  assert.equal(normalizeSpokenGstinForFill('36 DOUBLE A BCYUN9'), '36AABCYUN9');
  assert.equal(normalizeSpokenGstinForFill('36 double a b c y u n 9'), '36AABCYUN9');
  assert.equal(normalizeSpokenGstinForFill('36DOUBLEEABCYUN9'), '36EEABCYUN9');
  assert.equal(normalizeSpokenGstinForFill('36DOUBLEABCYUN9'), '36AABCYUN9');
});

test('recognizes GSTIN whether browser spells the marker or speaks the exact formatted value', () => {
  assert.equal(normalizeSpokenGstin('GSTIN 27AAPFU0939F1ZV'), '27AAPFU0939F1ZV');
  assert.equal(normalizeSpokenGstin('G S T I N number 27 A A P F U 0939 F 1 Z V'), '27AAPFU0939F1ZV');
  assert.equal(normalizeSpokenGstin('GST number twenty seven AAPFU zero nine three nine F one Z V'), '27AAPFU0939F1ZV');
  assert.equal(normalizeSpokenGstin('GST in is 27 AAPFU 0939 F 1 Z V'), '27AAPFU0939F1ZV');

  const formFields = [
    { key: 'mobile', name: 'mobile', label: 'Mobile', type: 'tel' },
    { key: 'gstin', name: 'gstin', label: 'GSTIN', type: 'text' },
  ];
  assert.deepEqual(
    extractSpokenContactValues('G S T I N number 27 A A P F U 0939 F 1 Z V', formFields),
    { gstin: '27AAPFU0939F1ZV' },
  );
});

test('detects an unlabelled GSTIN format and assigns it only to the GSTIN field', () => {
  assert.equal(normalizeSpokenGstin('27 AAPFU 0939 F 1 Z V'), '27AAPFU0939F1ZV');
  assert.equal(normalizeSpokenGstin('27AAPFU0939F1ZV'), '27AAPFU0939F1ZV');

  const formFields = [
    { key: 'mobile', name: 'mobile', label: 'Mobile', type: 'tel' },
    { key: 'gstin', name: 'gstin', label: 'GSTIN', type: 'text' },
  ];
  assert.deepEqual(
    extractSpokenContactValues('27 A A P F U 0939 F 1 Z V', formFields),
    { gstin: '27AAPFU0939F1ZV' },
  );
});

test('preserves spoken compact and spaced GSTIN characters without sentence contamination', () => {
  assert.equal(normalizeSpokenGstinForFill('27 A A B C U 9 3 5 5 J 1 Z 5'), '27AABCU9355J1Z5');
  assert.equal(normalizeSpokenGstinForFill('27AABCU9355J1Z5'), '27AABCU9355J1Z5');

  const formFields = [
    { key: 'mobile', name: 'mobile', label: 'Mobile', type: 'tel' },
    { key: 'gstin', name: 'gstin', label: 'GSTIN', type: 'text' },
  ];
  assert.deepEqual(
    extractSpokenContactValues('27 A A B C U 9 3 5 5 J 1 Z 5', formFields),
    { gstin: '27AABCU9355J1Z5' },
  );
});

test('separates unlabelled GSTIN, mobile, and digit-only phone values without confusion', () => {
  const formFields = [
    { key: 'mobile', name: 'mobile', label: 'Mobile', type: 'tel' },
    { key: 'gstin', name: 'gstin', label: 'GSTIN', type: 'text' },
  ];

  assert.deepEqual(
    extractSpokenContactValues('27 AAPFU 0939 F 1 Z V', formFields),
    { gstin: '27AAPFU0939F1ZV' },
  );
  assert.deepEqual(
    extractSpokenContactValues('9876543210', formFields),
    { mobile: '9876543210' },
  );
  assert.deepEqual(
    extractSpokenContactValues('9876543210 27 AAPFU 0939 F 1 Z V', formFields),
    { gstin: '27AAPFU0939F1ZV', mobile: '9876543210' },
  );
  assert.deepEqual(
    extractSpokenContactValues('Mobile is 9876543210 GSTIN is 27AAPFU0939F1ZV', formFields),
    { gstin: '27AAPFU0939F1ZV', mobile: '9876543210' },
  );
});

test('fills GSTIN loosely during dictation and leaves final format validation for review or submit', () => {
  assert.equal(normalizeSpokenGstinForFill('GSTIN 27 A A P F U 0939 F 1 Z V'), '27AAPFU0939F1ZV');
  assert.equal(normalizeSpokenGstinForFill('27 AAPFU 0939 F 1 Z'), '27AAPFU0939F1Z');
  assert.equal(normalizeSpokenGstinForFill('double 2 five times A four times 0 12Z3'), '22AAAAA000012Z3');
});

test('finds an unlabelled spoken GSTIN in a direct sequence of form values', () => {
  const transcript = 'Amit 9876543210 30 15575 twenty seven A A P F U zero nine three nine F one Z V Delhi';

  assert.deepEqual(extractSpokenContactValues(transcript, fields), { gstin: '27AAPFU0939F1ZV' });
});

test('normalizes Udyam numbers spoken with gaps or spoken letters and digits', () => {
  assert.equal(normalizeSpokenUdyam('UDYAM MH 12 0012345'), 'UDYAM-MH-12-0012345');
  assert.equal(normalizeSpokenUdyam('Udyam M H one two zero zero one two three four five'), 'UDYAM-MH-12-0012345');
  assert.equal(normalizeSpokenUdyam('UDYAM-MH-12-0012345'), 'UDYAM-MH-12-0012345');
});

test('applies local-language and English edit commands to existing GSTIN values', () => {
  const gstinField = { key: 'gstin', name: 'gstin', label: 'GSTIN', type: 'text' };
  const current = '27AAPFU0939F1Z2';

  assert.equal(
    applyVoiceFieldEdit('GSTIN number galat ho gaya hai usme last me jo 2 hai use 3 kar do', gstinField, current),
    '27AAPFU0939F1Z3',
  );
  assert.equal(
    applyVoiceFieldEdit('Change the last character 2 to 3 in GSTIN number', gstinField, current),
    '27AAPFU0939F1Z3',
  );
  assert.equal(
    applyVoiceFieldEdit('Replace F with G in GSTIN number', gstinField, current),
    '27AAPGU0939F1Z2',
  );
  assert.equal(
    applyVoiceFieldEdit('Move Z 2 from the end to the start in GSTIN number', gstinField, current),
    'Z227AAPFU0939F1',
  );
});

test('applies edit commands to phone, Udyam, and ordinary text fields', () => {
  const phoneField = { key: 'mobile', name: 'mobile', label: 'Mobile', type: 'tel' };
  const udyamField = { key: 'udyam', name: 'udyam_number', label: 'Udyam number', type: 'text' };
  const nameField = { key: 'name', name: 'name', label: 'Name', type: 'text' };

  assert.equal(
    applyVoiceFieldEdit('Change the last digit 2 to 3 in mobile number', phoneField, '9876543212'),
    '9876543213',
  );
  assert.equal(
    applyVoiceFieldEdit('Udyam number me last digit 5 ko 7 karo', udyamField, 'UDYAM-MH-12-0012345'),
    'UDYAM-MH-12-0012347',
  );
  assert.equal(
    applyVoiceFieldEdit('Change Amit to Rahul in name', nameField, 'Amit Traders'),
    'Rahul Traders',
  );
});

test('normalizes bank account, IFSC, and UPI voice values', () => {
  assert.equal(normalizeSpokenDigits('Account number one two three four five six seven eight'), '12345678');
  assert.equal(normalizeSpokenDigits('Account number 1234 5678 9012'), '123456789012');
  assert.equal(normalizeSpokenIfsc('IFSC H D F C zero zero zero one two three four'), 'HDFC0001234');
  assert.equal(normalizeSpokenIfsc('IFSC HDFC0001234'), 'HDFC0001234');
  assert.equal(normalizeSpokenUpi('UPI is amit at ok axis'), 'amit@okaxis');
  assert.equal(normalizeSpokenUpi('amit dot kumar at ok axis'), 'amit.kumar@okaxis');
});

test('does not infer an invalid or incomplete GSTIN', () => {
  assert.equal(normalizeSpokenGstin('GSTIN 27 AAPFU 0939 F 1 Z'), '');
  assert.equal(normalizeSpokenGstin('Amit mobile 9876543210 credit limit 15575'), '');
  assert.deepEqual(extractSpokenContactValues('Customer name Rahul', fields), {});
  assert.deepEqual(
    extractSpokenContactValues('Customer name Rahul Ravi dot Kumar at Gmail dot com and GSTIN is 27 AAPFU 0939 F 1 Z V', fields),
    { email: 'ravi.kumar@gmail.com', gstin: '27AAPFU0939F1ZV' },
  );
});
