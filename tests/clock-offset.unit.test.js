import test from 'node:test';
import assert from 'node:assert/strict';
import { offsetFromDateHeader, clockWarningText } from '../frontend/js/clock-offset.js';
import {
  setClockOffsetMs, clockOffset, serverNowMs, isSessionExpired, stopConfirmationText, DEFAULT_SESSION_LIMIT_SECONDS
} from '../frontend/js/session-policy.js';
import { Timestamp } from 'firebase/firestore';

test('offset is measured from the server Date header at the middle of the request', () => {
  const server = Date.parse('Tue, 08 Dec 2026 05:00:00 GMT');
  // phone 5.4 minutes ahead, 400ms round trip
  const sent = server + 324000 - 200, received = server + 324000 + 200;
  const offset = offsetFromDateHeader('Tue, 08 Dec 2026 05:00:00 GMT', sent, received);
  assert.ok(Math.abs(offset - (-324000 + 500)) < 5, String(offset));
  assert.equal(offsetFromDateHeader('', sent, received), null);
  assert.equal(offsetFromDateHeader('Tue, 08 Dec 2026 05:00:00 GMT', 0, 20000), null, 'too slow to trust');
});

test('small offsets are noise and are not applied; clear ones correct "now"', () => {
  assert.equal(setClockOffsetMs(800), 0);
  assert.equal(clockOffset(), 0);
  assert.equal(setClockOffsetMs(-324000), -324000);
  assert.ok(Math.abs(serverNowMs() - (Date.now() - 324000)) < 50);
  setClockOffsetMs(0);
});

test('a phone 5.4 minutes fast no longer ends a round before 30 minutes', () => {
  const start = Date.now() - 25 * 60 * 1000; // server time: round running for 25 minutes
  const race = { status: 'running', startedAt: Timestamp.fromMillis(start), timeLimitSeconds: DEFAULT_SESSION_LIMIT_SECONDS };
  setClockOffsetMs(0);
  const phoneNow = Date.now() + 324000; // what the fast phone thinks "now" is
  assert.equal(isSessionExpired(race, phoneNow), true, 'uncorrected: expired after only 25 minutes');
  setClockOffsetMs(-324000);
  assert.equal(isSessionExpired(race, phoneNow - 324000), false);
  setClockOffsetMs(0);
});

test('clock warning only beyond one minute, in Hebrew, with direction', () => {
  assert.equal(clockWarningText(-30000), '');
  assert.match(clockWarningText(-324000), /מקדים בכ-5.4 דקות/);
  assert.match(clockWarningText(120000), /מאחר בכ-2 דקות/);
});

test('stopping a round that started seconds ago asks explicitly', () => {
  const now = Date.now();
  const race = start => ({ status: 'running', startedAt: Timestamp.fromMillis(start) });
  assert.match(stopConfirmationText(race(now - 8000), now), /לפני 8 שניות בלבד/);
  assert.equal(stopConfirmationText(race(now - 5 * 60000), now), 'לסיים את הסבב הנוכחי?');
  assert.equal(stopConfirmationText(race(now - 10000), now), 'לסיים את הסבב הנוכחי?');
});
