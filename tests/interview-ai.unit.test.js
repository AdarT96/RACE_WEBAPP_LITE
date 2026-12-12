import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INTERVIEW_MODELS, isQuotaError, modelOrder, quotaCooldownMs } from '../frontend/js/interview-ai.js';

test('the chain: hydrogen, then 3.8-flash, then 3.5-flash-lite', () => {
  assert.deepEqual([...DEFAULT_INTERVIEW_MODELS], ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']);
});

test('quota errors are recognised by status 429 or RESOURCE_EXHAUSTED; others are not', () => {
  assert.equal(isQuotaError({ message: 'AI: Error fetching from https://x: [429 Too Many Requests] Resource exhausted (AI/fetch-error)' }), true);
  assert.equal(isQuotaError({ message: 'x', customErrorData: { status: 429 } }), true);
  assert.equal(isQuotaError({ message: 'RESOURCE_EXHAUSTED' }), true);
  assert.equal(isQuotaError({ message: '[404 Not Found] model not found' }), false);
  assert.equal(isQuotaError({ message: 'Firebase App Check token is invalid' }), false);
});

test('cooldown: per-minute uses the server hint or a minute; daily waits for the next reset (08:00 UTC)', () => {
  const now = Date.UTC(2026, 11, 11, 20, 0, 0);
  assert.equal(quotaCooldownMs({ message: '[429] Please retry in 34.2s.' }, now), 35200);
  assert.equal(quotaCooldownMs({ message: '[429] quota exceeded' }, now), 60000);
  const daily = quotaCooldownMs({ message: '[429] Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, GenerateRequestsPerDayPerProjectPerModel-FreeTier' }, now);
  assert.equal(daily, 12 * 60 * 60 * 1000);            // 20:00 → 08:00 UTC next day
  const morning = Date.UTC(2026, 11, 12, 7, 30, 0);
  assert.equal(quotaCooldownMs({ message: 'requests per day' }, morning), 30 * 60 * 1000);
});

test('order skips models still cooling down; if all are, try all (the quota may have reset)', () => {
  const models = [...DEFAULT_INTERVIEW_MODELS];
  const now = 1000;
  assert.deepEqual(modelOrder(models, {}, now), models);
  assert.deepEqual(modelOrder(models, { 'gemini-4-hydrogen': 5000 }, now), ['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
  assert.deepEqual(modelOrder(models, { 'gemini-4-hydrogen': 500 }, now), models);
  assert.deepEqual(modelOrder(models, Object.fromEntries(models.map(m => [m, 9999])), now), models);
});
