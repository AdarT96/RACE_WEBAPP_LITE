import test from 'node:test';
import assert from 'node:assert/strict';
import { toastDuration } from '../frontend/js/toast.js';

test('inside the evaluation sheet a confirmation shows for one second; errors keep their time', () => {
  assert.equal(toastDuration('success', { compact: true }), 1000);
  assert.equal(toastDuration('info', { compact: true }), 1000);
  assert.equal(toastDuration('error', { compact: true }), 5000);
  assert.equal(toastDuration('success'), 3800);
  assert.equal(toastDuration('error'), 5000);
});
