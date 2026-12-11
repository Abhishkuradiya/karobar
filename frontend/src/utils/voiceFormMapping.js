import { indiaStates } from './indiaStates.js';

function normalizeFieldText(value) {
  return String(value || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase();
}

function escapePattern(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const spokenNumberWords = {
  zero: '0',
  oh: '0',
  one: '1',
  won: '1',
  van: '1',
  ek: '1',
  two: '2',
  to: '2',
  too: '2',
  tu: '2',
  do: '2',
  three: '3',
  teen: '3',
  four: '4',
  for: '4',
  char: '4',
  five: '5',
  paanch: '5',
  panch: '5',
  six: '6',
  chhe: '6',
  seven: '7',
  saat: '7',
  eight: '8',
  aath: '8',
  nine: '9',
  nau: '9',
  ten: '10',
  das: '10',
};

function compactMatchText(value) {
  return String(value || '')
    .toLocaleLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/gi, '');
}

function normalizeSpokenEntityText(value) {
  return String(value || '')
    .toLocaleLowerCase()
    .replace(/([a-z])(\d)/gi, '$1 $2')
    .replace(/(\d)([a-z])/gi, '$1 $2')
    .replace(/[^a-z0-9\u0900-\u097f\s]+/gi, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => spokenNumberWords[token] || token)
    .join('');
}

function similarityScore(left, right) {
  const a = compactMatchText(left);
  const b = compactMatchText(right);
  if (!a || !b) return 0;
  if (a === b) return 1;

  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp = Array.from({ length: rows }, (_, i) => {
    const row = new Array(cols).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j < cols; j += 1) dp[0][j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
    }
  }
  return 1 - dp[a.length][b.length] / Math.max(a.length, b.length);
}

export function extractOptionPrimaryLabel(label) {
  return String(label || '').split('·')[0].trim();
}

export function matchSelectOptionValue(options = [], rawValue, field = {}) {
  const candidate = String(rawValue ?? '').trim();
  if (!candidate || !Array.isArray(options) || options.length === 0) return null;
  const lowerCandidate = candidate.toLocaleLowerCase();

  // 1. Exact value or exact label
  const exact = options.find((option) => (
    String(option.value) === candidate
    || String(option.label || '').trim().toLocaleLowerCase() === lowerCandidate
  ));
  if (exact) return exact.value;

  // 2. Numeric equality (e.g. GST rate "5%", "5.00", "5" -> "5")
  const numericCandidate = candidate.replace(/%/g, '').trim();
  if (/^\d+(?:\.\d+)?$/.test(numericCandidate)) {
    const numValue = Number(numericCandidate);
    const numericMatch = options.find((option) => {
      const optVal = String(option.value || '').trim();
      return /^\d+(?:\.\d+)?$/.test(optVal) && Number(optVal) === numValue;
    });
    if (numericMatch) return numericMatch.value;
  }

  // 3. Exact or space/punctuation-normalized match against primary option label (before "·")
  const compactCandidate = compactMatchText(candidate);
  const spokenCandidate = normalizeSpokenEntityText(candidate);
  const primaryMatch = options.find((option) => {
    const primary = extractOptionPrimaryLabel(option.label);
    return primary.toLocaleLowerCase() === lowerCandidate
      || (compactCandidate && compactMatchText(primary) === compactCandidate)
      || (spokenCandidate && normalizeSpokenEntityText(primary) === spokenCandidate);
  });
  if (primaryMatch) return primaryMatch.value;

  // 4. For entity selects (customer, supplier, product, bank account), allow high-confidence fuzzy / token match
  const fieldDesc = normalizeFieldText(`${field.name || ''} ${field.label || ''}`);
  const isEntitySelect = /\b(?:customer|supplier|vendor|product|bank\s*account)\b/.test(fieldDesc);
  if (!isEntitySelect) return null;

  const candidateVariants = [candidate];
  const strippedLeadingCount = candidate.replace(/^(?:van|one|ek|1)\s+/i, '').trim();
  if (strippedLeadingCount && strippedLeadingCount !== candidate) {
    candidateVariants.push(strippedLeadingCount);
  }

  let bestOption = null;
  let bestScore = 0;
  let secondScore = 0;

  options.forEach((option) => {
    const primary = extractOptionPrimaryLabel(option.label);
    const fullLabel = String(option.label || '').trim();
    if (!primary) return;

    let score = 0;
    for (const variant of candidateVariants) {
      const variantSpoken = normalizeSpokenEntityText(variant);
      const primarySpoken = normalizeSpokenEntityText(primary);
      if (variantSpoken && primarySpoken === variantSpoken) {
        score = Math.max(score, 0.99);
      }
      // Bank account last4 or bank name substring match
      if (/\bbank\s*account\b/.test(fieldDesc)) {
        const lowerFull = fullLabel.toLocaleLowerCase();
        const lowerVar = variant.toLocaleLowerCase();
        if (lowerVar.length >= 3 && lowerFull.includes(lowerVar)) {
          score = Math.max(score, 0.92);
        }
      }
      score = Math.max(score, similarityScore(variant, primary));
    }

    if (score > bestScore) {
      secondScore = bestScore;
      bestScore = score;
      bestOption = option;
    } else if (score > secondScore) {
      secondScore = score;
    }
  });

  if (bestOption && bestScore >= 0.8 && bestScore - secondScore >= 0.08) {
    return bestOption.value;
  }
  return null;
}

function buildValidatedIsoDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day
  ) {
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return null;
}

export function normalizeSpokenDate(value, referenceDate = new Date(), options = {}) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const lower = raw.toLocaleLowerCase();
  const preferPastForKal = options.preferPastForKal ?? true;

  const formatLocalDate = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };
  const shiftDays = (days) => {
    const date = new Date(referenceDate);
    date.setDate(date.getDate() + days);
    return formatLocalDate(date);
  };

  if (/\b(?:today|aaj)\b/i.test(lower)) return formatLocalDate(referenceDate);
  if (/\b(?:yesterday|beeta\s+hua\s+kal)\b/i.test(lower)) return shiftDays(-1);
  if (/\b(?:tomorrow|aane\s+wala\s+kal)\b/i.test(lower)) return shiftDays(1);
  if (/\bday\s+before\s+yesterday\b/i.test(lower)) return shiftDays(-2);
  if (/\bday\s+after\s+tomorrow\b/i.test(lower)) return shiftDays(2);
  if (/\bparso\b/i.test(lower)) return shiftDays(preferPastForKal ? -2 : 2);
  if (/\bkal\b/i.test(lower)) return shiftDays(preferPastForKal ? -1 : 1);

  const daysAgo = lower.match(/\b(\d+)\s*(?:din|days?)\s*(?:pehle|pahle|ago|back)\b/i);
  if (daysAgo) return shiftDays(-Number(daysAgo[1]));
  const daysLater = lower.match(/\b(\d+)\s*(?:din|days?)\s*(?:baad|later|after)\b/i);
  if (daysLater) return shiftDays(Number(daysLater[1]));

  const ymd = raw.match(/\b(\d{4})[/.\s-](\d{1,2})[/.\s-](\d{1,2})\b/);
  if (ymd) {
    const iso = buildValidatedIsoDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
    if (iso) return iso;
  }

  const dmy = raw.match(/\b(\d{1,2})[/.\s-](\d{1,2})[/.\s-](\d{4})\b/);
  if (dmy) {
    const first = Number(dmy[1]);
    const second = Number(dmy[2]);
    const year = Number(dmy[3]);
    let iso = buildValidatedIsoDate(year, second, first);
    if (!iso && first <= 12 && second > 12) {
      iso = buildValidatedIsoDate(year, first, second);
    }
    if (iso) return iso;
  }

  const monthNames = {
    jan: 1, january: 1, janwari: 1,
    feb: 2, february: 2, farvari: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5, mai: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12,
  };
  const namedDmy = raw.match(/\b(\d{1,2})(?:st|nd|rd|th)?(?:\s*(?:tarikh|tareekh|taarikh|tarik))?\s+(?:of\s+)?([a-z]+)(?:[,\s]+(\d{4}))?\b/i);
  if (namedDmy && monthNames[namedDmy[2].toLowerCase()]) {
    const day = Number(namedDmy[1]);
    const month = monthNames[namedDmy[2].toLowerCase()];
    const year = namedDmy[3] ? Number(namedDmy[3]) : referenceDate.getFullYear();
    const iso = buildValidatedIsoDate(year, month, day);
    if (iso) return iso;
  }
  const namedMdy = raw.match(/\b([a-z]+)\s+(?:ki\s+)?(\d{1,2})(?:st|nd|rd|th)?(?:\s*(?:tarikh|tareekh|taarikh|tarik))?(?:[,\s]+(\d{4}))?\b/i);
  if (namedMdy && monthNames[namedMdy[1].toLowerCase()]) {
    const month = monthNames[namedMdy[1].toLowerCase()];
    const day = Number(namedMdy[2]);
    const year = namedMdy[3] ? Number(namedMdy[3]) : referenceDate.getFullYear();
    const iso = buildValidatedIsoDate(year, month, day);
    if (iso) return iso;
  }

  const dmNoYear = raw.match(/\b(\d{1,2})[/-](\d{1,2})\b/);
  if (dmNoYear) {
    const iso = buildValidatedIsoDate(referenceDate.getFullYear(), Number(dmNoYear[2]), Number(dmNoYear[1]));
    if (iso) return iso;
  }

  const tarikhOnly = raw.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:tarikh|tareekh|taarikh|tarik)\b/i);
  if (tarikhOnly) {
    const iso = buildValidatedIsoDate(referenceDate.getFullYear(), referenceDate.getMonth() + 1, Number(tarikhOnly[1]));
    if (iso) return iso;
  }

  return null;
}

