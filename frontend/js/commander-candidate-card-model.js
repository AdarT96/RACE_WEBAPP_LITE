// =====================================================
//  commander-candidate-card-model.js — מודל כרטיס מועמד אחוד למפקד הגיבוש ולמנהל
// =====================================================
// שכבת חישוב טהורה (ללא DOM וללא Firebase).
// משלבת את כלל המפקדים והמעריכים של הצוות לתמונת מצב שלמה של המועמד בגיבוש עד כה
// ולפי תחנה, תוך הפרדה קשיחה של מעריכים בחפיפה ("מעריך (חפיפה)"):
// כל נתוני החפיפה נשמרים ומוצגים בשקיפות, אך אינם נכנסים לאף חישוב, ציון משולב או דירוג.

import {
  TRAITS, isGeneralStationRace, normalizeAssessment, normalizeNotes,
  stationAssessmentEntry, traitIdFor, traitNameFor
} from './evaluation-model.js';
import {
  CANDIDATE_STATUSES, clearanceStatusLabel, dropoutReasonLabel, normalizeCandidateRecord
} from './formation-operations-model.js';
import { ROLES, isShadowingEvaluator, roleLabel } from './roles.js';
import { normalizeSummaryEntry, summaryEntryHasData, summaryFields } from './summary-sheet-model.js';
import { formatMetric, roundMetric } from './team-snapshot-model.js';

const pad2 = value => {
  const num = Number(String(value ?? '').replace(/\D+/g, ''));
  return Number.isInteger(num) && num > 0 ? String(num).padStart(2, '0') : '';
};

const compareIds = (a, b) => String(a || '').localeCompare(String(b || ''), 'he', { numeric: true });
const compareNames = (a, b) =>
  String(a.name || '').localeCompare(String(b.name || ''), 'he') ||
  String(a.uid || '').localeCompare(String(b.uid || ''));

function meanOf(values) {
  const nums = values.map(Number).filter(v => Number.isFinite(v));
  if (!nums.length) return null;
  return nums.reduce((sum, v) => sum + v, 0) / nums.length;
}

function normalizeStationParams(stationType) {
  const seen = new Set();
  const params = [];
  (Array.isArray(stationType?.params) ? stationType.params : []).forEach(param => {
    const id = String(traitIdFor(param) || '').trim();
    const name = String(param?.name || traitNameFor(id) || id).trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    params.push({ id, name });
  });
  return params;
}

function lookupNested(outerMap, outerKey, innerKey) {
  const inner = typeof outerMap?.get === 'function' ? outerMap.get(String(outerKey)) : outerMap?.[outerKey];
  if (!inner) return null;
  return typeof inner?.get === 'function' ? inner.get(String(innerKey)) : inner?.[innerKey];
}

function keysOfMapOrObj(mapOrObj) {
  if (!mapOrObj) return [];
  if (typeof mapOrObj.keys === 'function') return [...mapOrObj.keys()].map(String);
  if (typeof mapOrObj === 'object') return Object.keys(mapOrObj);
  return [];
}

function assessmentHasData(assessment) {
  return Object.values(assessment?.entries || {}).some(entry =>
    Object.keys(entry?.scores || {}).length > 0 ||
    entry?.measurement != null ||
    (Array.isArray(entry?.comments) && entry.comments.length > 0)
  );
}

