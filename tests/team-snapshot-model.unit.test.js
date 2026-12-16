import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {
  OVERALL_SCORE_STRATEGIES,
  STATION_SORT_MODES,
  buildFormationSnapshot,
  buildStationSnapshot,
  computeOverallFormationScore,
  formatMetric
} from '../frontend/js/team-snapshot-model.js';
import { generalStationRace, isGeneralStationRace, normalizeAssessment } from '../frontend/js/evaluation-model.js';
import { canViewCandidateIdentity, isShadowingEvaluator } from '../frontend/js/roles.js';

const uid = 'eval-1';

function makeRace(id, station, round, participantIds = ['101', '102', '103', '104'], status = 'stopped') {
  return { id, eventId: 'ev-1', team: '01', station, round, status, participantIds, tags: [] };
}

function makeAssessment(entriesByPid) {
  return normalizeAssessment({ evaluatorUid: uid, entries: entriesByPid }, uid);
}

const candidatesFixture = [
  { participantId: '101', team: '01', fullName: 'נועם לוי', status: 'active' },
  { participantId: '102', team: '01', fullName: 'אורי כהן', status: 'active' },
  { participantId: '103', team: '01', fullName: 'דניאל מזרחי', status: 'active' },
  { participantId: '104', team: '01', fullName: 'יונתן פרץ', status: 'active' },
  { participantId: '105', team: '01', fullName: 'גיא שרון', status: 'withdrawn', reasonCode: 'medical', reasonLabel: 'רפואי' }
];

const stretcherType = {
  id: 'stretcher',
  name: 'אלונקה סוציומטרית',
  measure: 'place',
  params: [
    { id: 'activity', name: 'אקטיביות', quickNotes: [] },
    { id: 'social_intelligence', name: 'אינטליגנציה חברתית', quickNotes: [] }
  ]
};

const jerrycansType = {
  id: 'jerrycans',
  name: 'סחיבת ג׳ריקנים',
  measure: 'reps',
  rounds: false,
  measureLabel: 'מספר חזרות',
  params: [{ id: 'resilience', name: 'חוסן וכושר הסתגלות', quickNotes: [] }]
};

const crawlsType = {
  id: 'crawls',
  name: 'זחילות',
  measure: 'reps',
  measureLabel: 'מספר חזרות',
  params: [{ id: 'resilience', name: 'חוסן וכושר הסתגלות', quickNotes: [] }]
};

const combinedGirlsType = {
  id: 'combined',
  name: 'משולבת',
  measure: 'reps',
  measureLabel: 'מספר הקפות',
  params: []
};

