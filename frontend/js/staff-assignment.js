// =====================================================
//  staff-assignment.js — תפקיד וצוות בזמן אירוע פעיל
// =====================================================
// בזמן אירוע פעיל האפליקציה (וגם חוקי Firestore) קוראות תפקיד וצוות משיבוץ
// האירוע — events/{id}/staff/{uid} — ולא מרשומת המשתמש. שינוי בפאנל המנהל
// חייב לעדכן את שניהם, ואפליקציה פתוחה צריכה לדעת שהשיבוץ שלה השתנה.

import { EVENT_STAFF_ROLES, ROLES, roleLabel, roleNeedsTeam } from './roles.js';
import { padScheduleTeam } from './schedule-model.js';

const STAFF_ROLES = EVENT_STAFF_ROLES;

// השדות לעדכון במסמך הסגל כשהמנהל משנה תפקיד, צוות או חפיפה, או null כשאין מה
// לעדכן בו (המשתמש אינו משובץ, או הופך למנהל — מנהל אינו נקרא מהסגל).
// change: { role?, team?, shadowing? } — מפתח שלא נשלח נשאר כפי שהוא בשיבוץ.
// fallbackTeam: צוות מרשומת המשתמש, למעבר מתפקיד ללא צוות לתפקיד עם צוות.
export function staffPatchForUserChange(staff, change = {}, fallbackTeam = null) {
  if (!staff || staff.active === false) return null;
  const role = 'role' in change ? change.role : staff.role;
  if (role === ROLES.ADMIN) return null;
  if (!STAFF_ROLES.includes(role)) throw new Error('התפקיד אינו נתמך בסגל האירוע.');
  const includeShadowing = 'shadowing' in change || Boolean(staff.shadowing);
  const nextShadowing = role === ROLES.EVALUATOR
    ? ('shadowing' in change ? Boolean(change.shadowing) : Boolean(staff.shadowing))
    : false;
  const shadowingPatch = includeShadowing ? { shadowing: nextShadowing } : {};
  if (!roleNeedsTeam(role)) return { role, team: '', ...shadowingPatch };
  const team = 'team' in change
    ? padScheduleTeam(change.team)
    : padScheduleTeam(staff.team) || padScheduleTeam(fallbackTeam);
  if (!team) {
    throw new Error('המשתמש משובץ באירוע הפעיל ולכן חייב צוות. בחר צוות, או הסר אותו מהסגל בהגדרת האירוע.');
  }
  return { role, team, ...shadowingPatch };
}

// האם השיבוץ החי שונה ממה שהאפליקציה נטענה איתו. מחזיר הודעה למשתמש או null.
export function staffAssignmentChange(current = {}, staff = null) {
  if (!staff || staff.active === false) {
    return { kind: 'removed', message: 'השיבוץ שלך לאירוע הוסר — לחץ לרענון' };
  }
  if (staff.role !== current.role) {
    return {
      kind: 'role',
      message: `התפקיד שלך עודכן ל${roleLabel(staff.role, { shadowing: staff.shadowing })} — לחץ לרענון`
    };
  }
  if (roleNeedsTeam(staff.role) && Number(staff.team) !== Number(current.team)) {
    return { kind: 'team', message: `הצוות שלך עודכן לצוות ${Number(staff.team)} — לחץ לרענון` };
  }
  if (staff.role === ROLES.EVALUATOR && Boolean(staff.shadowing) !== Boolean(current.shadowing)) {
    return {
      kind: 'shadowing',
      message: `התפקיד שלך עודכן ל${roleLabel(staff.role, { shadowing: staff.shadowing })} — לחץ לרענון`
    };
  }
  return null;
}
