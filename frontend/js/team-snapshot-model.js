// =====================================================
//  team-snapshot-model.js — תמונת מצב צוותית למעריך (מודל טהור)
// =====================================================
// שכבת חישוב טהורה ללא DOM וללא Firebase.
// מבוססת אך ורק על ההערכות הפרטיות של המעריך המחובר ועל קטלוג התחנות של האירוע,
// ומשתמשת באותם כללי מיזוג של evaluation-model.js כדי לשמור על עקביות מלאה
// מול כרטיס המועמד והייצוא.

import {
  TRAITS, buildCandidateSummary, isGeneralStationRace, isGeneralStationType,
  normalizeNotes, stationAssessmentEntry, traitIdFor, traitNameFor
} from './evaluation-model.js';
import { CANDIDATE_STATUSES, normalizeCandidateRecord } from './formation-operations-model.js';

export const OVERALL_SCORE_STRATEGIES = Object.freeze({
  // ברירת מחדל: לכל תחנה שבה המועמד קיבל ציון 1–7 מחושב ציון התחנה,
  // והציון הכללי הוא משקל שווה (או משוקלל) על פני התחנות שהוערכו.
  EQUAL_STATIONS: 'equal_stations',
  // חלופה פרמטרית: ציון לכל מדד הערכה על פני תחנותיו, ואז שילוב בין המדדים.
  EQUAL_TRAITS: 'equal_traits'
});

export const DEFAULT_OVERALL_SCORE_STRATEGY = OVERALL_SCORE_STRATEGIES.EQUAL_STATIONS;

export const STATION_SORT_MODES = Object.freeze({
  AUTO: 'auto',
  SCORE: 'score',
  MEASURE: 'measure'
});

export function roundMetric(value, decimals = 2) {
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  const factor = 10 ** decimals;
  return Math.round((num + Number.EPSILON) * factor) / factor;
}

export function formatMetric(value, decimals = 2) {
  const rounded = roundMetric(value, decimals);
  if (rounded == null) return '—';
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(decimals).replace(/\.?0+$/, '');
}

function compareParticipantIds(a, b) {
  return String(a || '').localeCompare(String(b || ''), 'he', { numeric: true });
}

function weightedMean(items) {
  let weightedSum = 0;
  let totalWeight = 0;
  for (const { value, weight = 1 } of items) {
    const v = Number(value);
    const w = Number(weight);
    if (!Number.isFinite(v) || !Number.isFinite(w) || w <= 0) continue;
    weightedSum += v * w;
    totalWeight += w;
  }
  return totalWeight > 0 ? weightedSum / totalWeight : null;
}