test('station snapshot: quantitative place station ranks by arrival order by default (even when 1–7 scores exist), uses sequential ranks without "=", preserves stopped rounds, and never ranks missing candidates last', () => {
  const virtual = generalStationRace({ eventId: 'ev-1', team: '01', station: '02', participantIds: ['101', '102', '103', '104'] });
  const r1 = makeRace('r1', '02', 1, ['101', '102', '103', '104', '105'], 'stopped');
  const r2 = makeRace('r2', '02', 2, ['101', '102', '103', '104'], 'stopped');
  const arrivalsByRace = new Map([
    ['r1', { order: ['102', '101', '105', '103'] }],
    ['r2', { order: ['101', '102'] }]
  ]);

  const beforeScores = buildStationSnapshot({
    team: '01',
    stationId: '02',
    stationType: stretcherType,
    teamParticipants: ['101', '102', '103', '104', '105'],
    candidates: candidatesFixture,
    races: [virtual, r1, r2],
    arrivalsByRace,
    evaluatorUid: uid
  });
  assert.equal(beforeScores.effectiveSort, STATION_SORT_MODES.MEASURE);
  // Sequential ranks 1, 2, 3 (no '=' prefix); 101 and 102 both have place 1.5 and sit one above the other
  assert.deepEqual(beforeScores.ranked.map(r => [r.participantId, r.rankLabel, r.tied, r.measureSummary.averagePlace]), [
    ['101', '1', false, 1.5],
    ['102', '2', false, 1.5],
    ['103', '3', false, 4]
  ]);
  // Multi-round place explicitly states "מיקום ממוצע בסבבים"
  assert.equal(beforeScores.ranked[0].measureSummary.display, 'מיקום ממוצע בסבבים: 1.5');
  assert.equal(beforeScores.ranked[0].measureSummary.unitLabel, 'מיקום ממוצע בסבבים');
  // Privacy by default (showIdentity = false): fullName is stripped
  assert.ok(beforeScores.ranked.every(r => r.fullName === ''));

  assert.deepEqual(beforeScores.unranked.map(r => [r.participantId, r.unrankedReason]), [
    ['104', 'טרם הוערך בתחנה']
  ]);
  assert.equal(beforeScores.withdrawn.length, 1);
  assert.equal(beforeScores.withdrawn[0].participantId, '105');
  assert.equal(beforeScores.withdrawn[0].measureSummary.averagePlace, 3);

  // Even once 1–7 scores exist, a quantitative station STILL ranks by arrival order by default,
  // using trait scores as tie-breaker when arrival place is identical (102 has 6.5 vs 101's 6.0)!
  const assessmentsByRace = new Map([
    [virtual.id, makeAssessment({
      '101': { scores: { activity: 6, social_intelligence: 6 }, comments: [{ id: 'c1', text: 'דחף באלונקה', createdAt: 1 }] },
      '102': { scores: { activity: 7, social_intelligence: 6 } },
      '103': { scores: { activity: 7, social_intelligence: 7 } }, // higher trait score (7.0), but place 4 -> ranked #3 by place!
      '104': { scores: { activity: 5 } }, // score only, no arrival -> unranked in MEASURE view ("ציון בלבד (טרם נרשמה מדידה)")
      '105': { scores: { activity: 7, social_intelligence: 7 } }
    })]
  ]);
  const withScores = buildStationSnapshot({
    team: '01',
    stationId: '02',
    stationType: stretcherType,
    teamParticipants: ['101', '102', '103', '104', '105'],
    candidates: candidatesFixture,
    races: [virtual, r1, r2],
    assessmentsByRace,
    arrivalsByRace,
    evaluatorUid: uid
  });
  assert.equal(withScores.effectiveSort, STATION_SORT_MODES.MEASURE);
  assert.deepEqual(withScores.ranked.map(r => [r.participantId, r.rankLabel]), [
    ['102', '1'],
    ['101', '2'],
    ['103', '3']
  ]);
  assert.deepEqual(withScores.unranked.map(r => [r.participantId, r.unrankedReason]), [
    ['104', 'ציון בלבד (טרם נרשמה מדידה)']
  ]);

  // Explicit sort by trait scores or a single trait still works when chosen via filter pill
  const byTraitScore = buildStationSnapshot({
    team: '01',
    stationId: '02',
    stationType: stretcherType,
    teamParticipants: ['101', '102', '103', '104', '105'],
    candidates: candidatesFixture,
    races: [virtual, r1, r2],
    assessmentsByRace,
    arrivalsByRace,
    evaluatorUid: uid,
    sortBy: STATION_SORT_MODES.SCORE,
    showIdentity: true
  });
  assert.equal(byTraitScore.effectiveSort, STATION_SORT_MODES.SCORE);
  assert.equal(byTraitScore.ranked[0].participantId, '103');
  assert.equal(byTraitScore.ranked[0].fullName, 'דניאל מזרחי');

  const byActivity = buildStationSnapshot({
    team: '01',
    stationId: '02',
    stationType: stretcherType,
    teamParticipants: ['101', '102', '103', '104', '105'],
    candidates: candidatesFixture,
    races: [virtual, r1, r2],
    assessmentsByRace,
    arrivalsByRace,
    evaluatorUid: uid,
    sortBy: 'trait:activity'
  });
  assert.deepEqual(byActivity.ranked.map(r => r.participantId), ['102', '103', '101', '104']);
});

test('station snapshot: round-less and multi-round reps rank by repetitions by default, overlay pending local taps without mutating source data, and omit "ממוצע" text', () => {
  const virtual = generalStationRace({ eventId: 'ev-1', team: '01', station: '01', participantIds: ['101', '102', '103'] });
  const operational = makeRace('race_ev-1_01_01_1', '01', 1, ['101', '102', '103'], 'running');
  const originalAssessment = makeAssessment({
    '101': { scores: { resilience: 4 }, measurement: 10 },
    '102': { scores: { resilience: 7 }, measurement: 12 }
  });
  const assessmentsByRace = new Map([[virtual.id, originalAssessment]]);

  const snap = buildStationSnapshot({
    team: '01',
    stationId: '01',
    stationType: jerrycansType,
    teamParticipants: ['101', '102', '103'],
    candidates: candidatesFixture.slice(0, 3),
    races: [virtual, operational],
    assessmentsByRace,
    liveRepsRaceId: virtual.id,
    liveRepsByPid: { '101': 15 },
    evaluatorUid: uid
  });

  // Quantitative reps station defaults to MEASURE: 101 has 15 live reps vs 102's 12 reps (even though 102 has higher resilience score 7)
  assert.equal(snap.effectiveSort, STATION_SORT_MODES.MEASURE);
  assert.deepEqual(snap.ranked.map(r => [r.participantId, r.rankLabel, r.measureSummary.totalReps]), [
    ['101', '1', 15],
    ['102', '2', 12]
  ]);
  // Source map was never mutated
  assert.equal(originalAssessment.entries['101'].measurement, 10);

  // Multi-round crawls display has no "ממוצע" wording
  const cr1 = makeRace('cr1', '03', 1, ['101', '102'], 'stopped');
  const cr2 = makeRace('cr2', '03', 2, ['101', '102'], 'stopped');
  const crawlsSnap = buildStationSnapshot({
    team: '01',
    stationId: '03',
    stationType: crawlsType,
    teamParticipants: ['101', '102'],
    races: [cr1, cr2],
    assessmentsByRace: new Map([
      ['cr1', makeAssessment({ '101': { measurement: 10 }, '102': { measurement: 12 } })],
      ['cr2', makeAssessment({ '101': { measurement: 11 }, '102': { measurement: 12 } })]
    ]),
    evaluatorUid: uid
  });
  assert.equal(crawlsSnap.ranked[0].measureSummary.display, 'סה״כ 24');
  assert.equal(crawlsSnap.ranked[0].measureSummary.subDisplay, '2/2 סבבים');
  assert.doesNotMatch(crawlsSnap.ranked[0].measureSummary.subDisplay, /ממוצע/);

  // Girls' parameterless reps station ('combined') automatically ranks by reps even if sortBy='score' is passed
  const r1 = makeRace('c1', '18', 1, ['101', '102'], 'stopped');
  const combinedAssessments = new Map([
    ['c1', makeAssessment({ '101': { measurement: 8 }, '102': { measurement: 11 } })]
  ]);
  const combinedSnap = buildStationSnapshot({
    team: '01',
    stationId: '18',
    stationType: combinedGirlsType,
    teamParticipants: ['101', '102'],
    races: [r1],
    assessmentsByRace: combinedAssessments,
    evaluatorUid: uid,
    sortBy: STATION_SORT_MODES.SCORE
  });
  assert.equal(combinedSnap.effectiveSort, STATION_SORT_MODES.MEASURE);
  assert.deepEqual(combinedSnap.ranked.map(r => r.participantId), ['102', '101']);
});

