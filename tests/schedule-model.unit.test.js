import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEDULE_MAX_TEAMS, SCHEDULE_ROW_KINDS, buildTeamScheduleProjection, normalizeSchedule,
  nextScheduleEntry, recommendedStationFromProjection, scheduleEntryAt, scheduleIssues, scheduleOpeningEntry
} from '../frontend/js/schedule-model.js';
import { stationIntensityFor } from '../frontend/js/station-intensity.js';
import {
  STATION_PICKER_MORE, evaluationTargetFromSearch, resolveInitialStation, stationFromPickerValue, stationOutsideSchedule,
  stationPickerOptions, stationPickerValue
} from '../frontend/js/app-navigation-model.js';

function masterSchedule() {
  return normalizeSchedule({
    teamIds: ['01', '02'], commanderNames: { '01': 'שחר', '02': 'ברוס' },
    rows: [
      { id: 'prep', date: '2026-08-24', startMinute: 180, kind: 'global', label: 'חימום' },
      { id: 'first', date: '2026-08-24', startMinute: 190, kind: 'rotation', assignments: {
        '01': { stationId: '04', routeNumber: '1' }, '02': { stationId: '02', routeNumber: '3' }
      } },
      { id: 'second', date: '2026-08-24', startMinute: 240, kind: 'rotation', assignments: {
        '01': { stationId: '02', routeNumber: '2' }, '02': { stationId: '04', routeNumber: '1' }
      } }
    ]
  });
}

test('opening uses the current slot; outside the explicit first/last minute returns the beginning', () => {
  const rows = masterSchedule().rows;
  for (const [time, expected] of [
    ['2026-08-23T12:00:00+03:00', 'prep'],
    ['2026-08-24T02:59:00+03:00', 'prep'],
    ['2026-08-24T03:00:00+03:00', 'prep'],
    ['2026-08-24T03:10:00+03:00', 'first'],
    ['2026-08-24T03:59:59+03:00', 'first'],
    ['2026-08-24T04:00:59+03:00', 'second'],
    ['2026-08-24T04:01:00+03:00', 'prep'],
    ['2026-08-25T03:20:00+03:00', 'prep']
  ]) assert.equal(scheduleOpeningEntry(rows, new Date(time))?.id, expected, time);
  assert.equal(scheduleOpeningEntry([], new Date()), null);
  assert.equal(scheduleOpeningEntry(null, new Date()), null);
});

test('opening works across nights and missing days without mutating the input or changing recommendations', () => {
  const rows = [
    { id:'finish', date:'2026-11-06', startMinute:600 },
    { id:'sleep', date:'2026-11-04', startMinute:1080 },
    { id:'start', date:'2026-11-04', startMinute:540 }
  ];
  const original = JSON.stringify(rows);
  assert.equal(scheduleOpeningEntry(rows, new Date('2026-11-05T01:00:00+02:00')).id, 'sleep');
  assert.equal(scheduleOpeningEntry(rows, new Date('2026-11-06T10:01:00+02:00')).id, 'start');
  assert.equal(JSON.stringify(rows), original);
  assert.equal(scheduleEntryAt(rows, new Date('2026-11-05T01:00:00+02:00')), null);
});

test('opening obeys the schedule time zone, including Israel winter time and the DST transition', () => {
  const rows = [
    { id:'early', date:'2026-10-25', startMinute:30 },
    { id:'one', date:'2026-10-25', startMinute:60 },
    { id:'end', date:'2026-10-25', startMinute:180 }
  ];
  assert.equal(scheduleOpeningEntry(rows, new Date('2026-10-24T22:30:00Z')).id, 'one');
  assert.equal(scheduleOpeningEntry(rows, new Date('2026-10-24T23:30:00Z')).id, 'one');
  assert.equal(scheduleOpeningEntry(rows, new Date('2026-10-24T23:30:00Z'), 'UTC').id, 'early');
});

test('one master schedule creates a least-privilege projection per team', () => {
  const projection = buildTeamScheduleProjection(masterSchedule(), '01');
  assert.equal(projection.commanderName, 'שחר');
  assert.deepEqual(projection.entries[1], {
    id: 'first', date: '2026-08-24', startMinute: 190, kind: SCHEDULE_ROW_KINDS.ROTATION,
    label: '', stationId: '04', routeNumber: '1'
  });
  assert.equal(JSON.stringify(projection).includes('ברוס'), false);
  assert.equal(JSON.stringify(projection).includes('"02":"'), false);
});

test('schedule validation rejects duplicate times and malformed global rows', () => {
  const schedule = masterSchedule();
  schedule.rows.push({
    id: 'duplicate', date: '2026-08-24', startMinute: 240,
    kind: 'global', label: '', assignments: {}
  });
  const issues = scheduleIssues(schedule, { stationIdsByTeam: { '01': ['01', '02', '04'], '02': ['02', '04'] } });
  assert.ok(issues.some(issue => issue.includes('אותה שעה')));
  assert.ok(issues.some(issue => issue.includes('פעילות המשותפת')));
});

