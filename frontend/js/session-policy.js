// Session lifecycle policy shared by the app, admin view, and automated tests.
// Keep this module free of DOM/Firebase dependencies so every time calculation
// has one deterministic implementation.

import { canControlSession } from './roles.js';

// תקרת סבב: 30 דקות. סבב שהמפק״צ לא עצר נסגר לבד בתקרה (גם אם יצא מהמסך).
export const DEFAULT_SESSION_LIMIT_SECONDS = 30 * 60;

// ── שעון מתוקן ──
// טלפון עם שעון לא מדויק (בגיבוש 8.12: +5.4 דקות) עצר סבב אוטומטית מוקדם מדי והציג
// שעון סבב שגוי. ההפרש מול השרת נמדד בפתיחת הדף (clock-offset.js) ומוחל רק כשהוא
// ברור (מעל CLOCK_OFFSET_APPLY_MS) — שעון תקין לא מקבל "תיקון" של רעש מדידה.
export const CLOCK_OFFSET_APPLY_MS = 2000;
export const CLOCK_OFFSET_WARN_MS = 60 * 1000;
let clockOffsetMs = 0;
export function setClockOffsetMs(offsetMs) {
  const value = Number(offsetMs);
  clockOffsetMs = Number.isFinite(value) && Math.abs(value) > CLOCK_OFFSET_APPLY_MS ? Math.round(value) : 0;
  return clockOffsetMs;
}
export function clockOffset() { return clockOffsetMs; }
// "עכשיו" לפי השרת: שעון המכשיר + ההפרש שנמדד (0 כשהשעון תקין או לא נמדד).
export function serverNowMs() { return Date.now() + clockOffsetMs; }

export function timestampToMs(value) {
  if (value == null) return null;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  return null;
}

// The commander's device records the tap itself (startTappedAt / endTappedAt).
// The server stamps startedAt/endedAt when the save arrives — 0.2–2 s after the
// tap on a mobile network — so the tap is the real moment. It is used only when
// plausible: not after the server time and at most TAP_LEAD_MAX_MS before it. A
// device with a wrong clock therefore falls back to the server time. While the
// server time is still pending (just saved), the tap is used.
export const TAP_LEAD_MAX_MS = 4000;

function tapOrServerMs(tap, server) {
  const tapMs = timestampToMs(tap);
  const serverMs = timestampToMs(server);
  if (serverMs == null) return tapMs;
  if (tapMs != null && tapMs <= serverMs && serverMs - tapMs <= TAP_LEAD_MAX_MS) return tapMs;
  return serverMs;
}

export function sessionStartMs(race) {
  return tapOrServerMs(race?.startTappedAt, race?.startedAt);
}

export function sessionStoredEndMs(race) {
  return tapOrServerMs(race?.endTappedAt, race?.endedAt);
}

export function sessionLimitMs(race) {
  const configured = Number(race?.timeLimitSeconds);
  const seconds = configured === DEFAULT_SESSION_LIMIT_SECONDS
    ? configured
    : DEFAULT_SESSION_LIMIT_SECONDS;
  return seconds * 1000;
}

export function sessionDeadlineMs(race) {
  const startedAt = sessionStartMs(race);
  return startedAt == null ? null : startedAt + sessionLimitMs(race);
}

export function isSessionExpired(race, nowMs = serverNowMs()) {
  if (!race || race.status !== 'running') return false;
  const deadline = sessionDeadlineMs(race);
  return deadline != null && Number(nowMs) >= deadline;
}

export function isSessionEffectivelyRunning(race, nowMs = serverNowMs()) {
  return Boolean(race?.status === 'running' && !isSessionExpired(race, nowMs));
}

export function effectiveSessionEndMs(race, nowMs = serverNowMs()) {
  const startedAt = sessionStartMs(race);
  if (startedAt == null) return null;
  const deadline = startedAt + sessionLimitMs(race);
  const storedEnd = sessionStoredEndMs(race);
  const candidate = race?.status === 'running'
    ? Number(nowMs)
    : (storedEnd ?? Number(nowMs));
  return Math.max(startedAt, Math.min(candidate, deadline));
}

export function effectiveSessionElapsedMs(race, nowMs = serverNowMs()) {
  const startedAt = sessionStartMs(race);
  const endedAt = effectiveSessionEndMs(race, nowMs);
  return startedAt == null || endedAt == null ? null : endedAt - startedAt;
}

export function measuredElapsedMs(race, measuredAt) {
  const startedAt = sessionStartMs(race);
  const measured = timestampToMs(measuredAt);
  if (startedAt == null || measured == null) return null;
  const elapsed = measured - startedAt;
  return elapsed >= 0 && elapsed <= sessionLimitMs(race) ? elapsed : null;
}

// משך כל חזרה בתחנת ספירה: הראשונה מתחילת הסבב, כל אחת אחריה מההקשה הקודמת.
// הקשה מחוץ לזמן הסבב (לפני ההתחלה / אחרי המגבלה) אינה נספרת.
export function repetitionDurationsMs(race, tapTimes) {
  const elapsed = (Array.isArray(tapTimes) ? tapTimes : [])
    .map(time => measuredElapsedMs(race, time))
    .filter(value => value != null)
    .sort((a, b) => a - b);
  return elapsed.map((value, index) => value - (index ? elapsed[index - 1] : 0));
}

export const canRoleControlSession = canControlSession;

// אישור עצירה: סבב שהתחיל לפני פחות מ-SHORT_ROUND_CONFIRM_MS כנראה נעצר בטעות
// (בגיבוש 8.12: סבבים של 4–9 שניות עם 1–8 הגעות מתוך 17) — השאלה אומרת זאת במפורש.
export const SHORT_ROUND_CONFIRM_MS = 30 * 1000;
export function stopConfirmationText(race, nowMs = serverNowMs()) {
  const startMs = sessionStartMs(race);
  const elapsed = startMs == null ? null : Math.max(0, nowMs - startMs);
  if (elapsed != null && elapsed < SHORT_ROUND_CONFIRM_MS) {
    return `הסבב התחיל לפני ${Math.round(elapsed / 1000)} שניות בלבד. ` +
      'המעריכים כנראה עוד לא סיימו לסמן. לסיים את הסבב בכל זאת?';
  }
  return 'לסיים את הסבב הנוכחי?';
}
