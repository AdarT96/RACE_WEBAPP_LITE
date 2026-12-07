import { recommendedStationFromProjection } from './schedule-model.js';

const validStations = values => new Set((Array.isArray(values) ? values : [])
  .map(value => String(value || '')).filter(Boolean));

export function evaluationTargetFromSearch(search = '') {
  const params = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  return {
    team: String(params.get('team') || ''),
    station: String(params.get('station') || '')
  };
}

// תחנה שהלו״ז של הצוות לא כולל. בלי לו״ז (או בלי תחנות בו) — אין מה להשוות.
export function stationOutsideSchedule(projection, stationId) {
  const scheduled = new Set((Array.isArray(projection?.entries) ? projection.entries : [])
    .map(entry => String(entry?.stationId || '')).filter(Boolean));
  return scheduled.size > 0 && Boolean(stationId) && !scheduled.has(String(stationId));
}

// תווית תחנה ברשימה הנפתחת. גיבוש בנות כולל 20 תחנות בקטלוג, ורק חלקן בלו״ז —
// תחנה שאינה בלו״ז של הצוות מסומנת, כדי שבחירה בה תהיה מכוונת.
export function stationOptionLabel(stationId, name, projection) {
  const base = `${stationId} — ${name}`;
  return stationOutsideSchedule(projection, stationId) ? `${base} · לא בלו״ז` : base;
}

export function resolveInitialStation({
  explicitStation = '', runningStation = '', scheduleProjection = null,
  savedStation = '', availableStations = [], now = new Date()
} = {}) {
  const allowed = validStations(availableStations);
  const accept = value => allowed.has(String(value || '')) ? String(value) : '';
  const explicit = accept(explicitStation);
  if (explicit) return { stationId: explicit, source: 'explicit' };
  const running = accept(runningStation);
  if (running) return { stationId: running, source: 'running' };
  const scheduled = recommendedStationFromProjection(scheduleProjection, now);
  const scheduledStation = accept(scheduled?.stationId);
  if (scheduledStation) return { stationId: scheduledStation, source: `schedule_${scheduled.source}` };
  const saved = accept(savedStation);
  if (saved) return { stationId: saved, source: 'saved' };
  const first = availableStations.map(String).find(value => allowed.has(value)) || '';
  return { stationId: first, source: first ? 'first' : 'none' };
}
