import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeTranscriptSegments, normalizeSpeechText } from './browserSpeechRecognition.js';

test('merges repeated recognition segments without duplicating overlap', () => {
  assert.equal(
    mergeTranscriptSegments(['GSTIN twenty seven', 'twenty seven AAPFU zero']),
    'GSTIN twenty seven AAPFU zero',
  );
});

test('removes duplicate final speech and recognition noise markers', () => {
  assert.equal(
    mergeTranscriptSegments(['double 2 five times A', 'double 2 five times A']),
    'double 2 five times A',
  );
  assert.equal(
    mergeTranscriptSegments(['[noise] GSTIN 27AAPFU0939F1ZV']),
    'GSTIN 27AAPFU0939F1ZV',
  );
});

test('keeps repeated letter phrases clear instead of converting A to 8', () => {
  assert.equal(normalizeSpeechText('triple 8'), 'triple A');
  assert.equal(normalizeSpeechText('4 times 8'), '4 times A');
  assert.equal(normalizeSpeechText('5 times 8'), '5 times A');
  assert.equal(normalizeSpeechText('4 times A'), '4 times A');
  assert.equal(mergeTranscriptSegments(['4 times', '4 times A']), '4 times A');
  assert.equal(mergeTranscriptSegments(['triple A', 'triple 8']), 'triple A');
});