test('formation snapshot: sequential ranks without "=", general notes only (excluding station notes), identity privacy, coverage transparency, withdrawn separation, and parameterized strategies', () => {
  const catalogTypes = {
    jerrycans: jerrycansType,
    stretcher: stretcherType,
    crawls: crawlsType,
    customGirlStation: {
      id: 'customGirlStation',
      name: 'תחנה ייעודית',
      measure: 'general',
      params: [{ id: 'custom_focus', name: 'מיקוד מבצעי', quickNotes: [] }]
    }
  };
  const stationMap = { '01': 'jerrycans', '02': 'stretcher', '03': 'crawls', '04': 'customGirlStation' };
  const stationTypeForRace = race => {
    const id = stationMap[race.station];
    return id ? { id, ...catalogTypes[id] } : null;
  };

  const s1 = generalStationRace({ eventId: 'ev-1', team: '01', station: '01', participantIds: ['101', '102', '103', '104', '105'] });
  const s2 = generalStationRace({ eventId: 'ev-1', team: '01', station: '02', participantIds: ['101', '102', '103', '104', '105'] });
  const s2r1 = makeRace('s2r1', '02', 1, ['101', '102', '103', '104', '105']);
  const s3r1 = makeRace('s3r1', '03', 1, ['101', '102', '103', '104']);
  const s3r2 = makeRace('s3r2', '03', 2, ['101', '102', '103', '104']);

  const assessmentsByRace = new Map([
    [s1.id, makeAssessment({
      '101': { scores: { resilience: 6 }, measurement: 14, comments: [{ id: 'st-note-1', text: 'הערת תחנה פנימית', createdAt: 10 }] },
      '102': { scores: { resilience: 6 }, measurement: 11 },
      '103': { scores: { resilience: 4 }, measurement: 9 },
      '105': { scores: { resilience: 7 }, measurement: 16 }
    })],
    [s2.id, makeAssessment({
      '101': { scores: { activity: 5, social_intelligence: 7 } },
      '103': { scores: { activity: 6, social_intelligence: 6 } },
      '105': { scores: { activity: 7, social_intelligence: 7 } }
    })],
    [s3r1.id, makeAssessment({
      '101': { scores: { resilience: 6 }, measurement: 10 },
      '104': { measurement: 12 }
    })],
    [s3r2.id, makeAssessment({
      '101': { measurement: 11 },
      '104': { measurement: 13 }
    })]
  ]);
  const arrivalsByRace = new Map([[s2r1.id, { order: ['101', '103', '102'] }]]);
  const generalNotesByPid = new Map([
    ['101', [{ id: 'gn-1', text: 'מנהיגות שקטה לאורך כל הגיבוש', createdAt: 100 }]],
    ['104', [{ id: 'gn-2', text: 'נדרש מעקב בתחנות הבאות', createdAt: 110 }]]
  ]);
  const races = [s1, s2, s2r1, s3r1, s3r2];

  const formation = buildFormationSnapshot({
    team: '01',
    stationMap,
    catalogTypes,
    stationTypeForRace,
    teamParticipants: ['101', '102', '103', '104', '105'],
    candidates: candidatesFixture,
    races,
    assessmentsByRace,
    arrivalsByRace,
    generalNotesByPid,
    evaluatorUid: uid
  });

  // Catalog traits include customGirlStation's custom_focus without hardcoding 5 fixed traits
  assert.ok(formation.traits.some(t => t.id === 'custom_focus' && t.name === 'מיקוד מבצעי'));
  assert.equal(formation.activeScoredStationCount, 3);
  assert.doesNotMatch(formation.basisDescription, /ממוצע/);

  // Equal scores 6.0 on 101 (3/3 stations) and 102 (1/3 stations):
  // Sequential ranks '1', '2', '3' (no '=' sign), with 101 placed directly above 102
  assert.deepEqual(formation.ranked.map(r => ({
    id: r.participantId,
    rank: r.rankLabel,
    tied: r.tied,
    coverage: r.coverageLabel,
    partial: r.partialCoverage,
    name: r.fullName
  })), [
    { id: '101', rank: '1', tied: false, coverage: '3/3 תחנות', partial: false, name: '' },
    { id: '102', rank: '2', tied: false, coverage: '1/3 תחנות', partial: true, name: '' },
    { id: '103', rank: '3', tied: false, coverage: '2/3 תחנות', partial: true, name: '' }
  ]);

  // Formation snapshot includes general notes ONLY and strips station notes from station breakdown
  const row101 = formation.ranked[0];
  assert.equal(row101.generalNoteCount, 1);
  assert.equal(row101.generalNotes[0].text, 'מנהיגות שקטה לאורך כל הגיבוש');
  assert.ok(row101.stations.every(st => st.comments === undefined && st.commentCount === undefined));

  // showIdentity: true exposes fullName for commander/admin callers
  const adminFormation = buildFormationSnapshot({
    team: '01',
    stationMap,
    catalogTypes,
    stationTypeForRace,
    teamParticipants: ['101', '102'],
    candidates: candidatesFixture,
    races,
    assessmentsByRace,
    arrivalsByRace,
    evaluatorUid: uid,
    showIdentity: true
  });
  assert.equal(adminFormation.ranked[0].fullName, 'נועם לוי');

  // 104 has reps & general notes only -> unranked (not ranked #4!)
  assert.deepEqual(formation.unranked.map(r => [r.participantId, r.unrankedReason, r.generalNoteCount]), [
    ['104', 'ללא ציון 1–7 עדיין', 1]
  ]);

  // 105 is ALWAYS separated in withdrawn with full historical score 7 preserved (never mixed ahead of active candidates)
  assert.equal(formation.withdrawn.length, 1);
  assert.equal(formation.withdrawn[0].participantId, '105');
  assert.equal(formation.withdrawn[0].overallScore, 7);
  assert.equal(formation.withdrawn[0].reasonLabel, 'רפואי');
  assert.equal(formation.ranked.some(r => r.participantId === '105'), false);

  // Per-trait filter: 'activity' only evaluated in station 02 -> denominatorStations = 1, 102 goes to unranked ("טרם הוערך במדד זה")
  const byActivity = buildFormationSnapshot({
    team: '01',
    stationMap,
    catalogTypes,
    stationTypeForRace,
    teamParticipants: ['101', '102', '103', '104', '105'],
    candidates: candidatesFixture,
    races,
    assessmentsByRace,
    arrivalsByRace,
    evaluatorUid: uid,
    focusTraitId: 'activity'
  });
  assert.equal(byActivity.denominatorStations, 1);
  assert.deepEqual(byActivity.ranked.map(r => [r.participantId, r.rankingValue]), [
    ['103', 6],
    ['101', 5]
  ]);
  const unranked102 = byActivity.unranked.find(r => r.participantId === '102');
  assert.equal(unranked102.unrankedReason, 'טרם הוערך במדד זה');

  // Parameterized strategy switch: EQUAL_TRAITS + custom weights work out of the box
  const candidate103Summary = formation.ranked.find(r => r.participantId === '103');
  assert.equal(candidate103Summary.overallScore, 5); // equal_stations: (4 + 6) / 2 = 5
  const equalTraitsFormation = buildFormationSnapshot({
    team: '01',
    stationMap,
    catalogTypes,
    stationTypeForRace,
    teamParticipants: ['101', '102', '103', '104', '105'],
    candidates: candidatesFixture,
    races,
    assessmentsByRace,
    arrivalsByRace,
    evaluatorUid: uid,
    overallStrategy: OVERALL_SCORE_STRATEGIES.EQUAL_TRAITS
  });
  const eq103 = equalTraitsFormation.ranked.find(r => r.participantId === '103');
  assert.ok(Math.abs(eq103.overallScore - (16 / 3)) < 1e-9);

  // Non-default catalog trait ('custom_focus') is averaged and rankable without assuming 5 fixed traits
  const s4 = generalStationRace({ eventId: 'ev-1', team: '01', station: '04', participantIds: ['101', '102'] });
  const customAssessments = new Map([...assessmentsByRace, [s4.id, makeAssessment({
    '102': { scores: { custom_focus: 7 } },
    '101': { scores: { custom_focus: 5 } }
  })]]);
  const byCustomTrait = buildFormationSnapshot({
    team: '01',
    stationMap,
    catalogTypes,
    stationTypeForRace,
    teamParticipants: ['101', '102', '103', '104', '105'],
    candidates: candidatesFixture,
    races: [...races, s4],
    assessmentsByRace: customAssessments,
    arrivalsByRace,
    evaluatorUid: uid,
    focusTraitId: 'custom_focus'
  });
  assert.deepEqual(byCustomTrait.ranked.map(r => [r.participantId, r.rankingValue]), [
    ['102', 7],
    ['101', 5]
  ]);

  const weighted = computeOverallFormationScore(
    {
      stations: [
        { key: '01:jerrycans', stationId: '01', typeId: 'jerrycans', scores: { resilience: 4 } },
        { key: '02:stretcher', stationId: '02', typeId: 'stretcher', scores: { activity: 7 } }
      ],
      traitAverages: { resilience: { value: 4, stationCount: 1 }, activity: { value: 7, stationCount: 1 } }
    },
    { strategy: OVERALL_SCORE_STRATEGIES.EQUAL_STATIONS, weights: { stations: { jerrycans: 1, stretcher: 2 } } }
  );
  assert.equal(weighted.score, 6); // (4*1 + 7*2) / 3 = 6
});

