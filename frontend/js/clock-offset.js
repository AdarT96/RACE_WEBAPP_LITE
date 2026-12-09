// מדידת ההפרש בין שעון הטלפון לשעון השרת, בלי בקשה נוספת ל-Firestore:
// כותרת HTTP "Date" של השרת שמגיש את האפליקציה (GitHub Pages). דיוק של כשנייה —
// מספיק כדי לזהות טלפון שהשעון שלו זז בדקות (בגיבוש 8.12: +5.4 דקות).
import { CLOCK_OFFSET_WARN_MS, clockOffset, setClockOffsetMs } from './session-policy.js';

// offset = זמן השרת פחות זמן המכשיר, באמצע הבקשה (מבטל את רוב זמן ההלוך-חזור).
export function offsetFromDateHeader(dateHeader, sentAtMs, receivedAtMs) {
  const serverMs = Date.parse(String(dateHeader || ''));
  if (!Number.isFinite(serverMs) || !Number.isFinite(sentAtMs) || !Number.isFinite(receivedAtMs)) return null;
  if (receivedAtMs - sentAtMs > 10000) return null; // רשת איטית מדי — מדידה לא אמינה
  // הכותרת מעוגלת לשנייה כלפי מטה: מוסיפים חצי שנייה כאומדן אמצע
  return serverMs + 500 - (sentAtMs + receivedAtMs) / 2;
}

export function clockWarningText(offsetMs) {
  if (!Number.isFinite(offsetMs) || Math.abs(offsetMs) < CLOCK_OFFSET_WARN_MS) return '';
  const minutes = Math.round(Math.abs(offsetMs) / 6000) / 10;
  return `השעון בטלפון ${offsetMs < 0 ? 'מקדים' : 'מאחר'} בכ-${minutes} דקות. ` +
    'זמני הסבב מתוקנים אוטומטית, אבל מומלץ להפעיל "זמן אוטומטי" בהגדרות הטלפון.';
}

// מודד פעם אחת ומחיל את התיקון (רק אם ההפרש ברור). שקט בכל כשל — אז נשארים עם שעון המכשיר.
export async function measureClockOffset(url = location.href) {
  try {
    const sentAt = Date.now();
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    const receivedAt = Date.now();
    const offset = offsetFromDateHeader(response.headers.get('date'), sentAt, receivedAt);
    if (offset == null) return { offsetMs: clockOffset(), measured: false };
    setClockOffsetMs(offset);
    return { offsetMs: offset, measured: true, warning: clockWarningText(offset) };
  } catch (_) {
    return { offsetMs: clockOffset(), measured: false };
  }
}
