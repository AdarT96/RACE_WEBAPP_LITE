import { formatScheduleTime, recommendedStationFromProjection, sortScheduleRows } from './schedule-model.js';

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

export const STATION_PICKER_MORE = '__more__';
const MAX_LISTED_SLOTS = 3;

// multiDay: הלו״ז כולו משתרע על יותר מיום אחד — אז לכל תחנה מוצג גם התאריך,
// גם לתחנה שמופיעה פעם אחת (אחרת "08:00" לא אומר באיזה יום).
function slotWhen(slots, multiDay) {
  const text = slots.slice(0, MAX_LISTED_SLOTS).map(slot => {
    const time = formatScheduleTime(slot.startMinute);
    if (!multiDay) return time;
    const [, month, day] = String(slot.date).split('-').map(Number);
    return day && month ? `${day}.${month} ${time}` : time;
  }).join(', ');
  return slots.length > MAX_LISTED_SLOTS ? `${text} +${slots.length - MAX_LISTED_SLOTS}` : text;
}

// רשימת התחנות במסך המעריך/המפק״צ, לפי הגיבוש בפועל ולא לפי כל הקטלוג (20 בבנות):
// 1. תחנות הלו״ז של הצוות, לפי סדר ההופעה הראשונה בלו״ז, עם השעות שלהן.
//    תחנה שמופיעה כמה פעמים (בימים שונים או באותו יום) היא אותה תחנה ואותם סבבים —
//    שורה אחת עם כל המועדים, לא כפילות.
// 2. תחנות מחוץ ללו״ז שכבר יש בהן סבבים לצוות, והתחנה הנבחרת (קישור ישיר) — מסומנות
//    "לא בלו״ז", כדי שנתונים וסבב רץ לא ייעלמו מהרשימה.
// 3. שאר הקטלוג רק אחרי בחירה מפורשת ב"עוד תחנות…" (showAll).
// בלי לו״ז מפורסם (או בלי שיבוצי תחנות) — כל הקטלוג, כמו קודם.
export function stationPickerOptions({
  stationIds = [], nameFor = id => id, projection = null,
  stationsWithData = [], selected = '', showAll = false
} = {}) {
  const catalog = (Array.isArray(stationIds) ? stationIds : []).map(String).filter(Boolean);
  const known = new Set(catalog);
  const label = (id, suffix) => `${id} — ${nameFor(id)}${suffix ? ` · ${suffix}` : ''}`;
  const slotsByStation = new Map();
  sortScheduleRows(Array.isArray(projection?.entries) ? projection.entries : []).forEach(entry => {
    const id = String(entry?.stationId || '');
    if (!known.has(id)) return;
    if (!slotsByStation.has(id)) slotsByStation.set(id, []);
    slotsByStation.get(id).push(entry);
  });
  if (!slotsByStation.size) {
    return { options: catalog.map(id => ({ id, label: label(id), scheduled: false })), hiddenCount: 0, scheduled: false };
  }
  const multiDay = new Set([...slotsByStation.values()].flat().map(slot => slot.date)).size > 1;
  const options = [...slotsByStation].map(([id, slots]) => ({ id, label: label(id, slotWhen(slots, multiDay)), scheduled: true }));
  const listed = new Set(slotsByStation.keys());
  const extra = new Set([...(Array.isArray(stationsWithData) ? stationsWithData : []), selected]
    .map(value => String(value || '')).filter(id => known.has(id) && !listed.has(id)));
  if (showAll) catalog.forEach(id => { if (!listed.has(id)) extra.add(id); });
  catalog.filter(id => extra.has(id)).forEach(id => {
    options.push({ id, label: label(id, 'לא בלו״ז'), scheduled: false });
    listed.add(id);
  });
  return { options, hiddenCount: catalog.filter(id => !listed.has(id)).length, scheduled: true };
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
