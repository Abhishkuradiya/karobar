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

export function normalizeVoiceItemDescription(value) {
  let text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';

  const spokenAction = text.match(/^(?:i|we)\s+(?:have\s+)?(?:sold|bought|purchased|added|recorded)\s+(?:a|an|the)?\s*(.+)$/i);
  const directCommand = text.match(/^(?:please\s+)?(?:add|record|enter|create|sell|buy|purchase)\s+(?:a|an|the|one)?\s*(.+)$/i);
  if (spokenAction?.[1]) text = spokenAction[1];
  else if (directCommand?.[1]) text = directCommand[1];

  const trailingAction = /\b(?:becha|beche|bechi|bechna|kharida|kharide|bought|sold|purchased|entry|karni|karna|chahiye|quantity|qty|rate|price|amount)\b/i;
  const actionMatch = trailingAction.exec(text);
  if (actionMatch?.index > 0) text = text.slice(0, actionMatch.index);

  return text
    .replace(/^(?:(?:mujhe|humne|hum|please|ek|a|an|the)\s+)+/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;.!?-]+|[\s,;.!?-]+$/g, '')
    .trim();
}

export function getVoiceFieldAliases(field) {
  const source = normalizeFieldText(`${field.name || ''} ${field.label || ''} ${field.context || ''} ${field.group || ''}`);
  const aliases = new Set(
    [field.name, field.label, field.context, field.group]
      .map(normalizeFieldText)
      .filter(Boolean),
  );
  const add = (...values) => values.forEach((value) => aliases.add(value));

  if (/\bcustomer\b/.test(source)) add('customer name');
  if (/\b(?:supplier|vendor)\b/.test(source)) add('supplier name', 'vendor name');
  if (/\bcontact\b/.test(source)) add('contact name');
  if (/\b(?:mobile|phone|telephone|tel)\b/.test(source)) {
    add('mobile number', 'phone number', 'mobile', 'phone');
  }
  if (/\b(?:e mail|email|mail id)\b/.test(source)) add('email address', 'email', 'mail id');
  if (/\b(?:gstin|gst number|gst id)\b/.test(source)) add('gstin', 'gst number', 'gst id');
  if (/\b(?:credit days|credit period)\b/.test(source)) add('credit days', 'credit period');
  if (/\bcredit limit\b/.test(source)) add('credit limit');
  if (/\b(?:quantity|qty|units|pieces)\b/.test(source)) add('quantity', 'qty', 'units', 'pieces');
  if (/\b(?:unit rate|unit price|rate|price|cost)\b/.test(source)) add('unit rate', 'unit price', 'rate', 'price', 'cost');
  if (/\bdiscount\b/.test(source)) add('discount');
  if (/\b(?:gst|tax)\b/.test(source)) add('gst rate', 'gst', 'tax rate');
  if (/\b(?:payment|paid by|payment mode|payment method)\b/.test(source)) add('payment method', 'payment mode', 'paid by', 'payment');
  if (/\b(?:date|expiry)\b/.test(source)) add('date', 'bill date', 'expiry date');
  if (/\b(?:item|product|service)\b/.test(source)) add('item name', 'product name', 'product', 'item');
  if (/\b(?:description|notes?|address|narration)\b/.test(source)) add('description', 'note', 'notes', 'address', 'narration');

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

export function extractExplicitVoiceValues(transcript, fields) {
  const text = String(transcript || '').replace(/\s+/g, ' ').trim();
  if (!text) return {};

  const aliases = [...new Set(fields.flatMap(getVoiceFieldAliases))]
    .sort((left, right) => right.length - left.length);
  const nextField = aliases.map(escapePattern).join('|');
  const values = {};

  fields.forEach((field) => {
    const fieldAliases = getVoiceFieldAliases(field)
      .filter((alias) => isUnambiguousAlias(alias, field, fields));
    for (const alias of fieldAliases) {
      const marker = new RegExp(
        `(?:^|[,;.]|\\s)${escapePattern(alias)}(?=\\s|$|[:=])\\s*(?:(?:is|are|equals?|means?|hai|he|h|ko|ka|ki|ke)\\s+|[:=]\\s*)?(.+?)(?=\\s+(?:${nextField})(?:\\s|$)|[,;!?]|\\.(?=\\s|$)|$)`,
        'i',
      );
      const match = text.match(marker);
      if (!match?.[1]) continue;

      let value = match[1].replace(/\s+\b(?:and|then)(?:\s+also)?\s*$/i, '').trim();
      if (!value) continue;

      if (field.type === 'email') {
        value = value.match(/[^\s,;]+@[^\s,;]+\.[^\s,;]+/)?.[0] || value;
      } else if (field.type === 'tel') {
        value = value.match(/\d[\d\s-]{8,}/)?.[0]?.replace(/\D/g, '').slice(0, 10) || value;
      } else if (field.type === 'number') {
        const numeric = value.match(/\d[\d,]*(?:\.\d+)?/)?.[0];
        if (numeric) value = numeric.replace(/,/g, '');
      } else if (field.type === 'select') {
        const selected = (field.options || []).find((option) => (
          value.toLocaleLowerCase().includes(String(option.label).toLocaleLowerCase())
          || value.toLocaleLowerCase().includes(String(option.value).toLocaleLowerCase())
        ));
        if (selected) value = selected.value;
      } else if (field.type === 'checkbox') {
        const lowerValue = value.toLocaleLowerCase();
        if (/\b(?:yes|true|enable|enabled|include|claim|checked|on)\b/.test(lowerValue)) value = true;
        else if (/\b(?:no|false|disable|disabled|exclude|unchecked|off|do not)\b/.test(lowerValue)) value = false;
        else continue;
      } else {
        value = value.replace(/^[\s:=-]+|[\s,;.!?]+$/g, '').trim();
      }

      if (value !== '') values[field.key] = value;
      break;
    }
  });

  return values;
}
