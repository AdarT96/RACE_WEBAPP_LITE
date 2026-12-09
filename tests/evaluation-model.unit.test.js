import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyManualMeasurement,
  assessmentEntryFor, buildCandidateSummary, buildLegacyAssessmentBuckets, mergeAssessmentEntries,
  normalizeAssessmentEntry, normalizeRepTimes, normalizeScores, repetitionPlaces,
  generalStationRace, generalStationEvaluationId, isGeneralStationRace, isGeneralStationType, parseGeneralStationRaceId, stationAssessmentEntry, stationAssessmentRace, stationNoteRaceId, traitIdFor
} from '../frontend/js/evaluation-model.js';

const evaluatorUid = 'evaluator-1';

function race(id, station, round, tags = []) {
  return {
    id, team: '01', station, round, status: 'stopped',
    participantIds: ['100'], tags
  };
}

function assessment(scores = {}, extra = {}) {
  return {
    evaluatorUid,
    entries: { '100': { scores, comments: [], measurement: null, ...extra } },
    schemaVersion: 2
  };
}

function stationTypeForRace(item) {
  return item.station === '01'
    ? { id: 'sprints', name: 'ספרינטים', measure: 'place', params: [{ id: 'resilience', name: 'חוסן וכושר הסתגלות' }] }
    : { id: 'discussion', name: 'דיון', measure: 'none', params: [{ id: 'resilience', name: 'חוסן וכושר הסתגלות' }] };
}

test('trait storage uses stable ids while accepting legacy Hebrew keys', () => {
  assert.equal(traitIdFor('חוסן וכושר הסתגלות'), 'resilience');
  assert.deepEqual(normalizeScores({ 'חוסן וכושר הסתגלות': 6, activity: 5 }), {
    resilience: 6, activity: 5
  });
});

test('candidate averages weight each station equally instead of overweighting rounds', () => {
  const races = [
    race('a1', '01', 1), race('a2', '01', 2), race('a3', '01', 3),
    race('b1', '02', 1)
  ];
  const assessmentsByRace = new Map([
    ['a1', assessment({ resilience: 7 })],
    ['a2', assessment({ resilience: 7 })],
    ['a3', assessment({ resilience: 7 })],
    ['b1', assessment({ resilience: 1 })]
  ]);
  const summary = buildCandidateSummary({
    participantId: '100', races, assessmentsByRace, evaluatorUid, stationTypeForRace
  });

  assert.equal(summary.stations[0].traitAverages.resilience, 7);
  assert.equal(summary.stations[1].traitAverages.resilience, 1);
  assert.equal(summary.traitAverages.resilience.value, 4);
  assert.equal(summary.traitAverages.resilience.stationCount, 2);
});

test('missing scores are omitted and never treated as zero', () => {
  const races = [race('a1', '01', 1), race('b1', '02', 1)];
  const summary = buildCandidateSummary({
    participantId: '100', races,
    assessmentsByRace: new Map([
      ['a1', assessment({ resilience: 6 })], ['b1', assessment({})]
    ]),
    evaluatorUid, stationTypeForRace
  });
  assert.equal(summary.traitAverages.resilience.value, 6);
  assert.equal(summary.traitAverages.resilience.stationCount, 1);
});

test('arrival summaries include places but never expose recorded slot times', () => {
  const races = [race('a1', '01', 1)];
  const arrivalsByRace = new Map([['a1', {
    order: ['200', '100'], slotTimes: { '1': 1000, '2': 2500 }
  }]]);
  const summary = buildCandidateSummary({
    participantId: '100', races, arrivalsByRace, evaluatorUid, stationTypeForRace
  });
  assert.equal(summary.stations[0].rounds[0].place, 2);
  assert.equal('slotTimes' in summary.stations[0].rounds[0], false);
  assert.equal('time' in summary.stations[0].rounds[0], false);
});

test('private edits override or deliberately clear legacy values during rollout', () => {
  const legacy = {
    scores: { resilience: 7 }, measurement: 10,
    comments: [{ id: 'legacy-note', text: 'ישן', authorUid: evaluatorUid }]
  };
  const current = {
    scores: {}, clearedScores: ['resilience'], measurement: null, measurementCleared: true,
    comments: [], hiddenCommentIds: ['legacy-note']
  };
  const merged = mergeAssessmentEntries(legacy, current);
  assert.deepEqual(merged.scores, {});
  assert.equal(merged.measurement, null);
  assert.deepEqual(merged.comments, []);
});

