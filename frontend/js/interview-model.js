// =====================================================
//  interview-model.js — תחנת "ראיונות"
// =====================================================
// מעריך מראיין כל משתתף באירוע (לא רק מהצוות שלו). הוא מקליד מספר משתתף,
// ממלא שדות טקסט — או מצלם את טופס הראיון בכתב יד, ו-Gemini (Firebase AI
// Logic) קורא אותו וממלא את השדות. המעריך רואה רק את הראיונות שהוא עצמו ערך,
// ושום נתון על המשתתף. המנהל רואה את כולם (וקובץ "ראיונות" ב-Drive).
//
// השדות כאן הם לדוגמה, עד שיגיע טופס הראיון האמיתי: משנים רק את הרשימה.
// המפתח (key) נשמר במסמך; לא לשנות מפתח של שדה שכבר בשימוש באירוע.

export const INTERVIEW_SCHEMA_VERSION = 1;
export const INTERVIEW_FIELD_MAX = 4000;
export const INTERVIEW_MAX_FIELDS = 20;

export const INTERVIEW_FIELDS = Object.freeze([
  { key: 'background', label: 'רקע אישי ומשפחתי', hint: 'משפחה, מגורים, לימודים, עבודה' },
  { key: 'motivation', label: 'מוטיבציה לתפקיד', hint: 'למה עוקץ, מה מצפה' },
  { key: 'experience', label: 'ניסיון רלוונטי', hint: 'ספורט, תנועות נוער, התנדבות, כלבים' },
  { key: 'strengths', label: 'חוזקות', hint: '' },
  { key: 'improvements', label: 'נקודות לשיפור', hint: '' },
  { key: 'impression', label: 'התרשמות כללית של המראיין', hint: '' },
  // תמיד אחרון: כל מה שכתוב בטופס ואינו מתאים לאף שדה אחר (עם הכותרת שלו)
  { key: 'freeText', label: 'טקסט חופשי', hint: 'כל מה שלא מתאים לשדות האחרים' }
]);
export const FREE_TEXT_KEY = 'freeText';

export const INTERVIEW_SCORE_LABEL = 'ציון ראיון (1–7)';

export function normalizeParticipantNumber(value) {
  const raw = String(value ?? '').trim();
  if (!/^\d+$/.test(raw)) return '';
  const id = raw.replace(/^0+/, '');
  return id && id.length <= 9 ? id : '';
}

const validScore = value => {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 7 ? number : null;
};

export function normalizeInterviewFields(value = {}, fields = INTERVIEW_FIELDS) {
  const source = value && typeof value === 'object' ? value : {};
  return Object.fromEntries(fields.map(field =>
    [field.key, String(source[field.key] ?? '').slice(0, INTERVIEW_FIELD_MAX)]));
}

export function normalizeInterview(value = {}, fields = INTERVIEW_FIELDS) {
  const doc = value && typeof value === 'object' ? value : {};
  return {
    participantId: normalizeParticipantNumber(doc.participantId),
    interviewerUid: String(doc.interviewerUid || ''),
    interviewerName: String(doc.interviewerName || ''),
    fields: normalizeInterviewFields(doc.fields, fields),
    score: validScore(doc.score),
    updatedAtMs: Number(doc.updatedAt?.toMillis?.() ?? doc.updatedAtMs ?? 0) || 0
  };
}

export function interviewHasContent(interview) {
  const value = normalizeInterview(interview);
  return value.score != null || Object.values(value.fields).some(text => text.trim() !== '');
}

// מזהה המסמך: מראיין + משתתף — ראיון אחד לכל מעריך ומשתתף (אפשר לערוך).
export function interviewId(uid, participantId) {
  return `${String(uid)}_${normalizeParticipantNumber(participantId)}`;
}

// ── קריאת טופס בכתב יד (Gemini) ──
// ההנחיה מבקשת העתקה נאמנה בעברית, בלי לתרגם ובלי להשלים, ותשובת JSON לפי
// הסכמה. מה שלא כתוב בטופס חוזר ריק — והמעריך משלים או מתקן לפני השמירה.

