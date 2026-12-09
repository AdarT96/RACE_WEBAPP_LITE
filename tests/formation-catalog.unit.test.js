import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { legacyCatalog, seedFormationCatalogs, catalogStationMap, validateCatalog, assertEventCatalog } from '../frontend/js/formation-catalog.js';
const context = { window:{} };
vm.runInNewContext(readFileSync(new URL('../frontend/js/station-types.js', import.meta.url), 'utf8'), context);
const defaults = JSON.parse(JSON.stringify(context.window));
const baseline = () => legacyCatalog(defaults.DEFAULT_STATION_TYPES, defaults.DEFAULT_STATION_ORDER,
  { crawls:{ name:'זחילות מותאמות', params:[{id:'resilience', name:'חוסן', quickNotes:['תוכן מנהל']}] } });

test('partial legacy parameters preserve runtime defaults, identity and explicit empty notes', () => {
  const catalog = legacyCatalog(defaults.DEFAULT_STATION_TYPES, defaults.DEFAULT_STATION_ORDER,
    { crawls:{params:[{name:'שם חדש'}]}, sprints:{params:[{quickNotes:[]}]} }, { 'שם חדש':'other' });
  assert.equal(catalog.types.crawls.params[0].id, 'resilience');
  assert.deepEqual(catalog.types.crawls.params[0].quickNotes, defaults.DEFAULT_STATION_TYPES.crawls.params[0].quickNotes);
  assert.equal(catalog.types.sprints.params[0].name, defaults.DEFAULT_STATION_TYPES.sprints.params[0].name);
  assert.deepEqual(catalog.types.sprints.params[0].quickNotes, []);
});

test('girls start as an exact independent copy of the effective boys catalog', () => {
  const [boys, girls] = seedFormationCatalogs(baseline());
  for (const id of boys.order) assert.deepEqual(girls.types[id], boys.types[id]);
  girls.types.crawls.params[0].quickNotes.push('בנות בלבד');
  assert.deepEqual(boys.types.crawls.params[0].quickNotes, ['תוכן מנהל']);
  assert.equal(girls.types.combined.measure, 'reps');
  assert.equal(girls.types.tentMarch.measure, 'general');
  assert.deepEqual(girls.types.tentMarch.params, []);
  assert.equal(girls.order.length, boys.order.length + 3);
  assert.equal(catalogStationMap(girls)['18'], 'combined');
});

test('catalog rejects unsupported schemas, missing definitions and ambiguous trait ids', () => {
  const [catalog] = seedFormationCatalogs(baseline());
  assert.throws(() => validateCatalog({...catalog, schemaVersion:2}));
  assert.throws(() => validateCatalog({...catalog, order:[...catalog.order, 'unknown']}));
  catalog.types.crawls.params.push({...catalog.types.crawls.params[0]});
  assert.throws(() => validateCatalog(catalog));
});

test('event type and revision must exactly match, never fall back to boys', () => {
  const [, catalog] = seedFormationCatalogs(baseline());
  const event = {formationConfigSchemaVersion:1, formationTypeId:'oketz_girls', formationTypeRevision:1};
  assert.equal(assertEventCatalog(event, catalog), catalog);
  assert.throws(() => assertEventCatalog({...event, formationTypeId:'oketz_boys'}, catalog));
  assert.throws(() => assertEventCatalog({...event, formationTypeRevision:2}, catalog));
});

// ── עדכון הגדרות של אירוע קיים לגרסה חדשה של התבנית ──
import { catalogUpgradeIssues, catalogUpgradeSummary } from '../frontend/js/formation-catalog.js';
const girlsV1 = () => seedFormationCatalogs(baseline())[1];
test('combined resilience can be added to an existing event without changing lap measurement', () => {
  const next = girlsV1();
  next.revision = 2;
  const current = JSON.parse(JSON.stringify(next));
  current.revision = 1;
  current.types.combined.params = [];
  assert.deepEqual(next.types.combined.params, [{
    id:'resilience', name:'חוסן וכושר הסתגלות', quickNotes:[]
  }]);
  assert.equal(next.types.combined.measure, 'reps');
  assert.equal(next.types.combined.measureInput, 'tap');
  assert.deepEqual(catalogUpgradeIssues(current, next), []);
  assert.deepEqual(catalogUpgradeSummary(current, next), ['משולבת: נוספו מדדים — חוסן וכושר הסתגלות']);
});
const withTentParams = catalog => {
  const next = JSON.parse(JSON.stringify(catalog));
  next.revision = catalog.revision + 1;
  next.types.tentMarch.params = [
    { id:'activity', name:'אקטיביות', quickNotes:['יוזמה'] },
    { id:'social_intelligence', name:'אינטליגנציה חברתית', quickNotes:[] }
  ];
  return validateCatalog(next);
};

test('adding evaluation criteria to the tent march is a safe upgrade for a running event', () => {
  const current = girlsV1();
  const next = withTentParams(current);
  assert.deepEqual(catalogUpgradeIssues(current, next), []);
  assert.deepEqual(catalogUpgradeSummary(current, next), ['מסע אוהל: נוספו מדדים — אקטיביות, אינטליגנציה חברתית']);
  // field order from the server must not matter
  const reordered = JSON.parse(JSON.stringify(next));
  reordered.types.tentMarch = Object.fromEntries(Object.entries(reordered.types.tentMarch).reverse());
  assert.deepEqual(catalogUpgradeIssues(current, reordered), []);
});

test('changes that would break collected data are refused', () => {
  const current = girlsV1();
  const bump = mutate => { const next = withTentParams(current); mutate(next); return next; };
  assert.match(catalogUpgradeIssues(current, current).join(), /אין גרסה חדשה/);
  assert.match(catalogUpgradeIssues(current, bump(n => { n.types.sprints.measure = 'reps'; })).join(), /סוג המדידה/);
  assert.match(catalogUpgradeIssues(current, bump(n => { n.types.sprints.name = 'ספרינט'; })).join(), /שם התחנה/);
  assert.match(catalogUpgradeIssues(current, bump(n => { n.types.sprints.params = []; })).join(), /הוסר/);
  assert.match(catalogUpgradeIssues(current, bump(n => { n.order = [...n.order].reverse(); })).join(), /סדר/);
  assert.match(catalogUpgradeIssues(current, bump(n => { n.formationTypeId = 'oketz_boys'; })).join(), /סוג הגיבוש/);
  assert.match(catalogUpgradeIssues(current, bump(n => { n.types.jerrycans.rounds = true; })).join(), /מצב הסבבים/);
});

test('dynamic fitness is general and jerrycans is round-less reps by default', () => {
  const [boys, girls] = seedFormationCatalogs(baseline());
  for (const catalog of [boys, girls]) {
    assert.equal(catalog.types.dynamicFitness.measure, 'general');
    assert.equal(catalog.types.jerrycans.measure, 'reps');
    assert.equal(catalog.types.jerrycans.rounds, false);
  }
  const invalid = JSON.parse(JSON.stringify(boys));
  invalid.types.sprints.rounds = false;
  assert.throws(() => validateCatalog(invalid));
  const invalidType = JSON.parse(JSON.stringify(boys));
  invalidType.types.jerrycans.rounds = 'no';
  assert.throws(() => validateCatalog(invalidType));
});