export function normalizeVoiceItemDescription(value) {
  let text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';

  const spokenAction = text.match(/^(?:i|we)\s+(?:have\s+)?(?:sold|bought|purchased|added|recorded)\s+(?:a|an|the)?\s*(.+)$/i);
  const directCommand = text.match(/^(?:please\s+)?(?:add|record|enter|create|sell|buy|purchase)\s+(?:a|an|the|one)?\s*(.+)$/i);
  if (spokenAction?.[1]) text = spokenAction[1];
  else if (directCommand?.[1]) text = directCommand[1];

  // Remove leading Hinglish/English transaction intro & item numbering prefixes
  text = text
    .replace(/^(?:.*?\b(?:sale|sel|purchase|bikri|kharid(?:ari)?)\s+(?:hui|hua)\s+(?:hai|he|h|thi)?\s*)/i, '')
    .replace(/^(?:(?:upi|cash|card|bank|credit|udhaar?)\s+(?:se|mein|me|pe|par)\s+(?:(?:sale|sel|purchase|bikri|kharid(?:ari)?)\s+(?:hui|hua)?\s*(?:hai|he|h)?)?\s*)+/i, '')
    .replace(/^(?:(?:aur|and|then|phir)\s+)?(?:(?:item\s*(?:\d+|one|two|three|four|five)|(?:first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|ek|pehla|pahla|dusra|doosra|teesra|tisra|chautha|paanchva|panchva|next|another|agla)\s+item)\s*(?:is|are|hai|he|h|:|=)?\s*)+/i, '')
    .replace(/^(?:(?:description|item\s+name|product\s+name|product)\s*(?:is|hai|:|=)?\s*)+/i, '')
    .replace(/^(?:(?:mujhe|humne|hum|please|ek|a|an|the|hai|he|h)\s+)+/i, '');

  const trailingAction = /\b(?:becha|beche|bechi|bechna|kharida|kharide|kharidi|bought|sold|purchased|entry|karni|karna|chahiye|quantity|qty|rate|price|amount|discount|gst|tax|hsn|sac|notes?|remarks?)\b/i;
  const actionMatch = trailingAction.exec(text);
  if (actionMatch?.index > 0) text = text.slice(0, actionMatch.index);

  text = text
    .replace(/\s+(?:ke\s+saath|ke\s+sath|hai|he|h|ka|ke|ki|wala|wali)$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;.!?-]+|[\s,;.!?-]+$/g, '')
    .trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

export function getVoiceFieldAliases(field) {
  const nameAndLabel = normalizeFieldText(`${field.name || ''} ${field.label || ''}`);
  const source = normalizeFieldText(`${field.name || ''} ${field.label || ''} ${field.context || ''} ${field.group || ''}`);
  const aliases = new Set(
    [field.name, field.label, field.context, field.group]
      .map(normalizeFieldText)
      .filter(Boolean),
  );
  const add = (...values) => values.forEach((value) => aliases.add(value));

  if (/\bcustomer\b/.test(nameAndLabel)) add('customer name', 'customer', 'party name');
  if (/\b(?:supplier|vendor)\b/.test(nameAndLabel) && !/\bbill\b/.test(nameAndLabel)) {
    add('supplier name', 'vendor name', 'supplier', 'vendor', 'party name');
  }
  if (/\bcontact\b/.test(source)) add('contact name');
  if (/\b(?:mobile|phone|telephone|tel)\b/.test(source)) {
    add('mobile number', 'phone number', 'mobile', 'phone');
  }
  if (/\b(?:e mail|email|mail id)\b/.test(source)) add('email address', 'email', 'mail id');
  if (/\b(?:gstin|gst number|gst id)\b/.test(source)) add('gstin', 'gst number', 'gst id');
  if (/\b(?:credit days|credit period)\b/.test(source)) add('credit days', 'credit period');
  if (/\bcredit limit\b/.test(source)) add('credit limit');
  if (/\b(?:quantity|qty|units|pieces)\b/.test(nameAndLabel)) add('quantity', 'qty', 'units', 'pieces');
  if (/\b(?:unit rate|unit price|rate|price|cost)\b/.test(nameAndLabel) && !/\binclude gst\b/.test(nameAndLabel)) {
    add('unit rate', 'unit price', 'rate', 'price', 'cost');
  }
  if (/\bdiscount\b/.test(nameAndLabel)) add('discount');
  if (/\b(?:gst|tax)\b/.test(nameAndLabel) && !/\b(?:include|credit|lut|gstin)\b/.test(nameAndLabel)) {
    add('gst rate', 'gst', 'tax rate');
  }
  if (/\b(?:payment|paid by|payment mode|payment method)\b/.test(source)) {
    add('payment method', 'payment mode', 'paid by', 'payment');
  }
  if (/\bsupplier bill no\b|\bsupplier bill number\b/.test(nameAndLabel)) {
    add('supplier bill number', 'supplier bill no', 'bill number', 'bill no');
  }
  if (/\bsupplier bill date\b/.test(nameAndLabel)) {
    add('supplier bill date', 'supplier bill ki date', 'bill date', 'bill ki date');
  }
  if (/\b(?:sale date|purchase date)\b/.test(nameAndLabel) || nameAndLabel === 'date') {
    add('sale date', 'sale ki date', 'purchase date', 'purchase ki date', 'date', 'tarikh', 'tareekh', 'taarikh');
  }
  if (/\bexpiry\b/.test(nameAndLabel)) add('expiry date', 'expiry');
  if (/\bbatch\b/.test(nameAndLabel)) add('batch number', 'batch no', 'batch');
  if (/\bhsn|sac\b/.test(nameAndLabel)) add('hsn sac', 'hsn code', 'sac code', 'hsn', 'sac');
  if (/\b(?:product from inventory|product id)\b/.test(nameAndLabel)) {
    add('product from inventory', 'inventory product');
  }
  if (/\bbank account\b/.test(nameAndLabel)) {
    add('bank account', 'bank account name');
  }
  if (/\bdescription\b/.test(nameAndLabel) || (/\b(?:item|product|service)\b/.test(nameAndLabel) && !/\bfrom inventory\b/.test(nameAndLabel))) {
    add('description', 'item description', 'item name', 'product name');
  }
  if (/\bnotes?\b/.test(nameAndLabel)) {
    add('notes', 'note', 'remarks', 'remark', 'narration');
  }
  if (/\baddress\b/.test(nameAndLabel)) {
    add('address', 'billing address', 'shipping address');
  }
  if (/\bprices include gst\b/.test(nameAndLabel)) {
    add('prices include gst', 'price includes gst', 'gst included');
  }
  if (/\bclaim input tax credit\b/.test(nameAndLabel)) {
    add('claim input tax credit', 'input tax credit', 'itc');
  }
  if (/\breverse charge\b/.test(nameAndLabel)) {
    add('reverse charge', 'rcm');
  }
  if (/\bexport\b/.test(nameAndLabel) || /\blut\b/.test(nameAndLabel)) {
    add('export sez under lut', 'export under lut', 'export sez lut', 'sez under lut', 'zero rated supply', 'export lut', 'lut');
  }

  return [...aliases]
    .map(normalizeFieldText)
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index)
    .sort((left, right) => right.length - left.length);
}

