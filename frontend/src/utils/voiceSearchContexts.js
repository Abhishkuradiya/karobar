const paymentMethods = ['cash', 'upi', 'card', 'bank', 'credit'];
const expensePaymentMethods = ['cash', 'upi', 'card', 'bank', 'unpaid'];

export const voiceSearchContexts = {
  sales: {
    page: 'sales',
    label: 'Sales register',
    searchable_fields: ['invoice number', 'customer name', 'item name'],
    filters: [{ field: 'payment_method', label: 'payment mode', options: paymentMethods }],
  },
  purchases: {
    page: 'purchases',
    label: 'Purchases register',
    searchable_fields: ['purchase number', 'supplier bill number', 'supplier name', 'item name'],
    filters: [{ field: 'payment_method', label: 'payment mode', options: paymentMethods }],
  },
  invoices: {
    page: 'invoices',
    label: 'Invoice register',
    searchable_fields: ['invoice number', 'customer name'],
    filters: [
      { field: 'payment_method', label: 'payment mode', options: paymentMethods },
      { field: 'status', label: 'invoice status', options: ['all', 'active', 'void', 'paid', 'unpaid'] },
    ],
  },
  expenses: {
    page: 'expenses',
    label: 'Expense register',
    searchable_fields: ['expense number', 'category', 'note', 'supplier name'],
    filters: [{ field: 'payment_method', label: 'payment mode', options: expensePaymentMethods }],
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
  activity: {
    page: 'activity',
    label: 'Business activity',
    searchable_fields: ['activity description', 'record type'],
    filters: [],
  },
  journal: {
    page: 'journal',
    label: 'Journal entries',
    searchable_fields: ['entry description', 'record type'],
    filters: [],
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
