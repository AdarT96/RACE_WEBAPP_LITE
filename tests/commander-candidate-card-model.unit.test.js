import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMultiCommanderCandidateCard,
  resolveTeamCommandersAndEvaluators
} from '../frontend/js/commander-candidate-card-model.js';
import { generalStationRace, normalizeAssessment } from '../frontend/js/evaluation-model.js';

const catalogTypes = {
  jerrycans: {
    id: 'jerrycans',
    name: 'סחיבת ג׳ריקנים',
    measure: 'reps',
    rounds: false,
    measureLabel: 'מספר חזרות',
    params: [{ id: 'resilience', name: 'חוסן וכושר הסתגלות' }]
  },
  stretcher: {
    id: 'stretcher',
    name: 'אלונקה סוציומטרית',
    measure: 'place',
    params: [
      { id: 'activity', name: 'אקטיביות' },
      { id: 'social_intelligence', name: 'אינטליגנציה חברתית' }
    ]
  },
  tent: {
    id: 'tent',
    name: 'אוהל',
    measure: 'general',
    params: [
      { id: 'activity', name: 'אקטיביות' },
      { id: 'social_intelligence', name: 'אינטליגנציה חברתית' }
    ]
  }
};
const stationOrder = ['jerrycans', 'stretcher', 'tent'];
const stationMap = { '01': 'jerrycans', '02': 'stretcher', '08': 'tent' };

const staffFixture = [
  { uid: 'op-1', displayName: 'רס״ן עידו', role: 'operator', team: '01', active: true },
  { uid: 'ev-1', displayName: 'דנה לוי', role: 'evaluator', team: '01', active: true },
  { uid: 'ev-2', displayName: 'יוסי כהן', role: 'evaluator', team: '01', active: true },
  // 3rd shadowing evaluator ("חפיפה") — alphabetically first ("אבי") to prove ordering & calculation exclusion!
  { uid: 'ev-shadow', displayName: 'אבי חופף', role: 'evaluator', team: '01', active: true, shadowing: true }
];

const candidatesFixture = [
  { participantId: '101', team: '01', fullName: 'נועם', status: 'active' },
  { participantId: '102', team: '01', fullName: 'אורי', status: 'active' },
  { participantId: '105', team: '01', fullName: 'גיא', status: 'withdrawn', reasonCode: 'medical', reasonLabel: 'רפואי' }
];