test('schedule validation reports an oversized schedule instead of silently truncating it', () => {
  const schedule = masterSchedule();
  schedule.rows = Array.from({ length: 101 }, (_, index) => ({
    id: `row-${index}`, date: '2026-08-24', startMinute: index,
    kind: 'global', label: `פעילות ${index}`, assignments: {}
  }));
  assert.equal(normalizeSchedule(schedule).rows.length, 101);
  assert.ok(scheduleIssues(schedule).some(issue => issue.includes('100 שורות')));
});

test('schedule validation rejects invalid or duplicate team identities', () => {
  const invalid = masterSchedule();
  // מעבר לתקרה, נגזר מהקבוע — מספר קשיח כאן נשבר בכל שינוי קיבולת
  const aboveCap = String(SCHEDULE_MAX_TEAMS + 1).padStart(2, '0');
  invalid.teamIds = ['01', '1', aboveCap];
  const issues = scheduleIssues(invalid);
  assert.ok(issues.some(issue => issue.includes('יותר מפעם אחת')));
  assert.ok(issues.some(issue => issue.includes('מספר צוות שאינו תקין')));
});

test('current and recommended entries respect the Israel-local schedule', () => {
  const projection = buildTeamScheduleProjection(masterSchedule(), '01');
  const duringFirst = new Date('2026-08-24T00:20:00.000Z'); // 03:20 in Israel summer time
  assert.equal(scheduleEntryAt(projection.entries, duringFirst)?.id, 'first');
  assert.deepEqual(recommendedStationFromProjection(projection, duringFirst), {
    stationId: '04', entry: projection.entries[1], source: 'current'
  });
  const duringBreak = new Date('2026-08-23T23:05:00.000Z'); // 02:05, before the first row
  assert.equal(recommendedStationFromProjection(projection, duringBreak)?.stationId, '04');
  assert.equal(recommendedStationFromProjection(projection, duringBreak)?.source, 'next');
});

test('the next row and the minutes until it starts', () => {
  const projection = buildTeamScheduleProjection(masterSchedule(), '01');
  const duringFirst = new Date('2026-08-24T00:20:00.000Z'); // 03:20 — "first" runs, "second" at 04:00
  assert.deepEqual(nextScheduleEntry(projection.entries, duringFirst),
    { entry: projection.entries[2], minutesUntil: 40 });
  const dayBefore = new Date('2026-08-23T10:00:00.000Z'); // another date: no minute count
  assert.equal(nextScheduleEntry(projection.entries, dayBefore).minutesUntil, null);
  const afterAll = new Date('2026-08-25T10:00:00.000Z');
  assert.equal(nextScheduleEntry(projection.entries, afterAll), null);
});

test('a station outside the team schedule is flagged; no schedule flags nothing', () => {
  const projection = buildTeamScheduleProjection(masterSchedule(), '01');
  assert.equal(stationOutsideSchedule(projection, '04'), false);
  assert.equal(stationOutsideSchedule(projection, '07'), true);
  assert.equal(stationOutsideSchedule(null, '07'), false);
  assert.equal(stationOutsideSchedule({ entries: [] }, '07'), false);
  assert.equal(stationOutsideSchedule(projection, ''), false);
});

// ── רשימת התחנות במסך המעריך/המפק״צ ──
const catalog20 = Array.from({ length: 20 }, (_, i) => String(i + 1).padStart(2, '0'));
const names = { '04': 'ספרינטים', '05': 'עצבים מברזל', '06': 'מגנן', '07': 'תרגיל כושר דינמי', '12': 'שדה מוקשים', '18': 'משולבת', '19': 'מסע אוהל' };
const nameFor = id => names[id] || `תחנה ${Number(id)}`;
const rotation = (id, date, startMinute, stationId) => ({ id, date, startMinute, kind: 'rotation', label: '', stationId, routeNumber: '1' });
const picker = (entries, extra = {}) => stationPickerOptions({ stationIds: catalog20, nameFor, projection: { entries }, ...extra });

test('station picker lists only the team schedule, in schedule order, with times', () => {
  const { options, hiddenCount } = picker([
    rotation('r3', '2026-12-08', 600, '05'),
    rotation('r1', '2026-12-08', 480, '18'),
    { id: 'g', date: '2026-12-08', startMinute: 540, kind: 'global', label: 'ארוחת בוקר', stationId: '', routeNumber: '' },
    rotation('r4', '2026-12-08', 840, '19')
  ]);
  assert.deepEqual(options.map(o => o.label), ['18 — משולבת · 08:00', '05 — עצבים מברזל · 10:00', '19 — מסע אוהל · 14:00']);
  assert.equal(hiddenCount, 17);
});