function isUnambiguousAlias(alias, field, fields) {
  const matchingFields = fields.filter((candidate) => getVoiceFieldAliases(candidate).includes(alias));
  return matchingFields.length === 1 && matchingFields[0].key === field.key;
}

const itemMarkerRegex = /\b(?:item\s*(?:\d+|one|two|three|four|five)|(?:first|1st|pehla|pahla|ek)\s+item|(?:second|2nd|dusra|doosra)\s+item|(?:third|3rd|teesra|tisra)\s+item|(?:fourth|4th|chautha)\s+item|(?:fifth|5th|paanchva|panchva)\s+item|next\s+item|another\s+item|agla\s+item)\b/gi;

function isAttributeOnlyFragment(segment) {
  const cleaned = String(segment || '')
    .replace(/\b(?:quantity|qty|units?|pieces?|pcs|nag)\s*(?:is|hai|=|:)?\s*\d+(?:\.\d+)?\b/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:units?|pieces?|packs?|pcs|nag|quantity|qty)\b/gi, ' ')
    .replace(/\b(?:unit\s+rate|unit\s+price|rate|price|cost)\s*(?:is|hai|=|:)?\s*(?:₹|rs\.?|inr\.?)?\s*\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:rupaye|rupees?|rs\.?|₹|ka|ke|ki|per))?\b/gi, ' ')
    .replace(/\b(?:at|@)\s*(?:₹|rs\.?|inr\.?)?\s*\d+(?:,\d{3})*(?:\.\d+)?\b/gi, ' ')
    .replace(/\b\d+(?:,\d{3})*(?:\.\d+)?\s*(?:rupaye|rupees?|rs\.?|₹|ka|ke|ki)\b/gi, ' ')
    .replace(/\b(?:gst|tax)\s*(?:rate\s*)?(?:is|hai|=|:)?\s*\d+(?:\.\d+)?\s*(?:percent|%|percentage|pratishat)?\b/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:percent|%|percentage|pratishat)\s*(?:gst|tax)?\b/gi, ' ')
    .replace(/\bdiscount\s*(?:is|hai|=|:)?\s*(?:₹|rs\.?)?\s*\d+(?:,\d{3})*(?:\.\d+)?\b/gi, ' ')
    .replace(/\b\d+(?:,\d{3})*(?:\.\d+)?\s*(?:rupaye|rupees?|rs\.?|₹)?\s*discount\b/gi, ' ')
    .replace(/\b(?:hsn|sac|hsn\s*sac)(?:\s*code)?\s*(?:is|hai|=|:)?\s*[a-z0-9-]+\b/gi, ' ')
    .replace(/\bbatch(?:\s*(?:number|no\.?))?\s*(?:is|hai|=|:)?\s*[a-z0-9-]+\b/gi, ' ')
    .replace(/\bexpiry(?:\s*date)?\s*(?:is|hai|=|:)?\s*[a-z0-9/-]+(?:\s+[a-z0-9,]+){0,2}/gi, ' ')
    .replace(/\b(?:ke\s+saath|ke\s+sath|with|rupaye|rupees?|rs\.?|gst|tax|hai|he|h|ka|ke|ki|only|sirf|aur|and)\b/gi, ' ')
    .replace(/[\s,;.!?-]+/g, '')
    .trim();
  return cleaned === '';
}

