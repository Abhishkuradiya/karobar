const emailPattern = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+/i;
const gstinPattern = /[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[A-Z0-9]/i;
const emailMarker = /\b(?:e[\s-]?mail(?:\s+address)?|mail\s+id)\b\s*(?:is\b\s*)?/i;
const gstinMarker = /\b(?:gstin|gst\s+(?:number|no\.?|id)|gst identification number)\b\s*(?:is\b\s*)?/i;
const nextFieldMarker = /(?:[,;]|\s)\b(?:gstin|gst\s+(?:number|no\.?|id)|email|e-mail|mail\s+id|mobile|phone|state|address|customer\s+name|supplier\s+name)\b/i;
const spokenDigits = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5',
  six: '6', seven: '7', eight: '8', nine: '9',
  ten: '10', eleven: '11', twelve: '12', thirteen: '13', fourteen: '14',
  fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18', nineteen: '19',
  twenty: '2', thirty: '3', forty: '4', fifty: '5',
  sixty: '6', seventy: '7', eighty: '8', ninety: '9',
};

function fieldDescription(field) {
  return `${field.name || ''} ${field.label || ''}`.replace(/[_-]+/g, ' ').toLowerCase();
}

export function isEmailField(field) {
  return field.type === 'email' || /\b(?:e-?mail|mail id)\b/i.test(fieldDescription(field));
}

export function isGstinField(field) {
  return /\b(?:gstin|gst\s+(?:number|no\.?|id)|gst identification number)\b/i.test(fieldDescription(field));
}

function valueAfterMarker(source, marker) {
  const match = marker.exec(source);
  if (!match) return '';
  const value = source.slice(match.index + match[0].length);
  const nextField = nextFieldMarker.exec(value);
  return (nextField ? value.slice(0, nextField.index) : value)
    .replace(/\s+\b(?:and|then)(?:\s+also)?\s*$/i, '')
    .trim();
}

export function normalizeSpokenEmail(value) {
  const source = String(value || '').trim();
  const direct = source.match(emailPattern);
  if (direct) return direct[0];

  const candidate = valueAfterMarker(source, emailMarker) || source;
  if (!/\b(?:at|dot|period|full stop|underscore|hyphen|dash|plus)\b/i.test(candidate)) return '';
  const normalized = candidate
    .replace(/\b(?:at the rate|at sign|at)\b/gi, '@')
    .replace(/\b(?:dot|period|full stop)\b/gi, '.')
    .replace(/\b(?:under\s*score|underscore)\b/gi, '_')
    .replace(/\b(?:hyphen|dash)\b/gi, '-')
    .replace(/\bplus\b/gi, '+')
    .replace(/\s*([@._+-])\s*/g, '$1')
    .replace(/\s+/g, '');
  return normalized.match(emailPattern)?.[0] || '';
}

export function normalizeSpokenGstin(value) {
  const source = String(value || '').trim();
  const direct = source.toUpperCase().replace(/[\s-]+/g, '').match(gstinPattern);
  if (direct) return direct[0].toUpperCase();

  const candidate = valueAfterMarker(source, gstinMarker) || source;
  if (!candidate) return '';
  const spoken = candidate
    .replace(/\bdouble\s+([a-z0-9])\b/gi, '$1$1')
    .replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\b/gi, (word) => spokenDigits[word.toLowerCase()]);
  const normalized = spoken.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return normalized.match(gstinPattern)?.[0]?.toUpperCase() || '';
}

export function extractSpokenContactValues(transcript, fields) {
  const source = String(transcript || '');
  const values = {};
  const emailField = fields.find(isEmailField);
  if (emailField && (emailMarker.test(source) || emailPattern.test(source))) {
    const email = normalizeSpokenEmail(source);
    if (email) values[emailField.key] = email;
  }

  const gstinField = fields.find(isGstinField);
  if (gstinField) {
    const gstin = normalizeSpokenGstin(source);
    if (gstin) values[gstinField.key] = gstin;
  }

  return values;
}
