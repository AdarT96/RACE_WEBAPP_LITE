// =====================================================
//  summary-sheet-model.js — הערכה מסכמת ו"סדין כולל"
// =====================================================
// מודל טהור (בלי Firestore ובלי DOM):
//   • ההערכה המסכמת: מידת ההתאמה לתפקיד (1–7), בבנים גם יושרה, והערה.
//     כל מעריך ומפק״צ נותן אותה למתגבשי הצוות שלו, מסמך אחד לכל אחד.
//   • בניית הטבלה של "סדין כולל" לקובץ ב-Drive: צוות, מתגבש, V לפורש, ולכל
//     תחנה (לפי סדר הלו״ז) "מעריך 1/2/3" עם הציונים שלו בכל תכונה; בסוף
//     "מסכם מעריכים" ו"מפקצ". שתי שורות כותרת, כמו בקובץ שהמערכת הקיימת קוראת.

export const SUMMARY_SCHEMA_VERSION = 1;
export const SUMMARY_SCORE_MIN = 1;
export const SUMMARY_SCORE_MAX = 7;
export const SUMMARY_NOTE_MAX = 1000;
export const SUMMARY_SHEET_TAB = 'סדין כולל';
export const MIN_EVALUATOR_COLUMNS = 3;

export function isBoysFormation(formationTypeId) {
  return String(formationTypeId || '') === 'oketz_boys';
}

// השדות של ההערכה המסכמת לפי סוג הגיבוש (בגיבוש ללא סוג — כמו בנים, כמו בעבר).
export function summaryFields(formationTypeId) {
  const girls = String(formationTypeId || '') === 'oketz_girls';
  const fields = [{ key: 'fit', label: `מסכם: מידת ההתאמה לתפקיד ${girls ? 'לוחמת' : 'לוחם'} עוקץ` }];
  if (!girls) fields.push({ key: 'integrity', label: 'הערכה רוחבית: יושרה' });
  return fields;
}

export function candidateColumnLabel(formationTypeId) {
  return String(formationTypeId || '') === 'oketz_girls' ? 'חיילת' : 'חייל';
}

const validScore = value => {
  const number = Number(value);
  return Number.isInteger(number) && number >= SUMMARY_SCORE_MIN && number <= SUMMARY_SCORE_MAX ? number : null;
};

export function normalizeSummaryEntry(value = {}) {
  const entry = value && typeof value === 'object' ? value : {};
  return {
    fit: validScore(entry.fit),
    integrity: validScore(entry.integrity),
    note: String(entry.note ?? '').slice(0, SUMMARY_NOTE_MAX),
    updatedAt: Number.isFinite(Number(entry.updatedAt)) ? Number(entry.updatedAt) : 0
  };
}

export function summaryEntryHasData(entry) {
  const normalized = normalizeSummaryEntry(entry);
  return normalized.fit != null || normalized.integrity != null || normalized.note.trim() !== '';
}

// לחיצה על ציון: אותו ציון שוב מנקה (כמו בציוני התחנה).
export function toggleSummaryScore(entry, key, value) {
  const current = normalizeSummaryEntry(entry);
  const score = validScore(value);
  return { ...current, [key]: current[key] === score ? null : score };
}

const pad2 = value => {
  const number = Number(String(value ?? '').replace(/\D+/g, ''));
  return Number.isInteger(number) && number > 0 ? String(number).padStart(2, '0') : '';
};
const byNumber = (left, right) => Number(left) - Number(right) || String(left).localeCompare(String(right));
const byName = (left, right) => String(left.name).localeCompare(String(right.name), 'he') ||
  String(left.uid).localeCompare(String(right.uid));
const HEBREW_DAYS = ['', 'ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שביעי'];