// מספור שורות רציף ופשוט (1, 2, 3...) — ללא סימן '='. מועמדים בעלי אותו ציון
// מופיעים זה מעל זה והמעריך רואה ישירות שהציון זהה.
export function assignSequentialRanks(sortedItems) {
  return sortedItems.map((item, index) => ({
    ...item,
    rank: index + 1,
    tied: false,
    rankLabel: String(index + 1)
  }));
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

function collectCandidateDirectory({
  team,
  teamParticipants = [],
  candidates = [],
  races = [],
  assessmentsByRace = new Map(),
  arrivalsByRace = new Map(),
  showIdentity = false
}) {
  const byId = new Map();
  const register = (participantId, rawRecord = null) => {
    const id = String(participantId ?? '').trim();
    if (!id) return;
    if (!byId.has(id) || rawRecord) {
      const normalized = normalizeCandidateRecord(rawRecord || byId.get(id)?._raw || null, { team, participantId: id });
      const resolvedName = normalized.fullName && normalized.fullName !== '0' ? normalized.fullName : '';
      byId.set(id, {
        participantId: id,
        fullName: showIdentity ? resolvedName : '',
        status: normalized.status,
        withdrawn: normalized.status === CANDIDATE_STATUSES.WITHDRAWN,
        reasonCode: normalized.reasonCode || '',
        reasonLabel: normalized.reasonLabel || '',
        _raw: rawRecord || byId.get(id)?._raw || null
      });
    }
  };

  (Array.isArray(teamParticipants) ? teamParticipants : []).forEach(pid => register(pid));
  (Array.isArray(candidates) ? candidates : []).forEach(record => register(record?.participantId, record));
  (Array.isArray(races) ? races : []).forEach(race => {
    (Array.isArray(race?.participantIds) ? race.participantIds : []).forEach(pid => register(pid));
    (Array.isArray(race?.tags) ? race.tags : []).forEach(tag => register(tag?.participantId));
    const assessment = assessmentsByRace?.get?.(String(race?.id)) || assessmentsByRace?.[race?.id];
    Object.keys(assessment?.entries || {}).forEach(pid => register(pid));
    const arrival = arrivalsByRace?.get?.(String(race?.id)) || arrivalsByRace?.[race?.id];
    (Array.isArray(arrival?.order) ? arrival.order : []).forEach(pid => register(pid));
  });

  return [...byId.values()]
    .map(({ _raw, ...clean }) => clean)
    .sort((a, b) => compareParticipantIds(a.participantId, b.participantId));
}

// שכבת מיזוג לא־הרסנית לספירות מקומיות (localReps) שטרם נשטפו ל-Firestore
function overlayLiveReps(assessmentsByRace, liveRepsRaceId, liveRepsByPid, evaluatorUid = '') {
  const map = new Map();
  if (typeof assessmentsByRace?.forEach === 'function') {
    assessmentsByRace.forEach((value, key) => map.set(String(key), value));
  } else if (assessmentsByRace && typeof assessmentsByRace === 'object') {
    Object.entries(assessmentsByRace).forEach(([key, value]) => map.set(String(key), value));
  }
  const raceId = String(liveRepsRaceId || '');
  const liveEntries = liveRepsByPid && typeof liveRepsByPid === 'object' ? Object.entries(liveRepsByPid) : [];
  if (!raceId || !liveEntries.length) return map;

  const base = map.get(raceId) || { evaluatorUid: String(evaluatorUid || ''), entries: {} };
  const nextEntries = { ...(base.entries || {}) };
  let changed = false;
  for (const [pid, rawCount] of liveEntries) {
    const count = Number(rawCount);
    if (!Number.isFinite(count) || count < 0) continue;
    const prev = nextEntries[String(pid)] || { scores: {}, comments: [], repTimes: [] };
    if (prev.measurement !== count) {
      nextEntries[String(pid)] = { ...prev, measurement: count, measurementCleared: false };
      changed = true;
    }
  }
  if (changed) map.set(raceId, { ...base, entries: nextEntries });
  return map;
}

function sortedStationRaces(races) {
  return (Array.isArray(races) ? races : [])
    .filter(race => race?.id != null)
    .slice()
    .sort((a, b) => Number(a.round || 0) - Number(b.round || 0) || String(a.id).localeCompare(String(b.id)));
}

function buildPlaceMeasureSummary(participantId, realRaces, arrivalsByRace) {
  const roundDetails = realRaces.map(race => {
    const arrival = arrivalsByRace?.get?.(String(race.id)) || arrivalsByRace?.[race.id] || null;
    const order = Array.isArray(arrival?.order) ? arrival.order.map(String) : [];
    const idx = order.indexOf(String(participantId));
    return {
      raceId: String(race.id),
      round: Number(race.round || 1),
      status: String(race.status || ''),
      place: idx >= 0 ? idx + 1 : null,
      placedCount: order.length
    };
  });
  const placed = roundDetails.filter(item => item.place != null);
  if (!placed.length) return { measureSummary: null, roundDetails };

  const places = placed.map(item => item.place);
  const averagePlace = places.reduce((sum, value) => sum + value, 0) / places.length;
  const bestPlace = Math.min(...places);
  const singleRound = realRaces.length <= 1 && placed.length === 1;
  const unitLabel = singleRound ? 'מקום' : 'מיקום ממוצע בסבבים';
  return {
    roundDetails,
    measureSummary: {
      kind: 'place',
      direction: 'asc',
      primaryValue: averagePlace,
      averagePlace,
      bestPlace,
      roundsCount: placed.length,
      totalRounds: realRaces.length,
      unitLabel,
      display: singleRound ? `מקום ${placed[0].place}` : `מיקום ממוצע בסבבים: ${formatMetric(averagePlace)}`,
      subDisplay: realRaces.length > 1 ? `${placed.length}/${realRaces.length} סבבים` : ''
    }
  };
}

function buildRepsMeasureSummary({ participantId, roundless, orderedRaces, realRaces, assessmentsByRace, evaluatorUid, measureLabel }) {
  const targetRaces = roundless
    ? orderedRaces.filter(race => isGeneralStationRace(race) ||
        stationAssessmentEntry({ races: orderedRaces, assessmentsByRace, race, participantId, evaluatorUid }).measurement != null)
    : realRaces;

  const roundDetails = targetRaces.map(race => {
    const entry = stationAssessmentEntry({
      races: orderedRaces, assessmentsByRace, race, participantId, evaluatorUid
    });
    return {
      raceId: String(race.id),
      round: Number(race.round || 0),
      status: String(race.status || ''),
      measurement: entry.measurement,
      manual: entry.measurementManual === true
    };
  });
  const measured = roundDetails.filter(item => item.measurement != null);
  if (!measured.length) return { measureSummary: null, roundDetails };

  const totalReps = measured.reduce((sum, item) => sum + Number(item.measurement), 0);
  const averageReps = totalReps / measured.length;
  const multiRound = !roundless && realRaces.length > 1;
  return {
    roundDetails,
    measureSummary: {
      kind: 'reps',
      direction: 'desc',
      primaryValue: totalReps,
      totalReps,
      averageReps,
      roundsCount: measured.length,
      totalRounds: roundless ? 1 : realRaces.length,
      display: multiRound ? `סה״כ ${formatMetric(totalReps)}` : `${formatMetric(totalReps)} ${measureLabel}`,
      subDisplay: multiRound ? `${measured.length}/${realRaces.length} סבבים` : ''
    }
  };
}

function compareMeasureValues(aSummary, bSummary) {
  const aHas = aSummary != null && Number.isFinite(aSummary.primaryValue);
  const bHas = bSummary != null && Number.isFinite(bSummary.primaryValue);
  if (!aHas && !bHas) return 0;
  if (!aHas) return 1;
  if (!bHas) return -1;
  const aVal = roundMetric(aSummary.primaryValue);
  const bVal = roundMetric(bSummary.primaryValue);
  if (aVal === bVal) return (bSummary.roundsCount || 0) - (aSummary.roundsCount || 0);
  return aSummary.direction === 'asc' ? aVal - bVal : bVal - aVal;
}

export function buildStationSnapshot({
  team = '',
  stationId = '',
  stationType = null,
  teamParticipants = [],
  candidates = [],
  races = [],
  assessmentsByRace = new Map(),
  arrivalsByRace = new Map(),
  liveRepsRaceId = '',
  liveRepsByPid = {},
  evaluatorUid = '',
  sortBy = STATION_SORT_MODES.AUTO,
  showIdentity = false
} = {}) {
  const measure = String(stationType?.measure || 'none');
  const roundless = isGeneralStationType(stationType);
  const quantitative = measure === 'place' || measure === 'reps';
  const measureLabel = measure === 'place'
    ? 'סדר הגעה'
    : (measure === 'reps' ? String(stationType?.measureLabel || 'מספר חזרות') : '');
  const params = normalizeStationParams(stationType);
  const effectiveAssessments = overlayLiveReps(assessmentsByRace, liveRepsRaceId, liveRepsByPid, evaluatorUid);
  const orderedRaces = sortedStationRaces(races);
  const realRaces = orderedRaces.filter(race => !isGeneralStationRace(race));
  const directory = collectCandidateDirectory({
    team, teamParticipants, candidates, races: orderedRaces,
    assessmentsByRace: effectiveAssessments, arrivalsByRace, showIdentity
  });

  const rows = directory.map(person => {
    const entry = stationAssessmentEntry({
      races: orderedRaces,
      assessmentsByRace: effectiveAssessments,
      participantId: person.participantId,
      evaluatorUid
    });
    const paramScores = params
      .map(param => ({ id: param.id, name: param.name, score: entry.scores[param.id] ?? null }))
      .filter(item => item.score != null);
    const fallbackScores = !params.length
      ? Object.entries(entry.scores).map(([id, score]) => ({ id, name: traitNameFor(id), score }))
      : [];
    const activeScores = paramScores.length ? paramScores : fallbackScores;
    const traitMean = activeScores.length
      ? activeScores.reduce((sum, item) => sum + Number(item.score), 0) / activeScores.length
      : null;

    const measureData = measure === 'place'
      ? buildPlaceMeasureSummary(person.participantId, realRaces, arrivalsByRace)
      : measure === 'reps'
        ? buildRepsMeasureSummary({
            participantId: person.participantId, roundless, orderedRaces, realRaces,
            assessmentsByRace: effectiveAssessments, evaluatorUid, measureLabel
          })
        : { measureSummary: null, roundDetails: [] };

    return {
      ...person,
      scores: { ...entry.scores },
      paramScores: params.map(param => ({
        id: param.id,
        name: param.name,
        score: entry.scores[param.id] ?? null
      })),
      traitMean,
      scoredTraitCount: activeScores.length,
      expectedTraitCount: params.length,
      measureSummary: measureData.measureSummary,
      roundDetails: measureData.roundDetails,
      comments: entry.comments,
      commentCount: entry.comments.length,
      hasScore: traitMean != null,
      hasMeasure: measureData.measureSummary != null,
      hasAnyData: traitMean != null || measureData.measureSummary != null || entry.comments.length > 0
    };
  });

  const activePool = rows.filter(row => !row.withdrawn);
  const withdrawnRows = rows.filter(row => row.withdrawn);
  const anyScoreInPool = activePool.some(row => row.hasScore);
  const anyMeasureInPool = activePool.some(row => row.hasMeasure);

  // בתחנות שסופרים סדרי הגעה או חזרות/סבבים — המדידה הכמותית היא בסיס הדירוג בתחנה
  const availableSorts = [];
  if (quantitative) {
    availableSorts.push({ id: STATION_SORT_MODES.MEASURE, label: measureLabel });
  }
  if (params.length > 0 || anyScoreInPool) {
    availableSorts.push({ id: STATION_SORT_MODES.SCORE, label: params.length > 1 ? 'ציון מדדים' : (params[0]?.name || 'ציון הערכה') });
    if (params.length > 1) {
      params.forEach(param => availableSorts.push({ id: `trait:${param.id}`, label: param.name }));
    }
  }

  let effectiveSort = sortBy;
  if (effectiveSort === STATION_SORT_MODES.AUTO) {
    if (quantitative) {
      effectiveSort = (anyMeasureInPool || !anyScoreInPool) ? STATION_SORT_MODES.MEASURE : STATION_SORT_MODES.SCORE;
    } else {
      effectiveSort = STATION_SORT_MODES.SCORE;
    }
  }
  if (effectiveSort.startsWith('trait:')) {
    const traitId = effectiveSort.slice('trait:'.length);
    if (!params.some(param => param.id === traitId)) effectiveSort = quantitative ? STATION_SORT_MODES.MEASURE : STATION_SORT_MODES.SCORE;
  } else if (effectiveSort === STATION_SORT_MODES.MEASURE && !quantitative) {
    effectiveSort = STATION_SORT_MODES.SCORE;
  } else if (effectiveSort === STATION_SORT_MODES.SCORE && !params.length && !anyScoreInPool && quantitative && anyMeasureInPool) {
    effectiveSort = STATION_SORT_MODES.MEASURE;
  }

  const focusedTraitId = effectiveSort.startsWith('trait:') ? effectiveSort.slice('trait:'.length) : '';
  const isRankable = row => {
    if (focusedTraitId) return row.scores[focusedTraitId] != null;
    if (effectiveSort === STATION_SORT_MODES.MEASURE) return row.hasMeasure;
    return row.hasScore;
  };

  const compareRows = (a, b) => {
    if (focusedTraitId) {
      const diff = roundMetric(b.scores[focusedTraitId]) - roundMetric(a.scores[focusedTraitId]);
      if (diff) return diff;
      const mDiff = compareMeasureValues(a.measureSummary, b.measureSummary);
      if (mDiff) return mDiff;
      if (a.hasScore && b.hasScore) {
        const meanDiff = roundMetric(b.traitMean) - roundMetric(a.traitMean);
        if (meanDiff) return meanDiff;
      }
      return compareParticipantIds(a.participantId, b.participantId);
    }
    if (effectiveSort === STATION_SORT_MODES.MEASURE) {
      const mDiff = compareMeasureValues(a.measureSummary, b.measureSummary);
      if (mDiff) return mDiff;
      if (a.hasScore !== b.hasScore) return a.hasScore ? -1 : 1;
      if (a.hasScore && b.hasScore) {
        const sDiff = roundMetric(b.traitMean) - roundMetric(a.traitMean);
        if (sDiff) return sDiff;
      }
      return compareParticipantIds(a.participantId, b.participantId);
    }
    const sDiff = roundMetric(b.traitMean) - roundMetric(a.traitMean);
    if (sDiff) return sDiff;
    if (b.scoredTraitCount !== a.scoredTraitCount) return b.scoredTraitCount - a.scoredTraitCount;
    const mDiff = compareMeasureValues(a.measureSummary, b.measureSummary);
    if (mDiff) return mDiff;
    return compareParticipantIds(a.participantId, b.participantId);
  };

  const ranked = assignSequentialRanks(
    activePool.filter(isRankable).sort(compareRows)
  );

  const unranked = activePool
    .filter(row => !isRankable(row))
    .map(row => ({
      ...row,
      rank: null,
      tied: false,
      rankLabel: '—',
      unrankedReason: focusedTraitId && (row.hasScore || row.hasMeasure)
        ? 'ללא ציון במדד שנבחר'
        : effectiveSort === STATION_SORT_MODES.MEASURE && row.hasScore
          ? 'ציון בלבד (טרם נרשמה מדידה)'
          : effectiveSort === STATION_SORT_MODES.SCORE && row.hasMeasure
            ? 'מדידה בלבד (טרם ניתן ציון)'
            : row.commentCount > 0
              ? 'הערות בלבד'
              : 'טרם הוערך בתחנה'
    }))
    .sort((a, b) => {
      const mDiff = compareMeasureValues(a.measureSummary, b.measureSummary);
      if (mDiff) return mDiff;
      if (a.hasScore !== b.hasScore) return a.hasScore ? -1 : 1;
      if (a.hasScore && b.hasScore) {
        const sDiff = roundMetric(b.traitMean) - roundMetric(a.traitMean);
        if (sDiff) return sDiff;
      }
      if (b.commentCount !== a.commentCount) return b.commentCount - a.commentCount;
      return compareParticipantIds(a.participantId, b.participantId);
    });

  const withdrawn = withdrawnRows
    .map(row => ({ ...row, rank: null, tied: false, rankLabel: '—' }))
    .sort((a, b) => {
      if (quantitative) {
        const mDiff = compareMeasureValues(a.measureSummary, b.measureSummary);
        if (mDiff) return mDiff;
      }
      if (a.hasScore && b.hasScore) {
        const diff = roundMetric(b.traitMean) - roundMetric(a.traitMean);
        if (diff) return diff;
      } else if (a.hasScore !== b.hasScore) {
        return a.hasScore ? -1 : 1;
      }
      return compareParticipantIds(a.participantId, b.participantId);
    });

  const focusedTraitName = focusedTraitId
    ? (params.find(p => p.id === focusedTraitId)?.name || traitNameFor(focusedTraitId))
    : '';
  const basisDescription = focusedTraitId
    ? `דירוג לפי "${focusedTraitName}" (1–7)${quantitative ? `, שובר שוויון: ${measureLabel}` : ''}`
    : effectiveSort === STATION_SORT_MODES.MEASURE
      ? `דירוג לפי ${measure === 'place' ? (realRaces.length > 1 ? 'מיקום ממוצע בסבבים (נמוך = מוביל)' : 'סדר הגעה בתחנה (נמוך = מוביל)') : `${measureLabel} בתחנה`}${params.length ? ', שובר שוויון: ציון מדדים' : ''}`
      : `דירוג לפי ${params.length > 1 ? 'ציוני מדדי התחנה' : (params[0]?.name || 'ציון הערכה')} (1–7)${quantitative ? `, שובר שוויון: ${measureLabel}` : ''}`;

  return {
    team: String(team || ''),
    stationId: String(stationId || ''),
    stationName: String(stationType?.name || (stationId ? `תחנה ${Number(stationId) || stationId}` : '')),
    measure,
    measureLabel,
    quantitative,
    roundless,
    params,
    roundCount: realRaces.length,
    effectiveSort,
    availableSorts,
    basisDescription,
    ranked,
    unranked,
    withdrawn,
    counts: {
      total: rows.length,
      active: rows.length - rows.filter(r => r.withdrawn).length,
      ranked: ranked.length,
      unranked: unranked.length,
      withdrawn: rows.filter(r => r.withdrawn).length
    }
  };
}

// חישוב ציון כללי פרמטרי של מועמד בגיבוש (ללא ערבוב יחידות של הקפות/מקומות עם ציוני 1–7).
export function computeOverallFormationScore(summary, {
  strategy = DEFAULT_OVERALL_SCORE_STRATEGY,
  weights = null
} = {}) {
  const stationWeights = weights?.stations || {};
  const traitWeights = weights?.traits || {};
  const scoredStations = (Array.isArray(summary?.stations) ? summary.stations : []).flatMap(station => {
    const entries = Object.entries(station.scores || {});
    if (!entries.length) return [];
    const stationScore = weightedMean(entries.map(([traitId, value]) => ({
      value,
      weight: traitWeights[traitId] ?? 1
    })));
    if (stationScore == null) return [];
    const weight = stationWeights[station.typeId] ?? stationWeights[station.stationId] ?? 1;
    return [{ station, stationScore, weight }];
  });

  if (!scoredStations.length) {
    return { score: null, scoredStationCount: 0, scoredTraitCount: 0, stationScores: new Map() };
  }

  const stationScores = new Map(scoredStations.map(item => [item.station.key, item.stationScore]));
  const traitEntries = Object.entries(summary?.traitAverages || {});

  if (strategy === OVERALL_SCORE_STRATEGIES.EQUAL_TRAITS) {
    const score = weightedMean(traitEntries.map(([traitId, info]) => ({
      value: info?.value,
      weight: traitWeights[traitId] ?? 1
    })));
    return {
      score,
      scoredStationCount: scoredStations.length,
      scoredTraitCount: traitEntries.length,
      stationScores
    };
  }

  // ברירת מחדל: EQUAL_STATIONS — משקל שווה (או משוקלל בפרמטר) לכל תחנה שהוערכה
  const score = weightedMean(scoredStations.map(item => ({
    value: item.stationScore,
    weight: item.weight
  })));
  return {
    score,
    scoredStationCount: scoredStations.length,
    scoredTraitCount: traitEntries.length,
    stationScores
  };
}

function collectCatalogTraits(catalogTypes = {}, stationMap = {}, summaries = []) {
  const traits = [];
  const seen = new Set();
  const add = (id, name) => {
    const cleanId = String(id || '').trim();
    if (!cleanId || seen.has(cleanId)) return;
    seen.add(cleanId);
    traits.push({ id: cleanId, name: String(name || traitNameFor(cleanId) || cleanId).trim() });
  };

  const mappedTypeIds = Object.keys(stationMap || {})
    .sort((a, b) => Number(a) - Number(b))
    .map(slot => stationMap[slot])
    .filter(Boolean);
  const typeIds = [...new Set([...mappedTypeIds, ...Object.keys(catalogTypes || {})])];
  typeIds.forEach(typeId => {
    normalizeStationParams(catalogTypes?.[typeId]).forEach(param => add(param.id, param.name));
  });

  summaries.forEach(summary => {
    Object.keys(summary?.traitAverages || {}).forEach(traitId => add(traitId, traitNameFor(traitId)));
  });
  if (!traits.length) {
    TRAITS.forEach(trait => add(trait.id, trait.name));
  }
  return traits;
}

function lookupGeneralNotes(generalNotesByPid, participantId) {
  const pid = String(participantId || '');
  const raw = typeof generalNotesByPid?.get === 'function'
    ? generalNotesByPid.get(pid)
    : generalNotesByPid?.[pid];
  return normalizeNotes(raw);
}

function raceHasAnyEvaluatorData(race, effectiveAssessments, arrivalsByRace) {
  const raceId = String(race?.id ?? '');
  const assessment = effectiveAssessments?.get?.(raceId) || effectiveAssessments?.[raceId];
  const entries = Object.values(assessment?.entries || {});
  const hasEntryData = entries.some(entry =>
    Object.keys(entry?.scores || {}).length > 0 ||
    entry?.measurement != null ||
    (Array.isArray(entry?.comments) && entry.comments.length > 0)
  );
  if (hasEntryData) return true;
  if (Array.isArray(race?.tags) && race.tags.some(tag =>
    Object.keys(tag?.scores || {}).length > 0 ||
    (Array.isArray(tag?.comments) && tag.comments.length > 0)
  )) return true;
  const arrival = arrivalsByRace?.get?.(raceId) || arrivalsByRace?.[raceId];
  return Array.isArray(arrival?.order) && arrival.order.length > 0;
}

function collectVisitedStations({ races = [], effectiveAssessments, arrivalsByRace, stationTypeForRace }) {
  const byStation = new Map();
  (Array.isArray(races) ? races : []).forEach(race => {
    const stationId = String(race?.station ?? '').trim();
    if (!stationId) return;
    if (!byStation.has(stationId)) byStation.set(stationId, []);
    byStation.get(stationId).push(race);
  });

  const visitedStationIds = new Set();
  const visitedNumericStations = [];

  [...byStation.keys()]
    .sort((a, b) => Number(a) - Number(b) || a.localeCompare(b))
    .forEach(stationId => {
      const stationRaces = sortedStationRaces(byStation.get(stationId));
      const realRaces = stationRaces.filter(race => !isGeneralStationRace(race));
      const hasRealRound = realRaces.length > 0;
      const hasData = stationRaces.some(race => raceHasAnyEvaluatorData(race, effectiveAssessments, arrivalsByRace));
      if (!hasRealRound && !hasData) return;

      visitedStationIds.add(stationId);
      const stationType = stationTypeForRace(stationRaces[0]) || null;
      const typeId = String(stationType?.id || stationId);
      const stationName = String(stationType?.name || (stationId ? `תחנה ${Number(stationId) || stationId}` : ''));
      const params = normalizeStationParams(stationType);
      const measure = String(stationType?.measure || 'none');
      const measureLabel = measure === 'place'
        ? 'סדר הגעה'
        : (measure === 'reps' ? String(stationType?.measureLabel || 'מספר חזרות') : '');
      const requiresTraitScores = params.length > 0;
      const requiresQuantitativeOnly = !requiresTraitScores && (measure === 'place' || measure === 'reps');
      if (!requiresTraitScores && !requiresQuantitativeOnly) return;

      visitedNumericStations.push({
        key: `${stationId}:${typeId}`,
        stationId,
        typeId,
        name: stationName,
        params,
        measure,
        measureLabel,
        requiresTraitScores,
        requiresQuantitativeOnly,
        stationRaces,
        realRaces
      });
    });

  const visitedRaces = (Array.isArray(races) ? races : []).filter(race =>
    visitedStationIds.has(String(race?.station ?? '').trim())
  );
  return { visitedRaces, visitedNumericStations };
}

function findCandidateMissingNumericStations({
  participantId,
  visitedNumericStations,
  effectiveAssessments,
  arrivalsByRace,
  evaluatorUid
}) {
  const pid = String(participantId || '');
  const missing = [];
  for (const vs of visitedNumericStations) {
    if (vs.requiresTraitScores) {
      const entry = stationAssessmentEntry({
        races: vs.stationRaces,
        assessmentsByRace: effectiveAssessments,
        participantId: pid,
        evaluatorUid
      });
      const missingParams = vs.params.filter(param => entry.scores[param.id] == null);
      if (missingParams.length > 0) {
        missing.push({
          key: vs.key,
          stationId: vs.stationId,
          typeId: vs.typeId,
          name: vs.name,
          kind: missingParams.length === vs.params.length ? 'missing' : 'partial',
          missingParamIds: missingParams.map(param => param.id),
          missingParamNames: missingParams.map(param => param.name),
          scoredCount: vs.params.length - missingParams.length,
          expectedCount: vs.params.length
        });
      }
      continue;
    }

    // תחנה כמותית ללא מדדי 1–7: הניקוד המספרי הוא המדידה עצמה
    const hasMeasure = vs.measure === 'place'
      ? vs.realRaces.some(race => {
          const arrival = arrivalsByRace?.get?.(String(race.id)) || arrivalsByRace?.[race.id];
          return Array.isArray(arrival?.order) && arrival.order.map(String).includes(pid);
        })
      : vs.stationRaces.some(race => stationAssessmentEntry({
          races: vs.stationRaces,
          assessmentsByRace: effectiveAssessments,
          race,
          participantId: pid,
          evaluatorUid
        }).measurement != null);

    if (!hasMeasure) {
      missing.push({
        key: vs.key,
        stationId: vs.stationId,
        typeId: vs.typeId,
        name: vs.name,
        kind: 'missing',
        missingParamIds: [],
        missingParamNames: vs.measureLabel ? [vs.measureLabel] : [],
        scoredCount: 0,
        expectedCount: 1
      });
    }
  }
  return missing;
}

export function buildFormationSnapshot({
  team = '',
  stationMap = {},
  catalogTypes = {},
  stationTypeForRace = () => null,
  teamParticipants = [],
  candidates = [],
  races = [],
  assessmentsByRace = new Map(),
  arrivalsByRace = new Map(),
  generalNotesByPid = new Map(),
  liveRepsRaceId = '',
  liveRepsByPid = {},
  evaluatorUid = '',
  focusTraitId = 'overall',
  overallStrategy = DEFAULT_OVERALL_SCORE_STRATEGY,
  weights = null,
  showIdentity = false
} = {}) {
  const effectiveAssessments = overlayLiveReps(assessmentsByRace, liveRepsRaceId, liveRepsByPid, evaluatorUid);
  const { visitedRaces, visitedNumericStations } = collectVisitedStations({
    races,
    effectiveAssessments,
    arrivalsByRace,
    stationTypeForRace
  });
  const directory = collectCandidateDirectory({
    team, teamParticipants, candidates, races: visitedRaces,
    assessmentsByRace: effectiveAssessments, arrivalsByRace, showIdentity
  });

  const rawCandidates = directory.map(person => {
    const summary = buildCandidateSummary({
      participantId: person.participantId,
      races: visitedRaces,
      assessmentsByRace: effectiveAssessments,
      arrivalsByRace,
      stationTypeForRace,
      evaluatorUid
    });
    const overall = computeOverallFormationScore(summary, { strategy: overallStrategy, weights });
    return { person, summary, overall };
  });

  const traits = collectCatalogTraits(
    catalogTypes,
    stationMap,
    rawCandidates.map(item => item.summary)
  );
  const validFocus = focusTraitId !== 'overall' && traits.some(t => t.id === focusTraitId)
    ? focusTraitId
    : 'overall';

  const teamScoredStationKeys = new Set();
  const teamTraitStationKeys = new Map(traits.map(t => [t.id, new Set()]));
  rawCandidates.forEach(({ summary }) => {
    summary.stations.forEach(station => {
      const scoreKeys = Object.keys(station.scores || {});
      if (scoreKeys.length > 0) teamScoredStationKeys.add(station.key);
      scoreKeys.forEach(traitId => {
        if (!teamTraitStationKeys.has(traitId)) teamTraitStationKeys.set(traitId, new Set());
        teamTraitStationKeys.get(traitId).add(station.key);
      });
    });
  });

  const denominatorStations = validFocus === 'overall'
    ? teamScoredStationKeys.size
    : (teamTraitStationKeys.get(validFocus)?.size || 0);

  const rows = rawCandidates.map(({ person, summary, overall }) => {
    const traitInfo = validFocus === 'overall' ? null : (summary.traitAverages[validFocus] || null);
    const rankingValue = validFocus === 'overall' ? overall.score : (traitInfo?.value ?? null);
    const coverageCount = validFocus === 'overall'
      ? overall.scoredStationCount
      : (traitInfo?.stationCount || 0);
    // בתמונת מצב בגיבוש עד כה מוצגים ציונים ומדידות של תחנות בלבד (ללא הערות תחנה),
    // והערות כלליות לכל הגיבוש מוצגות בנפרד.
    const generalNotes = lookupGeneralNotes(generalNotesByPid, person.participantId);
    const missingNumericStations = findCandidateMissingNumericStations({
      participantId: person.participantId,
      visitedNumericStations,
      effectiveAssessments,
      arrivalsByRace,
      evaluatorUid
    });
    const missingByStationId = new Map(missingNumericStations.map(item => [item.stationId, item]));
    const existingStationIds = new Set();

    const stationDetails = summary.stations.map(station => {
      existingStationIds.add(String(station.stationId));
      const stationScore = overall.stationScores.get(station.key) ?? null;
      const paramScores = Object.entries(station.scores || {}).map(([id, score]) => ({
        id,
        name: (station.params || []).find(p => traitIdFor(p) === id)?.name || traitNameFor(id),
        score
      }));
      let measureText = '';
      if (station.measure === 'place') {
        const placed = station.rounds.filter(r => r.place != null);
        if (placed.length === 1 && station.rounds.length <= 1) measureText = `מקום ${placed[0].place}`;
        else if (placed.length > 0) {
          const avg = placed.reduce((s, r) => s + r.place, 0) / placed.length;
          measureText = `מיקום ממוצע בסבבים: ${formatMetric(avg)} (${placed.length} סבבים)`;
        }
      } else if (station.measure === 'reps') {
        const measured = station.rounds.filter(r => r.measurement != null);
        if (measured.length > 0) {
          const sum = measured.reduce((s, r) => s + Number(r.measurement), 0);
          measureText = measured.length > 1
            ? `סה״כ ${formatMetric(sum)} (${measured.length} סבבים)`
            : `${formatMetric(sum)} ${station.measureLabel}`;
        }
      }
      const missingInfo = missingByStationId.get(String(station.stationId)) || null;
      return {
        key: station.key,
        stationId: station.stationId,
        typeId: station.typeId,
        name: station.name,
        stationScore,
        focusedTraitScore: validFocus === 'overall' ? null : (station.scores?.[validFocus] ?? null),
        paramScores,
        measureText,
        missingNumeric: Boolean(missingInfo),
        missingKind: missingInfo?.kind || '',
        missingParamNames: missingInfo?.missingParamNames || []
      };
    });

    // הוספת תחנות שהצוות כבר עבר בהן אך המועמד טרם קיבל בהן ניקוד בכלל
    missingNumericStations.forEach(item => {
      if (existingStationIds.has(String(item.stationId))) return;
      stationDetails.push({
        key: item.key,
        stationId: item.stationId,
        typeId: item.typeId,
        name: item.name,
        stationScore: null,
        focusedTraitScore: null,
        paramScores: [],
        measureText: '',
        missingNumeric: true,
        missingKind: item.kind,
        missingParamNames: item.missingParamNames
      });
    });
    stationDetails.sort((a, b) => Number(a.stationId) - Number(b.stationId) || String(a.stationId).localeCompare(String(b.stationId)));

    const hasOtherActivity = summary.stations.length > 0 || generalNotes.length > 0;
    const partialCoverage = rankingValue != null && denominatorStations > 1 && coverageCount < denominatorStations;

    return {
      ...person,
      rankingValue,
      coverageCount,
      denominatorStations,
      coverageLabel: coverageCount > 0
        ? (denominatorStations > 0 ? `${coverageCount}/${denominatorStations} תחנות` : `${coverageCount} תחנות`)
        : '0 תחנות',
      partialCoverage,
      overallScore: overall.score,
      scoredStationCount: overall.scoredStationCount,
      traitAverages: summary.traitAverages,
      stations: stationDetails,
      missingNumericStations,
      missingNumericCount: missingNumericStations.length,
      generalNotes,
      generalNoteCount: generalNotes.length,
      totalTouchedStations: summary.stations.length,
      hasOtherActivity
    };
  });

  const activePool = rows.filter(row => !row.withdrawn);
  const withdrawnRows = rows.filter(row => row.withdrawn);

  const missingByStation = visitedNumericStations.flatMap(vs => {
    const missingCandidates = activePool.flatMap(row => {
      const hit = row.missingNumericStations.find(item => item.stationId === vs.stationId);
      if (!hit) return [];
      return [{
        participantId: row.participantId,
        fullName: row.fullName,
        kind: hit.kind,
        missingParamNames: hit.missingParamNames
      }];
    });
    if (!missingCandidates.length) return [];
    return [{
      key: vs.key,
      stationId: vs.stationId,
      typeId: vs.typeId,
      name: vs.name,
      missingCandidates,
      missingCount: missingCandidates.length
    }];
  });
  const missingNumericSummary = {
    visitedNumericStationCount: visitedNumericStations.length,
    candidatesWithMissingCount: activePool.filter(row => row.missingNumericCount > 0).length,
    totalMissingCount: activePool.reduce((sum, row) => sum + row.missingNumericCount, 0),
    byStation: missingByStation
  };

  const compareRanked = (a, b) => {
    const diff = roundMetric(b.rankingValue) - roundMetric(a.rankingValue);
    if (diff) return diff;
    if (b.coverageCount !== a.coverageCount) return b.coverageCount - a.coverageCount;
    return compareParticipantIds(a.participantId, b.participantId);
  };

  const ranked = assignSequentialRanks(
    activePool.filter(row => row.rankingValue != null).sort(compareRanked)
  );

  const unranked = activePool
    .filter(row => row.rankingValue == null)
    .map(row => ({
      ...row,
      rank: null,
      tied: false,
      rankLabel: '—',
      unrankedReason: validFocus !== 'overall' && row.scoredStationCount > 0
        ? 'טרם הוערך במדד זה'
        : row.hasOtherActivity
          ? 'ללא ציון 1–7 עדיין'
          : 'טרם הוערך בגיבוש'
    }))
    .sort((a, b) => {
      if (b.scoredStationCount !== a.scoredStationCount) return b.scoredStationCount - a.scoredStationCount;
      if (b.totalTouchedStations !== a.totalTouchedStations) return b.totalTouchedStations - a.totalTouchedStations;
      if (b.generalNoteCount !== a.generalNoteCount) return b.generalNoteCount - a.generalNoteCount;
      return compareParticipantIds(a.participantId, b.participantId);
    });

  const withdrawn = withdrawnRows
    .map(row => ({ ...row, rank: null, tied: false, rankLabel: '—' }))
    .sort((a, b) => {
      if (a.rankingValue != null && b.rankingValue != null) return compareRanked(a, b);
      if (a.rankingValue != null) return -1;
      if (b.rankingValue != null) return 1;
      return compareParticipantIds(a.participantId, b.participantId);
    });

  const focusedTraitName = validFocus === 'overall'
    ? ''
    : (traits.find(t => t.id === validFocus)?.name || traitNameFor(validFocus));
  const strategyText = overallStrategy === OVERALL_SCORE_STRATEGIES.EQUAL_TRAITS
    ? 'שילוב שווה בין מדדי ההערכה'
    : 'משקל שווה לכל תחנה שהוערכה (1–7)';
  const basisDescription = validFocus === 'overall'
    ? `דירוג כללי (${strategyText}) · הוערכו עד כה ${teamScoredStationKeys.size} תחנות בצוות`
    : `דירוג במדד "${focusedTraitName}" (משקל שווה לכל תחנה) · הוערך ב־${denominatorStations} תחנות בצוות`;

  return {
    team: String(team || ''),
    focusTraitId: validFocus,
    overallStrategy,
    traits,
    activeScoredStationCount: teamScoredStationKeys.size,
    visitedNumericStationCount: visitedNumericStations.length,
    missingNumericSummary,
    denominatorStations,
    basisDescription,
    ranked,
    unranked,
    withdrawn,
    counts: {
      total: rows.length,
      active: rows.length - rows.filter(r => r.withdrawn).length,
      ranked: ranked.length,
      unranked: unranked.length,
      withdrawn: rows.filter(r => r.withdrawn).length
    }
  };
}
