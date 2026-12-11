import assert from 'node:assert/strict';
import test from 'node:test';
import { readVoiceSearchCommand, resolveVoiceFilterOption } from './voiceSearchCommand.js';
import { buildInventorySearchContext, buildJournalSearchContext, buildReportSearchContext, voiceSearchContexts } from './voiceSearchContexts.js';

test('reads text and only supported structured filters from a voice search intent', () => {
  assert.deepEqual(readVoiceSearchCommand({
    intent: 'search-current-page',
    search: 'INV0027',
    filters: [
      { field: 'payment_method', value: 'cash' },
      { field: 'status', value: 'paid' },
    ],
  }, ['payment_method']), {
    clear: false,
    search: 'INV0027',
    filters: { payment_method: 'cash' },
  });
});

test('reads date range, category, account, and numeric day filters', () => {
  assert.deepEqual(readVoiceSearchCommand({
    intent: 'search-current-page',
    search: '',
    filters: [
      { field: 'from', value: '2026-12-01' },
      { field: 'to', value: '2026-12-10' },
      { field: 'days', value: 60 },
      { field: 'category_id', value: 'Electronics' },
      { field: 'account_code', value: '1001 · Cash' },
    ],
  }, ['from', 'to', 'days', 'category_id', 'account_code']), {
    clear: false,
    search: '',
    filters: {
      from: '2026-12-01',
      to: '2026-12-10',
      days: '60',
      category_id: 'Electronics',
      account_code: '1001 · Cash',
    },
  });
});

test('resolves dynamic dropdown options and exposes context filter builders', () => {
  const categories = [
    { id: 4, name: 'Groceries' },
    { id: 9, name: 'Electronics' },
  ];
  assert.equal(
    resolveVoiceFilterOption('electronics', categories, (item) => ({ value: item.id, labels: [item.name] })),
    '9',
  );
  assert.equal(
    resolveVoiceFilterOption('cash', [
      { account_code: '1001', display_code: '1001', name: 'Cash in Hand' },
      { account_code: '1002', display_code: '1002', name: 'HDFC Bank' },
    ], (item) => ({ value: item.account_code, labels: [item.display_code, item.name, `${item.display_code} · ${item.name}`] })),
    '1001',
  );
  assert.equal(
    resolveVoiceFilterOption('unknown', categories, (item) => ({ value: item.id, labels: [item.name] })),
    '',
  );

  assert.deepEqual(buildInventorySearchContext(categories).filters, [
    { field: 'category_id', label: 'category', options: ['Groceries', 'Electronics'] },
  ]);
  assert.equal(buildJournalSearchContext([{ account_code: '1001', display_code: '1001', name: 'Cash' }]).filters.length, 3);
  assert.equal(buildReportSearchContext('account-ledgers', [{ code: '1001', name: 'Cash' }]).filters.length, 3);
  assert.equal(buildReportSearchContext('profit-loss', [{ code: '1001', name: 'Cash' }]).filters.length, 2);
  assert.ok(voiceSearchContexts.sales.filters.some((filter) => filter.field === 'from' && filter.type === 'date'));
  assert.ok(voiceSearchContexts.expiringStock.filters.some((filter) => filter.field === 'days'));
});

test('clears the active table search and filters only for an explicit clear intent', () => {
  assert.deepEqual(readVoiceSearchCommand({
    intent: 'search-current-page',
    clear: true,
    search: '',
    filters: [],
  }), {
    clear: true,
    search: '',
    filters: {},
  });
  assert.equal(readVoiceSearchCommand({ intent: 'view-sales' }), null);
});
