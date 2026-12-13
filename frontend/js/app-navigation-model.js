import {
  formatScheduleTime, localScheduleClock, recommendedStationFromProjection, scheduleMinuteKey, sortScheduleRows
} from './schedule-model.js';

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
// ערך ברשימה לתחנה שמופיעה כמה פעמים בלו״ז: המופע הראשון הוא מספר התחנה עצמו,
// מהשני ואילך "04~2", "04~3". הערך משמש רק לבחירה ברשימה — התחנה היא אותה תחנה.
const OCCURRENCE_SEPARATOR = '~';
export function stationFromPickerValue(value) {
  return String(value ?? '').split(OCCURRENCE_SEPARATOR)[0];
}

const WEEKDAYS = ['יום ראשון', 'יום שני', 'יום שלישי', 'יום רביעי', 'יום חמישי', 'יום שישי', 'שבת'];

// בלו״ז של כמה ימים — שם היום לפני השעה ("יום שני 15:20"), כך שתחנה שחוזרת
// בימים שונים מזוהה לפי היום שבו היא מתקיימת.
function slotWhen(slot, multiDay) {
  const time = formatScheduleTime(slot.startMinute);
  if (!multiDay) return time;
  const [year, month, day] = String(slot.date).split('-').map(Number);
  if (!year || !month || !day) return time;
  return `${WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]} ${time}`;
}

// רשימת התחנות במסך המעריך/המפק״צ, לפי הגיבוש בפועל ולא לפי כל הקטלוג (20 בבנות):
// 1. תחנות הלו״ז של הצוות לפי סדר הלו״ז, עם השעה (ובלו״ז של כמה ימים — שם היום).
//    תחנה שמופיעה כמה פעמים (בימים שונים) מופיעה ברשימה בכל מועד שלה, כדי
//    שאפשר יהיה לעבור אליה לפי הסדר בלי לפתוח את הלו״ז. זו אותה תחנה ואותם סבבים.
// 2. תחנות מחוץ ללו״ז שכבר יש בהן סבבים לצוות, והתחנה הנבחרת (קישור ישיר) — מסומנות
//    "לא בלו״ז", כדי שנתונים וסבב רץ לא ייעלמו מהרשימה.
// 3. שאר הקטלוג רק אחרי בחירה מפורשת ב"עוד תחנות…" (showAll).
// בלי לו״ז מפורסם (או בלי שיבוצי תחנות) — כל הקטלוג, כמו קודם.
// כל אפשרות: { id (מספר התחנה), value (ערך ברשימה), label, scheduled, date, startMinute }.
export function stationPickerOptions({
  stationIds = [], nameFor = id => id, projection = null,
  stationsWithData = [], selected = '', showAll = false
} = {}) {
  const catalog = (Array.isArray(stationIds) ? stationIds : []).map(String).filter(Boolean);
  const known = new Set(catalog);
  const label = (id, suffix) => `${id} — ${nameFor(id)}${suffix ? ` · ${suffix}` : ''}`;
  const slots = sortScheduleRows(Array.isArray(projection?.entries) ? projection.entries : [])
    .filter(entry => known.has(String(entry?.stationId || '')));
  if (!slots.length) {
    return { options: catalog.map(id => ({ id, value: id, label: label(id), scheduled: false })), hiddenCount: 0, scheduled: false };
  }
  const multiDay = new Set(slots.map(slot => slot.date)).size > 1;
  const totals = new Map();
  slots.forEach(slot => totals.set(String(slot.stationId), (totals.get(String(slot.stationId)) || 0) + 1));
  const seen = new Map();
  const options = slots.map(slot => {
    const id = String(slot.stationId);
    const occurrence = (seen.get(id) || 0) + 1;
    seen.set(id, occurrence);
    const when = slotWhen(slot, multiDay);
    return {
      id, value: occurrence === 1 ? id : `${id}${OCCURRENCE_SEPARATOR}${occurrence}`,
      label: label(id, when),
      scheduled: true, date: slot.date, startMinute: slot.startMinute
    };
  });
  const listed = new Set(totals.keys());
  const extra = new Set([...(Array.isArray(stationsWithData) ? stationsWithData : []), selected]
    .map(value => stationFromPickerValue(value)).filter(id => known.has(id) && !listed.has(id)));
  if (showAll) catalog.forEach(id => { if (!listed.has(id)) extra.add(id); });
  catalog.filter(id => extra.has(id)).forEach(id => {
    options.push({ id, value: id, label: label(id, 'לא בלו״ז'), scheduled: false });
    listed.add(id);
  });
  return { options, hiddenCount: catalog.filter(id => !listed.has(id)).length, scheduled: true };
}

// איזה מופע של התחנה הנבחרת לסמן ברשימה: המופע שהמשתמש בחר בעצמו (אם הוא עדיין
// של אותה תחנה); אחרת המופע האחרון שכבר התחיל; ולפני הראשון — הראשון.
export function stationPickerValue(options = [], stationId = '', { preferred = '', now = new Date() } = {}) {
  const station = stationFromPickerValue(stationId);
  const mine = (Array.isArray(options) ? options : []).filter(option => option.id === station);
  if (!mine.length) return station;
  if (preferred && stationFromPickerValue(preferred) === station && mine.some(option => option.value === preferred)) return preferred;
  const clock = localScheduleClock(now);
  const nowKey = scheduleMinuteKey(clock.date, clock.startMinute);
  const started = mine.filter(option => option.scheduled && scheduleMinuteKey(option.date, option.startMinute) <= nowKey);
  return (started[started.length - 1] || mine[0]).value;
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
