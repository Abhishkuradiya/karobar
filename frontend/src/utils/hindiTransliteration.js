const independentVowels = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo',
  'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au',
};

const consonants = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'ng',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'ny',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'f', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh',
  'ष': 'sh', 'स': 's', 'ह': 'h',
  'क़': 'q', 'ख़': 'kh', 'ग़': 'gh', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rh', 'फ़': 'f', 'य़': 'y',
};

const vowelSigns = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo',
  'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au',
  'ॉ': 'o', 'ॅ': 'e',
};

// Converts Hindi written in Devanagari to the Roman Hindi style commonly
// used in Indian chat. Latin text, numbers, punctuation, and existing
// Hinglish are preserved unchanged.
function transliterateSegment(value = '') {
  let output = '';
  let pendingConsonant = null;
  const chars = Array.from(String(value));

  const flushConsonant = () => {
    if (pendingConsonant) {
      output += pendingConsonant;
      pendingConsonant = null;
    }
  };

  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    const next = chars[index + 1];

    if (consonants[char]) {
      flushConsonant();
      pendingConsonant = consonants[char] + 'a';
      continue;
    }

    if (vowelSigns[char]) {
      if (pendingConsonant) {
        pendingConsonant = pendingConsonant.slice(0, -1) + vowelSigns[char];
      } else {
        output += vowelSigns[char];
      }
      continue;
    }

    if (char === '्') {
      if (pendingConsonant) pendingConsonant = pendingConsonant.slice(0, -1);
      continue;
    }

    if (char === '़') continue;

    if (char === 'ं' || char === 'ँ') {
      if (pendingConsonant) pendingConsonant = `${pendingConsonant.slice(0, -1)}n`;
      else output += 'n';
      continue;
    }

    if (char === 'ः') {
      flushConsonant();
      output += 'h';
      continue;
    }

    if (independentVowels[char]) {
      flushConsonant();
      output += independentVowels[char];
      continue;
    }

    if (char === '़' && next) continue;
    flushConsonant();
    output += char;
  }

  flushConsonant();
  return output;
}

const romanParticles = new Set(['ka', 'ke', 'ki', 'ko', 'me', 'mein', 'se', 'ne', 'par', 'hai', 'ho', 'bhi', 'to', 'na', 'ya']);

function normalizeRomanHindi(value) {
  return value.split(/(\s+)/).map((part) => {
    if (!part || /^\s+$/.test(part)) return part;
    let word = part.replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u');
    if (!romanParticles.has(word) && /[bcdfghjklmnpqrstvwxyz]a$/i.test(word)) word = word.slice(0, -1);
    return word;
  }).join('');
}

export function transliterateHindi(value = '') {
  return String(value)
    .replace(/[\u0900-\u097f]+/g, (segment) => normalizeRomanHindi(transliterateSegment(segment)))
    .replace(/\s+/g, ' ')
    .trim();
}
