const emailPattern = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+/i;
const gstinPattern = /[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[A-Z0-9]/i;
const emailMarker = /\b(?:e[\s-]?mail(?:\s+address)?|mail\s+id)\b\s*(?:is\b\s*)?/i;
const gstinMarker = /\b(?:gstin|gst\s+in|g\s*s\s*t\s*i\s*n|gst\s+(?:number|no\.?|id)|gst identification number)\b\s*(?:is\b\s*)?/i;
const udyamMarker = /\b(?:udyam|udyog\s+aadhar|udyam\s+(?:number|no\.?|registration)|msme\s+(?:number|no\.?))\b\s*(?:is\b\s*)?/i;
const nextFieldMarker = /(?:[,;]|\s)\b(?:gstin|gst\s+(?:number|no\.?|id)|email|e-mail|mail\s+id|mobile|phone|business\s+phone|state|city|pin\s*code|postal\s*code|address|legal\s+name|business\s+name|customer\s+name|supplier\s+name)\b/i;
const spokenDigits = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5',
  six: '6', seven: '7', eight: '8', nine: '9',
  ten: '10', eleven: '11', twelve: '12', thirteen: '13', fourteen: '14',
  fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18', nineteen: '19',
  twenty: '2', thirty: '3', forty: '4', fifty: '5',
  sixty: '6', seventy: '7', eighty: '8', ninety: '9',
};

const spokenRepeatCounts = {
  0: 0, zero: 0, one: 1, once: 1, single: 1,
  2: 2, two: 2, double: 2, twice: 2,
  3: 3, three: 3, triple: 3, thrice: 3,
  4: 4, four: 4, 5: 5, five: 5, 6: 6, six: 6,
  7: 7, seven: 7, 8: 8, eight: 8, 9: 9, nine: 9,
  10: 10, ten: 10, 11: 11, eleven: 11, 12: 12, twelve: 12,
  एक: 1, एक्का: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5,
  छह: 6, सात: 7, आठ: 8, नौ: 9, दस: 10,
};

export function expandRepeatedSpeech(source, context = '') {
  let expanded = String(source || '');
  const gstinContext = context === 'gstin'
    || /\b(?:gstin|gst\s+(?:number|no|id))\b/i.test(expanded);
  const repeatCount = (word) => {
    const normalized = String(word || '').trim().toLowerCase();
    return spokenRepeatCounts[normalized] ?? (/^\d+$/.test(normalized) ? Number(normalized) : 0);
  };
  const repeatValue = (word) => {
    const normalized = String(word || '').trim().toLowerCase();
    if (gstinContext && /^8$/.test(normalized)) return 'A';
    if (/^\d+$/.test(normalized)) return normalized;
    if (spokenDigits[normalized] !== undefined) return spokenDigits[normalized];
    if (/^[a-z]$/i.test(normalized)) return normalized.toUpperCase();
    return '';
  };

  // Handle recognition variants that merge words together.
  expanded = expanded
    .replace(/fortimezero|fourtimezero|for time zero|four time zero|four times zero/gi, '0000')
    .replace(/(?:^|[\s])double(?:[\s-]*)([a-z])/gi, (_match, value) => ` ${repeatValue(value).repeat(2)} `)
    .replace(/(?:^|[\s])triple(?:[\s-]*)([a-z])/gi, (_match, value) => ` ${repeatValue(value).repeat(3)} `)
    .replace(/double([a-z])/gi, (_match, value) => repeatValue(value).repeat(2))
    .replace(/triple([a-z])/gi, (_match, value) => repeatValue(value).repeat(3))
    .replace(/fivetime([a-z])/gi, (_match, value) => repeatValue(value).repeat(5))
    .replace(/five\s*times?\s*([a-z])/gi, (_match, value) => repeatValue(value).repeat(5))
    .replace(/([a-z])\s*5\s*(?:times?|baar)\b/gi, (_match, value) => repeatValue(value).repeat(5));

  expanded = expanded.replace(
    /\b(double|twice|triple|thrice)\s+([a-z0-9])\b/gi,
    (_match, countWord, value) => repeatValue(value).repeat(repeatCount(countWord)),
  );

  // count then value: "5 times A", "five times zero", "4 baar 0"
  expanded = expanded.replace(
    /\b([a-z0-9]+|एक|एक्का|दो|तीन|चार|पांच|पाँच|छह|सात|आठ|नौ|दस)\s+(?:times?|time|repeat(?:ed)?|बार|baar|baars?|reps?)\s+(?:of\s+)?([a-z0-9]+)\b/giu,
    (_match, countWord, valueWord) => {
      const count = repeatCount(countWord);
      const value = repeatValue(valueWord);
      return count && value ? value.repeat(count) : _match;
    },
  );

  // value then count: "A 5 times", "A 5 baar", "0 four times"
  expanded = expanded.replace(
    /\b([a-z0-9])\s+([a-z0-9]+|एक|एक्का|दो|तीन|चार|पांच|पाँच|छह|सात|आठ|नौ|दस)\s+(?:times?|time|repeat(?:ed)?|बार|baar|baars?)\b/giu,
    (_match, valueWord, countWord) => {
      const count = repeatCount(countWord);
      const value = repeatValue(valueWord);
      return count && value ? value.repeat(count) : _match;
    },
  );

  // A compact spoken chunk can itself contain several digits:
  // "0000 four times" means repeat 0000 four times.
  expanded = expanded.replace(
    /\b([0-9]+)\s+(four|for|char|चार|4)\s+(?:times?|time|baar)\b/giu,
    (_match, value) => String(value).repeat(4),
  );

  return expanded;
}