// הנחיית מערכת (system instruction) קבועה: איך לקרוא כתב יד עברי. נפרדת
// מההנחיה של הטופס, כך שאפשר לשנות שדות בלי לגעת בה.
export const HANDWRITING_INSTRUCTION = [
  'אתה מומחה לפענוח כתב יד עברי ממסמכים סרוקים או מצולמים. המטרה: תמלול נאמן ומדויק, לא פרשנות.',
  'העברית נכתבת מימין לשמאל; מספרים, תאריכים ומילים לועזיות נכתבים משמאל לימין — שמור על הסדר הנכון שלהם בתוך המשפט.',
  'בכתב יד קל לבלבל בין אותיות דומות: ד/ר, ה/ח/ת, ו/ז/ן/י, ב/כ/פ, ס/ם, ע/צ, ג/נ, ט/מ, ק/ה, וגם בין אותיות סופיות (ך ם ן ף ץ) לרגילות. הכרע לפי ההקשר: בחר במילה עברית תקינה שמתאימה למשפט, ולא ברצף אותיות חסר משמעות.',
  'מילים מקוצרות עם גרשיים (למשל צה"ל, מ"פ, בה"ד, ש"ג) — העתק כפי שנכתבו, בלי לפתוח את הקיצור.',
  'טקסט שנמחק בקו — אל תעתיק. טקסט שנוסף מעל השורה, בין השורות או בשוליים עם חץ או סימון — שייך למקום שאליו הוא מסומן; בלי סימון — לשדה הקרוב אליו.',
  'אל תעתיק את הכותרות והטקסט המודפס של הטופס עצמו כתשובה — רק את מה שנכתב ביד (או הוקלד) בתשובה להם. תיבה מסומנת (✓ / X / עיגול) — העתק את האפשרות שסומנה.',
  'אם מילה באמת לא קריאה גם בהקשר — כתוב [?] במקומה. אל תמציא תוכן ואל תשלים משפטים חסרים.'
].join('\n');
export function extractionPrompt(fields = INTERVIEW_FIELDS) {
  const list = fields.map(field => `- "${field.key}": ${field.label}${field.hint ? ` (${field.hint})` : ''}`).join('\n');
  const catchAll = fields.some(field => field.key === FREE_TEXT_KEY)
    ? [`אל תשאיר טקסט מהטופס בחוץ: כל טקסט בטופס שאינו מתאים לאף אחד מהשדות האחרים (גם כשהכותרת שלו שונה מהשדות) — העתק ל-"${FREE_TEXT_KEY}", כל קטע בשורה נפרדת בצורה "כותרת: טקסט" (או רק הטקסט אם אין כותרת). טקסט ששויך לשדה אחר לא מעתיקים שוב ל-"${FREE_TEXT_KEY}".`]
    : [];
  return [
    'בתמונות מצורף טופס ראיון בכתב יד, בעברית, של מועמד לגיבוש צבאי. הטופס יכול להשתרע על כמה עמודים (כל תמונה היא עמוד, לפי הסדר).',
    'מלא כל שדה ממה שכתוב עליו בכל העמודים. אם שדה ממשיך מעמוד לעמוד או מופיע ביותר מעמוד אחד — חבר את הטקסט לפי סדר העמודים, בלי לחזור על אותו טקסט פעמיים.',
    'העתק את מה שכתוב בטופס לשדות הבאים. כתוב בעברית בדיוק כפי שכתוב (מותר לתקן שגיאת כתיב ברורה), בלי לתרגם, בלי לסכם ובלי להוסיף מידע שלא מופיע.',
    'אם שדה לא מופיע בטופס או שאי אפשר לקרוא אותו — החזר מחרוזת ריקה. מילה שלא ברורה סמן כ-[?].',
    ...catchAll,
    'אם מופיע בטופס ציון מספרי כללי בין 1 ל-7, החזר אותו ב-"score"; אחרת 0.',
    'אם מופיע בטופס מספר מועמד/משתתף, החזר אותו ב-"participantNumber" (ספרות בלבד); אחרת מחרוזת ריקה.',
    'השדות:',
    list
  ].join('\n');
}

// תשובת המודל (JSON) → שדות מנורמלים. סובל גם JSON עטוף ב-```.
export function parseExtraction(text, fields = INTERVIEW_FIELDS) {
  const raw = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  let data;
  try { data = JSON.parse(raw); } catch (_) { throw new Error('המודל החזיר תשובה לא תקינה. נסה לצלם שוב.'); }
  if (!data || typeof data !== 'object') throw new Error('המודל החזיר תשובה לא תקינה. נסה לצלם שוב.');
  const fieldsOut = Object.fromEntries(fields.map(field =>
    [field.key, String(data[field.key] ?? '').trim().slice(0, INTERVIEW_FIELD_MAX)]));
  return {
    fields: fieldsOut,
    score: validScore(data.score),
    participantNumber: normalizeParticipantNumber(data.participantNumber)
  };
}

// מיזוג תוצאת הסריקה לשדות: שדה שהמעריך כבר כתב בו לא נדרס — הטקסט מהטופס
// מתווסף אחריו בשורה חדשה (אם הוא שונה).
export function mergeExtracted(current = {}, extracted = {}, fields = INTERVIEW_FIELDS) {
  const now = normalizeInterviewFields(current, fields);
  return Object.fromEntries(fields.map(field => {
    const mine = now[field.key].trim();
    const read = String(extracted[field.key] ?? '').trim();
    if (!read || read === mine) return [field.key, now[field.key]];
    if (!mine) return [field.key, read];
    return [field.key, `${now[field.key]}\n${read}`.slice(0, INTERVIEW_FIELD_MAX)];
  }));
}

// ── קובץ "ראיונות" ב-Drive: שורה לכל ראיון ──
// teamOf: Map מספר משתתף → צוות (מהרשימות, אצל המנהל). מספר שאינו באף צוות
// מסומן "לא נמצא באירוע" — המעריך לא רואה את הרשימות ולכן לא נבדק אצלו.
export const NOT_IN_EVENT = 'לא נמצא באירוע';
export function buildInterviewsSheet(interviews = [], teamOf = new Map(), fields = INTERVIEW_FIELDS) {
  const header = ['צוות', 'מספר משתתף', 'מראיין', ...fields.map(field => field.label), INTERVIEW_SCORE_LABEL, 'עודכן'];
  const rows = (interviews || []).map(item => normalizeInterview(item, fields))
    .filter(item => item.participantId)
    .map(item => ({ ...item, team: teamOf.get(item.participantId) || '' }))
    .sort((a, b) => Number(a.team || 99) - Number(b.team || 99) ||
      Number(a.participantId) - Number(b.participantId) ||
      a.interviewerName.localeCompare(b.interviewerName, 'he'))
    .map(item => [
      item.team ? Number(item.team) : NOT_IN_EVENT, Number(item.participantId), item.interviewerName,
      ...fields.map(field => item.fields[field.key]), item.score ?? '',
      item.updatedAtMs ? new Date(item.updatedAtMs).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' }) : ''
    ]);
  return { header1: header, header2: [], rows, merges: [] };
}