// סדר העמודות של התחנות: לפי הלו״ז (תאריך, שעה), התחנה של כל צוות לפי מפת
// התחנות שלו. אותו סוג תחנה במספר תחנה אחר (למשל זחילות ביום השני) מקבל
// עמודות נפרדות; אותה תחנה בדיוק שחוזרת בלו״ז — אותן עמודות (ההערכה אחת לתחנה).
// תחנה בלי תכונות להערכה אינה מקבלת עמודות. תחנה שהוערכה אך אינה בלו״ז —
// בסוף, לפי סדר הקטלוג.
export function summarySheetBlocks({ scheduleRows = [], teams = [], types = {}, order = [], scoredStations = [] } = {}) {
  const stationMaps = new Map(teams.map(team => [pad2(team.team), team.stationMap || {}]));
  const rows = (Array.isArray(scheduleRows) ? scheduleRows : []).slice()
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) ||
      Number(a.startMinute || 0) - Number(b.startMinute || 0));
  const dates = [...new Set(rows.map(row => String(row.date || '')).filter(Boolean))].sort();
  const blocks = [];
  const blockByKey = new Map();
  const occurrence = new Map();           // team|type -> [stationIds by first appearance]
  const placement = new Map();            // team|stationId -> block key
  const place = (team, stationId, date) => {
    const typeId = stationMaps.get(team)?.[stationId];
    const type = typeId ? types[typeId] : null;
    if (!type || !(type.params || []).length || placement.has(`${team}|${stationId}`)) return;
    const seenKey = `${team}|${typeId}`;
    const seen = occurrence.get(seenKey) || [];
    seen.push(stationId);
    occurrence.set(seenKey, seen);
    const key = `${typeId}#${seen.length}`;
    placement.set(`${team}|${stationId}`, key);
    if (!blockByKey.has(key)) {
      const dayIndex = date ? dates.indexOf(date) + 1 : 0;
      const title = seen.length === 1 ? type.name
        : `${type.name} - ${dayIndex > 1 && HEBREW_DAYS[dayIndex] ? `יום ${HEBREW_DAYS[dayIndex]}` : `פעם ${seen.length}`}`;
      const block = { key, typeId, title, params: (type.params || []).map(param => ({ id: param.id || param.name, name: param.name })) };
      blockByKey.set(key, block);
      blocks.push(block);
    }
  };
  for (const row of rows) {
    for (const [team, assignment] of Object.entries(row.assignments || {})) {
      const stationId = pad2(assignment?.stationId);
      if (stationId) place(pad2(team), stationId, String(row.date || ''));
    }
  }
  const rank = new Map((order || []).map((id, index) => [id, index]));
  const leftovers = (scoredStations || []).map(item => ({ team: pad2(item.team), stationId: pad2(item.station) }))
    .filter(item => item.team && item.stationId && !placement.has(`${item.team}|${item.stationId}`))
    .sort((a, b) => (rank.get(stationMaps.get(a.team)?.[a.stationId]) ?? 999) -
      (rank.get(stationMaps.get(b.team)?.[b.stationId]) ?? 999) || byNumber(a.stationId, b.stationId));
  for (const item of leftovers) place(item.team, item.stationId, '');
  return { blocks, placement };
}

export function formatEvaluatorDisplayName(name, shadowing = false) {
  const base = String(name ?? '').trim();
  if (!shadowing) return base;
  if (base.includes('(חפיפה)')) return base;
  return base ? `${base} (חפיפה)` : '(חפיפה)';
}

// סדר המעריכים בצוות: קבוע לכל הגיבוש — תחילה מעריכים קבועים (לפי שם),
// אחריהם מעריכים בחפיפה (כך שבעמודות "מעריך 1/2" יושבים תמיד המעריכים הקבועים
// והמעריך השלישי בחפיפה יושב בעמודת "מעריך 3" עם סימון "(חפיפה)"), ולבסוף
// מעריך שהעריך בצוות אך אינו בסגל הפעיל שלו.
export function teamEvaluatorOrder(team, staff = [], extraUids = [], nameFor = uid => uid) {
  const byShadowThenName = (left, right) =>
    Number(Boolean(left.shadowing)) - Number(Boolean(right.shadowing)) || byName(left, right);
  const shadowingByUid = new Map((staff || [])
    .filter(member => member.role === 'evaluator')
    .map(member => [String(member.uid || member.id), Boolean(member.shadowing)]));
  const members = (staff || [])
    .filter(member => member.active !== false && member.role === 'evaluator' && pad2(member.team) === team)
    .map(member => {
      const uid = String(member.uid || member.id);
      const shadowing = Boolean(member.shadowing);
      const rawName = String(member.displayName || member.name || nameFor(uid));
      return { uid, name: formatEvaluatorDisplayName(rawName, shadowing), rawName, shadowing };
    })
    .sort(byShadowThenName);
  const known = new Set(members.map(member => member.uid));
  const extra = [...new Set(extraUids)].filter(uid => uid && !known.has(uid))
    .map(uid => {
      const shadowing = Boolean(shadowingByUid.get(String(uid)));
      const rawName = String(nameFor(uid) || uid);
      return { uid: String(uid), name: formatEvaluatorDisplayName(rawName, shadowing), rawName, shadowing };
    })
    .sort(byShadowThenName);
  return [...members, ...extra];
}

