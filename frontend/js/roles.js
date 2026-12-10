export const ROLES = Object.freeze({
  ADMIN: 'admin',
  OPERATOR: 'operator',
  EVALUATOR: 'evaluator',
  FORMATION_COMMANDER: 'formation_commander',
  ADJUTANT: 'adjutant'
});

export const EVENT_STAFFING_SCHEMA_VERSION = 1;

export const ROLE_LABELS = Object.freeze({
  [ROLES.ADMIN]: 'מנהל',
  [ROLES.OPERATOR]: 'מפק״צ',
  [ROLES.EVALUATOR]: 'מעריך',
  [ROLES.FORMATION_COMMANDER]: 'מפקד הגיבוש',
  [ROLES.ADJUTANT]: 'שלישות'
});

// תפקידים שמשובצים לאירוע דרך events/{id}/staff (מנהל אינו משובץ), וגם
// התפקידים שמשתמש רשאי לבחור לעצמו בהרשמה — המנהל מאשר אחר כך.
export const EVENT_STAFF_ROLES = Object.freeze([
  ROLES.OPERATOR, ROLES.EVALUATOR, ROLES.FORMATION_COMMANDER, ROLES.ADJUTANT
]);

export function isShadowingEvaluator(subject) {
  return Boolean(subject && typeof subject === 'object' &&
    String(subject.role || '') === ROLES.EVALUATOR && subject.shadowing === true);
}

export function roleLabel(roleOrSubject, options = {}) {
  const isObject = roleOrSubject && typeof roleOrSubject === 'object';
  const role = String(isObject ? (roleOrSubject.role || '') : (roleOrSubject || ''));
  const shadowing = isObject ? Boolean(roleOrSubject.shadowing) : Boolean(options?.shadowing);
  const base = ROLE_LABELS[role] || role;
  return role === ROLES.EVALUATOR && shadowing ? `${base} (חפיפה)` : base;
}

export function isKnownRole(role) {
  return Object.values(ROLES).includes(String(role || ''));
}

export function roleNeedsTeam(role) {
  return [ROLES.OPERATOR, ROLES.EVALUATOR].includes(String(role || ''));
}

// המפק״צ מפעיל את התחנה שלו; המנהל יכול להפעיל כל תחנה. החוקים כבר
// התירו למנהל ליצור ולעדכן סבבים (`allow create/update: if isAdmin()`),
// והחסימה הייתה בממשק בלבד — כלומר מנהל שנדרש לפתוח סבב במקום מפק״צ נעדר
// היה צריך להחליף תפקיד לעצמו כדי לעשות זאת.
export function canControlSession(role) {
  return [ROLES.OPERATOR, ROLES.ADMIN].includes(String(role || ''));
}

export function canEvaluate(role) {
  return [ROLES.EVALUATOR, ROLES.ADMIN].includes(String(role || ''));
}

export function canRecommendDropout(role) {
  return String(role || '') === ROLES.OPERATOR;
}

export function canManageFormation(role) {
  return [ROLES.FORMATION_COMMANDER, ROLES.ADMIN].includes(String(role || ''));
}

export function canViewSchedule(role) {
  return [ROLES.ADMIN, ROLES.FORMATION_COMMANDER, ROLES.OPERATOR, ROLES.EVALUATOR]
    .includes(String(role || ''));
}

export function canManageSchedule(role) {
  return [ROLES.ADMIN, ROLES.FORMATION_COMMANDER].includes(String(role || ''));
}

// קליטת מועמדים (intake.html): הזנת פרטים, מספור אוטומטי, תיקון פרטים ושיבוץ
// לצוות כל עוד אין למועמד נתונים. השלישות עובדת רק במסך הזה ואינה רואה
// הערכות, הערות, סדרי הגעה, המלצות נשירה או לו״ז; מפקד הגיבוש והמנהל
// מקבלים את אותן יכולות קליטה בנוסף ליכולות שלהם.
export function canManageIntake(role) {
  return [ROLES.ADJUTANT, ROLES.FORMATION_COMMANDER, ROLES.ADMIN].includes(String(role || ''));
}

// פרטים אישיים ורפואיים של מועמד (שם, ת״ז, טלפון חירום, כשירויות):
// גלויים רק בטבלאות הקליטה ולמפקד/מנהל הגיבוש — מוסתרים ממעריכים וממפק״צים.
export function canViewCandidateIdentity(role) {
  return [ROLES.ADMIN, ROLES.FORMATION_COMMANDER, ROLES.ADJUTANT].includes(String(role || ''));
}

export function destinationForRole(role) {
  if (role === ROLES.ADMIN) return 'admin.html';
  if (role === ROLES.FORMATION_COMMANDER) return 'commander.html';
  if (role === ROLES.ADJUTANT) return 'intake.html';
  if ([ROLES.OPERATOR, ROLES.EVALUATOR].includes(role)) return 'app.html';
  return 'index.html';
}

export function profileForActiveEvent(profile = {}, pointer = {}, staff = null) {
  const activeEventId = pointer?.status === 'active' ? String(pointer.eventId || '') : '';
  if (profile.role === ROLES.ADMIN || !activeEventId ||
      Number(pointer.eventStaffingSchemaVersion || 0) !== EVENT_STAFFING_SCHEMA_VERSION) {
    return { ...profile, activeEventId, eventAccess:true };
  }

  const role = String(staff?.role || '');
  const team = roleNeedsTeam(role) ? Number(staff?.team) : null;
  const validAssignment = staff?.active === true &&
    EVENT_STAFF_ROLES.includes(role) &&
    (!roleNeedsTeam(role) || (Number.isInteger(team) && team >= 1 && team <= 20));
  if (!validAssignment) return { ...profile, activeEventId, eventAccess:false };

  const shadowing = role === ROLES.EVALUATOR && staff?.shadowing === true;
  const shadowingPatch = (shadowing || 'shadowing' in profile) ? { shadowing } : {};
  return { ...profile, ...shadowingPatch, role, team, activeEventId, eventAccess:true };
}
