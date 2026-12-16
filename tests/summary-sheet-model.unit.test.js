import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSummarySheet, formatEvaluatorDisplayName, normalizeSummaryEntry, summaryEntryHasData, summaryFields, toggleSummaryScore
} from '../frontend/js/summary-sheet-model.js';

const types = {
  jerrycans: { name: 'סחיבת ג׳ריקנים', params: [{ id: 'resilience', name: 'חוסן וכושר הסתגלות' }] },
  checkers: { name: 'דמקה', params: [{ id: 'assertiveness', name: 'אסרטיביות' }, { id: 'analysis', name: 'ניתוח מידע ושיקול דעת' }] },
  crawls: { name: 'זחילות', params: [{ id: 'resilience', name: 'חוסן וכושר הסתגלות' }] },
  tentMarch: { name: 'מסע אוהל', measure: 'general', params: [] }
};
const order = ['jerrycans', 'checkers', 'crawls', 'tentMarch'];
const stationMap = { '01': 'jerrycans', '02': 'checkers', '03': 'crawls', '04': 'tentMarch', '05': 'crawls' };
const schedule = [
  { date: '2026-12-08', startMinute: 600, assignments: { '01': { stationId: '02' }, '02': { stationId: '01' } } },
  { date: '2026-12-08', startMinute: 480, assignments: { '01': { stationId: '01' }, '02': { stationId: '02' } } },
  { date: '2026-12-08', startMinute: 700, assignments: { '01': { stationId: '03' }, '02': { stationId: '04' } } },
  { date: '2026-12-09', startMinute: 480, assignments: { '01': { stationId: '05' }, '02': { stationId: '03' } } },
  { date: '2026-12-09', startMinute: 600, assignments: { '01': { stationId: '01' } } } // אותה תחנה שוב — אותן עמודות
];
const staff = [
  { uid: 'e2', role: 'evaluator', team: '01', displayName: 'מיכל', active: true },
  { uid: 'e1', role: 'evaluator', team: '01', displayName: 'דנה', active: true },
  { uid: 'e3', role: 'evaluator', team: '02', displayName: 'אורית', active: true },
  { uid: 'o1', role: 'operator', team: '01', displayName: 'מאיה', active: true },
  { uid: 'e9', role: 'evaluator', team: '01', displayName: 'לא פעיל', active: false }
];

function build(extra = {}) {
  return buildSummarySheet({
    formationTypeId: 'oketz_girls', scheduleRows: schedule, types, order, staff,
    teams: [{ team: '02', stationMap, participantIds: ['201'] }, { team: '01', stationMap, participantIds: ['102', '101'] }],
    candidates: [{ team: '01', participantId: '103', status: 'withdrawn' }],
    stationRows: [
      { team: '01', station: '02', id: '101', evaluator_uid: 'e1', evaluator_name: 'דנה', scores: { 'אסרטיביות': 5, 'ניתוח מידע ושיקול דעת': 6 } },
      { team: '01', station: '05', id: '101', evaluator_uid: 'e2', evaluator_name: 'מיכל', scores: { 'חוסן וכושר הסתגלות': 3 } },
      { team: '02', station: '03', id: '201', evaluator_uid: 'e3', evaluator_name: 'אורית', scores: { 'חוסן וכושר הסתגלות': 7 } }
    ],
    summaries: [
      { team: '01', evaluatorUid: 'e2', evaluatorName: 'מיכל', role: 'evaluator', entries: { '101': { fit: 6 } } },
      { team: '01', evaluatorUid: 'o1', evaluatorName: 'מאיה', role: 'operator', entries: { '101': { fit: 4 } } }
    ],
    ...extra
  });
}

test('stations follow the schedule; a second station of the same kind gets its own columns', () => {
  const sheet = build();
  const titles = sheet.merges.map(group => sheet.header1[group.column]);
  assert.deepEqual(titles, ['סחיבת ג׳ריקנים', 'דמקה', 'זחילות', 'זחילות - יום שני', 'מסכם מעריכים', 'מפקצ']);
  assert.deepEqual(sheet.header1.slice(0, 4), ['צוות', 'חיילת', 'סטטוס אם פרשה לסמן V', 'סחיבת ג׳ריקנים']);
  // תחנה כללית בלי תכונות — בלי עמודות
  assert.ok(!sheet.header1.includes('מסע אוהל'));
  // שלושה מעריכים לפחות בכל תחנה, והתכונות אחרי כל מעריך
  const checkers = sheet.merges[1];
  assert.equal(checkers.span, 9);
  assert.deepEqual(sheet.header2.slice(checkers.column, checkers.column + 3), ['מעריך 1', 'אסרטיביות', 'ניתוח מידע ושיקול דעת']);
  assert.equal(sheet.header1.length, sheet.header2.length);
  sheet.rows.forEach(row => assert.equal(row.length, sheet.header1.length));
});

