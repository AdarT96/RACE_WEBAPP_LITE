import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../frontend/js/commander-dashboard.js', import.meta.url), 'utf8');
const start = source.indexOf('async snapshot => {', source.indexOf('function attachEvent('));
const end = source.indexOf(", fail('האירוע')));", start);
assert.ok(start > 0 && end > start);
const callback = source.slice(start, end);
const snapshot = (status, exists = true) => ({id:'event', exists:() => exists,
  data:() => ({status, formationTypeId:'oketz_girls'})});

for (const inactive of [snapshot('closed'), snapshot('', false)]) {
  test(`late catalog cannot reopen a ${inactive.exists() ? 'closed' : 'deleted'} event`, async () => {
    let resolve;
    const catalog = new Promise(done => { resolve = done; });
    const calls = [];
    const context = vm.createContext({ eventId:'event', eventData:null, eventSnapshotGeneration:0,
      stationCatalogEventId:'', stationTypes:{}, stationOrder:[], legacySubscriptionStarted:false,
      catalogRepository:{loadEvent:() => catalog},
      showBlocking:message => calls.push(message), renderDashboard:() => assert.fail('stale render'),
      markLoad(){}, foreground:{release(){}} });
    const receive = vm.runInContext(`(${callback})`, context);
    const pending = receive(snapshot('active'));
    await receive(inactive);
    resolve({types:{},order:[]});
    await pending;
    assert.equal(context.eventData, null);
    assert.equal(context.stationCatalogEventId, '');
    assert.equal(calls.length, 1);
  });
}

test('later team updates cannot unhide an inactive dashboard', () => {
  const from = source.indexOf('window.renderDashboard = () => {');
  const to = source.indexOf('\n};', from) + 3;
  const context = vm.createContext({window:{}, eventData:{status:'closed'}, stationCatalogEventId:'event', eventId:'event',
    buildFormationDashboardSnapshot:() => assert.fail('inactive dashboard must stay blocked')});
  vm.runInContext(source.slice(from, to), context);
  context.window.renderDashboard();
});