function buildCardWithShadowScore(shadowScoreValue) {
  const s1 = generalStationRace({ eventId: 'ev-1', team: '01', station: '01' });
  const s2r1 = { id: 's2r1', eventId: 'ev-1', team: '01', station: '02', round: 1, status: 'stopped', participantIds: ['101', '102', '105'] };
  const s2r2 = { id: 's2r2', eventId: 'ev-1', team: '01', station: '02', round: 2, status: 'stopped', participantIds: ['101', '102'] };
  // Untouched future virtual station 08 -> must NOT appear in visited stations!
  const untouchedS8 = generalStationRace({ eventId: 'ev-1', team: '01', station: '08', participantIds: ['101', '102'] });

  const assessmentsByRaceAndUid = new Map([
    [s1.id, new Map([
      ['ev-1', normalizeAssessment({ entries: {
        '101': { scores: { resilience: 6 }, measurement: 14, comments: [{ id: 'c1', text: 'קצב יציב', createdAt: 1 }] },
        '102': { scores: { resilience: 7 }, measurement: 18 },
        '105': { scores: { resilience: 7 }, measurement: 20 }
      }}, 'ev-1')],
      ['ev-2', normalizeAssessment({ entries: {
        '101': { scores: { resilience: 4 }, measurement: 16 },
        '102': { scores: { resilience: 7 }, measurement: 18 }
      }}, 'ev-2')],
      ['ev-shadow', normalizeAssessment({ entries: {
        '101': { scores: { resilience: shadowScoreValue }, measurement: 99, comments: [{ id: 'cs1', text: 'הערת חפיפה בג׳ריקנים', createdAt: 2 }] },
        '102': { scores: { resilience: 1 }, measurement: 1 }
      }}, 'ev-shadow')]
    ])],
    ['s2r1', new Map([
      ['ev-1', normalizeAssessment({ entries: {
        '101': { scores: { activity: 6, social_intelligence: 6 } },
        '102': { scores: { activity: 5, social_intelligence: 5 } }
      }}, 'ev-1')],
      ['ev-2', normalizeAssessment({ entries: {
        '101': { scores: { activity: 7, social_intelligence: 5 } },
        '102': { scores: { activity: 5, social_intelligence: 5 } }
      }}, 'ev-2')],
      ['ev-shadow', normalizeAssessment({ entries: {
        '101': { scores: { activity: shadowScoreValue, social_intelligence: shadowScoreValue } }
      }}, 'ev-shadow')]
    ])]
  ]);

  const arrivalsByRaceAndUid = new Map([
    ['s2r1', new Map([
      ['ev-1', { order: ['101', '102'] }],
      ['ev-2', { order: ['101', '102'] }],
      ['ev-shadow', { order: ['102', '101'] }]
    ])],
    ['s2r2', new Map([
      ['ev-1', { order: ['102', '101'] }],
      ['ev-2', { order: ['102', '101'] }],
      ['ev-shadow', { order: ['102', '101'] }]
    ])]
  ]);

  const summaries = [
    { team: '01', evaluatorUid: 'op-1', evaluatorName: 'רס״ן עידו', role: 'operator', entries: { '101': { fit: 6, integrity: 7, note: 'מועמד ערכי וחזק' } } },
    { team: '01', evaluatorUid: 'ev-1', evaluatorName: 'דנה לוי', role: 'evaluator', entries: { '101': { fit: 6, integrity: 5, note: 'יציב לאורך כל הדרך' } } },
    { team: '01', evaluatorUid: 'ev-2', evaluatorName: 'יוסי כהן', role: 'evaluator', entries: { '101': { fit: 6, integrity: 6, note: '' } } },
    { team: '01', evaluatorUid: 'ev-shadow', evaluatorName: 'אבי חופף', role: 'evaluator', entries: { '101': { fit: shadowScoreValue, integrity: shadowScoreValue, note: 'חוות דעת חפיפה' } } }
  ];

  const generalNoteDocs = [
    { authorUid: 'op-1', notes: [{ id: 'gn1', text: 'התנהלות בוגרת במאהל', createdAt: 200 }] },
    { authorUid: 'ev-shadow', notes: [{ id: 'gn2', text: 'תצפית חפיפה כללית', createdAt: 300 }] }
  ];

  // Schedule puts station 02 BEFORE station 01
  const scheduleRows = [
    { date: '2026-12-10', startMinute: 480, assignments: { '01': { stationId: '02' } } },
    { date: '2026-12-10', startMinute: 600, assignments: { '01': { stationId: '01' } } }
  ];

  return buildMultiCommanderCandidateCard({
    team: '01',
    participantId: '101',
    candidate: candidatesFixture[0],
    recommendation: { status: 'open', reasonCode: 'medical', recommendedByName: 'רס״ן עידו', details: 'בדיקת ברך' },
    teamParticipants: ['101', '102', '105'],
    candidates: candidatesFixture,
    staff: staffFixture,
    races: [s1, s2r1, s2r2, untouchedS8],
    assessmentsByRaceAndUid,
    arrivalsByRaceAndUid,
    summaries,
    generalNoteDocs,
    stationMap,
    catalogTypes,
    stationOrder,
    scheduleRows,
    formationTypeId: 'oketz_boys'
  });
}