function stripNonItemClauses(transcript) {
  let text = String(transcript || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';

  // Remove trailing notes/remarks clause from item extraction
  text = text.replace(
    /\s*[.,;!?]*\s*\b(?:notes?|remarks?|narration)\b\s*(?:(?:mein|me|m|pe|par)\s+(?:likh\s*(?:dena|do|de|dijiye)?|likho|daal\s*(?:dena|do)?|daalo|add\s*(?:karo|kar\s*do)?|rakh\s*(?:dena|do)?|rakho)|(?:is|are|hai|=|:))?[\s\S]*$/i,
    '',
  ).trim();

  // Remove form-level boolean phrases & date/bill header clauses that are not item names
  const monthPattern = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  text = text
    .replace(/\b(?:prices?\s+include\s+gst|price\s+inclusive\s+of\s+gst|gst\s+(?:included|shamil\s+hai)|inclusive\s+of\s+gst|tax\s+inclusive|claim\s+(?:input\s+tax\s+credit|itc)|input\s+tax\s+credit|\bitc\b|no\s+itc|export\s*(?:\/\s*sez|\s+sez)?\s*(?:under\s+)?lut|sez\s+under\s+lut|\blut\b|reverse\s+charge(?:\s*\(?rcm\)?)?|\brcm\b)(?:\s+(?:option|checkbox|switch|toggle))?(?:\s+(?:ko|pe|par))?(?:\s+(?:untick|uncheck|tick|check|on|off|enable|disable|chalu|band|lagao|laga\s*do|laga\s*dena|hatao|hata\s*do|kar\s*(?:do|dena)|karna\s+hai|lena\s+hai|nahi\s+(?:karna|lena)|mat\s+karna|hai))*\b/gi, ' ')
    .replace(new RegExp(`\\b(?:supplier\\s+bill\\s+(?:no\\.?|number)|bill\\s+(?:no\\.?|number))\\s*(?:is|hai|=|:)?\\s*[a-z0-9/-]+`, 'gi'), ' ')
    .replace(new RegExp(`\\b(?:(?:supplier\\s+)?bill\\s+(?:ki\\s+)?date|(?:sale|purchase|expense)\\s+(?:ki\\s+)?date|date|tarikh|tareekh|taarikh)\\s*(?:(?:ko|ki|ka|ke|is|hai|=|:|set\\s+to|change\\s+(?:karke|to)|rakh\\s*(?:do|dena)?|kar\\s*(?:do|dena)?)\\s+)*(?:today|aaj|yesterday|beeta\\s+hua\\s+kal|kal|parso|day\\s+before\\s+yesterday|\\d+\\s*(?:din|days?)\\s*(?:pehle|pahle|ago|back)|\\d{4}[/.\\s-]\\d{1,2}[/.\\s-]\\d{1,2}|\\d{1,2}[/.\\s-]\\d{1,2}(?:[/.\\s-]\\d{4})?|\\d{1,2}(?:st|nd|rd|th)?\\s+${monthPattern}(?:[\\s,]+\\d{4})?|${monthPattern}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:[\\s,]+\\d{4})?|\\d{1,2}(?:st|nd|rd|th)?\\s*(?:tarikh|tareekh|taarikh))(?:\\s*(?:ki|ka|ke|ko|hai|rakh\\s*(?:do|dena)?|kar\\s*(?:do|dena)?))*`, 'gi'), ' ')
    .replace(new RegExp(`\\b(?:today|aaj|yesterday|beeta\\s+hua\\s+kal|kal|parso|\\d{1,2}(?:st|nd|rd|th)?\\s+${monthPattern}(?:[\\s,]+\\d{4})?|${monthPattern}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:[\\s,]+\\d{4})?|\\d{1,2}[/.\\s-]\\d{1,2}[/.\\s-]\\d{4})\\s*(?:ki|ka|ke|'s)?\\s+(?:(?:supplier\\s+)?bill\\s+date|(?:sale|purchase|expense)\\s+date|date|tarikh|tareekh|sale|purchase)\\b(?:\\s+(?:hui|hua|hai|rakh\\s*(?:do|dena)?|kar\\s*(?:do|dena)?))*`, 'gi'), ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '';

  // If the text starts with a party/payment sentence before an explicit item marker, jump to the item marker.
  const firstMarker = new RegExp(itemMarkerRegex.source, 'i').exec(text);
  if (firstMarker && firstMarker.index > 0) {
    const before = text.slice(0, firstMarker.index).trim();
    if (/\b(?:ko|se|ke\s+liye|sale|sel|purchase|bikri|kharid|upi|cash|card|bank|credit|udhaar?|customer|supplier|party)\b/i.test(before)) {
      text = text.slice(firstMarker.index).trim();
    }
  } else {
    // Strip leading transaction/party/payment header clauses when no explicit item marker was used
    const headerMatch = text.match(
      /^[^.!?]*?\b(?:ko|se|ke\s+liye)\b[^.!?]*?\b(?:sale|sel|purchase|bikri|kharid(?:ari)?)\s+(?:hui|hua)?\s*(?:hai|he|h|thi)?[.!?,;\s]*/i,
    );
    if (headerMatch) {
      text = text.slice(headerMatch[0].length).trim();
    }
    text = text
      .replace(/^(?:[a-z0-9][a-z0-9\s.-]{0,40}?\s+(?:ko|ke\s+liye|se)\s+)?(?:(?:upi|cash|card|bank(?:\s+transfer)?|credit|udhaar?)\s+(?:se|pe|par|mein|me)\s+)+(?:\b(?:sale|sel|purchase|bikri|kharid(?:ari)?)\s+(?:hui|hua)?\s*(?:hai|he|h)?\s*)?/i, '')
      .replace(/^(?:sale|sel|purchase|bikri|kharid(?:ari)?)\s+(?:hui|hua)\s+(?:hai|he|h)[.!?,;\s]*/i, '')
      .trim();
  }

  return text;
}

export function extractSpokenLineItems(transcript) {
  const text = stripNonItemClauses(transcript);
  if (!text) return [];

  const markers = [...text.matchAll(itemMarkerRegex)];
  let segments = [];

  if (markers.length > 1) {
    markers.forEach((match, index) => {
      const end = markers[index + 1]?.index ?? text.length;
      const slice = text
        .slice(match.index + match[0].length, end)
        .replace(/^\s*(?:is|are|hai|he|h|:|=)+\s*/i, '')
        .replace(/\s*(?:[,;.]|\b(?:aur|and|then|phir|plus)\b)+$/i, '')
        .trim();
      if (slice) segments.push(slice);
    });
  } else {
    let itemText = text;
    if (markers.length === 1) {
      itemText = itemText.slice(markers[0].index + markers[0][0].length).replace(/^\s*(?:is|are|hai|he|h|:|=)+\s*/i, '').trim();
    }

    const actionMatch = itemText.match(/\b(?:add(?:\s+(?:karo|kar|kr|do|krdo))?|record|enter|sell(?:\s+karo)?|buy|purchase|banao|bharo)\b/i);
    if (actionMatch) {
      itemText = itemText.slice(actionMatch.index + actionMatch[0].length)
        .replace(/^\s*(?:karo|kar|kr|do|krdo)\b[\s,:-]*/i, '')
        .replace(/^\s*\d+\s+(?:items?|products?|samaan)\b[\s,:-]*/i, '')
        .trim();
    }

    itemText = itemText
      .replace(/^\s*\d+\s+(?:items?|products?|samaan)\b[\s,:-]*/i, '')
      .trim();

    const rawParts = itemText
      .split(/\s*(?:[,;]|\.(?=\s|$)|\b(?:and then|and|then|phir|aur|plus|next item|another item|agla item)\b)\s*/i)
      .map((segment) => segment.trim())
      .filter(Boolean);

    if (rawParts.length > 1) {
      const merged = [];
      rawParts.forEach((part) => {
        if (merged.length > 0 && isAttributeOnlyFragment(part)) {
          merged[merged.length - 1] = `${merged[merged.length - 1]}, ${part}`;
        } else {
          merged.push(part);
        }
      });
      segments = merged;
    } else {
      const rateMatches = [...itemText.matchAll(/\b\d[\d,]*(?:\.\d+)?\s*(?:ka|ke|rupees?|rupaye|rs\.?|₹|per)\b/gi)];
      if (rateMatches.length > 1) {
        segments = [];
        let start = 0;
        rateMatches.forEach((rateMatch) => {
          const end = rateMatch.index + rateMatch[0].length;
          const segment = itemText.slice(start, end).trim();
          if (segment) segments.push(segment);
          start = end;
        });
        const remainder = itemText.slice(start).trim();
        if (remainder) segments.push(remainder);
      } else {
        const perItemPrice = itemText
          .split(/\s+(?=(?:\b(?:next|another|second|2nd|third|3rd|fourth|4th|fifth|5th|dusra|doosra|teesra)\b))/i)
          .filter(Boolean);
        segments = perItemPrice.length > 1 ? perItemPrice : (itemText ? [itemText] : []);
      }
    }
  }

  return segments.map((segment) => {
    const item = {};
    let descriptionSource = segment;

    const explicitQuantity = segment.match(/\b(?:quantity|qty|units?|pieces?|pcs|nag)\s*(?:is|hai|=|:)?\s*(\d+(?:\.\d+)?)\b/i)
      || segment.match(/\b(\d+(?:\.\d+)?)\s*(?:units?|pieces?|packs?|pcs|nag|quantity|qty)\b/i);

    let quantity = explicitQuantity?.[1] || null;
    if (!quantity) {
      const leadingCount = segment.match(/^(?:is|hai|=|:)?\s*(\d+(?:\.\d+)?)\s+(?!(?:kg|kgs|g|gm|gms|gram|grams|mg|l|ltr|litre|litres|ml|inch|cm|mm|ft|m|gb|tb|mb|w|watt|watts|v|volt|percent|%|rupaye|rupees?|rs\.?|₹|ka|ke|ki)\b)([a-z\u0900-\u097f].*)$/i);
      if (leadingCount) {
        quantity = leadingCount[1];
        descriptionSource = leadingCount[2];
      }
    }

    const rate = segment.match(/\b(?:unit\s+rate|unit\s+price|rate|price|cost)\s*(?:is|hai|=|:)?\s*(?:₹|rs\.?|inr\.?)?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\b/i)
      || segment.match(/\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:rupaye|rupees?|rs\.?|₹)\s*(?:ka|ke|ki|per)?\b/i)
      || segment.match(/\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:ka|ke|ki|per)\b(?!\s*(?:gst|tax|percent|%))/i)
      || segment.match(/\b(?:at|@)\s*(?:₹|rs\.?|inr\.?)?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\b/i)
      || segment.match(/(?:₹|rs\.?)\s*(\d+(?:,\d{3})*(?:\.\d+)?)\b/i);

    const gst = segment.match(/\b(?:gst|tax)\s*(?:rate\s*)?(?:is|hai|=|:)?\s*(\d+(?:\.\d+)?)\s*(?:percent|%|percentage|pratishat)?\b/i)
      || segment.match(/\b(\d+(?:\.\d+)?)\s*(?:percent|%|percentage|pratishat)\s*(?:gst|tax)\b/i);
    const zeroGst = !gst && (/\b(?:zero|nil|no)\s*(?:percent|%|percentage|pratishat)?\s*(?:gst|tax)\b/i.test(segment)
      || /\b(?:gst|tax)\s*(?:is|hai|=|:)?\s*(?:zero|nil|none)\b/i.test(segment)
      || /\bwithout\s+(?:gst|tax)\b/i.test(segment));

    const discount = segment.match(/\bdiscount\s*(?:is|hai|=|:)?\s*(?:₹|rs\.?)?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\b/i)
      || segment.match(/\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:rupaye|rupees?|rs\.?|₹)?\s*discount\b/i);
    const zeroDiscount = !discount && (/\b(?:zero|no|nil)\s*discount\b/i.test(segment)
      || /\bdiscount\s*(?:is|hai|=|:)?\s*(?:zero|nil|none)\b/i.test(segment));

    const hsn = segment.match(/\b(?:hsn|sac|hsn\s*sac)(?:\s*code)?\s*(?:is|hai|=|:)?\s*([a-z0-9-]+)\b/i);
    const batch = segment.match(/\bbatch(?:\s*(?:number|no\.?))?\s*(?:is|hai|=|:)?\s*([a-z0-9-]+)\b/i);
    const expiryMatch = segment.match(/\bexpiry(?:\s*date)?\s*(?:is|hai|=|:)?\s*([a-z0-9/-]+(?:\s+[a-z0-9,]+){0,2})/i);
    const expiry = expiryMatch ? normalizeSpokenDate(expiryMatch[1], new Date(), { preferPastForKal: false }) : null;

    let description = descriptionSource
      .replace(/\b(?:quantity|qty|units?|pieces?|pcs|nag)\s*(?:is|hai|=|:)?\s*\d+(?:\.\d+)?\b/gi, ' ')
      .replace(/\b\d+(?:\.\d+)?\s*(?:units?|pieces?|packs?|pcs|nag|quantity|qty)\b/gi, ' ')
      .replace(/\b(?:unit\s+rate|unit\s+price|rate|price|cost)\s*(?:is|hai|=|:)?\s*(?:₹|rs\.?|inr\.?)?\s*\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:rupaye|rupees?|rs\.?|₹|ka|ke|ki|per))?\b/gi, ' ')
      .replace(/\b(?:at|@)\s*(?:₹|rs\.?|inr\.?)?\s*\d+(?:,\d{3})*(?:\.\d+)?\b/gi, ' ')
      .replace(/\b\d+(?:,\d{3})*(?:\.\d+)?\s*(?:rupaye|rupees?|rs\.?|₹)\s*(?:ka|ke|ki|per)?\b/gi, ' ')
      .replace(/\b\d+(?:,\d{3})*(?:\.\d+)?\s*(?:ka|ke|ki|per)\b(?!\s*(?:gst|tax|percent|%))/gi, ' ')
      .replace(/(?:₹|rs\.?)\s*\d+(?:,\d{3})*(?:\.\d+)?\b/gi, ' ')
      .replace(/\b(?:gst|tax)\s*(?:rate\s*)?(?:is|hai|=|:)?\s*(?:\d+(?:\.\d+)?|zero|nil|none)\s*(?:percent|%|percentage|pratishat)?(?:\s*(?:ke\s+saath|ke\s+sath))?\b/gi, ' ')
      .replace(/\b(?:\d+(?:\.\d+)?|zero|nil|no)\s*(?:percent|%|percentage|pratishat)?\s*(?:gst|tax)(?:\s*(?:ke\s+saath|ke\s+sath))?\b/gi, ' ')
      .replace(/\bwithout\s+(?:gst|tax)\b/gi, ' ')
      .replace(/\bdiscount\s*(?:is|hai|=|:)?\s*(?:₹|rs\.?)?\s*(?:\d+(?:,\d{3})*(?:\.\d+)?|zero|nil|none)\b/gi, ' ')
      .replace(/\b(?:\d+(?:,\d{3})*(?:\.\d+)?|zero|no|nil)\s*(?:rupaye|rupees?|rs\.?|₹)?\s*discount\b/gi, ' ')
      .replace(/\b(?:hsn|sac|hsn\s*sac)(?:\s*code)?\s*(?:is|hai|=|:)?\s*[a-z0-9-]+\b/gi, ' ')
      .replace(/\bbatch(?:\s*(?:number|no\.?))?\s*(?:is|hai|=|:)?\s*[a-z0-9-]+\b/gi, ' ')
      .replace(/\bexpiry(?:\s*date)?\s*(?:is|hai|=|:)?\s*[a-z0-9/-]+(?:\s+[a-z0-9,]+){0,2}/gi, ' ')
      .replace(/^\s*(?:item\s*\d+|first|second|third|fourth|fifth|next|another)\b[\s,:-]*|[\s,;.!?-]+$/gi, '')
      .replace(/^\s*(?:description|product|item\s+name|product\s+name)\b\s*(?:is|hai|:|=)?\s*/i, '')
      .replace(/^\s*(?:please\s+)?(?:add|record|enter|sell|buy|purchase)\b[\s,:-]*/i, '')
      .replace(/\b(?:and\s+then|then|phir|aur|also)\b.*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    description = normalizeVoiceItemDescription(description);
    if (description) item.description = description;
    if (quantity) item.quantity = quantity;
    if (rate) item.unit_rate = rate[1].replace(/,/g, '');
    if (gst) item.gst_rate = gst[1];
    else if (zeroGst) item.gst_rate = '0';
    if (discount) item.discount = discount[1].replace(/,/g, '');
    else if (zeroDiscount) item.discount = '0';
    if (hsn) item.hsn_sac = hsn[1];
    if (batch) item.batch_number = batch[1];
    if (expiry) item.expiry_date = expiry;

    return item;
  }).filter((item) => Object.keys(item).length > 0);
}

