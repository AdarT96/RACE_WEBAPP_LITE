import test from 'node:test';
import assert from 'node:assert/strict';
import {
  eventSetupReadiness, eventTeamIds, normalizeEventStaff, normalizeEventTeamId, sameDocumentData
} from '../frontend/js/event-setup-model.js';

test('team documents compare equal regardless of field order (import conflict check)', () => {
  const stamp = (seconds, nanoseconds = 0) => ({ seconds, nanoseconds, toMillis() { return seconds * 1000; } });
  // production returned stationMap as 04,05,…,01,03 — same data, different order
  const fromList = { teamNumber: '01', active: true, participantIds: [], updatedAt: stamp(100, 5),
    stationMap: { '01': 'jerrycans', '02': 'stretcher', '03': 'crawls', '04': 'sprints', '10': 'spiderWeb' } };
  const fromTransaction = { stationMap: { '04': 'sprints', '10': 'spiderWeb', '02': 'stretcher', '01': 'jerrycans', '03': 'crawls' },
    updatedAt: stamp(100, 5), participantIds: [], active: true, teamNumber: '01' };
  assert.notEqual(JSON.stringify(fromList), JSON.stringify(fromTransaction));
  assert.equal(sameDocumentData(fromList, fromTransaction), true);
  // a real change is still a change
  assert.equal(sameDocumentData(fromList, { ...fromTransaction, participantIds: ['101'] }), false);
  assert.equal(sameDocumentData(fromList, { ...fromTransaction, updatedAt: stamp(100, 6) }), false);
  assert.equal(sameDocumentData(fromList, { ...fromTransaction, stationMap: { ...fromTransaction.stationMap, '03': 'tent' } }), false);
  // array order is meaningful
  assert.equal(sameDocumentData({ ids: ['1', '2'] }, { ids: ['2', '1'] }), false);
});

const schedule = {
  teamIds: ['01', '02'],
  rows: [{ id:'row-1', date:'2026-09-12', startMinute:180, kind:'global', label:'פתיחה', assignments:{} }]
};

test('candidates without a schedule are counted but activation requires a schedule', () => {
  const state=eventSetupReadiness({event:{name:'אירוע'},teams:[{id:'01'}],candidates:[{team:'01',participantId:'1'}]});
  assert.equal(state.counts.candidates,1);
  assert.equal(state.canActivate,false);
  assert.ok(state.blockers.some(s=>s.includes('לו״ז')));
  assert.ok(!state.blockers.some(s=>s.includes('מועמד')));
});

test('a team omitted from a nonempty schedule only warns and does not disappear', () => {
  const state=eventSetupReadiness({event:{name:'אירוע'},schedule,teams:[{id:'03'}],candidates:[{team:'03',participantId:'1'}]});
  assert.equal(state.canActivate,true);
  assert.equal(state.counts.candidates,1);
  assert.ok(state.warnings.some(s=>s.includes('אינו משובץ')));
});

test('formation commanders never inherit a team', () => {
  assert.equal(normalizeEventStaff({uid:'a',role:'formation_commander',team:'05'}).team,'');
});

test('event teams are independent of schedule columns', () => {
  assert.deepEqual(eventTeamIds({ schedule, teams:[{ id:'03' }] }), ['03']);
});

test('incomplete profiles and staffing are warnings, not activation blockers', () => {
  const readiness = eventSetupReadiness({
    event:{ name:'גיבוש ספטמבר', status:'draft' }, schedule, teams:[{id:'01'},{id:'02'}],
    candidates:[{ team:'01', participantId:'100' }],
    staff:[{ uid:'operator-1', role:'operator', team:'01' }]
  });
  assert.equal(readiness.canActivate, true);
  assert.equal(readiness.blockers.length, 0);
  assert.ok(readiness.warnings.some(item => item.includes('שם מלא')));
  assert.ok(readiness.warnings.some(item => item.includes('צוות 2')));
  assert.ok(readiness.warnings.some(item => item.includes('ההמלצה היא לפחות 2')));
});

test('missing name, schedule, invalid participant key and duplicate national id block activation', () => {
  const noSchedule = eventSetupReadiness({ event:{ name:'' } });
  assert.equal(noSchedule.canActivate, false);
  assert.ok(noSchedule.blockers.length >= 3);

  const duplicate = eventSetupReadiness({
    event:{ name:'אירוע' }, schedule:{ ...schedule, teamIds:['01'] }, teams:[{id:'01'}],
    candidates:[
      { team:'01', participantId:'100', nationalId:'039284906' },
      { team:'01', participantId:'101', nationalId:'039284906' }
    ]
  });
  assert.equal(duplicate.canActivate, false);
  assert.ok(duplicate.blockers.some(item => item.includes('יותר ממועמד אחד')));
});

test('staff normalization keeps only operational event assignments', () => {
  assert.deepEqual(normalizeEventStaff({ id:'u1', name:'אורי', role:'evaluator', team:3 }), {
    uid:'u1', displayName:'אורי', role:'evaluator', team:'03', active:true
  });
  assert.equal(normalizeEventStaff({ uid:'u2', role:'admin', team:1 }).role, '');
  assert.equal(normalizeEventTeamId(20), '20');
  assert.equal(normalizeEventTeamId(21), '');
});