test('missing numeric score tracking in formation snapshot: flags verbal-only, measure-only, partial 1-of-2 traits, and untouched active candidates while ignoring verbal-only stations, untouched virtual stations, and withdrawn candidates', () => {
  const tentMarchType = {
    id: 'tentMarch',
    name: 'מסע אוהל',
    measure: 'general',
    rounds: false,
    params: []
  };
  const stationMap = { '01': 'jerrycans', '02': 'stretcher', '03': 'tentMarch', '04': 'jerrycans' };
  const catalogTypes = { jerrycans: jerrycansType, stretcher: stretcherType, tentMarch: tentMarchType };
  const stationTypeForRace = r => catalogTypes[stationMap[r.station]] || jerrycansType;

  // Station 01 (jerrycans, roundless, visited because 101 was scored; participantIds is [] like gatherGeneralStationRaces)
  const st01 = generalStationRace({ eventId: 'ev-1', team: '01', station: '01', participantIds: [] });
  // Station 02 (stretcher, 2 params: activity + social_intelligence, real round started by operator)
  const st02 = makeRace('r-02-1', '02', 1, ['101', '102', '103', '104', '105'], 'stopped');
  // Station 03 (tentMarch, verbal-only params: [], visited with comments -> MUST NEVER flag missing numeric!)
  const st03 = generalStationRace({ eventId: 'ev-1', team: '01', station: '03', participantIds: [] });
  // Station 04 (jerrycans, untouched synthetic virtual placeholder for selectedStation -> MUST NEVER flag!)
  const st04UntouchedVirtual = generalStationRace({
    eventId: 'ev-1',
    team: '01',
    station: '04',
    participantIds: ['101', '102', '103', '104']
  });

  const assessmentsByRace = new Map([
    [st01.id, makeAssessment({
      '101': { scores: { resilience: 6 }, measurement: 15 },
      // 102 has verbal comment + reps ONLY, no 1-7 numeric trait score -> missing!
      '102': { scores: {}, measurement: 12, comments: [{ id: 'c1', text: 'התאמץ מאוד', createdAt: 10 }] },
      // 103 & 104 completely untouched on st01 -> missing!
      // 105 withdrawn -> never counted in active missingNumericSummary
    })],
    [st02.id, makeAssessment({
      // 101 scored on BOTH traits -> complete!
      '101': { scores: { activity: 7, social_intelligence: 6 } },
      // 102 scored on ONLY 1 of 2 traits -> partial missing ('אינטליגנציה חברתית')!
      '102': { scores: { activity: 5 } },
      // 103 has verbal comment ONLY -> missing!
      '103': { scores: {}, comments: [{ id: 'c2', text: 'שקט בסבב', createdAt: 11 }] },
      // 104 scored on BOTH traits -> complete on st02 (still missing st01)!
      '104': { scores: { activity: 4, social_intelligence: 5 } }
    })],
    [st03.id, makeAssessment({
      '101': { scores: {}, comments: [{ id: 'c3', text: 'מסע אוהל תקין', createdAt: 12 }] }
    })]
  ]);

  const snap = buildFormationSnapshot({
    team: '01',
    stationMap,
    catalogTypes,
    stationTypeForRace,
    teamParticipants: ['101', '102', '103', '104', '105'],
    candidates: candidatesFixture,
    races: [st01, st02, st03, st04UntouchedVirtual],
    assessmentsByRace,
    arrivalsByRace: new Map([['r-02-1', { order: ['101', '102', '103', '104'] }]]),
    evaluatorUid: uid
  });

  // Only st01 and st02 are visited numeric stations (st03 is verbal-only; st04 is untouched virtual)
  assert.equal(snap.missingNumericSummary.visitedNumericStationCount, 2);

  const byPid = new Map([...snap.ranked, ...snap.unranked, ...snap.withdrawn].map(r => [r.participantId, r]));

  // 101: 0 missing
  assert.equal(byPid.get('101').missingNumericCount, 0);
  assert.deepEqual(byPid.get('101').missingNumericStations, []);

  // 102: missing st01 (verbal+reps does NOT count as numeric trait score) + partial on st02 (missing social_intelligence)
  assert.equal(byPid.get('102').missingNumericCount, 2);
  assert.deepEqual(
    byPid.get('102').missingNumericStations.map(m => [m.stationId, m.kind, m.missingParamNames]),
    [
      ['01', 'missing', ['חוסן וכושר הסתגלות']],
      ['02', 'partial', ['אינטליגנציה חברתית']]
    ]
  );

  // 103: unranked AND missing both st01 (untouched on roundless) and st02 (verbal-only)
  assert.equal(byPid.get('103').missingNumericCount, 2);
  assert.equal(byPid.get('103').stations.filter(s => s.missingNumeric).length, 2);

  // 104: ranked via st02, missing st01 (injected into row.stations even though untouched on roundless st01!)
  assert.equal(byPid.get('104').missingNumericCount, 1);
  assert.equal(byPid.get('104').missingNumericStations[0].stationId, '01');
  assert.equal(byPid.get('104').stations.some(s => s.stationId === '01' && s.missingNumeric), true);

  // 105: withdrawn -> never included in missingNumericSummary
  assert.equal(snap.missingNumericSummary.candidatesWithMissingCount, 3); // 102, 103, 104
  assert.equal(snap.missingNumericSummary.totalMissingCount, 5); // 102(2) + 103(2) + 104(1)
  assert.deepEqual(
    snap.missingNumericSummary.byStation.map(s => [s.stationId, s.missingCandidates.map(c => `${c.participantId}:${c.kind}`)]),
    [
      ['01', ['102:missing', '103:missing', '104:missing']],
      ['02', ['102:partial', '103:missing']]
    ]
  );
});