// זיהוי וארגון סגל הצוות: מפק״צ, מעריכים קבועים (נכנסים לחישובים), ומעריכים בחפיפה (מוצגים בלבד).
export function resolveTeamCommandersAndEvaluators({
  team = '',
  staff = [],
  races = [],
  assessmentsByRaceAndUid = new Map(),
  arrivalsByRaceAndUid = new Map(),
  summaries = [],
  generalNoteDocs = []
} = {}) {
  const normalizedTeam = pad2(team);
  const staffByUid = new Map();
  (Array.isArray(staff) ? staff : []).forEach(member => {
    const uid = String(member?.uid ?? member?.id ?? '').trim();
    if (uid) staffByUid.set(uid, member);
  });

  const fallbackNames = new Map();
  (Array.isArray(summaries) ? summaries : []).forEach(item => {
    if (item?.evaluatorUid && item?.evaluatorName) {
      fallbackNames.set(String(item.evaluatorUid), String(item.evaluatorName));
    }
  });
  (Array.isArray(generalNoteDocs) ? generalNoteDocs : []).forEach(docItem => {
    const uid = String(docItem?.authorUid ?? '').trim();
    const notes = normalizeNotes(docItem?.notes);
    const named = notes.find(n => n.authorName);
    if (uid && named?.authorName && !fallbackNames.has(uid)) {
      fallbackNames.set(uid, named.authorName);
    }
  });

  const evaluatorUids = new Set();
  const operatorUids = new Set();

  staffByUid.forEach((member, uid) => {
    if (member.active === false || pad2(member.team) !== normalizedTeam) return;
    if (member.role === ROLES.EVALUATOR) evaluatorUids.add(uid);
    else if (member.role === ROLES.OPERATOR) operatorUids.add(uid);
  });

  (Array.isArray(races) ? races : []).forEach(race => {
    const raceId = String(race?.id ?? '');
    keysOfMapOrObj(typeof assessmentsByRaceAndUid?.get === 'function'
      ? assessmentsByRaceAndUid.get(raceId)
      : assessmentsByRaceAndUid?.[raceId]
    ).forEach(uid => { if (uid) evaluatorUids.add(uid); });

    keysOfMapOrObj(typeof arrivalsByRaceAndUid?.get === 'function'
      ? arrivalsByRaceAndUid.get(raceId)
      : arrivalsByRaceAndUid?.[raceId]
    ).forEach(uid => { if (uid) evaluatorUids.add(uid); });
  });

  (Array.isArray(summaries) ? summaries : []).forEach(item => {
    if (pad2(item?.team) && pad2(item.team) !== normalizedTeam) return;
    const uid = String(item?.evaluatorUid ?? '').trim();
    if (!uid) return;
    if (item.role === ROLES.OPERATOR || staffByUid.get(uid)?.role === ROLES.OPERATOR) operatorUids.add(uid);
    else evaluatorUids.add(uid);
  });

  (Array.isArray(generalNoteDocs) ? generalNoteDocs : []).forEach(docItem => {
    const uid = String(docItem?.authorUid ?? '').trim();
    if (!uid) return;
    const staffMember = staffByUid.get(uid);
    if (staffMember?.role === ROLES.OPERATOR) operatorUids.add(uid);
    else if (staffMember?.role === ROLES.EVALUATOR) evaluatorUids.add(uid);
  });

  // משתמש שמוגדר מפק״צ אינו נספר בטעות כמעריך אם כתב רק הערה כללית
  operatorUids.forEach(uid => {
    if (staffByUid.get(uid)?.role === ROLES.OPERATOR) evaluatorUids.delete(uid);
  });

  const buildMember = (uid, defaultRole) => {
    const record = staffByUid.get(uid) || null;
    const role = record?.role || defaultRole;
    const shadowing = role === ROLES.EVALUATOR && isShadowingEvaluator(record);
    const name = String(record?.displayName || record?.name || fallbackNames.get(uid) || uid).trim();
    return {
      uid,
      name,
      role,
      shadowing,
      roleLabel: roleLabel(role, { shadowing }),
      activeInTeam: Boolean(record && record.active !== false && pad2(record.team) === normalizedTeam)
    };
  };

  const allEvaluators = [...evaluatorUids].map(uid => buildMember(uid, ROLES.EVALUATOR));
  const regularEvaluators = allEvaluators.filter(ev => !ev.shadowing).sort(compareNames);
  const shadowingEvaluators = allEvaluators.filter(ev => ev.shadowing).sort(compareNames);
  const operators = [...operatorUids].map(uid => buildMember(uid, ROLES.OPERATOR)).sort(compareNames);

  const byUid = new Map();
  [...operators, ...regularEvaluators, ...shadowingEvaluators].forEach(member => byUid.set(member.uid, member));

  return {
    operators,
    regularEvaluators,
    shadowingEvaluators,
    evaluators: [...regularEvaluators, ...shadowingEvaluators],
    byUid
  };
}

