const words = (value) => String(value || '')
  .toLocaleLowerCase()
  .normalize('NFKC')
  .replace(/[\u2018\u2019']/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const hasAny = (value, values) => values.some((item) => value.includes(item));

export function getVoiceIntent(transcript) {
  const text = words(transcript);
  const edit = hasAny(text, ['edit', 'update', 'modify', 'change', 'correct', 'sudhar', 'badal', 'sanshodhan']);
  const view = hasAny(text, ['view', 'show', 'see', 'list', 'open records', 'dikhao', 'dikhaye', 'dekho', 'dekha do']);
  const invoice = hasAny(text, ['invoice', 'inv', 'bill', 'rasid']);
  if (invoice && edit) return { type: 'edit-invoice', reference: extractInvoiceReference(text), text };
  if (invoice && view) return { type: 'view-invoices', text };
  if (hasAny(text, ['credit note', 'sales return', 'credit memo', 'new credit note', 'add credit note', 'open credit note', 'credit note kholo', 'sales return kholo'])) return { type: 'credit-note', text };
  if (hasAny(text, ['debit note', 'purchase return', 'debit memo', 'new debit note', 'add debit note', 'open debit note', 'debit note kholo', 'purchase return kholo'])) return { type: 'debit-note', text };
  if (hasAny(text, ['purchase', 'purchases', 'buy', 'purchase form', 'purchase entry', 'new purchase', 'add purchase', 'open purchase', 'purchase kholo', 'purchase form kholo', 'kharid', 'kharida', 'kharido', 'nayi kharid', 'kharid form', 'supplier bill', 'new bill', 'add bill', 'bill entry', 'खरीद', 'नई खरीद', 'खरीद खोलो'])) return { type: view ? 'view-purchases' : edit ? 'edit-purchase' : 'new-purchase', reference: edit ? extractTransactionReference(text) : '', text };
  if (hasAny(text, ['sale', 'sales', 'sell', 'sale form', 'sale entry', 'new sale', 'add sale', 'open sale', 'sale kholo', 'sale form kholo', 'new invoice', 'add invoice', 'open invoice', 'bikri', 'becha', 'bechna', 'nayi sale', 'invoice entry', 'cash sale', 'बिक्री', 'नई बिक्री', 'बिक्री खोलो'])) return { type: view ? 'view-sales' : 'new-sale', text };
  if (hasAny(text, ['expense', 'expenses', 'expense form', 'new expense', 'add expense', 'open expense', 'expense entry', 'expense kholo', 'expense form kholo', 'business expense', 'record expense', 'kharcha', 'kharch', 'naya kharcha', 'kharcha kholo', 'daily expense', 'खर्च', 'नया खर्च'])) return { type: view ? 'view-expenses' : edit ? 'edit-expense' : 'new-expense', reference: edit ? extractEntityReference(text, ['expense', 'expenses', 'kharcha', 'kharch', 'खर्च']) : '', text };
  if (hasAny(text, ['customer', 'customer form', 'new customer', 'add customer', 'open customer', 'customer kholo', 'customer form kholo', 'new contact', 'add contact', 'open contact', 'contact list', 'customer list', 'grahak', 'naya grahak', 'grahak jodo', 'grahak kholo', 'customer register', 'ग्राहक', 'नया ग्राहक'])) return { type: view ? 'view-customers' : edit ? 'edit-customer' : 'new-customer', reference: edit ? extractEntityReference(text, ['customer', 'grahak', 'contact', 'ग्राहक']) : '', text };
  if (hasAny(text, ['supplier', 'supplier form', 'new supplier', 'add supplier', 'open supplier', 'supplier kholo', 'supplier form kholo', 'vendor', 'new vendor', 'add vendor', 'open vendor', 'supplier list', 'vendor list', 'saplayer', 'naya supplier', 'supplier jodo'])) return { type: view ? 'view-suppliers' : edit ? 'edit-supplier' : 'new-supplier', reference: edit ? extractEntityReference(text, ['supplier', 'vendor', 'saplayer']) : '', text };
  if (hasAny(text, ['bank account', 'bank account form', 'new bank', 'add bank', 'open bank', 'new bank account', 'add bank account', 'banking page', 'bank list', 'account list', 'bank kholo', 'account kholo', 'bank jodo'])) return { type: view ? 'view-banking' : 'new-bank', text };
  if (hasAny(text, ['category', 'categories', 'category form', 'new category', 'add category', 'open category', 'category list', 'categories kholo', 'category kholo', 'category jodo'])) return { type: 'category', text };
  if (hasAny(text, ['product', 'product form', 'new product', 'add product', 'open product', 'inventory', 'inventory form', 'inventory page', 'new item', 'add item', 'open item', 'item list', 'stock list', 'stock item', 'naya product', 'product jodo'])) return { type: view ? 'view-inventory' : edit ? 'edit-product' : 'new-product', reference: edit ? extractEntityReference(text, ['product', 'inventory', 'item', 'stock']) : '', text };
  if (hasAny(text, ['journal', 'journal form', 'journal entry', 'new journal', 'new adjustment', 'add adjustment', 'open journal', 'journal page', 'journal list', 'manual entry', 'manual adjustment', 'journal kholo'])) return { type: view ? 'view-journal' : 'new-journal', text };
  return { type: 'unknown', text };
}

export function extractInvoiceReference(transcript) {
  const text = words(transcript);
  const match = text.match(/(?:invoice|inv|bill)\s*(?:number|no|num)?\s*([a-z]*\d+)/i);
  if (!match) return '';
  const raw = match[1].toUpperCase();
  if (raw.startsWith('INV')) return raw;
  const digits = raw.match(/\d+/)?.[0] || '';
  return digits ? `INV${digits.padStart(4, '0')}` : '';
}

export function extractTransactionReference(transcript) {
  const text = words(transcript);
  const match = text.match(/(?:purchase|purchases|bill)\s*(?:number|no|num)?\s*([a-z]*\d+)/i);
  if (!match) return '';
  const raw = match[1].toUpperCase();
  if (raw.startsWith('PUR')) return raw;
  const digits = raw.match(/\d+/)?.[0] || '';
  return digits ? `PUR${digits.padStart(4, '0')}` : '';
}

export function extractEntityReference(transcript, labels = []) {
  let text = words(transcript);
  ['edit', 'update', 'modify', 'change', 'correct', 'sudhar', 'badal', 'sanshodhan', 'please', 'karo', 'open', 'form', 'page', 'the', 'a', 'an', ...labels]
    .forEach((word) => { text = text.replace(new RegExp(`\\b${word}\\b`, 'g'), ' '); });
  return text.replace(/\s+/g, ' ').trim();
}

export function normalizeVoiceText(value) {
  return words(value);
}
