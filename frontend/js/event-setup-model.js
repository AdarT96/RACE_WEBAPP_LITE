import {
  CANDIDATE_PROFILE_DEFAULTS, CLEARANCE_STATUSES, TEAM_ROSTER_SCHEMA_VERSION, isValidEmergencyContactPhone,
  isValidIsraeliNationalId, normalizeCandidateProfile
} from './formation-operations-model.js';
import { EVENT_STAFF_ROLES, ROLES, roleNeedsTeam } from './roles.js';
import { padScheduleTeam } from './schedule-model.js';

export const EVENT_SETUP_SCHEMA_VERSION = 1;

export const EVENT_STATUSES = Object.freeze({
  DRAFT: 'draft',
  ACTIVE: 'active',
  CLOSED: 'closed'
});

export const ARTIFACT_STATUSES = Object.freeze({
  PENDING: 'pending',
  READY: 'ready',
  FAILED: 'failed'
});

const boundedText = (value, maximum) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, maximum);

// השוואת שני עותקים של אותו מסמך Firestore בלי תלות בסדר השדות.
// השרת לא מבטיח סדר שדות במפה (stationMap חזר בייצור כ-04,05,…,01,03), ובאובייקט
// JS מפתחות "01".."09" נשארים בסדר ההגעה — לכן JSON.stringify של אותו מסמך משתי
// קריאות שונות (רשימה / טרנזקציה) יכול להיות שונה, וייבוא נכשל ב"השתנו במכשיר אחר".
function canonical(value) {
  if (value && typeof value.toMillis === 'function' && 'seconds' in value) {
    return { $timestamp: [Number(value.seconds), Number(value.nanoseconds || 0)] };
  }
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

export function sameDocumentData(left, right) {
  return JSON.stringify(canonical(left ?? null)) === JSON.stringify(canonical(right ?? null));
}

export function normalizeEventTeamId(value) {
  return padScheduleTeam(value);
}

export function newEventTeamData(team, stationMap, uid, timestamp) {
  const teamNumber = normalizeEventTeamId(team);
  if (!teamNumber) throw new Error('מספר צוות אינו תקין.');
  return {
    teamNumber, participantIds:[], stationMap:stationMap || {},
    rosterSource:{type:'manual',sourceId:'event-setup',fileName:''},
    schemaVersion:TEAM_ROSTER_SCHEMA_VERSION, active:true,
    createdAt:timestamp, createdBy:uid, updatedAt:timestamp, updatedBy:uid
  };
}
const uniqueTeams = values => [...new Set((Array.isArray(values) ? values : [])
  .map(value => normalizeEventTeamId(value?.teamNumber ?? value?.team ?? value?.id ?? value)).filter(Boolean))]
  .sort((left, right) => Number(left) - Number(right));

export function normalizeEventDraft(value = {}) {
  const status = Object.values(EVENT_STATUSES).includes(value.status)
    ? value.status : EVENT_STATUSES.DRAFT;
  return {
    id: boundedText(value.id, 120),
    name: boundedText(value.name, 120),
    status,
    teamCount: Math.max(0, Math.floor(Number(value.teamCount) || 0)),
    candidateCount: Math.max(0, Math.floor(Number(value.candidateCount) || 0)),
    setupSchemaVersion: EVENT_SETUP_SCHEMA_VERSION
  };
}

export function normalizeEventStaff(value = {}) {
  const role = EVENT_STAFF_ROLES.includes(value.role) ? value.role : '';
  const shadowing = role === ROLES.EVALUATOR && value?.shadowing === true;
  return {
    uid: boundedText(value.uid ?? value.id, 128),
    displayName: boundedText(value.displayName ?? value.name, 100),
    role,
    team: roleNeedsTeam(role) ? normalizeEventTeamId(value.team) : '',
    active: value.active !== false,
    ...(shadowing ? { shadowing: true } : {})
  };
}

export function eventTeamIds({ teams = [] } = {}) {
  return uniqueTeams(teams.filter(team => team.active !== false));
}

export function eventSetupReadiness({
  event = {}, schedule = null, teams = [], candidates = [], staff = [], artifacts = [],
  scheduleErrors = [], unassignedCandidates = []
} = {}) {
  const normalizedEvent = normalizeEventDraft(event);
  const teamIds = eventTeamIds({ schedule, teams });
  const blockers = [];
  const warnings = [];

  if (!normalizedEvent.name) blockers.push('יש להזין שם לאירוע.');
  if (!teamIds.length) blockers.push('יש להגדיר לפחות צוות אחד באירוע.');
  if (!Array.isArray(schedule?.rows) || !schedule.rows.length) blockers.push('יש להגדיר לפחות שורה אחת בלו״ז.');
  (Array.isArray(scheduleErrors) ? scheduleErrors : []).forEach(error => blockers.push(String(error)));

  const teamSet = new Set(teamIds);
  // צוות שהוסר מסומן active:false ולא נמחק. המועמדים שלו נשמרים בצד (יחזרו
  // אם הצוות יוחזר), ולכן אינם חוסמים הפעלה ואינם נספרים.
  const removedTeams = new Set((Array.isArray(teams) ? teams : [])
    .filter(team => team?.active === false)
    .map(team => normalizeEventTeamId(team.teamNumber ?? team.id)).filter(Boolean));
  const participantOwners = new Map();
  const nationalIdOwners = new Map();
  const candidateCounts = Object.fromEntries(teamIds.map(team => [team, 0]));

  (Array.isArray(candidates) ? candidates : []).forEach((source, index) => {
    const team = normalizeEventTeamId(source?.team);
    if (removedTeams.has(team) && !teamSet.has(team)) return;
    const candidate = normalizeCandidateProfile(source);
    const label = candidate.participantId !== CANDIDATE_PROFILE_DEFAULTS.participantId
      ? `מועמד ${candidate.participantId}` : `מועמד בשורה ${index + 1}`;
    if (!team || !teamSet.has(team)) {
      blockers.push(`${label} משויך לצוות שאינו קיים באירוע.`);
      return;
    }
    if (!candidate.participantId || candidate.participantId === CANDIDATE_PROFILE_DEFAULTS.participantId ||
        !/^\d+$/.test(candidate.participantId)) {
      blockers.push(`בצוות ${Number(team)} קיים מועמד ללא מספר מועמד תקין.`);
      return;
    }
    candidateCounts[team] += 1;
    const participantKey = `${team}/${candidate.participantId}`;
    if (participantOwners.has(participantKey)) {
      blockers.push(`מספר המועמד ${candidate.participantId} מופיע יותר מפעם אחת בצוות ${Number(team)}.`);
    } else participantOwners.set(participantKey, true);

    if (!candidate.fullName || candidate.fullName === CANDIDATE_PROFILE_DEFAULTS.fullName) {
      warnings.push(`${label}: חסר שם מלא.`);
    }
    if (candidate.nationalId === CANDIDATE_PROFILE_DEFAULTS.nationalId) {
      warnings.push(`${label}: חסרה תעודת זהות.`);
    } else if (!isValidIsraeliNationalId(candidate.nationalId)) {
      warnings.push(`${label}: תעודת הזהות אינה תקינה.`);
    } else if (nationalIdOwners.has(candidate.nationalId)) {
      blockers.push(`תעודת הזהות ${candidate.nationalId} משויכת ליותר ממועמד אחד.`);
    } else nationalIdOwners.set(candidate.nationalId, participantKey);
    if (candidate.emergencyContactPhone === CANDIDATE_PROFILE_DEFAULTS.emergencyContactPhone) {
      warnings.push(`${label}: חסר טלפון איש קשר לחירום.`);
    } else if (!isValidEmergencyContactPhone(candidate.emergencyContactPhone)) {
      warnings.push(`${label}: טלפון איש הקשר לחירום אינו תקין.`);
    }
    if (candidate.doctorClearance === CLEARANCE_STATUSES.PENDING) warnings.push(`${label}: כשירות רופא טרם עודכנה.`);
    if (candidate.medicClearance === CLEARANCE_STATUSES.PENDING) warnings.push(`${label}: כשירות חובש טרם עודכנה.`);
  });

  // מועמדים כלליים מהקליטה (שלישות): עדיין בלי צוות, ולכן לא ישתתפו בסבבים.
  // זו אזהרה ולא חסימה — אפשר לשבץ אותם גם אחרי ההפעלה. תעודת זהות כפולה
  // מול מועמד אחר באירוע היא אותו אדם פעמיים, ולכן חוסמת כמו בין צוותים.
  const general = (Array.isArray(unassignedCandidates) ? unassignedCandidates : [])
    .map(source => normalizeCandidateProfile(source, { participantId:source?.id }));
  if (general.length) {
    warnings.push(`${general.length} מועמדים כלליים (ללא צוות) עדיין לא שובצו לצוות ולא ישתתפו בסבבים עד שישובצו במסך הקליטה.`);
  }
  general.forEach(candidate => {
    if (candidate.nationalId === CANDIDATE_PROFILE_DEFAULTS.nationalId) return;
    if (nationalIdOwners.has(candidate.nationalId)) {
      blockers.push(`תעודת הזהות ${candidate.nationalId} משויכת ליותר ממועמד אחד.`);
    } else nationalIdOwners.set(candidate.nationalId, `general/${candidate.participantId}`);
  });

  teamIds.forEach(team => {
    if (!schedule?.teamIds?.includes(team)) warnings.push(`צוות ${Number(team)} עדיין אינו משובץ בלו״ז.`);
    if (!candidateCounts[team]) warnings.push(`לצוות ${Number(team)} עדיין לא הוגדרו מועמדים.`);
  });

  const activeStaff = (Array.isArray(staff) ? staff : []).map(normalizeEventStaff)
    .filter(member => member.active && member.uid);
  teamIds.forEach(team => {
    const operators = activeStaff.filter(member => member.team === team && member.role === ROLES.OPERATOR).length;
    const regularEvaluators = activeStaff.filter(member => member.team === team && member.role === ROLES.EVALUATOR && !member.shadowing).length;
    const shadowingEvaluators = activeStaff.filter(member => member.team === team && member.role === ROLES.EVALUATOR && member.shadowing).length;
    if (operators < 1) warnings.push(`לצוות ${Number(team)} לא שובץ מפק״צ.`);
    if (regularEvaluators < 2) {
      const suffix = shadowingEvaluators ? ` (בנוסף ל־${shadowingEvaluators} בחפיפה)` : '';
      warnings.push(`לצוות ${Number(team)} שובצו ${regularEvaluators} מעריכים${suffix}; ההמלצה היא לפחות 2.`);
    }
    if (regularEvaluators > 2) {
      warnings.push(`לצוות ${Number(team)} שובצו ${regularEvaluators} מעריכים קבועים — אם המעריך השלישי בחפיפה, סמן עבורו "חפיפה".`);
    }
  });

  const readyArtifactKeys = new Set((Array.isArray(artifacts) ? artifacts : [])
    .filter(item => item?.status === ARTIFACT_STATUSES.READY).map(item => String(item.id || item.key || '')));
  teamIds.forEach(team => {
    if (!readyArtifactKeys.has(`team-${team}`)) warnings.push(`קובץ Drive לצוות ${Number(team)} עדיין לא מוכן.`);
  });
  activeStaff.filter(member => member.role === ROLES.EVALUATOR).forEach(member => {
    if (!readyArtifactKeys.has(`evaluator-${member.uid}`)) {
      warnings.push(`קובץ Drive למעריך ${member.displayName || member.uid} עדיין לא מוכן.`);
    }
  });

  return {
    canActivate: blockers.length === 0,
    blockers: [...new Set(blockers)],
    warnings: [...new Set(warnings)],
    counts: {
      teams: teamIds.length,
      candidates: Object.values(candidateCounts).reduce((total, count) => total + count, 0),
      unassigned: general.length,
      staff: activeStaff.length
    },
    teamIds
  };
}