test('legacy own data is read without exposing another evaluator score', () => {
  const item = race('a1', '01', 1, [{
    participantId: '100',
    scores: { [evaluatorUid]: { 'חוסן וכושר הסתגלות': 5 }, other: { 'חוסן וכושר הסתגלות': 7 } },
    comments: [
      { text: 'שלי', authorUid: evaluatorUid, at: 1 },
      { text: 'לא שלי', authorUid: 'other', at: 2 }
    ]
  }]);
  const entry = assessmentEntryFor({ assessment: null, race: item, participantId: '100', evaluatorUid });
  assert.deepEqual(entry.scores, { resilience: 5 });
  assert.deepEqual(entry.comments.map(note => note.text), ['שלי']);
});

test('migration separates legacy subjective data and copies shared measurements safely', () => {
  const source = race('legacy', '02', 1, [{
    participantId: '100', reps: 8,
    scores: {
      first: { 'חוסן וכושר הסתגלות': 6 },
      second: { 'חוסן וכושר הסתגלות': 3 }
    },
    comments: [
      { text: 'א', authorUid: 'first', at: 1 },
      { text: 'ב', authorUid: 'second', at: 2 }
    ]
  }]);
  const buckets = buildLegacyAssessmentBuckets(source, ['first', 'second']);
  assert.deepEqual(buckets.get('first')['100'].scores, { resilience: 6 });
  assert.deepEqual(buckets.get('second')['100'].scores, { resilience: 3 });
  assert.deepEqual(buckets.get('first')['100'].comments.map(note => note.text), ['א']);
  assert.deepEqual(buckets.get('second')['100'].comments.map(note => note.text), ['ב']);
  assert.equal(buckets.get('first')['100'].measurement, 8);
  assert.equal(buckets.get('second')['100'].measurement, 8);
});

test('migration keeps a stable trait id even when its display name was edited', () => {
  const source = race('legacy-renamed', '02', 1, [{
    participantId: '100', scores: { first: { 'עמידות בתנאי לחץ': 6 } }
  }]);
  const buckets = buildLegacyAssessmentBuckets(source, ['first'], {
    'עמידות בתנאי לחץ': 'resilience'
  });
  assert.deepEqual(buckets.get('first')['100'].scores, { resilience: 6 });
});

test('station evaluation lives on the first round and carries into later rounds', () => {
  const races = [race('a3', '01', 3), race('a1', '01', 1), race('a2', '01', 2)];
  assert.equal(stationAssessmentRace(races).id, 'a1');
  const assessmentsByRace = new Map([
    ['a1', assessment({ resilience: 6 }, {
      comments: [{ id: 'n1', text: 'מוביל', authorUid: evaluatorUid }], measurement: 4
    })],
    ['a2', assessment({}, { measurement: 9 })]
  ]);
  const inRound2 = stationAssessmentEntry({
    races, assessmentsByRace, race: races[2], participantId: '100', evaluatorUid
  });
  assert.equal(inRound2.scores.resilience, 6);
  assert.deepEqual(inRound2.comments.map(note => note.id), ['n1']);
  assert.equal(inRound2.measurement, 9, 'measurement stays per round');
  const inRound3 = stationAssessmentEntry({
    races, assessmentsByRace, race: races[0], participantId: '100', evaluatorUid
  });
  assert.equal(inRound3.scores.resilience, 6);
  assert.equal(inRound3.measurement, null);
});

test('scores saved per round before the change read as station values; the first round decides', () => {
  const races = [race('a1', '01', 1), race('a2', '01', 2)];
  const old = new Map([
    ['a1', assessment({ resilience: 3 })],
    ['a2', assessment({ resilience: 5 }, { comments: [{ id: 'late', text: 'ישן', authorUid: evaluatorUid }] })]
  ]);
  const entry = stationAssessmentEntry({ races, assessmentsByRace: old, participantId: '100', evaluatorUid });
  assert.equal(entry.scores.resilience, 3, 'an explicit first-round score wins');
  assert.deepEqual(entry.comments.map(note => note.id), ['late']);

  const cleared = new Map([
    ['a1', assessment({}, { clearedScores: ['resilience'], hiddenCommentIds: ['late'] })],
    ['a2', old.get('a2')]
  ]);
  const after = stationAssessmentEntry({ races, assessmentsByRace: cleared, participantId: '100', evaluatorUid });
  assert.equal(after.scores.resilience, undefined);
  assert.deepEqual(after.comments, []);
  assert.equal(stationNoteRaceId({ races, assessmentsByRace: old, participantId: '100', noteId: 'late' }), 'a2');
  assert.equal(stationNoteRaceId({ races, assessmentsByRace: old, participantId: '100', noteId: 'new' }), 'a1');
});