test('candidates of a removed team are parked: they neither block activation nor count', () => {
  const schedule = { teamIds:['01'], rows:[{ id:'r1', date:'2026-10-10', startMinute:600, kind:'rotation', assignments:{ '01':{ stationId:'01' } } }] };
  const state = eventSetupReadiness({
    event:{ name:'אירוע' }, schedule,
    teams:[{ id:'01' }, { id:'20', active:false }],
    candidates:[{ team:'01', participantId:'101' }, { team:'20', participantId:'2001' }]
  });
  assert.equal(state.blockers.some(item => item.includes('2001')), false);
  assert.equal(state.counts.teams, 1);
  assert.equal(state.counts.candidates, 1);
});

test('a candidate whose team was never in the event still blocks activation', () => {
  const state = eventSetupReadiness({
    event:{ name:'אירוע' }, teams:[{ id:'01' }], candidates:[{ team:'07', participantId:'701' }]
  });
  assert.equal(state.blockers.some(item => item.includes('701')), true);
});

test('a candidate number may start with zero', () => {
  const state = eventSetupReadiness({
    event:{ name:'אירוע' }, teams:[{ id:'01' }], candidates:[{ team:'01', participantId:'001' }]
  });
  assert.equal(state.blockers.some(item => item.includes('ללא מספר מועמד תקין')), false);
});

test('general candidates from intake warn at activation but do not block it', () => {
  const state = eventSetupReadiness({ event:{ name:'אירוע' }, schedule, teams:[{id:'01'}],
    candidates:[{ team:'01', participantId:'1' }],
    unassignedCandidates:[{ id:'7', participantId:'7', fullName:'כללי', nationalId:'0' }] });
  assert.equal(state.canActivate, true);
  assert.equal(state.counts.unassigned, 1);
  assert.equal(state.counts.candidates, 1);
  assert.ok(state.warnings.some(warning => warning.includes('כלליים')));
  const duplicate = eventSetupReadiness({ event:{ name:'אירוע' }, schedule, teams:[{id:'01'}],
    candidates:[{ team:'01', participantId:'1', nationalId:'039284906' }],
    unassignedCandidates:[{ id:'7', participantId:'7', nationalId:'039284906' }] });
  assert.equal(duplicate.canActivate, false);
  assert.ok(duplicate.blockers.some(blocker => blocker.includes('039284906')));
});

test('adjutancy staff never inherit a team', () => {
  assert.deepEqual(normalizeEventStaff({ uid:'a', role:'adjutant', team:'05' }),
    { uid:'a', displayName:'', role:'adjutant', team:'', active:true });
});

test('3rd shadowing evaluator is normalized cleanly, excluded from the 2-regular-evaluator minimum, and allowed without warning', () => {
  assert.deepEqual(
    normalizeEventStaff({ uid: 's1', displayName: 'רועי', role: 'evaluator', team: 1, shadowing: true }),
    { uid: 's1', displayName: 'רועי', role: 'evaluator', team: '01', active: true, shadowing: true }
  );
  // Non-evaluator cannot carry shadowing: true
  assert.deepEqual(
    normalizeEventStaff({ uid: 'o1', displayName: 'אדם', role: 'operator', team: 1, shadowing: true }),
    { uid: 'o1', displayName: 'אדם', role: 'operator', team: '01', active: true }
  );

  const oneTeamSchedule = { ...schedule, teamIds: ['01'] };
  const candidates = [{ team: '01', participantId: '101', fullName: 'נועם', nationalId: '039284906' }];

  // 1 regular + 1 shadowing -> still warns that only 1 regular evaluator is assigned (since shadowing doesn't count in calculations)
  const oneRegularPlusShadow = eventSetupReadiness({
    event: { name: 'אירוע' }, schedule: oneTeamSchedule, teams: [{ id: '01' }], candidates,
    staff: [
      { uid: 'o1', role: 'operator', team: '01' },
      { uid: 'e1', role: 'evaluator', team: '01' },
      { uid: 'e3', role: 'evaluator', team: '01', shadowing: true }
    ]
  });
  assert.ok(oneRegularPlusShadow.warnings.some(w => w.includes('ההמלצה היא לפחות 2')));

  // 2 regular + 1 shadowing -> ideal 3-evaluator team setup, zero evaluator warnings!
  const twoRegularPlusShadow = eventSetupReadiness({
    event: { name: 'אירוע' }, schedule: oneTeamSchedule, teams: [{ id: '01' }], candidates,
    staff: [
      { uid: 'o1', role: 'operator', team: '01' },
      { uid: 'e1', role: 'evaluator', team: '01' },
      { uid: 'e2', role: 'evaluator', team: '01' },
      { uid: 'e3', role: 'evaluator', team: '01', shadowing: true }
    ]
  });
  assert.equal(twoRegularPlusShadow.warnings.filter(w => w.includes('מעריכ')).length, 0);

  // 3 regular evaluators (forgot to mark 3rd as חפיפה) -> helpful reminder warning, still canActivate
  const threeRegularNoShadow = eventSetupReadiness({
    event: { name: 'אירוע' }, schedule: oneTeamSchedule, teams: [{ id: '01' }], candidates,
    staff: [
      { uid: 'o1', role: 'operator', team: '01' },
      { uid: 'e1', role: 'evaluator', team: '01' },
      { uid: 'e2', role: 'evaluator', team: '01' },
      { uid: 'e3', role: 'evaluator', team: '01' }
    ]
  });
  assert.equal(threeRegularNoShadow.canActivate, true);
  assert.ok(threeRegularNoShadow.warnings.some(w => w.includes('חפיפה')));
});