// בונה את הטבלה. input:
//   formationTypeId, scheduleRows (הלו״ז המפורסם), types/order (קטלוג האירוע),
//   teams: [{ team, stationMap, participantIds }], candidates: [{ team, participantId, status }],
//   staff: [{ uid, role, team, displayName, active }], stationRows: שורות "סנכרן הכל"
//   ({ team, station, id, evaluator_uid, evaluator_name, scores: { [שם תכונה]: ציון } }),
//   summaries: [{ team, evaluatorUid, evaluatorName, role, entries }].
// פלט: { header1, header2, rows, merges: [{ column, span }] (שורה 1, מבוסס 0), stats }.
export function buildSummarySheet(input = {}) {
  const { formationTypeId = '', scheduleRows = [], types = {}, order = [], teams = [], candidates = [],
    staff = [], stationRows = [], summaries = [] } = input;
  const teamList = (teams || []).map(team => ({ ...team, team: pad2(team.team) })).filter(team => team.team)
    .sort((a, b) => byNumber(a.team, b.team));
  const { blocks, placement } = summarySheetBlocks({
    scheduleRows, teams: teamList, types, order,
    scoredStations: (stationRows || []).map(row => ({ team: row.team, station: row.station }))
  });
  const nameByUid = new Map();
  for (const member of staff || []) nameByUid.set(String(member.uid || member.id), member.displayName || member.name || '');
  for (const row of stationRows || []) if (row.evaluator_uid && row.evaluator_name) nameByUid.set(String(row.evaluator_uid), row.evaluator_name);
  for (const item of summaries || []) if (item.evaluatorUid && item.evaluatorName) nameByUid.set(String(item.evaluatorUid), item.evaluatorName);
  const nameFor = uid => nameByUid.get(String(uid)) || '';

  // ציון לפי צוות|בלוק|מעריך|מתגבש|תכונה
  const scores = new Map();
  const evaluatorsSeen = new Map(teamList.map(team => [team.team, new Set()]));
  for (const row of stationRows || []) {
    const team = pad2(row.team);
    const key = placement.get(`${team}|${pad2(row.station)}`);
    if (!key || !row.evaluator_uid) continue;
    evaluatorsSeen.get(team)?.add(String(row.evaluator_uid));
    for (const [paramName, value] of Object.entries(row.scores || {})) {
      if (value == null || value === '') continue;
      scores.set(`${team}|${key}|${row.evaluator_uid}|${String(row.id)}|${paramName}`, value);
    }
  }
  const summaryByKey = new Map();
  const operatorUids = new Map(teamList.map(team => [team.team, []]));
  for (const item of summaries || []) {
    const team = pad2(item.team);
    if (!team || !item.evaluatorUid) continue;
    if (item.role === 'operator') operatorUids.get(team)?.push(String(item.evaluatorUid));
    else evaluatorsSeen.get(team)?.add(String(item.evaluatorUid));
    for (const [pid, entry] of Object.entries(item.entries || {})) {
      summaryByKey.set(`${team}|${item.evaluatorUid}|${pid}`, normalizeSummaryEntry(entry));
    }
  }

  const evaluatorsByTeam = new Map(teamList.map(team =>
    [team.team, teamEvaluatorOrder(team.team, staff, [...(evaluatorsSeen.get(team.team) || [])], nameFor)]));
  const operatorByTeam = new Map(teamList.map(team => {
    const staffOps = (staff || []).filter(member => member.active !== false && member.role === 'operator' &&
      pad2(member.team) === team.team).map(member => ({ uid: String(member.uid || member.id), name: member.displayName || nameFor(member.uid || member.id) }));
    const withSummary = (operatorUids.get(team.team) || []).map(uid => ({ uid, name: nameFor(uid) || uid }));
    // מי שכבר נתן הערכה מסכמת קודם; אחרת מפק״צ הצוות לפי שם
    const ordered = [...withSummary, ...staffOps.sort(byName)];
    return [team.team, ordered[0] || null];
  }));
  const evaluatorColumns = Math.max(MIN_EVALUATOR_COLUMNS, ...[...evaluatorsByTeam.values()].map(list => list.length));
  const fields = summaryFields(formationTypeId);

  const header1 = ['צוות', candidateColumnLabel(formationTypeId), 'סטטוס אם פרשה לסמן V'];
  const header2 = ['', '', ''];
  const merges = [];
  const openGroup = title => { merges.push({ column: header1.length, span: 0, title }); };
  const addColumn = (top, sub) => { header1.push(top); header2.push(sub); merges[merges.length - 1].span += 1; };
  for (const block of blocks) {
    openGroup(block.title);
    for (let index = 1; index <= evaluatorColumns; index++) {
      addColumn(merges.at(-1).span === 0 ? block.title : '', `מעריך ${index}`);
      for (const param of block.params) addColumn('', param.name);
    }
  }
  openGroup('מסכם מעריכים');
  for (let index = 1; index <= evaluatorColumns; index++) {
    addColumn(merges.at(-1).span === 0 ? 'מסכם מעריכים' : '', `מעריך ${index}`);
    for (const field of fields) addColumn('', field.label);
  }
  openGroup('מפקצ');
  addColumn('מפקצ', 'מפקצ');
  for (const field of fields) addColumn('', field.label);

  const statusByKey = new Map((candidates || []).map(candidate =>
    [`${pad2(candidate.team)}|${String(candidate.participantId)}`, String(candidate.status || 'active')]));
  const rows = [];
  let scored = 0;
  for (const team of teamList) {
    const ids = new Set((team.participantIds || []).map(String));
    for (const candidate of candidates || []) if (pad2(candidate.team) === team.team) ids.add(String(candidate.participantId));
    const evaluators = evaluatorsByTeam.get(team.team) || [];
    const operator = operatorByTeam.get(team.team);
    for (const pid of [...ids].filter(Boolean).sort(byNumber)) {
      const row = [Number(team.team), Number(pid) || pid,
        statusByKey.get(`${team.team}|${pid}`) === 'withdrawn' ? 'V' : ''];
      for (const block of blocks) {
        for (let index = 0; index < evaluatorColumns; index++) {
          const evaluator = evaluators[index];
          row.push(evaluator ? evaluator.name : '');
          for (const param of block.params) {
            const value = evaluator ? scores.get(`${team.team}|${block.key}|${evaluator.uid}|${pid}|${param.name}`) : undefined;
            if (value != null) scored += 1;
            row.push(value ?? '');
          }
        }
      }
      for (let index = 0; index < evaluatorColumns; index++) {
        const evaluator = evaluators[index];
        const entry = evaluator ? summaryByKey.get(`${team.team}|${evaluator.uid}|${pid}`) : null;
        row.push(evaluator ? evaluator.name : '');
        for (const field of fields) row.push(entry?.[field.key] ?? '');
      }
      const operatorEntry = operator ? summaryByKey.get(`${team.team}|${operator.uid}|${pid}`) : null;
      row.push(operator ? operator.name : '');
      for (const field of fields) row.push(operatorEntry?.[field.key] ?? '');
      rows.push(row);
    }
  }
  return {
    header1, header2, rows,
    merges: merges.filter(group => group.span > 0).map(({ column, span }) => ({ column, span })),
    stats: { teams: teamList.length, candidates: rows.length, stations: blocks.length, scores: scored, evaluatorColumns }
  };
}