function collectOrderedVisitedStations({
  team = '',
  races = [],
  assessmentsByRaceAndUid = new Map(),
  arrivalsByRaceAndUid = new Map(),
  stationMap = {},
  catalogTypes = {},
  stationOrder = [],
  scheduleRows = []
}) {
  const normalizedTeam = pad2(team);
  const byStation = new Map();
  (Array.isArray(races) ? races : []).forEach(race => {
    const stationId = pad2(race?.station) || String(race?.station ?? '').trim();
    if (!stationId) return;
    if (!byStation.has(stationId)) byStation.set(stationId, []);
    byStation.get(stationId).push(race);
  });

  // סדר כרונולוגי מתוך הלו״ז המפורסם של הצוות, ואחריו תחנות מחוץ ללו״ז לפי סדר הקטלוג/מספר תחנה
  const scheduleOrder = new Map();
  const sortedSchedule = (Array.isArray(scheduleRows) ? scheduleRows : []).slice()
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) ||
      Number(a.startMinute || 0) - Number(b.startMinute || 0));
  sortedSchedule.forEach(row => {
    const assigned = pad2(row?.assignments?.[normalizedTeam]?.stationId);
    if (assigned && !scheduleOrder.has(assigned)) {
      scheduleOrder.set(assigned, scheduleOrder.size);
    }
  });
  const catalogRank = new Map((Array.isArray(stationOrder) ? stationOrder : []).map((id, idx) => [id, idx]));

  const visited = [];
  for (const [stationId, group] of byStation.entries()) {
    const stationRaces = group.slice().sort((a, b) =>
      Number(a.round || 0) - Number(b.round || 0) || String(a.id).localeCompare(String(b.id))
    );
    const realRaces = stationRaces.filter(race => !isGeneralStationRace(race));
    const hasRealRound = realRaces.length > 0;
    const hasEvaluatorData = stationRaces.some(race => {
      const raceId = String(race.id);
      const assessmentsForRace = typeof assessmentsByRaceAndUid?.get === 'function'
        ? assessmentsByRaceAndUid.get(raceId)
        : assessmentsByRaceAndUid?.[raceId];
      for (const uid of keysOfMapOrObj(assessmentsForRace)) {
        const assessment = lookupNested(assessmentsByRaceAndUid, raceId, uid);
        if (assessmentHasData(assessment)) return true;
      }
      const arrivalsForRace = typeof arrivalsByRaceAndUid?.get === 'function'
        ? arrivalsByRaceAndUid.get(raceId)
        : arrivalsByRaceAndUid?.[raceId];
      for (const uid of keysOfMapOrObj(arrivalsForRace)) {
        const arrival = lookupNested(arrivalsByRaceAndUid, raceId, uid);
        if (Array.isArray(arrival?.order) && arrival.order.length > 0) return true;
      }
      return false;
    });

    if (!hasRealRound && !hasEvaluatorData) continue;

    const typeId = stationMap?.[stationId] || stationOrder?.[Number(stationId) - 1] || stationId;
    const stationType = catalogTypes?.[typeId] ? { id: typeId, ...catalogTypes[typeId] } : null;
    const params = normalizeStationParams(stationType);
    const measure = String(stationType?.measure || 'none');
    const measureLabel = measure === 'place'
      ? 'סדר הגעה'
      : (measure === 'reps' ? String(stationType?.measureLabel || 'מספר חזרות') : '');

    visited.push({
      stationId,
      typeId,
      name: String(stationType?.name || `תחנה ${Number(stationId) || stationId}`),
      measure,
      measureLabel,
      params,
      stationRaces,
      realRaces,
      roundCount: realRaces.length,
      scheduleIndex: scheduleOrder.has(stationId) ? scheduleOrder.get(stationId) : 9999,
      catalogIndex: catalogRank.has(typeId) ? catalogRank.get(typeId) : 9999
    });
  }

  visited.sort((a, b) =>
    a.scheduleIndex - b.scheduleIndex ||
    a.catalogIndex - b.catalogIndex ||
    Number(a.stationId) - Number(b.stationId) ||
    compareIds(a.stationId, b.stationId)
  );
  return visited;
}

