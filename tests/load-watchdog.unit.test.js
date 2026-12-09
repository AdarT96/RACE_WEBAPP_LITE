import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryCacheRequested, recoveryAction, RECOVERY_MESSAGES } from '../frontend/js/load-watchdog.js';

test('a stuck screen first reloads without the local cache, then offers a manual reload', () => {
  assert.equal(recoveryAction({ online: true, memoryMode: false }), 'switch-to-server');
  assert.equal(recoveryAction({ online: true, memoryMode: true }), 'show-reload');
});

test('without reception nothing is reloaded: the local cache is what works then', () => {
  assert.equal(recoveryAction({ online: false, memoryMode: false }), 'wait-offline');
  assert.equal(recoveryAction({ online: false, memoryMode: true }), 'wait-offline');
  assert.match(RECOVERY_MESSAGES.offline, /אין חיבור/);
  assert.match(RECOVERY_MESSAGES.stuck, /סגור את האפליקציה/);
});

test('the cache-free mode is read from this tab only and never throws', () => {
  const storage = values => ({ getItem: key => values[key] ?? null });
  assert.equal(memoryCacheRequested(storage({ 'gibush-firestore-memory': '1' })), true);
  assert.equal(memoryCacheRequested(storage({})), false);
  assert.equal(memoryCacheRequested({ getItem() { throw new Error('blocked'); } }), false);
  assert.equal(memoryCacheRequested(undefined), false);
});