function fieldDescription(field) {
  return `${field.name || ''} ${field.label || ''}`.replace(/[_-]+/g, ' ').toLowerCase();
}

export function isEmailField(field) {
  return field.type === 'email' || /\b(?:e-?mail|mail id)\b/i.test(fieldDescription(field));
}

export function isGstinField(field) {
  return /\b(?:gstin|gst\s+(?:number|no\.?|id)|gst identification number)\b/i.test(fieldDescription(field));
}

export function isUdyamField(field) {
  return /\b(?:udyam|udyog\s+aadhar|msme)\b/i.test(fieldDescription(field));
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
  const compactRecognized = source
    .replace(/\s+/g, '')
    .match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/i);
  if (compactRecognized) return compactRecognized[0].toLowerCase();

  const direct = source.match(emailPattern);
  if (direct) return direct[0];

  const spokenEmailMarker = /\b(?:email|e[\s-]?mail|mail\s+id)\b\s*(?:is\b\s*)?/i;
  const markerCandidate = valueAfterMarker(source, spokenEmailMarker);
  let candidate = markerCandidate || '';
  if (!candidate) {
    const dotLocalPattern = source.match(
      /\b([a-z0-9]+)\s+dot\s+([a-z0-9]+)\s+at\s+([a-z0-9]+)\s+(?:dot|period|full stop)\s+([a-z]{2,10})\b/i,
    );
    if (dotLocalPattern) {
      candidate = `${dotLocalPattern[1]} dot ${dotLocalPattern[2]} at ${dotLocalPattern[3]} dot ${dotLocalPattern[4]}`;
    } else {
      const atDomainPattern = source.match(
        /\b([a-z0-9]+(?:[\s_-]+[a-z0-9]+){0,4})\s+(?:at|at sign|at the rate)\s+([a-z0-9]+)\s+(?:dot|period|full stop)\s+([a-z]{2,10})\b/i,
      );
      if (atDomainPattern) {
        const localWords = atDomainPattern[1].trim().split(/\s+/).slice(-4).join(' ');
        candidate = `${localWords} at ${atDomainPattern[2]} dot ${atDomainPattern[3]}`;
      }
    }
  }
  if (!candidate || !/\b(?:at|dot|period|full stop|underscore|hyphen|dash|plus)\b/i.test(candidate)) return '';

  let normalized = candidate
    .replace(/[\n\r]+/g, ' ')
    .replace(/\b(?:zero|oh)\b/gi, '0')
    .replace(/\bone\b/gi, '1')
    .replace(/\btwo\b/gi, '2')
    .replace(/\bthree\b/gi, '3')
    .replace(/\bfour\b/gi, '4')
    .replace(/\bfive\b/gi, '5')
    .replace(/\bsix\b/gi, '6')
    .replace(/\bseven\b/gi, '7')
    .replace(/\beight\b/gi, '8')
    .replace(/\bnine\b/gi, '9')
    .replace(/\b(?:at the rate|at sign)\b/gi, '@')
    .replace(/\bat\b/gi, '@')
    .replace(/\b(?:dot|period|full stop)\b/gi, '.')
    .replace(/\b(?:under\s*score|underscore)\b/gi, '_')
    .replace(/\b(?:hyphen|dash)\b/gi, '-')
    .replace(/\bplus\b/gi, '+')
    .replace(/\s*([@._+-])\s*/g, '$1')
    .trim();

  normalized = normalized.replace(/\s+/g, '');
  normalized = normalized.replace(/[^a-z0-9.!#$%&'*+/=?^_`{|}~@+-]/gi, '');

  const atIndex = normalized.indexOf('@');
  if (atIndex > 0) {
    let local = normalized.slice(0, atIndex);
    local = local.replace(/^[^a-z0-9]+/i, '');
    const domainAndRest = normalized.slice(atIndex + 1);
    const domainMatch = domainAndRest.match(/^([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i);
    if (domainMatch) {
      const email = markerCandidate
        ? `${local}@${domainMatch[1]}`
        : `${local}@${domainMatch[1]}`.toLowerCase();
      if (emailPattern.test(email)) return email.match(emailPattern)?.[0] || '';
    }
  }

  return '';
}

function gstinCharacterSequence(candidate) {
  const expanded = expandRepeatedSpeech(candidate, 'gstin')
    .replace(/fortimezero|fourtimezero|four times zero|four time zero|for time zero/gi, '0000')
    .replace(/fortimezero/gi, '0000');
  const letterNames = {
    a: 'A', aye: 'A', ay: 'A', b: 'B', bee: 'B', c: 'C', see: 'C',
    d: 'D', dee: 'D', e: 'E', ee: 'E', f: 'F', ef: 'F', g: 'G', gee: 'G',
    h: 'H', aitch: 'H', i: 'I', eye: 'I', j: 'J', jay: 'J', k: 'K', kay: 'K',
    l: 'L', el: 'L', ell: 'L', m: 'M', em: 'M', n: 'N', en: 'N',
    o: 'O', oh: 'O', p: 'P', pee: 'P', q: 'Q', queue: 'Q', kyoo: 'Q',
    r: 'R', ar: 'R', s: 'S', ess: 'S', t: 'T', tee: 'T', u: 'U', you: 'U',
    v: 'V', vee: 'V', w: 'W', doubleu: 'W', x: 'X', ex: 'X', y: 'Y', why: 'Y',
    z: 'Z', zee: 'Z', zed: 'Z',
  };
  const digitNames = {
    zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4',
    five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  };
  const ignoreWords = new Set([
    'gstin', 'gst', 'number', 'no', 'id', 'is', 'hai', 'he', 'h',
    'the', 'and', 'then', 'please', 'mera', 'meri', 'mera', 'form', 'field',
    'double', 'triple', 'twice', 'thrice', 'times', 'time', 'timesa', 'baar',
  ]);

  const result = [];
  const tokens = expanded
    .replace(/-/g, ' ')
    .replace(/,/g, ' ')
    .replace(/[^a-z0-9\s]/gi, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  tokens.forEach((token) => {
    if (ignoreWords.has(token)) return;
    if (digitNames[token]) {
      result.push(digitNames[token]);
      return;
    }
    if (spokenDigits[token]) {
      result.push(spokenDigits[token]);
      return;
    }
    if (letterNames[token]) {
      result.push(letterNames[token]);
      return;
    }
    if (/^\d+$/.test(token)) {
      result.push(token);
      return;
    }
    if (/^[a-z]+$/i.test(token) && token.length > 1) {
      token.toUpperCase().split('').forEach((character) => {
        if (/^[A-Z]$/.test(character)) result.push(character);
      });
      return;
    }
    if (/^[a-z0-9]+$/i.test(token)) {
      token.toUpperCase().split('').forEach((character) => {
        if (/^[A-Z0-9]$/.test(character)) result.push(character);
      });
    }
  });

  return result.join('').match(/[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z0-9]{4}/)?.[0] || '';
}

export function normalizeSpokenGstinForFill(value) {
  const source = String(value || '').trim();
  if (!source) return '';

  const markerCandidate = valueAfterMarker(expandRepeatedSpeech(source, 'gstin'), gstinMarker);
  const candidate = markerCandidate || expandRepeatedSpeech(source, 'gstin');

  const cleanedRepeatedText = candidate
    .replace(/\b(?:double|triple|twice|thrice)\b/gi, ' ')
    .replace(/\b(?:times?|time|baar)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const directCandidate = cleanedRepeatedText
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .match(/[0-9]{2}[A-Z0-9]{13,18}/);
  if (directCandidate) return directCandidate[0].slice(0, 30);

  // Prefer a compact or spaced value that is clearly GSTIN-like. This avoids
  // converting unrelated words such as names or form instructions into letters.
  const compactSource = candidate
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const directCompact = compactSource.match(/\d{2}[A-Z0-9]{13}/);
  if (directCompact) return directCompact[0];

  const directPunctuationPattern = candidate.toUpperCase().match(/\b\d{2}[A-Z]{5}\d{4}[A-Z0-9]{4}\b/);
  if (directPunctuationPattern) return directPunctuationPattern[0];

  const directLoosePattern = candidate.toUpperCase().match(/\b\d{2}[A-Z]{5}\d{3,}/);
  if (directLoosePattern) return directLoosePattern[0].replace(/[^A-Z0-9]/g, '').slice(0, 30);

  const compactDirect = candidate
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .match(/[A-Z0-9]{6,30}/);
  if (compactDirect && /^[A-Z0-9]+$/.test(compactDirect[0])) {
    const compact = compactDirect[0];
    if (/^[0-9]/.test(compact) || /\b(?:gstin|gst)\b/i.test(candidate)) return compact.slice(0, 30);
  }

  const letters = {
    a: 'A', aye: 'A', ay: 'A', b: 'B', bee: 'B', c: 'C', see: 'C',
    d: 'D', dee: 'D', e: 'E', ee: 'E', f: 'F', ef: 'F', g: 'G', gee: 'G',
    h: 'H', aitch: 'H', i: 'I', eye: 'I', j: 'J', jay: 'J', k: 'K', kay: 'K',
    l: 'L', el: 'L', ell: 'L', m: 'M', em: 'M', n: 'N', en: 'N',
    o: 'O', oh: 'O', p: 'P', pee: 'P', q: 'Q', queue: 'Q', kyoo: 'Q',
    r: 'R', ar: 'R', s: 'S', ess: 'S', t: 'T', tee: 'T', u: 'U', you: 'U',
    v: 'V', vee: 'V', w: 'W', doubleu: 'W', x: 'X', ex: 'X', y: 'Y', why: 'Y',
    z: 'Z', zee: 'Z', zed: 'Z',
  };
  const digits = {
    zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4',
    five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  };
  const ignored = new Set(['gstin', 'gst', 'number', 'no', 'id', 'is', 'hai', 'he', 'h']);
  const assembled = candidate
    .replace(/-/g, ' ')
    .replace(/[^a-z0-9\s]/gi, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token && !ignored.has(token))
    .map((token) => {
      if (digits[token]) return digits[token];
      if (spokenDigits[token]) return spokenDigits[token];
      if (letters[token]) return letters[token];
      if (/^\d+$/.test(token)) return token;
      if (/^[a-z]+$/i.test(token)) return token.toUpperCase();
      return '';
    })
    .join('')
    .replace(/[^A-Z0-9]/g, '');

  return assembled.slice(0, 30);
}

export function normalizeSpokenGstin(value) {
  const source = String(value || '').trim();
  const expandedSource = expandRepeatedSpeech(source, 'gstin');
  const markerCandidate = valueAfterMarker(expandedSource, gstinMarker);
  const candidates = [
    markerCandidate,
    expandedSource,
  ].filter(Boolean);

  for (const candidate of candidates) {
    // Unlabelled direct value: recognise the first format-valid 15-character
    // GSTIN anywhere in the transcript, before trying the more permissive
    // spoken-character assembly.
    const directCompact = candidate
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .match(/(?:[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[A-Z0-9])/i);
    if (directCompact) return directCompact[0].toUpperCase();

    const spacedDirect = candidate
      .toUpperCase()
      .replace(/\s+/g, '')
      .match(gstinPattern);
    if (spacedDirect) return spacedDirect[0].toUpperCase();

    const characterSequence = gstinCharacterSequence(candidate);
    if (characterSequence) return characterSequence.toUpperCase();

    const compactDirect = candidate
      .toUpperCase()
      .replace(/[\s-]+/g, '')
      .match(gstinPattern);
    if (compactDirect) return compactDirect[0].toUpperCase();

    const compactLoose = candidate
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .match(/[A-Z0-9]{15}/);
    if (compactLoose && (markerCandidate || /\b\d{2}\s*[A-Z]{5}\s*\d{4}\b/i.test(candidate))) {
      const loose = compactLoose[0];
      if (/^[0-9]{2}[A-Z0-9]{5}[0-9]{4}[A-Z0-9][A-Z0-9]Z[A-Z0-9]$/i.test(loose)
        || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z0-9]{4}$/i.test(loose)) {
        return loose;
      }
    }

    const letters = {
      aye: 'A', ay: 'A', a: 'A', bee: 'B', b: 'B', see: 'C', c: 'C',
      dee: 'D', d: 'D', ee: 'E', e: 'E', ef: 'F', f: 'F', gee: 'G', g: 'G',
      aitch: 'H', h: 'H', eye: 'I', i: 'I', jay: 'J', j: 'J', kay: 'K', k: 'K',
      el: 'L', ell: 'L', l: 'L', em: 'M', m: 'M', en: 'N', n: 'N',
      oh: 'O', o: 'O', pee: 'P', p: 'P', queue: 'Q', kyoo: 'Q', q: 'Q',
      ar: 'R', r: 'R', ess: 'S', s: 'S', tee: 'T', t: 'T', you: 'U', u: 'U',
      vee: 'V', v: 'V', doubleu: 'W', w: 'W', ex: 'X', x: 'X', why: 'Y', y: 'Y',
      zee: 'Z', zed: 'Z', z: 'Z',
    };
    const tokens = candidate
      .replace(/-/g, ' ')
      .replace(/[^a-z0-9\s]/gi, ' ')
      .replace(/\bdouble\s+([a-z])\b/gi, '$1 $1')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const normalized = tokens.map((token) => {
      if (/^[a-z]$/i.test(token)) return token.toUpperCase();
      if (letters[token]) return letters[token];
      if (spokenDigits[token]) {
        const digit = spokenDigits[token];
        if (/^(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)$/.test(token)) return digit;
        return digit;
      }
      if (/^\d+$/.test(token)) return token;
      return '';
    }).join('').match(gstinPattern)?.[0]?.toUpperCase();
    if (normalized) return normalized;
  }
  return '';
}

export function normalizeSpokenDigits(value) {
  const source = String(value || '').trim();
  if (!source) return '';
  const expanded = expandRepeatedSpeech(source);
  const marker = /\b(?:account\s+number|account\s+no\.?|bank\s+account\s+number|number)\b\s*(?:is\b\s*)?/i;
  const markerCandidate = valueAfterMarker(expanded, marker);
  const candidate = markerCandidate || expanded;

  const digitNames = {
    zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4',
    five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  };
  const digits = candidate
    .replace(/\b(?:account|bank|number|no|is|hai)\b/gi, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => {
      if (digitNames[token]) return digitNames[token];
      if (/^\d+$/.test(token)) return token;
      return '';
    })
    .join('');
  return digits;
}

export function normalizeSpokenIfsc(value) {
  const source = String(value || '').trim();
  if (!source) return '';
  const expanded = expandRepeatedSpeech(source);
  const marker = /\b(?:ifsc|ifsc\s+code|bank\s+code)\b\s*(?:is\b\s*)?/i;
  const markerCandidate = valueAfterMarker(expanded, marker);
  const candidate = markerCandidate || expanded;
  const direct = candidate.toUpperCase().replace(/[^A-Z0-9]/g, '').match(/[A-Z]{4}0[A-Z0-9]{6}/);
  if (direct) return direct[0];

  const letters = {
    a: 'A', aye: 'A', b: 'B', bee: 'B', c: 'C', see: 'C', d: 'D', dee: 'D',
    e: 'E', ee: 'E', f: 'F', ef: 'F', g: 'G', gee: 'G', h: 'H', aitch: 'H',
    i: 'I', eye: 'I', j: 'J', jay: 'J', k: 'K', kay: 'K', l: 'L', el: 'L',
    m: 'M', em: 'M', n: 'N', en: 'N', o: 'O', oh: 'O', p: 'P', pee: 'P',
    q: 'Q', queue: 'Q', r: 'R', ar: 'R', s: 'S', ess: 'S', t: 'T', tee: 'T',
    u: 'U', you: 'U', v: 'V', vee: 'V', w: 'W', doubleu: 'W', x: 'X',
    ex: 'X', y: 'Y', why: 'Y', z: 'Z', zee: 'Z', zed: 'Z',
  };
  const digits = { zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' };
  const assembled = candidate
    .replace(/\b(?:ifsc|ifsc\s+code|bank\s+code|is|hai)\b/gi, ' ')
    .replace(/[^a-z0-9\s]/gi, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => digits[token] || letters[token] || (/^\d+$/.test(token) ? token : (/^[a-z0-9]+$/i.test(token) ? token.toUpperCase() : '')))
    .join('');
  return assembled.match(/[A-Z]{4}0[A-Z0-9]{6}/)?.[0] || '';
}

export function normalizeSpokenUpi(value) {
  const source = String(value || '').trim();
  if (!source) return '';
  const candidate = valueAfterMarker(source, /\b(?:upi|upi\s+id)\b\s*(?:is\b\s*)?/i) || source;
  let normalized = candidate
    .replace(/[\n\r]+/g, ' ')
    .replace(/\b(?:at the rate|at sign)\b/gi, '@')
    .replace(/\bat\b/gi, '@')
    .replace(/\b(?:dot|period|full stop)\b/gi, '.')
    .replace(/\b(?:underscore|under\s*score)\b/gi, '_')
    .replace(/\b(?:hyphen|dash)\b/gi, '-')
    .replace(/\s+/g, '');
  normalized = normalized.replace(/\b(?:upi|upi\s+id|is|id)\b/gi, '');
  return normalized.match(/^[a-z0-9._-]+@[a-z0-9.-]+$/i)?.[0]?.toLowerCase() || '';
}

export function normalizeSpokenPhone(value) {
  const source = String(value || '').trim();
  const gstinContext = gstinMarker.test(source)
    || /\b(?:g\s*s\s*t\s*i\s*n|gst\s+(?:in|number|no|id)|gstin)\b/i.test(source)
    || /[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[A-Z0-9]/i.test(source);
  if (gstinContext && !/\b(?:mobile|phone|telephone|contact|tel)\b/i.test(source)) {
    return '';
  }
  const expanded = expandRepeatedSpeech(source, 'phone');
  const marker = /\b(?:mobile(?:\s+number)?|phone(?:\s+number)?|telephone|contact(?:\s+number)?|tel)\b\s*(?:is\b\s*)?/i;
  const candidate = valueAfterMarker(expanded, marker) || expanded;

  const digitWords = {
    zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4',
    five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  };
  const normalized = candidate
    .replace(/\bdouble\s+([0-9])\b/gi, '$1$1')
    .toLowerCase()
    .replace(/\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/gi, (word) => digitWords[word])
    .replace(/\D/g, '')
    .match(/\d{10}/)?.[0];
  return normalized || '';
}

const editNumberWords = {
  zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4',
  five: '5', six: '6', seven: '7', eight: '8', nine: '9',
};

const editLetterWords = {
  aye: 'A', ay: 'A', a: 'A', bee: 'B', b: 'B', see: 'C', c: 'C',
  dee: 'D', d: 'D', ee: 'E', e: 'E', ef: 'F', f: 'F', gee: 'G', g: 'G',
  aitch: 'H', h: 'H', eye: 'I', i: 'I', jay: 'J', j: 'J', kay: 'K', k: 'K',
  ell: 'L', l: 'L', em: 'M', m: 'M', en: 'N', n: 'N', oh: 'O', o: 'O',
  pee: 'P', p: 'P', queue: 'Q', q: 'Q', ar: 'R', r: 'R', ess: 'S', s: 'S',
  tee: 'T', t: 'T', you: 'U', u: 'U', vee: 'V', v: 'V', doubleu: 'W', w: 'W',
  ex: 'X', x: 'X', why: 'Y', y: 'Y', zee: 'Z', zed: 'Z', z: 'Z',
};

function normalizeSpokenCharacters(value) {
  const expanded = expandRepeatedSpeech(value);
  const tokens = expanded
    .replace(/-/g, ' ')
    .replace(/[^a-z0-9\s]/gi, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  return tokens.map((token) => {
    if (/^[a-z]$/i.test(token)) return token.toUpperCase();
    if (editLetterWords[token]) return editLetterWords[token];
    if (editNumberWords[token]) return editNumberWords[token];
    if (/^\d+$/.test(token)) return token;
    return '';
  }).join('');
}

function ordinalPosition(transcript, fieldLength) {
  if (/\b(?:last|ending|end|last m|aakhir|akhir|end m)\b/i.test(transcript)) return fieldLength - 1;
  if (/\b(?:first|starting|beginning|start|shuru|shuruat)\b/i.test(transcript)) return 0;
  const explicit = transcript.match(/\b(?:position|index|character|number|digit|letter|place)\s*(?:no\.?|number)?\s*(\d+)\b/i);
  if (explicit) {
    const position = Number(explicit[1]);
    if (position >= 1 && position <= fieldLength) return position - 1;
  }
  const lastNumber = transcript.match(/\b(?:at|on|position)?\s*(\d+)(?:st|nd|rd|th)?\s*(?:character|position|place)\b/i);
  if (lastNumber) {
    const position = Number(lastNumber[1]);
    if (position >= 1 && position <= fieldLength) return position - 1;
  }
  return null;
}

export function applyVoiceFieldEdit(transcript, field, currentValue) {
  const source = String(transcript || '').trim();
  const current = String(currentValue || '').trim();
  if (!source || !current) return null;

  const lower = source.toLowerCase();
  const fieldDescription = `${field?.name || ''} ${field?.label || ''}`.toLowerCase();
  const isGstin = isGstinField(field);
  const isUdyam = isUdyamField(field);
  const isPhone = field?.type === 'tel' || /\b(?:mobile|phone|telephone|tel)\b/i.test(fieldDescription);
  const editIntent = /\b(?:change|replace|replace|correct|edit|update|modify|move|swap|switch|shift|put|set|make|badal|badlo|badla|karo|kar do|karna|kijiye|sudhar|sahi|jagah|crrrect)\b/i.test(source)
    || /\b(?:change|correct|edit|update|replace|badal|sudhar)\b/i.test(source);
  if (!editIntent) return null;

  const fieldTargeted = isGstin
    ? /\bgst(?:in| number| no\.?| id)?\b/i.test(lower)
    : isUdyam
      ? /\budyam|udyog|msme\b/i.test(lower)
      : isPhone
        ? /\b(?:mobile|phone|telephone|tel|number)\b/i.test(lower)
        : fieldDescription && lower.includes(fieldDescription.split(/\s+/).find((word) => word.length >= 4) || '\u0000');

  if (!fieldTargeted) return null;

  const length = isGstin ? 15 : isUdyam ? current.length : isPhone ? 10 : current.length;
  const position = ordinalPosition(source, length);

  // "last m jo 2 hai use 3 kar do", "last character 2 to 3",
  // "change the last digit from 2 to 3", and Hindi/Hinglish variants.
  if (position !== null) {
    const lastPairPatterns = [
      /\b(?:last|ending|end|akhir|aakhir|first|starting|start|shuru)\b[^\dA-Za-z]*(?:jo\s*)?(.+?)\s+(?:hai|he|h)?\s*(?:use|ko|to|with|as)\s+(.+?)(?:\s+(?:kar|karo|kar\s*do|bana|bana\s*do|rakh|rakho|rakh\s*do|change|replace|set|correct|update)\b.*)?$/i,
      /\b(?:last|first|starting|ending|start|end)\s+(?:character|digit|letter|number|position)\s+(.+?)\s+(?:to|with|as)\s+(.+?)(?:\b.*)?$/i,
      /\b(?:change|replace|correct|update)\b.*\b(?:last|first|starting|ending|start|end)\b.*\b(?:from\s+)?(.+?)\s+(?:to|with|as)\s+(.+)$/i,
    ];
    for (const pattern of lastPairPatterns) {
      const pairMatch = source.match(pattern);
      if (!pairMatch) continue;
      const findRaw = pairMatch[1];
      const replaceRaw = pairMatch[2];
      if (!replaceRaw) continue;
      const find = isGstin || isUdyam || isPhone ? normalizeSpokenCharacters(findRaw) : findRaw.trim();
      const replacement = isGstin || isUdyam ? normalizeSpokenCharacters(replaceRaw).slice(-1)
        : isPhone ? normalizeSpokenCharacters(replaceRaw).replace(/\D/g, '').slice(-1)
          : replaceRaw.trim();
      if (find && replacement) {
        const index = /\blast|end|akhir|aakhir\b/i.test(lower) ? current.lastIndexOf(find) : current.indexOf(find);
        if (index >= 0) return current.slice(0, index) + replacement + current.slice(index + find.length);
      }
      if (replacement) {
        return current.slice(0, position) + replacement + current.slice(position + 1);
      }
    }
  }

  // "last m jo 12Z5 se use starting m rkho" / "move 12Z5 from end to start"
  const moveSegments = source.match(/(?:\bjo\s+(.+?)\s+(?:se|from)\s+(?:use\s+)?(?:the\s+)?(.+?\s*?)\s+(?:m\s+|me\s+)?(?:rkho|rakh\s*do|karo|put|move|shift)|\b(?:move|shift|put|take)\s+(.+?)\s+from\s+(?:the\s+)?(last|end|first|start|beginning)\s+(?:to|at)\s+(?:the\s+)?(last|end|first|start|beginning)\b)/i);
  if (moveSegments) {
    const segmentRaw = moveSegments[1] || moveSegments[3];
    const segment = isGstin || isUdyam ? normalizeSpokenCharacters(segmentRaw) : segmentRaw.trim();
    if (segment) {
      let updated = current;
      const sourceIndex = /(?:last|end|aakhir|akhir)/i.test(source) ? updated.lastIndexOf(segment) : updated.indexOf(segment);
      if (sourceIndex >= 0) {
        updated = updated.slice(0, sourceIndex) + updated.slice(sourceIndex + segment.length);
        const destination = moveSegments[2] || moveSegments[5] || '';
        if (/starting|start|beginning|first|shuru/i.test(destination + ' ' + source)) updated = segment + updated;
        else updated = updated + segment;
        return updated;
      }
    }
  }

  // Replace the value at a named position or replace the first/last occurrence.
  const withMatch = source.match(/\b(?:change|replace|set|make|correct|update|put)\b[\s\S]*?\b(?:from\s+)?(.+?)\s+(?:to|with|as|bana\s*do|karo|kar\s*do)\s+(.+)$/i)
    || source.match(/(?:\b(.+?)\s+(?:ko|ki\s+jagah|instead\s+of)\s+(.+?)\s+(?:karo|bana\s*do|rakh\s*do|do)\b)/i);
  if (position !== null) {
    let replacementSource = withMatch?.[2]
      || source.match(/\b(?:to|with|as)\s+(.+)$/i)?.[1]
      || source.match(/(?:karo|kar\s*do|bana\s*do|rakh\s*do)\s+(.+)$/i)?.[1]
      || source.match(/(?:use|rakh)\s+(?:as\s+)?(.+?)(?:\s+(?:at|in|from)\s+(?:the\s+)?(?:start|beginning|end|last|first))?$/i)?.[1];
    if (replacementSource) {
      const replacement = isGstin || isUdyam
        ? normalizeSpokenCharacters(replacementSource)
        : isPhone
          ? normalizeSpokenCharacters(replacementSource).replace(/\D/g, '')
          : replacementSource.trim();
      if (replacement) {
        const positionValue = isGstin || isUdyam ? replacement.slice(-1) : isPhone ? replacement.slice(-1) : replacement;
        if (positionValue) {
          const updated = current.slice(0, position) + positionValue + current.slice(position + 1);
          return updated;
        }
      }
    }
  }

  // "replace X with Y" / "X ko Y karo" / "X ki jagah Y rakh do"
  let pair = source.match(/\b(?:replace|change|correct|edit|update)\s+(.+?)\s+(?:to|with|as)\s+(.+?)(?:\s+(?:in|at|from)\s+(?:the\s+)?(?:gst.*|udyam.*|mobile.*|phone.*|name.*|field.*))?$/i);
  if (pair) {
    pair[2] = pair[2].replace(/\s+(?:in|at|from)\s+(?:the\s+)?(?:gst(?:in)?.*|udyam.*|mobile.*|phone.*|name.*|field.*)$/i, '').trim();
  }
  if (!pair) pair = source.match(/\b(.+?)\s+(?:ko|ki\s+jagah)\s+(.+?)\s+(?:karo|bana\s*do|rakh\s*do|rakho|kar\s*do)\b/i);
  if (pair) {
    const findRaw = pair[1];
    const replaceRaw = pair[2];
    const find = isGstin || isUdyam || isPhone ? normalizeSpokenCharacters(findRaw) : findRaw.trim();
    const replacement = isGstin || isUdyam ? normalizeSpokenCharacters(replaceRaw) : isPhone ? normalizeSpokenCharacters(replaceRaw).replace(/\D/g, '') : replaceRaw.trim();
    if (find && replacement) {
      const index = /last|end|akhir|aakhir/i.test(lower) ? current.lastIndexOf(find) : current.indexOf(find);
      if (index >= 0) return current.slice(0, index) + replacement + current.slice(index + find.length);
    }
  }

  // "move / put segment from end to starting"
  const moveMatch = source.match(/\b(?:move|shift|swap|put|take|rakh)\s+(.+?)\s+(?:from\s+(?:the\s+)?(?:start|beginning|first|end|last)|(?:se|from)\s+(?:start|beginning|first|end|last)\s+(?:ko|to|at|pe)?\s*(?:the\s+)?(?:start|beginning|first|end|last))/i);
  if (moveMatch) {
    const segment = isGstin ? normalizeSpokenCharacters(moveMatch[1]) : moveMatch[1].trim();
    if (segment) {
      let updated = current;
      const index = /end|last|akhir|aakhir/i.test(source) ? updated.lastIndexOf(segment) : updated.indexOf(segment);
      if (index >= 0) {
        updated = updated.slice(0, index) + updated.slice(index + segment.length);
        if (/start|beginning|first|shuru/i.test(source.split(/\b(?:to|se|ko)\b/i).slice(-1)[0] || source)) updated = segment + updated;
        else updated = updated + segment;
        return updated;
      }
    }
  }

  return null;
}

export function normalizeSpokenUdyam(value) {
  const source = String(value || '').trim();
  const expanded = expandRepeatedSpeech(source, 'udyam');
  const markerMatch = udyamMarker.exec(expanded);
  const candidate = markerMatch
    ? expanded.slice(markerMatch.index + markerMatch[0].length)
    : expanded;
  const spokenSource = markerMatch ? expanded : candidate;

  const alphabet = {
    a: 'A', b: 'B', c: 'C', d: 'D', e: 'E', f: 'F', g: 'G', h: 'H',
    i: 'I', j: 'J', k: 'K', l: 'L', m: 'M', n: 'N', o: 'O', p: 'P',
    q: 'Q', r: 'R', s: 'S', t: 'T', u: 'U', v: 'V', w: 'W', x: 'X',
    y: 'Y', z: 'Z',
  };
  const digitWords = {
    zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5',
    six: '6', seven: '7', eight: '8', nine: '9',
  };
  const spokenCompact = spokenSource
    .toLowerCase()
    .replace(/\b(?:udyam|udyog aadhar)\b/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => digitWords[token]
      || (/^\d+$/.test(token) ? token
        : (token.length === 2 && /^[a-z]{2}$/i.test(token)
          ? token.toUpperCase()
          : (alphabet[token] || ''))))
    .join('');
  if (/^[A-Z]{2}\d{9}$/i.test(spokenCompact)) {
    const upper = spokenCompact.toUpperCase();
    return `UDYAM-${upper.slice(0, 2)}-${upper.slice(2, 4)}-${upper.slice(4)}`;
  }

  const compact = candidate
    .toUpperCase()
    .replace(/\bUDYAM\b/g, 'UDYAM')
    .replace(/[-\s]+/g, '')
    .replace(/[^A-Z0-9]/g, '');

  if (compact.startsWith('UDYAM') && compact.length >= 12) {
    const rest = compact.slice(5).replace(/\D/g, '');
    const letters = compact.slice(5).match(/[A-Z]{2}/)?.[0];
    if (letters && rest.length >= 9) {
      return `UDYAM-${letters}-${rest.slice(0, 2)}-${rest.slice(2)}`;
    }
  }

  const direct = candidate.toUpperCase().match(/\bUDYAM[-\s]*[A-Z]{2}[-\s]*[0-9]{2}[-\s]*[0-9]{7,8}\b/);
  if (direct) return direct[0].replace(/[-\s]+/g, '-');

  const loose = candidate.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const looseMatch = loose.match(/UDYAM[A-Z]{2}[0-9]{9,10}/);
  if (looseMatch) {
    const value = looseMatch[0];
    return `UDYAM-${value.slice(5, 7)}-${value.slice(7, 9)}-${value.slice(9)}`;
  }
  return '';
}

export function extractSpokenContactValues(transcript, fields) {
  const source = String(transcript || '');
  const values = {};
  const emailField = fields.find(isEmailField);
  const directEmailMatch = normalizeSpokenEmail(source);
  if (emailField && (emailMarker.test(source) || emailPattern.test(source) || directEmailMatch)) {
    const email = normalizeSpokenEmail(source);
    if (email) values[emailField.key] = email;
  }

  const gstinField = fields.find(isGstinField);
  let gstin = '';
  if (gstinField) {
    gstin = normalizeSpokenGstin(source);
    if (!gstin) {
      const loose = normalizeSpokenGstinForFill(source);
      if (
        /[A-Z]/.test(loose)
        && /\d/.test(loose)
        && loose.length >= 6
        && /[A-Z]/.test(loose.slice(2, 7))
      ) {
        gstin = loose;
      }
    }
    if (gstin) values[gstinField.key] = gstin;
  }

  const explicitGstinMarker = gstinMarker.test(source)
    || /\b(?:g\s*s\s*t\s*i\s*n|gst\s+(?:in|number|no|id)|gstin)\b/i.test(source);
  const gstinLike = Boolean(gstin)
    || explicitGstinMarker
    || /\b\d{2}[ -]?[A-Z]{5}[ -]?\d{4}\b/i.test(source);
  const phoneMarker = /\b(?:mobile(?:\s+number)?|phone(?:\s+number)?|telephone|contact(?:\s+number)?|tel)\b/i.test(source);
  const hasStandalonePhone = /\b\d{10}\b/.test(source);
  const phoneField = fields.find((field) => field.type === 'tel' || /\b(?:mobile|phone|telephone|tel)\b/i.test(fieldDescription(field)));
  if (phoneField && (!gstinLike || phoneMarker || hasStandalonePhone)) {
    const phone = normalizeSpokenPhone(source);
    if (phone) values[phoneField.key] = phone;
  }

  const udyamField = fields.find(isUdyamField);
  if (udyamField) {
    const udyam = normalizeSpokenUdyam(source);
    if (udyam) values[udyamField.key] = udyam;
  }

  return values;
}