test('commander candidate card: combines all regular evaluators + operator, displays 3rd shadowing evaluator labeled "(חפיפה)", and completely excludes shadowing from every calculation', () => {
  const roster = resolveTeamCommandersAndEvaluators({ team: '01', staff: staffFixture });
  assert.deepEqual(roster.regularEvaluators.map(e => [e.uid, e.roleLabel]), [
    ['ev-1', 'מעריך'],
    ['ev-2', 'מעריך']
  ]);
  assert.deepEqual(roster.shadowingEvaluators.map(e => [e.uid, e.roleLabel]), [
    ['ev-shadow', 'מעריך (חפיפה)']
  ]);

  const cardLowShadow = buildCardWithShadowScore(1);
  const cardHighShadow = buildCardWithShadowScore(7);

  // 1. Complete invariance of ALL calculated numbers to the 3rd shadowing evaluator's inputs!
  assert.equal(cardLowShadow.overallScore, cardHighShadow.overallScore);
  assert.equal(cardLowShadow.teamRank, cardHighShadow.teamRank);
  assert.deepEqual(cardLowShadow.traitAverages, cardHighShadow.traitAverages);
  assert.deepEqual(cardLowShadow.summaryEvaluation.averages, cardHighShadow.summaryEvaluation.averages);
  assert.deepEqual(
    cardLowShadow.stations.map(s => [s.stationId, s.combinedScore, s.combinedMeasureText]),
    cardHighShadow.stations.map(s => [s.stationId, s.combinedScore, s.combinedMeasureText])
  );

  // 2. Verify exact calculated values (regular evaluators ONLY):
  // Station 01 (jerrycans): ev-1 = 6, ev-2 = 4 => combined station 01 = 5.0; reps = (14 + 16)/2 = 15 (shadow's 99 ignored!)
  // Station 02 (stretcher): ev-1 = (6+6)/2 = 6, ev-2 = (7+5)/2 = 6 => combined station 02 = 6.0; place = 1.5 (shadow's place 2.0 ignored!)
  // Overall for 101: (5.0 + 6.0) / 2 = 5.5
  // Overall for 102: station 01 = 7.0, station 02 = 5.0 => (7 + 5) / 2 = 6.0 -> 102 is #1, 101 is #2 (withdrawn 105 excluded from active rank!)
  assert.equal(cardLowShadow.overallScore, 5.5);
  assert.equal(cardLowShadow.teamRank, 2);
  assert.equal(cardLowShadow.totalActiveCount, 2);
  assert.equal(cardLowShadow.scoredStationCount, 2);
  assert.equal(cardLowShadow.visitedStationCount, 2); // untouchedS8 was NOT counted!

  // Schedule ordering respected: station 02 appears before station 01
  assert.deepEqual(cardLowShadow.stations.map(s => s.stationId), ['02', '01']);
  assert.equal(cardLowShadow.stations[0].combinedMeasureText, 'מיקום ממוצע בסבבים: 1.5');
  assert.equal(cardLowShadow.stations[1].combinedMeasureText, '15 מספר חזרות');

  // Summary averages combine op-1 (fit 6, integrity 7), ev-1 (fit 6, integrity 5), ev-2 (fit 6, integrity 6) => fit = 6, integrity = 6
  const fitAvg = cardLowShadow.summaryEvaluation.averages.find(a => a.key === 'fit');
  const integrityAvg = cardLowShadow.summaryEvaluation.averages.find(a => a.key === 'integrity');
  assert.equal(fitAvg.score, 6);
  assert.equal(fitAvg.authorCount, 3);
  assert.equal(integrityAvg.score, 6);
  assert.equal(integrityAvg.authorCount, 3);

  // 3. Verify 3rd shadowing evaluator's data IS saved and displayed everywhere with "(חפיפה)"
  const shadowOverall = cardHighShadow.evaluatorOveralls.find(e => e.uid === 'ev-shadow');
  assert.equal(shadowOverall.shadowing, true);
  assert.equal(shadowOverall.roleLabel, 'מעריך (חפיפה)');
  assert.equal(shadowOverall.overallScore, 7);

  const shadowSummary = cardHighShadow.summaryEvaluation.rows.find(r => r.uid === 'ev-shadow');
  assert.equal(shadowSummary.shadowing, true);
  assert.equal(shadowSummary.roleLabel, 'מעריך (חפיפה)');
  assert.equal(shadowSummary.scores.fit, 7);
  assert.equal(shadowSummary.note, 'חוות דעת חפיפה');

  const shadowStation1 = cardHighShadow.stations[1].evaluatorRows.find(r => r.evaluatorUid === 'ev-shadow');
  assert.equal(shadowStation1.shadowing, true);
  assert.equal(shadowStation1.roleLabel, 'מעריך (חפיפה)');
  assert.equal(shadowStation1.stationScore, 7);
  assert.equal(shadowStation1.measureText, '99 מספר חזרות');
  assert.equal(shadowStation1.comments[0].text, 'הערת חפיפה בג׳ריקנים');

  // General notes include both operator and shadowing evaluator with proper role badges
  assert.deepEqual(cardHighShadow.generalNotes.map(n => [n.authorUid, n.roleLabel, n.text]), [
    ['ev-shadow', 'מעריך (חפיפה)', 'תצפית חפיפה כללית'],
    ['op-1', 'מפק״צ', 'התנהלות בוגרת במאהל']
  ]);
  assert.equal(cardHighShadow.openRecommendation.reasonLabel, 'רפואי');

  // Profile fields are exposed for the 1-click "פרטים אישיים וקליטה" tab
  const cardWithProfile = buildMultiCommanderCandidateCard({
    team: '01',
    participantId: '101',
    candidate: {
      participantId: '101',
      team: '01',
      firstName: 'נועם לוי',
      fullName: 'נועם לוי',
      nationalId: '031687494',
      emergencyContactPhone: '0501234567',
      doctorClearance: 1,
      medicClearance: 2,
      status: 'active'
    }
  });
  assert.deepEqual(cardWithProfile.profile, {
    fullName: 'נועם לוי',
    nationalId: '031687494',
    emergencyContactPhone: '0501234567',
    doctorClearance: 1,
    doctorClearanceLabel: 'כשיר',
    medicClearance: 2,
    medicClearanceLabel: 'לא כשיר'
  });
});