function extractPaymentMethodFromTranscript(transcript, fields) {
  const paymentField = fields.find((field) => normalizeFieldText(field.name) === 'payment method'
    || (field.type === 'select' && (field.options || []).some((opt) => ['cash', 'upi', 'card', 'bank', 'credit', 'unpaid'].includes(String(opt.value)))));
  if (!paymentField) return null;

  // Exclude tax/accounting phrases containing the word "credit" (such as "input tax credit")
  const sanitized = String(transcript || '')
    .replace(/\b(?:claim\s+)?input\s+tax\s+credit\b/gi, ' ')
    .replace(/\bcredit\s+(?:limit|days|period|note)\b/gi, ' ');

  const optionValues = new Set((paymentField.options || []).map((opt) => String(opt.value)));
  const candidates = [
    { value: 'upi', pattern: /\b(?:upi|gpay|google\s*pay|phone\s*pe|phonepe|paytm|bhim)\b/i },
    { value: 'credit', pattern: /\b(?:credit(?:\s+(?:pe|par|sale|purchase|mein|me))?|udha+r|udhaar|on\s+credit|baaki|baki)\b/i },
    { value: 'unpaid', pattern: /\b(?:not\s+paid(?:\s+yet)?|unpaid|udha+r|udhaar|credit)\b/i },
    { value: 'card', pattern: /\b(?:debit\s*card|credit\s*card|card(?:\s+(?:se|pe|par|mein|me|payment))?|swipe)\b/i },
    { value: 'bank', pattern: /\b(?:bank\s*(?:transfer|se|pe|par|mein|me)|neft|rtgs|imps|net\s*banking|cheque|check)\b/i },
    { value: 'cash', pattern: /\b(?:cash|nakad|nagad)\b/i },
  ];

  for (const candidate of candidates) {
    if (optionValues.has(candidate.value) && candidate.pattern.test(sanitized)) {
      return { key: paymentField.key, value: candidate.value };
    }
  }
  return null;
}