test('a station scheduled twice is listed at each slot, in schedule order, with the weekday on multi-day schedules', () => {
  const sameDay = picker([rotation('a', '2026-12-08', 480, '04'), rotation('b', '2026-12-08', 810, '04'), rotation('c', '2026-12-08', 600, '06')]);
  assert.deepEqual(sameDay.options.map(o => o.label), ['04 — ספרינטים · 08:00', '06 — מגנן · 10:00', '04 — ספרינטים · 13:30']);
  assert.deepEqual(sameDay.options.map(o => o.value), ['04', '06', '04~2']);
  assert.deepEqual(sameDay.options.map(o => o.id), ['04', '06', '04']);
  const twoDays = picker([rotation('a', '2026-12-09', 615, '04'), rotation('b', '2026-12-07', 480, '04'), rotation('c', '2026-12-08', 480, '06')]);
  assert.deepEqual(twoDays.options.map(o => o.label), ['04 — ספרינטים · יום שני 08:00', '06 — מגנן · יום שלישי 08:00', '04 — ספרינטים · יום רביעי 10:15']);
  assert.equal(twoDays.hiddenCount, 18);
});

test('picker values map back to the station, and the selected occurrence follows the clock or the user', () => {
  assert.equal(stationFromPickerValue('04~2'), '04');
  assert.equal(stationFromPickerValue('04'), '04');
  assert.equal(stationFromPickerValue(STATION_PICKER_MORE), STATION_PICKER_MORE);
  const { options } = picker([rotation('a', '2026-12-14', 920, '03'), rotation('b', '2026-12-15', 550, '03'), rotation('c', '2026-12-15', 600, '04')]);
  const at = iso => new Date(iso);
  assert.equal(stationPickerValue(options, '03', { now: at('2026-12-14T10:00:00+02:00') }), '03');      // לפני הראשון
  assert.equal(stationPickerValue(options, '03', { now: at('2026-12-14T20:00:00+02:00') }), '03');      // אחרי הראשון
  assert.equal(stationPickerValue(options, '03', { now: at('2026-12-15T09:15:00+02:00') }), '03~2');    // השני התחיל
  assert.equal(stationPickerValue(options, '03', { preferred: '03~2', now: at('2026-12-14T10:00:00+02:00') }), '03~2');
  assert.equal(stationPickerValue(options, '03', { preferred: '04', now: at('2026-12-14T10:00:00+02:00') }), '03');
  assert.equal(stationPickerValue(options, '12'), '12');
});

test('stations outside the schedule stay listed when they hold rounds or are the selected station', () => {
  const { options, hiddenCount } = picker([rotation('a', '2026-12-08', 480, '04')],
    { stationsWithData: ['12', '04', '99'], selected: '07' });
  assert.deepEqual(options.map(o => o.label), ['04 — ספרינטים · 08:00', '07 — תרגיל כושר דינמי · לא בלו״ז', '12 — שדה מוקשים · לא בלו״ז']);
  assert.equal(hiddenCount, 17);
});

test('"more stations" reveals the rest of the catalog marked as unscheduled', () => {
  const { options, hiddenCount } = picker([rotation('a', '2026-12-08', 480, '18')], { showAll: true });
  assert.equal(options.length, 20);
  assert.equal(options[0].label, '18 — משולבת · 08:00');
  assert.equal(options[1].label, '01 — תחנה 1 · לא בלו״ז');
  assert.equal(hiddenCount, 0);
  assert.equal(STATION_PICKER_MORE, '__more__');
});

test('without a published schedule the picker is the whole catalog, unmarked', () => {
  for (const projection of [null, { entries: [] }, { entries: [{ id: 'g', kind: 'global', stationId: '', date: '2026-12-08', startMinute: 480 }] }]) {
    const result = stationPickerOptions({ stationIds: catalog20, nameFor, projection });
    assert.equal(result.options.length, 20);
    assert.equal(result.options[3].label, '04 — ספרינטים');
    assert.equal(result.hiddenCount, 0);
    assert.equal(result.scheduled, false);
  }
});

test('station intensity remains descriptive metadata without a load policy', () => {
  const intensity = stationIntensityFor('01', '04', {
    teamStationMaps: {
      '01': { '04': 'sprints', '02': 'crawls' },
      '02': { '02': 'discussion', '04': 'magen' }
    },
    stationTypes: {
      sprints: { intensity: 3 }, crawls: { intensity: 3 },
      discussion: { intensity: 0 }, magen: { intensity: 3 }
    }
  });
  assert.equal(intensity, 3);
});

test('explicit navigation wins, then a running station, schedule, saved choice and fallback', () => {
  const projection = buildTeamScheduleProjection(masterSchedule(), '01');
  const now = new Date('2026-08-24T00:20:00.000Z');
  const base = { scheduleProjection: projection, availableStations: ['01', '02', '04'], now };
  assert.deepEqual(resolveInitialStation({ ...base, explicitStation: '02', runningStation: '04' }),
    { stationId: '02', source: 'explicit' });
  assert.deepEqual(resolveInitialStation({ ...base, runningStation: '02' }),
    { stationId: '02', source: 'running' });
  assert.deepEqual(resolveInitialStation(base), { stationId: '04', source: 'schedule_current' });
  assert.deepEqual(resolveInitialStation({ availableStations: ['01'], savedStation: '01' }),
    { stationId: '01', source: 'saved' });
  assert.deepEqual(evaluationTargetFromSearch('?team=02&station=04'), { team: '02', station: '04' });
});