test('candidate summary shows one station score and per-round results', () => {
  const races = [race('a1', '01', 1), race('a2', '01', 2), race('b1', '02', 1)];
  const assessmentsByRace = new Map([
    ['a1', assessment({ resilience: 7 })],
    ['b1', assessment({ resilience: 3 })]
  ]);
  const arrivalsByRace = new Map([['a1', { order: ['100'] }], ['a2', { order: ['200', '100'] }]]);
  const summary = buildCandidateSummary({
    participantId: '100', races, assessmentsByRace, arrivalsByRace, evaluatorUid, stationTypeForRace
  });
  const sprints = summary.stations[0];
  assert.equal(sprints.assessmentRaceId, 'a1');
  assert.equal(sprints.scores.resilience, 7);
  assert.deepEqual(sprints.rounds.map(round => [round.round, round.place]), [[1, 1], [2, 2]]);
  assert.equal(summary.traitAverages.resilience.value, 5);
});

test('counter tap times stay with their own round', () => {
  assert.deepEqual(normalizeRepTimes([5, '7', null, -1, 'x']), [5, 7]);
  const races = [race('a1', '02', 1), race('a2', '02', 2)];
  const assessmentsByRace = new Map([
    ['a1', assessment({ resilience: 4 }, { measurement: 2, repTimes: [1000, 2000] })],
    ['a2', assessment({}, { measurement: 1, repTimes: [9000] })]
  ]);
  const inRound2 = stationAssessmentEntry({ races, assessmentsByRace, race: races[1], participantId: '100', evaluatorUid });
  assert.deepEqual(inRound2.repTimes, [9000]);
  assert.equal(inRound2.scores.resilience, 4);
  assert.deepEqual(stationAssessmentEntry({ races, assessmentsByRace, participantId: '100', evaluatorUid }).repTimes, []);
});

test('comparison chart ranks each repetition by how long it took', () => {
  const { columns, places } = repetitionPlaces([
    { round: 1, durationsByParticipant: new Map([['1', [70, 90, 80]], ['2', [60, 95]], ['3', [70, 85, 90]]]) },
    { round: 2, durationsByParticipant: new Map([['1', [50]], ['2', [40]]]) }
  ]);
  assert.deepEqual(columns, [{ round: 1, rep: 1 }, { round: 1, rep: 2 }, { round: 1, rep: 3 }, { round: 2, rep: 1 }]);
  assert.deepEqual(places.get('1'), [2, 2, 1, 2], 'equal times share a place');
  assert.deepEqual(places.get('2'), [1, 3, null, 1], 'a repetition not done is a gap');
  assert.deepEqual(places.get('3'), [2, 1, 2, null]);
  assert.deepEqual(repetitionPlaces([]).columns, []);
});

test('a general station is evaluated without rounds through a virtual round 0', () => {
  assert.equal(isGeneralStationType({ measure: 'general' }), true);
  assert.equal(isGeneralStationType({ measure: 'reps', rounds: false }), true);
  assert.equal(isGeneralStationType({ measure: 'reps', rounds: true }), false);
  assert.equal(isGeneralStationType({ measure: 'reps' }), false);
  assert.equal(isGeneralStationType({ measure: 'none' }), false);
  assert.equal(isGeneralStationType({ measure: 'place', rounds: false }), false);
  const general = generalStationRace({ eventId: 'ev-1', team: '01', station: '08' });
  assert.equal(general.round, 0);
  assert.equal(isGeneralStationRace(general), true);
  assert.equal(isGeneralStationRace(race('a1', '01', 1)), false);
  assert.deepEqual(parseGeneralStationRaceId(general.id), { eventId: 'ev-1', team: '01', station: '08' });
  assert.equal(parseGeneralStationRaceId('race_01_08_1'), null);
  assert.equal(generalStationEvaluationId('01', '08', 'uid1'), '01_08_uid1');

  // the virtual round comes first, so it holds the station evaluation; scores saved
  // in real rounds before the station became general still read underneath it
  const old = race('r1', '08', 1);
  const assessmentsByRace = new Map([
    [general.id, assessment({ resilience: 6 })],
    ['r1', assessment({ resilience: 2, activity: 4 })]
  ]);
  const entry = stationAssessmentEntry({ races: [old, general], assessmentsByRace, participantId: '100', evaluatorUid });
  assert.deepEqual(entry.scores, { resilience: 6, activity: 4 });
  assert.equal(stationAssessmentRace([old, general]).id, general.id);
});

