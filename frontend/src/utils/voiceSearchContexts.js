const paymentMethods = ['cash', 'upi', 'card', 'bank', 'credit'];
const expensePaymentMethods = ['cash', 'upi', 'card', 'bank', 'unpaid'];
const dateRangeFilters = [
  { field: 'from', label: 'from date', type: 'date' },
  { field: 'to', label: 'to date', type: 'date' },
];

export const voiceSearchContexts = {
  sales: {
    page: 'sales',
    label: 'Sales register',
    searchable_fields: ['invoice number', 'customer name', 'item name'],
    filters: [
      { field: 'payment_method', label: 'payment mode', options: paymentMethods },
      ...dateRangeFilters,
    ],
  },
  purchases: {
    page: 'purchases',
    label: 'Purchases register',
    searchable_fields: ['purchase number', 'supplier bill number', 'supplier name', 'item name'],
    filters: [
      { field: 'payment_method', label: 'payment mode', options: paymentMethods },
      ...dateRangeFilters,
    ],
  },
  invoices: {
    page: 'invoices',
    label: 'Invoice register',
    searchable_fields: ['invoice number', 'customer name'],
    filters: [
      { field: 'payment_method', label: 'payment mode', options: paymentMethods },
      { field: 'status', label: 'invoice status', options: ['all', 'active', 'void', 'paid', 'unpaid'] },
      ...dateRangeFilters,
    ],
  },
  returnNotes: {
    page: 'invoices',
    label: 'Credit and debit notes',
    searchable_fields: ['note number', 'party name'],
    filters: [...dateRangeFilters],
  },
  expenses: {
    page: 'expenses',
    label: 'Expense register',
    searchable_fields: ['expense number', 'category', 'note', 'supplier name'],
    filters: [
      { field: 'payment_method', label: 'payment mode', options: expensePaymentMethods },
      ...dateRangeFilters,
    ],
  },
  customers: {
    page: 'customers',
    label: 'Customer register',
    searchable_fields: ['customer name', 'mobile number', 'email', 'GSTIN'],
    filters: [],
  },
  suppliers: {
    page: 'suppliers',
    label: 'Supplier register',
    searchable_fields: ['supplier name', 'mobile number', 'email', 'GSTIN'],
    filters: [],
  },
  products: {
    page: 'inventory',
    label: 'Products and services',
    searchable_fields: ['product name', 'SKU', 'barcode', 'HSN or SAC'],
    filters: [],
  },
  expiringStock: {
    page: 'expiring-stock',
    label: 'Expiring stock',
    searchable_fields: [],
    filters: [{ field: 'days', label: 'expiry window days', options: ['30', '60', '90'] }],
  },
  activity: {
    page: 'activity',
    label: 'Business activity',
    searchable_fields: ['activity description', 'record type'],
    filters: [...dateRangeFilters],
  },
  journal: {
    page: 'journal',
    label: 'Journal entries',
    searchable_fields: ['entry description', 'record type'],
    filters: [...dateRangeFilters],
  },
  scanBills: {
    page: 'scan-bills',
    label: 'Scanned bills',
    searchable_fields: ['vendor name', 'bill number', 'file name', 'notes'],
    filters: [
      { field: 'status', label: 'bill status', options: ['all', 'needs_review', 'recorded'] },
    ],
  },
  settings: {
    page: 'settings',
    label: 'Settings',
    searchable_fields: [],
    filters: [
      { field: 'tab', label: 'settings tab', options: ['business', 'account', 'notifications'] },
    ],
  },
  chartOfAccounts: {
    page: 'chart-of-accounts',
    label: 'Chart of accounts',
    searchable_fields: ['account code', 'account name', 'group name'],
    filters: [{
      field: 'account_type',
      label: 'account type',
      options: ['assets', 'liabilities', 'equity', 'income', 'expenses'],
    }],
  },
};

function uniqueLabels(items, getLabel) {
  const seen = new Set();
  const options = [];
  items.forEach((item) => {
    const label = String(getLabel(item) || '').trim();
    if (!label) return;
    const key = label.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    options.push(label.slice(0, 80));
  });
  return options.slice(0, 100);
}

/**
 * Build inventory voice search context including dynamic product category options.
 */
export function buildInventorySearchContext(categories = []) {
  const categoryOptions = uniqueLabels(categories, (category) => category?.name);
  return {
    ...voiceSearchContexts.products,
    filters: categoryOptions.length
      ? [{ field: 'category_id', label: 'category', options: categoryOptions }]
      : [],
  };
}

/**
 * Build journal voice search context including date range and account filter options.
 */
export function buildJournalSearchContext(accounts = []) {
  const accountOptions = uniqueLabels(accounts, (account) => {
    const code = account?.display_code || account?.account_code || '';
    const name = account?.name || '';
    return code && name ? `${code} · ${name}` : name || code;
  });
  return {
    ...voiceSearchContexts.journal,
    filters: [
      ...dateRangeFilters,
      ...(accountOptions.length ? [{ field: 'account_code', label: 'account', options: accountOptions }] : []),
    ],
  };
}

/**
 * Build report detail voice search context with date filters and optional ledger account options.
 */
export function buildReportSearchContext(reportId, accountOptions = []) {
  const formattedAccounts = uniqueLabels(accountOptions, (account) => {
    const code = account?.code || account?.account_code || '';
    const name = account?.name || '';
    return code && name ? `${code} · ${name}` : name || code;
  });
  return {
    page: 'reports',
    label: 'Reports',
    searchable_fields: [],
    filters: [
      ...dateRangeFilters,
      ...(reportId === 'account-ledgers' && formattedAccounts.length
        ? [{ field: 'account_code', label: 'account', options: formattedAccounts }]
        : []),
    ],
  };
}