function buildEvaluatorStationRecord({
  participantId,
  evaluator,
  station,
  assessmentsByRaceAndUid,
  arrivalsByRaceAndUid
}) {
  const pid = String(participantId || '');
  const personalAssessments = new Map();
  station.stationRaces.forEach(race => {
    const raw = lookupNested(assessmentsByRaceAndUid, race.id, evaluator.uid);
    if (raw) personalAssessments.set(String(race.id), normalizeAssessment(raw, evaluator.uid));
  });

  const entry = stationAssessmentEntry({
    races: station.stationRaces,
    assessmentsByRace: personalAssessments,
    participantId: pid,
    evaluatorUid: evaluator.uid
  });

  const paramScores = station.params.map(param => ({
    id: param.id,
    name: param.name,
    score: entry.scores[param.id] ?? null
  }));
  const scoredValues = paramScores.filter(item => item.score != null).map(item => Number(item.score));
  const stationScore = meanOf(scoredValues);

  let measureText = '';
  let primaryMeasureValue = null;
  const roundResults = [];

  if (station.measure === 'place') {
    station.realRaces.forEach(race => {
      const arrival = lookupNested(arrivalsByRaceAndUid, race.id, evaluator.uid);
      const order = Array.isArray(arrival?.order) ? arrival.order.map(String) : [];
      const idx = order.indexOf(pid);
      if (idx >= 0) {
        roundResults.push({ round: Number(race.round || 1), place: idx + 1, total: order.length });
      }
    });
    if (roundResults.length === 1 && station.realRaces.length <= 1) {
      primaryMeasureValue = roundResults[0].place;
      measureText = `מקום ${roundResults[0].place}`;
    } else if (roundResults.length > 0) {
      primaryMeasureValue = meanOf(roundResults.map(r => r.place));
      const perRound = roundResults.map(r => `ס׳${r.round}: #${r.place}`).join(' · ');
      measureText = `מיקום ממוצע בסבבים: ${formatMetric(primaryMeasureValue)} (${perRound})`;
    }
  } else if (station.measure === 'reps') {
    const targetRaces = station.realRaces.length ? station.realRaces : station.stationRaces;
    targetRaces.forEach(race => {
      const roundEntry = stationAssessmentEntry({
        races: station.stationRaces,
        assessmentsByRace: personalAssessments,
        race,
        participantId: pid,
        evaluatorUid: evaluator.uid
      });
      if (roundEntry.measurement != null) {
        roundResults.push({ round: Number(race.round || 0), measurement: Number(roundEntry.measurement) });
      }
    });
    // נפילה לתחנה ללא סבבים שבה קיים גם סבב תפעולי של המפק״צ וגם מסמך תחנה כללית
    if (!roundResults.length) {
      station.stationRaces.filter(isGeneralStationRace).forEach(race => {
        const roundEntry = stationAssessmentEntry({
          races: station.stationRaces,
          assessmentsByRace: personalAssessments,
          race,
          participantId: pid,
          evaluatorUid: evaluator.uid
        });
        if (roundEntry.measurement != null) {
          roundResults.push({ round: 0, measurement: Number(roundEntry.measurement) });
        }
      });
    }
    if (roundResults.length > 0) {
      const total = roundResults.reduce((sum, item) => sum + item.measurement, 0);
      primaryMeasureValue = total;
      if (roundResults.length > 1) {
        const perRound = roundResults.map(r => `ס׳${r.round}: ${formatMetric(r.measurement)}`).join(' · ');
        measureText = `סה״כ ${formatMetric(total)} ${station.measureLabel} (${perRound})`;
      } else {
        measureText = `${formatMetric(total)} ${station.measureLabel}`;
      }
    }
  }

  const comments = normalizeNotes(entry.comments);
  const hasAnyData = stationScore != null || measureText !== '' || comments.length > 0;

  return {
    evaluatorUid: evaluator.uid,
    evaluatorName: evaluator.name,
    roleLabel: evaluator.roleLabel,
    shadowing: evaluator.shadowing,
    stationScore,
    scoresByTrait: entry.scores,
    paramScores,
    measureText,
    primaryMeasureValue,
    roundResults,
    comments,
    hasAnyData
  };
}

