import test from 'node:test';
import assert from 'node:assert/strict';
import { formatClock, participantStationResults } from '../frontend/js/participant-results-model.js';

test('place station: average, best, marked rounds, per-round place and time; unmarked and loading rounds', () => {
  const result = participantStationResults({
    measure: 'place', currentRaceId: 'r4',
    rounds: [
      { round: 2, raceId: 'r2', place: 13, elapsedMs: 171000 },
      { round: 1, raceId: 'r1', place: 12, elapsedMs: 113000 },
      { round: 3, raceId: 'r3', place: null },
      { round: 4, raceId: 'r4', place: 7, elapsedMs: 144000 }
    ]
  });
  assert.deepEqual(result.stats, [
    { label: 'מקום ממוצע', value: '10.7' }, { label: 'המקום הטוב', value: '7' }, { label: 'סבבים שסומן', value: '3/4' }
  ]);
  assert.deepEqual(result.rounds.map(round => [round.label, round.main, round.sub, round.current]), [
    ['סבב 1', '#12', '01:53', false], ['סבב 2', '#13', '02:51', false], ['סבב 3', '—', 'לא סומן', false], ['סבב 4', '#7', '02:24', true]
  ]);
  assert.equal(result.loading, false);
  const loading = participantStationResults({ measure: 'place', rounds: [{ round: 1, raceId: 'a', place: undefined }] });
  assert.equal(loading.loading, true);
  assert.equal(loading.rounds[0].sub, 'טוען');
  assert.equal(participantStationResults({ measure: 'place', rounds: [{ round: 1, place: null }] }).empty, 'עוד לא סימנת לו מקום בתחנה הזאת.');
});

test('reps station: total, average per round, average time per repetition; a single (roundless) round has no round cards', () => {
  const result = participantStationResults({
    measure: 'reps', countLabel: 'מספר הקפות',
    rounds: [
      { round: 1, raceId: 'r1', reps: 4, repDurations: [60000, 80000] },
      { round: 2, raceId: 'r2', reps: 6, repDurations: [70000] },
      { round: 3, raceId: 'r3', reps: null, repDurations: [] }
    ]
  });
  assert.deepEqual(result.stats, [
    { label: 'סה״כ הקפות', value: '10' }, { label: 'ממוצע לסבב', value: '5' }, { label: 'זמן ממוצע לחזרה', value: '01:10' }
  ]);
  assert.deepEqual(result.rounds.map(round => [round.main, round.sub]), [['4', '01:10 לחזרה'], ['6', '01:10 לחזרה'], ['—', 'לא נספר']]);
  const single = participantStationResults({ measure: 'reps', rounds: [{ round: 0, reps: 3, repDurations: [] }] });
  assert.deepEqual(single.stats, [{ label: 'סה״כ חזרות', value: '3' }]);
  assert.deepEqual(single.rounds, []);
  assert.equal(participantStationResults({ measure: 'reps', rounds: [{ round: 1, reps: null }] }).empty, 'עוד לא נספרו לו חזרות בתחנה הזאת.');
  const ladder = participantStationResults({ measure: 'reps', countLabel: 'שלב שהגיע אליו', rounds: [{ round: 1, reps: 3 }, { round: 2, reps: 5 }] });
  assert.deepEqual(ladder.stats, [{ label: 'הגבוה: שלב שהגיע אליו', value: '5' }]);
});

test('stations without a measurement show nothing; clock format', () => {
  assert.deepEqual(participantStationResults({ measure: 'none', rounds: [{ round: 1 }] }).kind, 'none');
  assert.equal(formatClock(59400), '00:59');
  assert.equal(formatClock(3725000), '1:02:05');
  assert.equal(formatClock(null), '');
});
