import assert from 'node:assert/strict';
import test from 'node:test';
import { readVoiceSearchCommand } from './voiceSearchCommand.js';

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