test('rows: teams in order, roster plus withdrawn with V, fixed evaluator order, scores and summaries in place', () => {
  const sheet = build();
  assert.deepEqual(sheet.rows.map(row => row.slice(0, 3)), [[1, 101, ''], [1, 102, ''], [1, 103, 'V'], [2, 201, '']]);
  const col = (title, offset) => sheet.merges.find(group => sheet.header1[group.column] === title).column + offset;
  const row101 = sheet.rows[0];
  // צוות 1: דנה (מעריך 1), מיכל (מעריך 2) — לפי שם, בכל התחנות
  assert.deepEqual(row101.slice(col('דמקה', 0), col('דמקה', 9)), ['דנה', 5, 6, 'מיכל', '', '', '', '', '']);
  assert.deepEqual(row101.slice(col('זחילות - יום שני', 0), col('זחילות - יום שני', 6)), ['דנה', '', 'מיכל', 3, '', '']);
  assert.deepEqual(row101.slice(col('מסכם מעריכים', 0), col('מסכם מעריכים', 6)), ['דנה', '', 'מיכל', 6, '', '']);
  assert.deepEqual(row101.slice(col('מפקצ', 0)), ['מאיה', 4]);
  // צוות 2: זחילות של צוות 2 היא תחנה 03 — העמודות של "זחילות" הראשונה
  const row201 = sheet.rows[3];
  assert.deepEqual(row201.slice(col('זחילות', 0), col('זחילות', 2)), ['אורית', 7]);
  assert.equal(sheet.stats.scores, 4);
});

test('boys: integrity is added to the summary blocks', () => {
  const sheet = build({ formationTypeId: 'oketz_boys' });
  assert.equal(sheet.header1[1], 'חייל');
  const summary = sheet.merges.find(group => sheet.header1[group.column] === 'מסכם מעריכים');
  assert.deepEqual(sheet.header2.slice(summary.column, summary.column + 3),
    ['מעריך 1', 'מסכם: מידת ההתאמה לתפקיד לוחם עוקץ', 'הערכה רוחבית: יושרה']);
  assert.deepEqual(sheet.header2.slice(-3), ['מפקצ', 'מסכם: מידת ההתאמה לתפקיד לוחם עוקץ', 'הערכה רוחבית: יושרה']);
});

test('a fourth evaluator adds columns everywhere', () => {
  const extraStaff = [...staff, { uid: 'e4', role: 'evaluator', team: '01', displayName: 'נועה', active: true },
    { uid: 'e5', role: 'evaluator', team: '01', displayName: 'רוני', active: true }];
  const sheet = build({ staff: extraStaff });
  assert.equal(sheet.stats.evaluatorColumns, 4);
  assert.ok(sheet.header2.includes('מעריך 4'));
});

test('summary entry: scores 1-7 only, second tap clears, has-data', () => {
  assert.deepEqual(summaryFields('oketz_girls').map(field => field.key), ['fit']);
  assert.deepEqual(summaryFields('oketz_boys').map(field => field.key), ['fit', 'integrity']);
  assert.deepEqual(normalizeSummaryEntry({ fit: 9, integrity: '3', note: 'x' }), { fit: null, integrity: 3, note: 'x', updatedAt: 0 });
  const once = toggleSummaryScore({}, 'fit', 5);
  assert.equal(once.fit, 5);
  assert.equal(toggleSummaryScore(once, 'fit', 5).fit, null);
  assert.equal(summaryEntryHasData({}), false);
  assert.equal(summaryEntryHasData({ note: '  ' }), false);
  assert.equal(summaryEntryHasData({ note: 'טוב' }), true);
});

test('3rd shadowing evaluator is placed in מעריך 3 after regular evaluators and labeled "(חפיפה)" without duplicating suffix', () => {
  assert.equal(formatEvaluatorDisplayName('אבי', true), 'אבי (חפיפה)');
  assert.equal(formatEvaluatorDisplayName('אבי (חפיפה)', true), 'אבי (חפיפה)');
  assert.equal(formatEvaluatorDisplayName('אבי', false), 'אבי');

  // Even though "אבי" sorts alphabetically before "דנה" and "מיכל", shadowing places him in slot 3 ("מעריך 3")!
  const staffWithShadow = [
    ...staff,
    { uid: 'e_shadow', role: 'evaluator', team: '01', displayName: 'אבי', shadowing: true, active: true }
  ];
  const sheet = build({
    staff: staffWithShadow,
    stationRows: [
      { team: '01', station: '02', id: '101', evaluator_uid: 'e1', evaluator_name: 'דנה', scores: { 'אסרטיביות': 5, 'ניתוח מידע ושיקול דעת': 6 } },
      { team: '01', station: '02', id: '101', evaluator_uid: 'e_shadow', evaluator_name: 'אבי (חפיפה)', scores: { 'אסרטיביות': 7, 'ניתוח מידע ושיקול דעת': 7 } }
    ],
    summaries: [
      { team: '01', evaluatorUid: 'e2', evaluatorName: 'מיכל', role: 'evaluator', entries: { '101': { fit: 6 } } },
      { team: '01', evaluatorUid: 'e_shadow', evaluatorName: 'אבי', role: 'evaluator', entries: { '101': { fit: 7 } } },
      { team: '01', evaluatorUid: 'o1', evaluatorName: 'מאיה', role: 'operator', entries: { '101': { fit: 4 } } }
    ]
  });
  const col = (title, offset) => sheet.merges.find(group => sheet.header1[group.column] === title).column + offset;
  const row101 = sheet.rows[0];
  assert.deepEqual(
    row101.slice(col('דמקה', 0), col('דמקה', 9)),
    ['דנה', 5, 6, 'מיכל', '', '', 'אבי (חפיפה)', 7, 7]
  );
  assert.deepEqual(
    row101.slice(col('מסכם מעריכים', 0), col('מסכם מעריכים', 6)),
    ['דנה', '', 'מיכל', 6, 'אבי (חפיפה)', 7]
  );
});