test('a round-less reps station keeps measurements and scores on the virtual round 0', () => {
  const jerrycans = { id: 'jerrycans', name: 'סחיבת ג׳ריקנים', measure: 'reps', rounds: false, measureLabel: 'מספר חזרות', params: [{ name: 'חוסן וכושר הסתגלות' }] };
  const virtual = generalStationRace({ eventId: 'ev-1', team: '01', station: '01', participantIds: ['100'] });
  const operational = race('race_ev-1_01_01_1', '01', 1);
  const assessmentsByRace = new Map([
    [virtual.id, assessment({ resilience: 5 }, { measurement: 9 })]
  ]);
  const summary = buildCandidateSummary({
    participantId: '100',
    races: [virtual, operational],
    assessmentsByRace,
    stationTypeForRace: () => jerrycans,
    evaluatorUid
  });
  assert.equal(summary.stations.length, 1);
  assert.equal(summary.stations[0].measure, 'reps');
  assert.equal(summary.stations[0].scores.resilience, 5);
  // operational round without measurement does not create a duplicate empty round card
  assert.equal(summary.stations[0].rounds.length, 1);
  assert.equal(summary.stations[0].rounds[0].round, 0);
  assert.equal(summary.stations[0].rounds[0].measurement, 9);
});

test('pre-start evaluation on a round-based station persists after round 1 starts without adding a virtual round row', () => {
  const sprints = { id: 'sprints', name: 'ספרינטים', measure: 'place', params: [{ name: 'חוסן וכושר הסתגלות' }] };
  const virtual = generalStationRace({ eventId: 'ev-1', team: '01', station: '04', participantIds: ['100'] });
  const round1 = race('race_ev-1_01_04_1', '04', 1);
  const assessmentsByRace = new Map([
    [virtual.id, assessment({ resilience: 6 }, { comments: [{ id: 'n1', text: 'הערכה לפני התחלת מפק״צ', authorUid: evaluatorUid, createdAt: 1, updatedAt: 1 }] })]
  ]);
  const arrivalsByRace = new Map([[round1.id, { order: ['100'] }]]);
  const summary = buildCandidateSummary({
    participantId: '100',
    races: [virtual, round1],
    assessmentsByRace,
    arrivalsByRace,
    stationTypeForRace: () => sprints,
    evaluatorUid
  });
  assert.equal(summary.stations.length, 1);
  assert.equal(summary.stations[0].assessmentRaceId, virtual.id);
  assert.equal(summary.stations[0].scores.resilience, 6);
  assert.equal(summary.stations[0].comments.length, 1);
  assert.deepEqual(summary.stations[0].rounds.map(r => r.round), [1]);
  assert.equal(summary.stations[0].rounds[0].place, 1);
});

test('manual count correction keeps tap times and marks the round as corrected', () => {
  const tapped = normalizeAssessmentEntry({ measurement: 3, repTimes: [1000, 2000, 3000] });
  const corrected = normalizeAssessmentEntry(applyManualMeasurement(tapped, 2));
  assert.equal(corrected.measurement, 2);
  assert.deepEqual(corrected.repTimes, [1000, 2000, 3000]);
  assert.equal(corrected.measurementManual, true);
  const cleared = normalizeAssessmentEntry(applyManualMeasurement(normalizeAssessmentEntry({ measurement: 3, repTimes: [1000] }), null));
  assert.equal(cleared.measurement, null);
  assert.equal(cleared.measurementCleared, true);
  assert.deepEqual(cleared.repTimes, [1000]);
  // תחנה בהזנה ידנית (בלי הקשות): אין זמנים, ולכן אין מה לסמן
  assert.equal(normalizeAssessmentEntry(applyManualMeasurement(normalizeAssessmentEntry(null), 12)).measurementManual, false);
});