// חישוב הציון המשולב של מועמד יחיד על פני התחנות — רק ממעריכים קבועים (!shadowing)
function computeCandidateCombinedMetrics(participantId, visitedStations, regularEvaluators, assessmentsByRaceAndUid, arrivalsByRaceAndUid) {
  const stationScores = [];
  const traitStationValues = new Map();

  for (const station of visitedStations) {
    const regRecords = regularEvaluators.map(ev => buildEvaluatorStationRecord({
      participantId,
      evaluator: ev,
      station,
      assessmentsByRaceAndUid,
      arrivalsByRaceAndUid
    }));
    const combinedStationScore = meanOf(regRecords.map(r => r.stationScore).filter(v => v != null));
    if (combinedStationScore != null) stationScores.push(combinedStationScore);

    station.params.forEach(param => {
      const paramMean = meanOf(regRecords.map(r => r.scoresByTrait[param.id]).filter(v => v != null));
      if (paramMean != null) {
        if (!traitStationValues.has(param.id)) traitStationValues.set(param.id, []);
        traitStationValues.get(param.id).push(paramMean);
      }
    });
  }

  const overallScore = meanOf(stationScores);
  return {
    overallScore,
    scoredStationCount: stationScores.length,
    traitStationValues
  };
}

function collectCatalogTraits(catalogTypes = {}, stationMap = {}, visitedStations = []) {
  const traits = [];
  const seen = new Set();
  const add = (id, name) => {
    const clean = String(id || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    traits.push({ id: clean, name: String(name || traitNameFor(clean) || clean).trim() });
  };
  visitedStations.forEach(st => st.params.forEach(p => add(p.id, p.name)));
  Object.values(stationMap || {}).forEach(typeId => {
    normalizeStationParams(catalogTypes?.[typeId]).forEach(p => add(p.id, p.name));
  });
  if (!traits.length) TRAITS.forEach(t => add(t.id, t.name));
  return traits;
}

export function buildMultiCommanderCandidateCard({
  team = '',
  participantId = '',
  candidate = null,
  recommendation = null,
  teamParticipants = [],
  candidates = [],
  staff = [],
  races = [],
  assessmentsByRaceAndUid = new Map(),
  arrivalsByRaceAndUid = new Map(),
  summaries = [],
  generalNoteDocs = [],
  stationMap = {},
  catalogTypes = {},
  stationOrder = [],
  scheduleRows = [],
  formationTypeId = ''
} = {}) {
  const normalizedTeam = pad2(team || candidate?.team);
  const pid = String(participantId || candidate?.participantId || '').trim();
  const normalizedCandidate = normalizeCandidateRecord(candidate, { team: normalizedTeam, participantId: pid });
  const withdrawn = normalizedCandidate.status === CANDIDATE_STATUSES.WITHDRAWN;

  const roster = resolveTeamCommandersAndEvaluators({
    team: normalizedTeam,
    staff,
    races,
    assessmentsByRaceAndUid,
    arrivalsByRaceAndUid,
    summaries,
    generalNoteDocs
  });

  const visitedStations = collectOrderedVisitedStations({
    team: normalizedTeam,
    races,
    assessmentsByRaceAndUid,
    arrivalsByRaceAndUid,
    stationMap,
    catalogTypes,
    stationOrder,
    scheduleRows
  });

  // איסוף כלל מועמדי הצוות לצורך חישוב מיקום המועמד בצוות (לפי מעריכים קבועים בלבד)
  const candidateRecordsById = new Map();
  (Array.isArray(teamParticipants) ? teamParticipants : []).forEach(id => {
    const clean = String(id ?? '').trim();
    if (clean) candidateRecordsById.set(clean, normalizeCandidateRecord(null, { team: normalizedTeam, participantId: clean }));
  });
  (Array.isArray(candidates) ? candidates : []).forEach(rec => {
    if (rec?.team && pad2(rec.team) !== normalizedTeam) return;
    const clean = String(rec?.participantId ?? '').trim();
    if (clean) candidateRecordsById.set(clean, normalizeCandidateRecord(rec, { team: normalizedTeam, participantId: clean }));
  });
  if (pid && !candidateRecordsById.has(pid)) {
    candidateRecordsById.set(pid, normalizedCandidate);
  }

  const metricsByPid = new Map();
  for (const [id] of candidateRecordsById.entries()) {
    metricsByPid.set(
      id,
      computeCandidateCombinedMetrics(id, visitedStations, roster.regularEvaluators, assessmentsByRaceAndUid, arrivalsByRaceAndUid)
    );
  }

  const activeIds = [...candidateRecordsById.values()]
    .filter(rec => rec.status !== CANDIDATE_STATUSES.WITHDRAWN)
    .map(rec => rec.participantId);
  const rankedActive = activeIds
    .filter(id => metricsByPid.get(id)?.overallScore != null)
    .sort((a, b) => {
      const ma = metricsByPid.get(a);
      const mb = metricsByPid.get(b);
      const diff = roundMetric(mb.overallScore) - roundMetric(ma.overallScore);
      if (diff) return diff;
      if (mb.scoredStationCount !== ma.scoredStationCount) return mb.scoredStationCount - ma.scoredStationCount;
      return compareIds(a, b);
    });

  const rankIndex = !withdrawn ? rankedActive.indexOf(pid) : -1;
  const targetMetrics = metricsByPid.get(pid) || { overallScore: null, scoredStationCount: 0, traitStationValues: new Map() };

  // פירוט כל תחנה: שילוב מעריכים קבועים לחישוב הציון, והצגת מעריכים בחפיפה בנפרד (ללא שקלול)
  const stations = visitedStations.map(st => {
    const regularRows = roster.regularEvaluators.map(ev => buildEvaluatorStationRecord({
      participantId: pid,
      evaluator: ev,
      station: st,
      assessmentsByRaceAndUid,
      arrivalsByRaceAndUid
    }));
    const shadowingRows = roster.shadowingEvaluators.map(ev => buildEvaluatorStationRecord({
      participantId: pid,
      evaluator: ev,
      station: st,
      assessmentsByRaceAndUid,
      arrivalsByRaceAndUid
    }));

    const combinedScore = meanOf(regularRows.map(r => r.stationScore).filter(v => v != null));
    const combinedParams = st.params.map(param => ({
      id: param.id,
      name: param.name,
      score: meanOf(regularRows.map(r => r.scoresByTrait[param.id]).filter(v => v != null))
    }));
    let combinedMeasureText = '';
    const regMeasures = regularRows.map(r => r.primaryMeasureValue).filter(v => v != null);
    if (regMeasures.length > 0) {
      const avgMeasure = meanOf(regMeasures);
      combinedMeasureText = st.measure === 'place'
        ? (st.roundCount > 1 ? `מיקום ממוצע בסבבים: ${formatMetric(avgMeasure)}` : `מקום ${formatMetric(avgMeasure)}`)
        : `${formatMetric(avgMeasure)} ${st.measureLabel}`;
    }

    return {
      stationId: st.stationId,
      typeId: st.typeId,
      name: st.name,
      measure: st.measure,
      measureLabel: st.measureLabel,
      roundCount: st.roundCount,
      params: st.params,
      combinedScore,
      combinedParams,
      combinedMeasureText,
      regularEvaluators: regularRows,
      shadowingEvaluators: shadowingRows,
      evaluatorRows: [...regularRows, ...shadowingRows],
      hasAnyCandidateData: [...regularRows, ...shadowingRows].some(r => r.hasAnyData)
    };
  });

  // ממוצע אישי לכל מעריך (קבוע או חפיפה) לשם השוואה רוחבית מהירה בין המעריכים
  const evaluatorOveralls = roster.evaluators.map(ev => {
    const stationScores = stations.flatMap(st => {
      const row = st.evaluatorRows.find(r => r.evaluatorUid === ev.uid);
      return row?.stationScore != null ? [row.stationScore] : [];
    });
    return {
      uid: ev.uid,
      name: ev.name,
      roleLabel: ev.roleLabel,
      shadowing: ev.shadowing,
      overallScore: meanOf(stationScores),
      scoredStationCount: stationScores.length
    };
  });

  // ממוצעי מדדי הערכה בגיבוש (מבוסס מעריכים קבועים בלבד)
  const catalogTraitList = collectCatalogTraits(catalogTypes, stationMap, visitedStations);
  const traitAverages = catalogTraitList.map(trait => {
    const values = targetMetrics.traitStationValues.get(trait.id) || [];
    return {
      id: trait.id,
      name: trait.name,
      score: meanOf(values),
      stationCount: values.length
    };
  });

  // הערכות מסכמות (מפק״צ + מעריכים קבועים + מעריכי חפיפה מוצגים בנפרד ללא שקלול)
  const fields = summaryFields(formationTypeId);
  const summaryDocByUid = new Map();
  (Array.isArray(summaries) ? summaries : []).forEach(docItem => {
    if (docItem?.team && pad2(docItem.team) !== normalizedTeam) return;
    if (docItem?.evaluatorUid) summaryDocByUid.set(String(docItem.evaluatorUid), docItem);
  });

  const buildSummaryRow = member => {
    const docItem = summaryDocByUid.get(member.uid);
    const entry = normalizeSummaryEntry(docItem?.entries?.[pid]);
    return {
      uid: member.uid,
      name: member.name,
      role: member.role,
      roleLabel: member.roleLabel,
      shadowing: member.shadowing,
      hasData: summaryEntryHasData(entry),
      scores: Object.fromEntries(fields.map(f => [f.key, entry[f.key] ?? null])),
      note: entry.note.trim(),
      updatedAt: entry.updatedAt
    };
  };

  const summaryRows = [
    ...roster.operators.map(buildSummaryRow),
    ...roster.regularEvaluators.map(buildSummaryRow),
    ...roster.shadowingEvaluators.map(buildSummaryRow)
  ].filter(row => row.hasData || row.role === ROLES.OPERATOR || !row.shadowing);

  const nonShadowSummaryRows = summaryRows.filter(row => !row.shadowing && row.hasData);
  const summaryFieldAverages = fields.map(field => ({
    key: field.key,
    label: field.label,
    score: meanOf(nonShadowSummaryRows.map(row => row.scores[field.key]).filter(v => v != null)),
    authorCount: nonShadowSummaryRows.filter(row => row.scores[field.key] != null).length
  }));

  // הערות כלליות בגיבוש מכל מפקדי ומעריכי הצוות
  const generalNotes = [];
  (Array.isArray(generalNoteDocs) ? generalNoteDocs : []).forEach(docItem => {
    const authorUid = String(docItem?.authorUid ?? '').trim();
    const member = roster.byUid.get(authorUid) || null;
    normalizeNotes(docItem?.notes).forEach(note => {
      const uid = String(note.authorUid || authorUid);
      const resolved = roster.byUid.get(uid) || member;
      generalNotes.push({
        id: note.id,
        text: note.text,
        createdAt: note.createdAt || 0,
        updatedAt: note.updatedAt || 0,
        authorUid: uid,
        authorName: resolved?.name || note.authorName || uid || 'איש סגל',
        roleLabel: resolved?.roleLabel || 'סגל',
        shadowing: Boolean(resolved?.shadowing)
      });
    });
  });
  generalNotes.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  const openRecommendation = recommendation && recommendation.status === 'open'
    ? {
        reasonCode: recommendation.reasonCode || '',
        reasonLabel: dropoutReasonLabel(recommendation.reasonCode),
        details: String(recommendation.details || '').trim(),
        recommendedByName: String(recommendation.recommendedByName || 'מפק״צ')
      }
    : null;

  const cleanProfileValue = val => {
    const str = String(val ?? '').trim();
    return str && str !== '0' ? str : '';
  };

  return {
    team: normalizedTeam,
    participantId: pid,
    fullName: cleanProfileValue(normalizedCandidate.fullName || normalizedCandidate.firstName),
    profile: {
      fullName: cleanProfileValue(normalizedCandidate.fullName || normalizedCandidate.firstName),
      nationalId: cleanProfileValue(normalizedCandidate.nationalId),
      emergencyContactPhone: cleanProfileValue(normalizedCandidate.emergencyContactPhone),
      doctorClearance: normalizedCandidate.doctorClearance,
      doctorClearanceLabel: clearanceStatusLabel(normalizedCandidate.doctorClearance),
      medicClearance: normalizedCandidate.medicClearance,
      medicClearanceLabel: clearanceStatusLabel(normalizedCandidate.medicClearance)
    },
    status: normalizedCandidate.status,
    withdrawn,
    reasonLabel: normalizedCandidate.reasonLabel || '',
    openRecommendation,
    overallScore: targetMetrics.overallScore,
    scoredStationCount: targetMetrics.scoredStationCount,
    visitedStationCount: visitedStations.length,
    teamRank: rankIndex >= 0 ? rankIndex + 1 : null,
    rankedActiveCount: rankedActive.length,
    totalActiveCount: activeIds.length,
    roster: {
      operators: roster.operators,
      regularEvaluators: roster.regularEvaluators,
      shadowingEvaluators: roster.shadowingEvaluators
    },
    evaluatorOveralls,
    traitAverages,
    summaryEvaluation: {
      fields,
      averages: summaryFieldAverages,
      rows: summaryRows
    },
    generalNotes,
    stations
  };
}