function extractPartyFromTranscript(transcript, fields) {
  const partyField = fields.find((field) => {
    const name = normalizeFieldText(field.name);
    return (name === 'customer id' || name === 'supplier id') && field.type === 'select';
  });
  if (!partyField || !partyField.options?.length) return null;

  const isSupplier = normalizeFieldText(partyField.name) === 'supplier id';
  const explicitPatterns = isSupplier
    ? [
      /\b(?:supplier|vendor|party)\s*(?:name)?\s*(?:is|hai|=|:)?\s*([a-z0-9\u0900-\u097f][a-z0-9\u0900-\u097f\s.&'-]{0,60}?)(?=\s+(?:se|ko|from|ke|ki|ka|by|via|through|bill|date|upi|cash|card|bank|credit)\b|[,;.!?]|$)/i,
      /^([a-z0-9\u0900-\u097f][a-z0-9\u0900-\u097f\s.&'-]{0,60}?)\s+(?:se|ko|ke\s+liye|ka|ki|ke)\b/i,
      /\bfrom\s+([a-z0-9\u0900-\u097f][a-z0-9\u0900-\u097f\s.&'-]{0,60}?)(?=\s+(?:on|by|via|through|with|bill|date|upi|cash|card|bank|credit)\b|[,;.!?]|$)/i,
    ]
    : [
      /\b(?:customer|client|party)\s*(?:name)?\s*(?:is|hai|=|:)?\s*([a-z0-9\u0900-\u097f][a-z0-9\u0900-\u097f\s.&'-]{0,60}?)(?=\s+(?:ko|se|to|ke|ki|ka|by|via|through|upi|cash|card|bank|credit)\b|[,;.!?]|$)/i,
      /^([a-z0-9\u0900-\u097f][a-z0-9\u0900-\u097f\s.&'-]{0,60}?)\s+(?:ko|ke\s+liye)\b/i,
      /\bto\s+([a-z0-9\u0900-\u097f][a-z0-9\u0900-\u097f\s.&'-]{0,60}?)(?=\s+(?:on|by|via|through|with|upi|cash|card|bank|credit)\b|[,;.!?]|$)/i,
    ];

  for (const pattern of explicitPatterns) {
    const match = transcript.match(pattern);
    if (!match?.[1]) continue;
    const matchedOption = matchSelectOptionValue(partyField.options, match[1].trim(), partyField);
    if (matchedOption) return { key: partyField.key, value: matchedOption };
  }

  // Fallback: scan if any saved party's primary name appears directly in the transcript
  const normalizedTranscript = normalizeSpokenEntityText(transcript);
  const directMatches = partyField.options.filter((option) => {
    const primary = extractOptionPrimaryLabel(option.label);
    const spokenPrimary = normalizeSpokenEntityText(primary);
    if (!primary || spokenPrimary.length < 3) return false;
    const escaped = escapePattern(primary);
    return new RegExp(`(?:^|\\s)${escaped}(?:\\s|$|[,;.!?])`, 'i').test(transcript)
      || normalizedTranscript.includes(spokenPrimary);
  });
  if (directMatches.length === 1) {
    return { key: partyField.key, value: directMatches[0].value };
  }

  return null;
}

function extractNotesFromTranscript(transcript, fields) {
  const notesField = fields.find((field) => ['notes', 'note'].includes(normalizeFieldText(field.name)) && !field.group);
  if (!notesField) return null;

  const noteMatch = transcript.match(
    /\b(?:notes?|remarks?|narration)\b\s*(?:(?:mein|me|m|pe|par)\s+(?:likh\s*(?:dena|do|de|dijiye)?|likho|daal\s*(?:dena|do)?|daalo|add\s*(?:karo|kar\s*do)?|rakh\s*(?:dena|do)?|rakho)?|(?:is|are|hai|=|:))?\s*(.+?)(?=$|[.,!?]\s+\b(?:export|reverse|claim\s+(?:itc|input)|prices?\s+include)\b)/i,
  );
  if (!noteMatch?.[1]) return null;

  const cleaned = noteMatch[1]
    .replace(/^(?:(?:mein|me|m|pe|par|is|are|hai)\b\s*|[:=]+\s*)+/i, '')
    .replace(/^(?:likh\s*(?:dena|do|de|dijiye)?|likho|daal\s*(?:dena|do)?|daalo|add\s*(?:karo|kar\s*do)?|rakh\s*(?:dena|do)?|rakho)\b\s+/i, '')
    .replace(/\s+\b(?:likh\s*(?:dena|do|de|dijiye)?|likho|daal\s*(?:dena|do)?|daalo|add\s*(?:karo|kar\s*do)?|rakh\s*(?:dena|do)?|rakho)\b[.!?\s]*$/i, '')
    .replace(/^[\s:=-]+|[\s,;.!?]+$/g, '')
    .trim();

  return cleaned ? { key: notesField.key, value: cleaned } : null;
}

function extractBankAccountFromTranscript(transcript, fields) {
  const bankField = fields.find((field) => normalizeFieldText(field.name) === 'bank account id' && field.type === 'select');
  if (!bankField || !bankField.options?.length) return null;

  const lowerTranscript = transcript.toLocaleLowerCase();
  const compactTranscript = compactMatchText(transcript);
  const matches = bankField.options.filter((option) => {
    const label = String(option.label || '');
    const parts = label.split('·').map((part) => part.trim()).filter(Boolean);
    return parts.some((part) => {
      const cleanPart = part.replace(/•+/g, '').trim();
      if (cleanPart.length < 3) return false;
      return lowerTranscript.includes(cleanPart.toLocaleLowerCase())
        || compactTranscript.includes(compactMatchText(cleanPart));
    });
  });

  if (matches.length === 1) {
    return { key: bankField.key, value: matches[0].value };
  }
  return null;
}

function stripNotesForDateExtraction(transcript) {
  const source = String(transcript || '');
  const notePattern = /\b(?:notes?|remarks?|narration)\b\s*(?:(?:mein|me|m|pe|par)\s+(?:likh\s*(?:dena|do|de|dijiye)?|likho|daal\s*(?:dena|do)?|daalo|add\s*(?:karo|kar\s*do)?|rakh\s*(?:dena|do)?|rakho)?|(?:is|are|hai|=|:))?/i;
  const noteMatch = notePattern.exec(source);
  if (!noteMatch) return source;

  const afterNotes = source.slice(noteMatch.index + noteMatch[0].length);
  const nextFieldBoundary = /(?:[,;.]|\b(?:and|aur)\b)\s*(?:iski\s+|is\s+ki\s+|the\s+|our\s+|hamari\s+|hamara\s+|meri\s+|mera\s+|apni\s+|apna\s+)?(?:(?:sale|sel|cell|purchase|expense|supplier\s+bill|bill|opening\s+expiry|expiry|transaction|invoice)\s+(?:ki\s+|ka\s+|ke\s+)?date|date\s+(?:hai|he|h|is|set|rakh|kar)|payment|qty|quantity|rate|price)\b/i.exec(afterNotes);
  if (!nextFieldBoundary) {
    return `${source.slice(0, noteMatch.index)} `;
  }
  return `${source.slice(0, noteMatch.index)} ${afterNotes.slice(nextFieldBoundary.index)}`;
}

function extractDatesFromTranscript(transcript, fields, referenceDate = new Date()) {
  const dateFields = fields.filter((field) => field.type === 'date' && !field.group);
  if (!dateFields.length) return {};

  // Strip notes clause while preserving trailing explicit date/field clauses spoken after notes
  const textWithoutNotes = stripNotesForDateExtraction(transcript);
  const results = {};
  const monthPattern = '(?:jan(?:uary|wari)?|feb(?:ruary)?|farvari|mar(?:ch)?|apr(?:il)?|may|mai|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  const datePhrasePattern = `(?:today|aaj|yesterday|beeta\\s+hua\\s+kal|tomorrow|aane\\s+wala\\s+kal|day\\s+before\\s+yesterday|day\\s+after\\s+tomorrow|kal|parso|\\d+\\s*(?:din|days?)\\s*(?:pehle|pahle|ago|back|baad|later|after)|\\d{4}[/.\\s-]\\d{1,2}[/.\\s-]\\d{1,2}|\\d{1,2}[/.\\s-]\\d{1,2}[/.\\s-]\\d{4}|\\d{1,2}[/-]\\d{1,2}|\\d{1,2}(?:st|nd|rd|th)?(?:\\s*(?:tarikh|tareekh|taarikh|tarik))?\\s+(?:of\\s+)?${monthPattern}(?:[\\s,]+\\d{4})?|${monthPattern}\\s+(?:ki\\s+)?\\d{1,2}(?:st|nd|rd|th)?(?:\\s*(?:tarikh|tareekh|taarikh|tarik))?(?:[\\s,]+\\d{4})?|\\d{1,2}(?:st|nd|rd|th)?\\s*(?:tarikh|tareekh|taarikh|tarik))`;

  // Process specific bill/expiry dates before generic sale/purchase/expense date
  const orderedDateFields = [...dateFields].sort((left, right) => {
    const leftSpecific = /\bbill\b|\bexpiry\b/i.test(`${left.name} ${left.label}`) ? 0 : 1;
    const rightSpecific = /\bbill\b|\bexpiry\b/i.test(`${right.name} ${right.label}`) ? 0 : 1;
    return leftSpecific - rightSpecific;
  });

  let remainingText = textWithoutNotes;
  orderedDateFields.forEach((field) => {
    const fieldName = normalizeFieldText(field.name);
    const combinedLabel = `${fieldName} ${normalizeFieldText(field.label)}`;
    const isBillDate = /\bbill\b/.test(combinedLabel);
    const isExpiryDate = /\bexpiry\b/.test(combinedLabel);
    const labelGroup = isBillDate
      ? '(?:supplier\\s+bill\\s+(?:ki\\s+)?date|bill\\s+(?:ki\\s+)?date)'
      : isExpiryDate
        ? '(?:opening\\s+expiry\\s+(?:ki\\s+)?date|expiry\\s+(?:ki\\s+)?date|expiry)'
        : '(?:sale\\s+(?:ki\\s+)?date|sel\\s+(?:ki\\s+)?date|cell\\s+(?:ki\\s+)?date|purchase\\s+(?:ki\\s+)?date|expense\\s+(?:ki\\s+)?date|date|tarikh|tareekh|taarikh)';

    const afterLabel = new RegExp(
      `\\b${labelGroup}\\b\\s*(?:(?:is|are|equals?|hai|he|h|ko|ka|ki|ke|to|my|our|the|this|that|hamari|hamara|meri|mera|apni|apna|set\\s+to|change\\s+(?:karke|to)|rakh\\s*(?:do|dena)?|kar\\s*(?:do|dena)?|[:=])\\s+)*(${datePhrasePattern})`,
      'i',
    );
    const beforeLabel = new RegExp(
      `(${datePhrasePattern})\\s*(?:ki|ka|ke|'s)?\\s+\\b${labelGroup}\\b`,
      'i',
    );

    const match = remainingText.match(afterLabel) || remainingText.match(beforeLabel);
    if (match?.[1]) {
      const normalized = normalizeSpokenDate(match[1], referenceDate, { preferPastForKal: !isExpiryDate });
      if (normalized) {
        results[field.key] = normalized;
        remainingText = remainingText.replace(match[0], ' ');
      }
    }
  });

  // Fallback for primary transaction date spoken naturally without the word "date" (e.g. "kal ki sale", "5 December ki purchase")
  const primaryDateField = orderedDateFields.find((field) => !Object.hasOwn(results, field.key)
    && !/\bbill\b|\bexpiry\b/i.test(`${field.name} ${field.label}`));
  if (primaryDateField) {
    const naturalPatterns = [
      new RegExp(`\\b(${datePhrasePattern})\\s*(?:ki|ko|ka|ke|'s)\\s+(?:sale|sel|purchase|expense|entry|bikri|kharid(?:ari)?)\\b`, 'i'),
      new RegExp(`\\b(?:yesterday|beeta\\s+hua\\s+kal|day\\s+before\\s+yesterday|parso|\\d+\\s*(?:din|days?)\\s*(?:pehle|pahle|ago|back))\\b`, 'i'),
      new RegExp(`\\b(\\d{4}[/.-]\\d{1,2}[/.-]\\d{1,2}|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}|\\d{1,2}(?:st|nd|rd|th)?\\s+${monthPattern}(?:[\\s,]+\\d{4})?|${monthPattern}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:[\\s,]+\\d{4})?)\\b`, 'i'),
    ];
    for (const pattern of naturalPatterns) {
      const match = remainingText.match(pattern);
      if (!match) continue;
      const normalized = normalizeSpokenDate(match[1] || match[0], referenceDate, { preferPastForKal: true });
      if (normalized) {
        results[primaryDateField.key] = normalized;
        break;
      }
    }
  }

  return results;
}

function parseCheckboxValue(value, defaultAffirmative = false) {
  const lowerValue = String(value || '').toLocaleLowerCase();
  if (/\b(?:untick|uncheck|un-?tick|un-?check|off|disable|disabled|exclude|excluded|exclusive|false|no|not|without|do\s+not|don'?t|nahi|nahin|mat|band|hata|hatao|hata\s*do|remove)\b/.test(lowerValue)) {
    return false;
  }
  if (/\b(?:tick|check|checked|on|enable|enabled|include|included|inclusive|claim|true|yes|chalu|lagao|laga\s*do|laga\s*dena|kar\s*do|kar\s*dena|karo|karna|lena|hai)\b/.test(lowerValue)) {
    return true;
  }
  return defaultAffirmative ? true : null;
}

function extractCheckboxAction(transcript, phrasePattern, defaultAffirmative = true) {
  const match = phrasePattern.exec(transcript);
  if (!match) return null;
  const start = Math.max(0, match.index - 25);
  const afterStart = match.index + match[0].length;
  const tail = transcript.slice(afterStart, afterStart + 55);
  const stopIndex = tail.search(/[.,;!?]/);
  const windowText = transcript.slice(start, afterStart + (stopIndex >= 0 ? stopIndex : tail.length));
  return parseCheckboxValue(windowText, defaultAffirmative);
}

const indiaStatesSorted = [...indiaStates].sort((left, right) => right.length - left.length);

export function normalizeSpokenIndianState(rawValue) {
  let cleaned = String(rawValue || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:kar\s*do|kardo|kar\s*dena|karo|rakh\s*do|rakho|set(?:\s+to)?|daal\s*do|likh\s*do|bhar\s*do|bana\s*do|is|hai|he|h|ko|to)\b[\s:=-]*/i, '')
    .replace(/\s+\b(?:pin\s*code|postal\s*code|pincode|zip\s*code|city|phone|mobile|address|gstin|language|business\s+type)\b.*$/i, '')
    .replace(/\s+\b(?:hai|he|h|karo|kar\s*do|kardo|kar\s*dena|rakh\s*do|daal\s*do)\b$/i, '')
    .trim();

  if (!cleaned) return '';

  const lower = cleaned.toLowerCase();
  if (/\bnew\s+delhi\b/i.test(lower)) return 'Delhi';

  const matched = indiaStatesSorted.find((state) => {
    const pattern = new RegExp(`\\b${escapePattern(state)}\\b`, 'i');
    return pattern.test(cleaned);
  });

  return matched || cleaned;
}

export function extractExplicitVoiceValues(transcript, fields) {
  const text = String(transcript || '').replace(/\s+/g, ' ').trim();
  if (!text) return {};

  const aliases = [...new Set(fields.flatMap(getVoiceFieldAliases))]
    .sort((left, right) => right.length - left.length);
  const nextField = aliases.map(escapePattern).join('|');
  const values = {};

  const payment = extractPaymentMethodFromTranscript(text, fields);
  if (payment) values[payment.key] = payment.value;

  const party = extractPartyFromTranscript(text, fields);
  if (party) values[party.key] = party.value;

  const bank = extractBankAccountFromTranscript(text, fields);
  if (bank) values[bank.key] = bank.value;

  const note = extractNotesFromTranscript(text, fields);
  if (note) values[note.key] = note.value;

  const dates = extractDatesFromTranscript(text, fields);
  Object.assign(values, dates);

  // Build global (field, alias) candidates sorted longest-alias-first so specific
  // compound aliases like "legal name" consume their span before bare "name".
  const aliasCandidates = fields
    .flatMap((field) => getVoiceFieldAliases(field)
      .filter((alias) => isUnambiguousAlias(alias, field, fields))
      .map((alias) => ({ field, alias })))
    .sort((left, right) => right.alias.length - left.alias.length);

  let remainingText = text;
  aliasCandidates.forEach(({ field, alias }) => {
    if (Object.hasOwn(values, field.key)) return;
    const prefixGuard = alias === 'name'
      ? '(?<!\\b(?:legal|business|company|customer|supplier|vendor|account|group|item|product|bank|user|contact)\\s+)'
      : '';
    const marker = new RegExp(
      `(?:^|[,;.]|\\s)${prefixGuard}${escapePattern(alias)}(?=\\s|$|[:=])\\s*(?:(?:is|are|equals?|means?|hai|he|h|ko|ka|ki|ke|mein|me|kar\\s*do|kardo|karo|rakh\\s*do|set(?:\\s+to)?)\\s+|[:=]\\s*)*(.+?)(?=\\s+(?:${nextField})(?:\\s|$)|[,;!?]|\\.(?=\\s|$)|$)`,
      'i',
    );
    const match = remainingText.match(marker);
    if (!match?.[1]) return;

    let value = match[1].replace(/\s+\b(?:and|then)(?:\s+also)?\s*$/i, '').trim();
    if (!value) return;

    if (field.type === 'email') {
      value = value.match(/[^\s,;]+@[^\s,;]+\.[^\s,;]+/)?.[0] || value;
    } else if (field.type === 'tel') {
      value = value.match(/\d[\d\s-]{8,}/)?.[0]?.replace(/\D/g, '').slice(0, 10) || value;
    } else if (field.type === 'number') {
      const numeric = value.match(/\d[\d,]*(?:\.\d+)?/)?.[0];
      if (numeric) value = numeric.replace(/,/g, '');
    } else if (field.type === 'date') {
      const normalizedDate = normalizeSpokenDate(value);
      if (!normalizedDate) return;
      value = normalizedDate;
    } else if (field.type === 'select') {
      const matched = matchSelectOptionValue(field.options || [], value, field);
      if (matched !== null) {
        value = matched;
      } else {
        const selected = (field.options || []).find((option) => (
          value.toLocaleLowerCase().includes(String(option.label).toLocaleLowerCase())
          || value.toLocaleLowerCase().includes(String(option.value).toLocaleLowerCase())
        ));
        if (selected) value = selected.value;
        else return;
      }
    } else if (field.type === 'checkbox') {
      const parsedCheckbox = parseCheckboxValue(value, false);
      if (parsedCheckbox === null) return;
      value = parsedCheckbox;
    } else {
      value = value
        .replace(/^[\s:=-]+|[\s,;.!?]+$/g, '')
        .replace(/^(?:kar\s*do|kardo|kar\s*dena|karo|rakh\s*do|rakho|set(?:\s+to)?|daal\s*do|likh\s*do|bhar\s*do|bana\s*do)\b[\s:=-]*/i, '')
        .replace(/\s+\b(?:hai|he|h|karo|kar\s*do|kardo|kar\s*dena|rakh\s*do|daal\s*do)\b$/i, '')
        .trim();
      if (normalizeFieldText(field.name) === 'state' || normalizeFieldText(field.label) === 'state') {
        value = normalizeSpokenIndianState(value);
      }
    }

    if (value !== '') {
      values[field.key] = value;
      remainingText = remainingText.replace(match[0], ' ');
    }
  });

  // Explicit boolean switches spoken naturally anywhere in transcript
  fields.forEach((field) => {
    if (field.type !== 'checkbox' || Object.hasOwn(values, field.key)) return;
    const name = normalizeFieldText(field.name);
    if (name === 'prices include gst') {
      const action = extractCheckboxAction(
        text,
        /\b(?:prices?\s+include\s+gst|price\s+inclusive\s+of\s+gst|gst\s+(?:included|shamil)|inclusive\s+of\s+gst|tax\s+inclusive)\b/i,
      );
      if (action !== null) values[field.key] = action;
    } else if (name === 'claim input tax credit') {
      const action = extractCheckboxAction(
        text,
        /\b(?:claim\s+(?:input\s+tax\s+credit|itc)|input\s+tax\s+credit|\bitc\b)\b/i,
      );
      if (action !== null) values[field.key] = action;
    } else if (name === 'reverse charge') {
      const action = extractCheckboxAction(
        text,
        /\b(?:reverse\s+charge(?:\s*\(?rcm\)?)?|\brcm\b)\b/i,
      );
      if (action !== null) values[field.key] = action;
    } else if (name === 'export under lut') {
      const action = extractCheckboxAction(
        text,
        /\b(?:export\s*(?:\/\s*sez|\s+sez)?\s*(?:under\s+)?lut|sez\s+under\s+lut|\blut\b|zero[- ]rated\s+supply)\b/i,
      );
      if (action !== null) values[field.key] = action;
    }
  });

  return values;
}

function normalizeFieldNameKey(value) {
  return String(value || '').replace(/[_-]+/g, '_').toLowerCase();
}

function hasSentenceContamination(value) {
  return /\b(?:upi\s+se|cash\s+se|card\s+se|bank\s+se|sale\s+hui|sel\s+hui|purchase\s+hui|ek\s+item|pehla\s+item|dusra\s+item|doosra\s+item|note\s+mein|note\s+me)\b/i.test(String(value || ''));
}

export function mergeVoiceFormValues({
  fields = [],
  modelValues = {},
  explicitValues = {},
  contactValues = {},
  spokenLineItems = [],
}) {
  const values = {
    ...(modelValues || {}),
    ...(explicitValues || {}),
    ...(contactValues || {}),
  };

  // Clean any raw sentence leakage in line-item descriptions and state text fields
  fields.forEach((field) => {
    const group = normalizeFieldNameKey(field.group);
    const property = normalizeFieldNameKey(field.name);
    if (group.startsWith('line_item_') && property === 'description' && typeof values[field.key] === 'string') {
      const cleaned = normalizeVoiceItemDescription(values[field.key]);
      if (cleaned) values[field.key] = cleaned;
      else delete values[field.key];
    } else if (!group && (property === 'state' || normalizeFieldText(field.label) === 'state') && field.type !== 'select' && typeof values[field.key] === 'string') {
      const cleanedState = normalizeSpokenIndianState(values[field.key]);
      if (cleanedState) values[field.key] = cleanedState;
      else delete values[field.key];
    }
  });

  // Prevent model from duplicating an explicit legal_name into business name when business name wasn't explicitly spoken
  const nameField = fields.find((field) => !field.group && normalizeFieldNameKey(field.name) === 'name');
  const legalNameField = fields.find((field) => !field.group && normalizeFieldNameKey(field.name) === 'legal_name');
  if (
    nameField
    && legalNameField
    && Object.hasOwn(explicitValues, legalNameField.key)
    && !Object.hasOwn(explicitValues, nameField.key)
    && values[nameField.key]
    && values[nameField.key] === values[legalNameField.key]
  ) {
    delete values[nameField.key];
  }

  // Merge deterministic line-item extractions safely without clobbering cleaner LLM descriptions
  spokenLineItems.forEach((item, itemIndex) => {
    const group = `line_item_${itemIndex + 1}`;
    const groupFields = fields.filter((field) => normalizeFieldNameKey(field.group) === group);
    if (!groupFields.length) return;

    const findGroupField = (propName) => groupFields.find((field) => normalizeFieldNameKey(field.name) === propName);

    const descField = findGroupField('description');
    if (descField && item.description) {
      const existingDesc = values[descField.key];
      if (!existingDesc || hasSentenceContamination(existingDesc)) {
        values[descField.key] = item.description;
      }
    }

    const numericAndTextProps = ['quantity', 'unit_rate', 'discount', 'hsn_sac', 'batch_number', 'expiry_date'];
    numericAndTextProps.forEach((prop) => {
      const field = findGroupField(prop);
      if (field && Object.hasOwn(item, prop) && item[prop] !== '') {
        values[field.key] = item[prop];
      }
    });

    const gstField = findGroupField('gst_rate');
    if (gstField && Object.hasOwn(item, 'gst_rate') && item.gst_rate !== '') {
      const matchedGst = matchSelectOptionValue(gstField.options || [], item.gst_rate, gstField);
      if (matchedGst !== null) {
        values[gstField.key] = matchedGst;
      }
    }

    // Match inventory product_id from model value or cleaned description
    const productField = findGroupField('product_id');
    if (productField && productField.options?.length) {
      let matchedProductId = Object.hasOwn(values, productField.key)
        ? matchSelectOptionValue(productField.options, values[productField.key], productField)
        : null;
      if (matchedProductId === null && descField && values[descField.key]) {
        matchedProductId = matchSelectOptionValue(productField.options, values[descField.key], productField);
      }
      if (matchedProductId !== null) {
        values[productField.key] = matchedProductId;
        const matchedOption = productField.options.find((opt) => String(opt.value) === String(matchedProductId));
        const officialName = extractOptionPrimaryLabel(matchedOption?.label);
        if (descField && officialName) {
          values[descField.key] = officialName;
        }
      } else {
        delete values[productField.key];
      }
    }
  });

  // Also resolve product_id for any line item filled only by modelValues
  fields.forEach((field) => {
    const group = normalizeFieldNameKey(field.group);
    if (!group.startsWith('line_item_') || normalizeFieldNameKey(field.name) !== 'product_id') return;
    if (!field.options?.length) return;
    const descField = fields.find((candidate) => (
      normalizeFieldNameKey(candidate.group) === group && normalizeFieldNameKey(candidate.name) === 'description'
    ));
    let matchedProductId = Object.hasOwn(values, field.key)
      ? matchSelectOptionValue(field.options, values[field.key], field)
      : null;
    if (matchedProductId === null && descField && values[descField.key]) {
      matchedProductId = matchSelectOptionValue(field.options, values[descField.key], field);
    }
    if (matchedProductId !== null) {
      values[field.key] = matchedProductId;
      const matchedOption = field.options.find((opt) => String(opt.value) === String(matchedProductId));
      const officialName = extractOptionPrimaryLabel(matchedOption?.label);
      if (descField && officialName) {
        values[descField.key] = officialName;
      }
    } else if (Object.hasOwn(values, field.key)) {
      delete values[field.key];
    }
  });

  return values;
}
