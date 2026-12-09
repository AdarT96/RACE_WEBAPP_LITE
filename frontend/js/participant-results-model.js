// =====================================================
//  participant-results-model.js — "📊 התוצאות שלו בתחנה"
// =====================================================
// סיכום התוצאות של מתגבש בתחנה, לראש חלון ההערכה: בתחנת מקום — מקום ממוצע,
// המקום הטוב, בכמה סבבים סומן, ומקום+זמן לכל סבב; בתחנת ספירה — סך הכל,
// ממוצע לסבב, זמן ממוצע לחזרה, ומספר לכל סבב. לפי הסימון של המעריך עצמו.
// מודל טהור: הקלט כבר מחושב מהסבבים (app.html), כאן רק החישוב והניסוח.

export function formatClock(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const seconds = Math.round(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${String(minutes).padStart(2, '0')}:${rest}`;
}

const oneDecimal = value => (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, '');

// rounds: [{ round, raceId, place (מספר | null = לא סומן | undefined = נטען),
//            elapsedMs, reps (מספר | null), repDurations: [ms] }]
// countLabel: תווית המדידה של התחנה. "מספר הקפות"/"מספר חזרות" נסכמים; מדידה אחרת
// (למשל "שלב שהגיע אליו") אינה נסכמת — מוצג הערך הגבוה.
export function participantStationResults({ measure, rounds = [], currentRaceId = '', countLabel = 'מספר חזרות' } = {}) {
  const additive = /^מספר\s/.test(String(countLabel || 'מספר חזרות'));
  const unit = additive ? String(countLabel || 'מספר חזרות').replace(/^מספר\s+/, '') : String(countLabel);
  const list = (Array.isArray(rounds) ? rounds : []).slice()
    .sort((a, b) => Number(a.round || 0) - Number(b.round || 0));
  const isCurrent = round => Boolean(currentRaceId) && String(round.raceId) === String(currentRaceId);
  const label = round => (Number(round.round) > 0 ? `סבב ${Number(round.round)}` : 'בתחנה');

  if (measure === 'place') {
    const loading = list.some(round => round.place === undefined);
    const marked = list.filter(round => Number.isInteger(round.place) && round.place > 0);
    const stats = marked.length ? [
      { label: 'מקום ממוצע', value: oneDecimal(marked.reduce((sum, round) => sum + round.place, 0) / marked.length) },
      { label: 'המקום הטוב', value: String(Math.min(...marked.map(round => round.place))) },
      { label: 'סבבים שסומן', value: `${marked.length}/${list.length}` }
    ] : [];
    return {
      kind: 'place', loading, stats,
      empty: !loading && !marked.length ? 'עוד לא סימנת לו מקום בתחנה הזאת.' : '',
      rounds: list.map(round => {
        const has = Number.isInteger(round.place) && round.place > 0;
        return {
          label: label(round), current: isCurrent(round), missing: !has,
          main: has ? `#${round.place}` : (round.place === undefined ? '…' : '—'),
          sub: has ? formatClock(round.elapsedMs) : (round.place === undefined ? 'טוען' : 'לא סומן')
        };
      })
    };
  }

  if (measure === 'reps') {
    const counted = list.filter(round => Number.isFinite(round.reps));
    const total = counted.reduce((sum, round) => sum + round.reps, 0);
    const durations = list.flatMap(round => (Array.isArray(round.repDurations) ? round.repDurations : [])
      .filter(ms => Number.isFinite(ms) && ms > 0));
    const stats = counted.length ? [
      ...(additive ? [{ label: `סה״כ ${unit}`, value: String(total) }]
        : [{ label: `הגבוה: ${unit}`, value: String(Math.max(...counted.map(round => round.reps))) }]),
      ...(list.length > 1 && additive ? [{ label: 'ממוצע לסבב', value: oneDecimal(total / counted.length) }] : []),
      ...(durations.length ? [{ label: 'זמן ממוצע לחזרה', value: formatClock(durations.reduce((s, ms) => s + ms, 0) / durations.length) }] : [])
    ] : [];
    return {
      kind: 'reps', loading: false, stats,
      empty: counted.length ? '' : (additive ? `עוד לא נספרו לו ${unit} בתחנה הזאת.` : `עוד לא נרשם לו ${unit} בתחנה הזאת.`),
      rounds: list.length > 1 ? list.map(round => {
        const has = Number.isFinite(round.reps);
        const perRep = (round.repDurations || []).filter(ms => Number.isFinite(ms) && ms > 0);
        return {
          label: label(round), current: isCurrent(round), missing: !has,
          main: has ? String(round.reps) : '—',
          sub: perRep.length ? `${formatClock(perRep.reduce((s, ms) => s + ms, 0) / perRep.length)} לחזרה` : (has ? '' : 'לא נספר')
        };
      }) : []
    };
  }

  return { kind: 'none', loading: false, stats: [], rounds: [], empty: '' };
}