const appHtml = readFileSync(new URL('../frontend/app.html', import.meta.url), 'utf8');
function extractFromApp(startMarker, endMarker) {
  const start = appHtml.indexOf(startMarker);
  const end = appHtml.indexOf(endMarker, start);
  assert.ok(start > 0 && end > start, `missing block ${startMarker}`);
  return appHtml.slice(start, end);
}

test('snapshot UI controller: guards loading/error states, discards late responses, enforces evaluator PII privacy, separates station vs general notes, omits "ממוצע", and blocks operators', async () => {
  const elements = {};
  const getElementById = id => {
    if (!elements[id]) {
      elements[id] = {
        id,
        hidden: false,
        innerHTML: '',
        textContent: '',
        value: '',
        checked: false,
        options: [],
        style: {},
        attrs: {},
        classes: new Set(),
        classList: {
          toggle(c, force) { if (force) elements[id].classes.add(c); else elements[id].classes.delete(c); }
        },
        setAttribute(k, v) { elements[id].attrs[k] = String(v); },
        appendChild(opt) { elements[id].options.push(opt); },
        replaceChildren(...opts) { elements[id].options = opts; }
      };
    }
    return elements[id];
  };

  let deferredTeam01Resolve;
  const queryCalls = [];
  const ctx = vm.createContext({
    window: {},
    document: { getElementById },
    navigator: { onLine: true },
    location: { hash: '#snapshot/formation', pathname: '/app.html', search: '' },
    history: {
      replaceState(_s, _t, url) {
        const idx = String(url).indexOf('#');
        ctx.location.hash = idx >= 0 ? String(url).slice(idx) : '';
      },
      pushState(_s, _t, url) {
        const idx = String(url).indexOf('#');
        ctx.location.hash = idx >= 0 ? String(url).slice(idx) : '';
      }
    },
    Option: function (text, value) { this.text = text; this.value = value; },
    STATION_SORT_MODES,
    buildStationSnapshot,
    buildFormationSnapshot,
    formatMetric,
    generalStationRace,
    isGeneralStationRace,
    canViewCandidateIdentity,
    isShadowingEvaluator,
    uniqueParticipantIds: arr => [...new Set((arr || []).map(v => String(v || '').trim()).filter(Boolean))],
    privateNotesRepository: {
      get: async (_team, pid) => pid === '201'
        ? [{ id: 'gn-201', text: 'הערה כללית לכל הגיבוש', createdAt: 50 }]
        : []
    },
    APP_CONFIG: { maxTeamNumber: 5 },
    EVALUATION_SCHEMA_VERSION: 2,
    privacyMigrationComplete: true,
    activeFormationEvent: { id: 'ev-1' },
    currentUser: { uid, role: 'admin', team: null },
    selectedTeam: '01',
    selectedStation: '02',
    currentRaceId: 'general~ev-1~02~02',
    localReps: {},
    pendingRepsByRace: {},
    stationAssessmentsPending: new Set(),
    evaluationPendingVisible: false,
    raceListSnapshotSeen: true,
    racesForContext: [],
    stationAssessments: new Map(),
    arrivalControllers: new Map(),
    candidatesByTeam: new Map([
      ['01', [{ participantId: '101', team: '01', fullName: 'שם חסוי 101', status: 'active' }]],
      ['02', [{ participantId: '201', team: '02', fullName: 'שם חסוי 201', status: 'active' }]]
    ]),
    teamsCache: {
      '01': { participants: ['101'], stationMap: { '02': 'stretcher' } },
      '02': { participants: ['201'], stationMap: { '02': 'jerrycans' } }
    },
    stationTypes: { stretcher: stretcherType, jerrycans: jerrycansType },
    pad2: n => String(n).padStart(2, '0'),
    escHtml: s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    setText: (id, val) => { getElementById(id).textContent = String(val); },
    closeAppMenu: () => {},
    canEvaluate: () => ctx.currentUser.role !== 'operator',
    isAdmin: () => ctx.currentUser.role === 'admin',
    hasPendingArrivals: () => false,
    catalogStationIds: () => ['01', '02'],
    stationDisplayName: (id) => id === '01' ? 'ג׳ריקנים' : 'אלונקה',
    stationTypeFor: (stId, teamData) => ctx.stationTypes[teamData?.stationMap?.[stId]] || stretcherType,
    activeTeamParticipantsFor: team => ctx.teamsCache[team]?.participants || [],
    loadTeamData: async team => ctx.teamsCache[team],
    queryTeamRaces: async team => {
      queryCalls.push(team);
      if (team === '01') {
        return new Promise(resolve => { deferredTeam01Resolve = resolve; });
      }
      if (team === '03') throw new Error('network down');
      return [generalStationRace({ eventId: 'ev-1', team: '02', station: '02', participantIds: ['201'] })];
    },
    gatherEvaluatorAssessmentsForRaces: async races => new Map(races.map(r => [
      String(r.id),
      r.team === '02'
        ? makeAssessment({
            '201': {
              scores: { resilience: 7 },
              measurement: 18,
              comments: [{ id: 'st-201', text: 'הערה פנימית של ג׳ריקנים בלבד', createdAt: 20 }]
            }
          })
        : makeAssessment({ '101': { scores: { activity: 4 } } })
    ])),
    gatherEvaluatorArrivalsForRaces: async () => new Map(),
    evaluatorArrivalStateForRace: (_race, arrival) => arrival || { order: [] },
    personalArrivalFrom: () => null,
    errorText: e => String(e?.message || e)
  });

  vm.runInContext(
    extractFromApp('  // ═════════ Team Snapshot ("תמונת מצב צוותית") ═════════', '  // ═════════ Toast ═════════'),
    ctx
  );

  // 1. Slow team 01 request starts: body is hidden and loading indicator is shown (never showing empty data as final!)
  const render01 = ctx.renderTeamSnapshotView();
  await Promise.resolve();
  assert.equal(getElementById('snapshot-loading-box').hidden, false);
  assert.equal(getElementById('snapshot-body').hidden, true);
  assert.match(getElementById('snapshot-sync-badge').textContent, /טוען/);

  // 2. Context switch to team 02 BEFORE team 01 finishes, plus pending local writes
  ctx.selectedTeam = '02';
  ctx.stationAssessmentsPending.add('general~ev-1~02~02');
  ctx.invalidateTeamSnapshotCache({ resetStationOverride: true });
  await ctx.renderTeamSnapshotView();
  assert.equal(getElementById('snapshot-loading-box').hidden, true);
  assert.equal(getElementById('snapshot-body').hidden, false);
  assert.match(getElementById('snapshot-ranked-list').innerHTML, /#201/);
  // Admin CAN see fullName
  assert.match(getElementById('snapshot-ranked-list').innerHTML, /שם חסוי 201/);
  assert.match(getElementById('snapshot-sync-badge').textContent, /ממתינים לקליטה/);

  // Late response from team 01 arrives now -> MUST be discarded and never overwrite team 02!
  deferredTeam01Resolve([generalStationRace({ eventId: 'ev-1', team: '01', station: '02', participantIds: ['101'] })]);
  await render01;
  assert.match(getElementById('snapshot-ranked-list').innerHTML, /#201/);
  assert.doesNotMatch(getElementById('snapshot-ranked-list').innerHTML, /#101/);

  // 3. Switch to evaluator role on team 02:
  //    - Candidate name MUST NOT appear anywhere ("מועמד #201" only)
  //    - Score box displays only the number without "ממוצע"
  //    - Formation view shows general note (🗒 1 / "הערה כללית לכל הגיבוש") and NEVER shows station note ("הערה פנימית של ג׳ריקנים בלבד" or 💬)
  ctx.currentUser = { uid, role: 'evaluator', team: 2 };
  ctx.window.toggleSnapshotCandidate('201');
  await new Promise(r => setTimeout(r, 0));
  const formationHtml = getElementById('snapshot-ranked-list').innerHTML;
  assert.match(formationHtml, /מועמד #201/);
  assert.doesNotMatch(formationHtml, /שם חסוי 201/);
  assert.doesNotMatch(formationHtml, /ממוצע/);
  assert.match(formationHtml, /🗒 1/);
  assert.match(formationHtml, /הערה כללית לכל הגיבוש/);
  assert.doesNotMatch(formationHtml, /הערה פנימית של ג׳ריקנים בלבד/);
  assert.doesNotMatch(formationHtml, /💬/);
  assert.match(formationHtml, /ציון תחנה: 7/);
  assert.match(formationHtml, /פתח כרטיס מועמד מלא/);

  // 4. Switch to station view on team 02 station 02 (jerrycans):
  //    - Shows station note ("הערה פנימית של ג׳ריקנים בלבד" / 💬 1) and NEVER shows general formation note
  //    - Candidate name still hidden for evaluator
  const stationRace = generalStationRace({ eventId: 'ev-1', team: '02', station: '02', participantIds: ['201'] });
  ctx.racesForContext = [stationRace];
  ctx.stationAssessments = new Map([[stationRace.id, makeAssessment({
    '201': {
      scores: { resilience: 7 },
      measurement: 18,
      comments: [{ id: 'st-201', text: 'הערה פנימית של ג׳ריקנים בלבד', createdAt: 20 }]
    }
  })]]);
  ctx.window.switchTeamSnapshotMode('station');
  await new Promise(r => setTimeout(r, 0));
  ctx.window.toggleSnapshotCandidate('201');
  await new Promise(r => setTimeout(r, 0));
  const stationHtml = getElementById('snapshot-ranked-list').innerHTML;
  assert.match(stationHtml, /מועמד #201/);
  assert.doesNotMatch(stationHtml, /שם חסוי 201/);
  assert.match(stationHtml, /💬 1/);
  assert.match(stationHtml, /הערה פנימית של ג׳ריקנים בלבד/);
  assert.doesNotMatch(stationHtml, /הערה כללית לכל הגיבוש/);
  assert.doesNotMatch(stationHtml, /🗒/);

  // Place station score box renders plain number (e.g. "1.5") without "#" prefix
  ctx.currentUser = { uid, role: 'evaluator', team: 1 };
  ctx.selectedTeam = '01';
  ctx.selectedStation = '02';
  const placeR1 = makeRace('pr1', '02', 1, ['101'], 'stopped');
  const placeR2 = makeRace('pr2', '02', 2, ['101'], 'stopped');
  ctx.racesForContext = [placeR1, placeR2];
  ctx.stationAssessments = new Map();
  ctx.arrivalControllers = new Map([
    ['pr1', { controller: { state: () => ({ arrival: { order: ['101'] } }) } }],
    ['pr2', { controller: { state: () => ({ arrival: { order: ['999', '101'] } }) } }]
  ]);
  await ctx.renderTeamSnapshotView();
  const placeHtml = getElementById('snapshot-ranked-list').innerHTML;
  assert.match(placeHtml, /<span class="snapshot-score-val">1\.5<\/span>/);
  assert.match(placeHtml, /מיקום ממוצע בסבבים/);
  assert.doesNotMatch(placeHtml, /#1\.5/);

  // 5. Network failure on uncached team 03 hides stale body and shows explicit retry error
  ctx.currentUser = { uid, role: 'admin', team: null };
  ctx.location.hash = '#snapshot/formation';
  ctx.selectedTeam = '03';
  ctx.teamsCache['03'] = { participants: ['301'], stationMap: {} };
  ctx.invalidateTeamSnapshotCache();
  await ctx.renderTeamSnapshotView();
  assert.equal(getElementById('snapshot-body').hidden, true);
  assert.equal(getElementById('snapshot-error-box').hidden, false);
  assert.match(getElementById('snapshot-error-text').textContent, /network down/);

  // 6. Missing numeric score banner, filter toggle, and quick-jump to station evaluation in formation view
  ctx.currentUser = { uid, role: 'evaluator', team: 2, shadowing: true };
  ctx.selectedTeam = '02';
  ctx.selectedStation = '01';
  ctx.location.hash = '#snapshot/formation';
  ctx.applyAppRoute = () => {};
  let jumpedStation = '';
  ctx.window.onStationChange = async st => { jumpedStation = st; };
  ctx.pendingEvaluationTarget = null;
  ctx.candidatesByTeam.set('02', [
    { participantId: '201', team: '02', fullName: 'שם חסוי 201', status: 'active' },
    { participantId: '202', team: '02', fullName: 'שם חסוי 202', status: 'active' }
  ]);
  ctx.teamsCache['02'] = { participants: ['201', '202'], stationMap: { '02': 'jerrycans' } };
  ctx.invalidateTeamSnapshotCache();
  await ctx.renderTeamSnapshotView();

  // Privacy note reflects shadowing status ("חפיפה")
  assert.match(getElementById('snapshot-privacy-note').textContent, /חפיפה/);
  // 201 has resilience:7 on st02, 202 has NO numeric score on visited st02 -> missing banner flags #202!
  assert.equal(getElementById('snapshot-missing-box').hidden, false);
  assert.match(getElementById('snapshot-missing-box').innerHTML, /חסר ניקוד מספרי/);
  assert.match(getElementById('snapshot-missing-box').innerHTML, /#202/);
  assert.doesNotMatch(getElementById('snapshot-missing-box').innerHTML, /#201/);

  // Filter toggle ("סנן לחסרי ציון") hides #201 (complete) and shows only #202 (missing)
  ctx.window.toggleSnapshotOnlyMissing();
  await new Promise(r => setTimeout(r, 0));
  assert.doesNotMatch(getElementById('snapshot-ranked-list').innerHTML, /מועמד #201/);
  assert.match(getElementById('snapshot-unranked-list').innerHTML, /מועמד #202/);

  // Quick-jump closes snapshot, sets pendingEvaluationTarget, and switches to station '02'
  await ctx.window.jumpToStationEvaluation('02', '202');
  assert.equal(ctx.location.hash, '');
  assert.equal(jumpedStation, '02');
  assert.deepEqual({ ...ctx.pendingEvaluationTarget }, { team: '02', stationId: '02', participantId: '202' });

  // 7. Operator role cannot open snapshot
  ctx.currentUser = { uid: 'op-1', role: 'operator', team: '01' };
  ctx.location.hash = '#station';
  ctx.window.openTeamSnapshot('station');
  assert.equal(ctx.location.hash, '#station');
});
