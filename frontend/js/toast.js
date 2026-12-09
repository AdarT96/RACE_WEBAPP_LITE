// =====================================================
//  toast.js — הודעה קופצת אחת בכל רגע
//  הודעה חדשה מחליפה את הקודמת, כך ששתי הודעות סותרות ("הסבב עדיין לא נשמר"
//  ומיד אחריה "סבב 2 הסתיים", או שגיאה לצד "נשמר") לא מוצגות יחד.
// =====================================================

const DURATION_MS = { error: 5000 };
const DEFAULT_DURATION_MS = 3800;
// בחלון ההערכה (bottom sheet) המעריך לוחץ שוב מיד: אישור קצר של שנייה, קטן
// ובראש המסך — לא מעל "סיום". שגיאה נשארת 5 שניות כדי שלא תוחמץ.
const COMPACT_DURATION_MS = 1000;

export function toastDuration(type, { compact = false } = {}) {
  if (compact && type !== 'error') return COMPACT_DURATION_MS;
  return DURATION_MS[type] ?? DEFAULT_DURATION_MS;
}

const compactMode = () => Boolean(globalThis.document?.body?.classList.contains('eval-sheet-open'));

export function showToast(message, type = 'info', container = document.getElementById('toast-container')) {
  if (!container) return null;
  const text = String(message ?? '');
  const current = container.firstElementChild;
  // אותה הודעה שוב (למשל לחיצה כפולה) רק מאריכה את זמן ההצגה.
  const compact = compactMode();
  if (current && current.textContent === text && current.classList.contains(type)) {
    clearTimeout(current.expiry);
    current.expiry = setTimeout(() => current.remove(), toastDuration(type, { compact }));
    return current;
  }
  [...container.children].forEach(item => clearTimeout(item.expiry));
  container.replaceChildren();
  const element = document.createElement('div');
  element.className = `toast ${type}${compact ? ' compact' : ''}`;
  element.setAttribute('role', type === 'error' ? 'alert' : 'status');
  element.textContent = text;
  container.appendChild(element);
  element.expiry = setTimeout(() => element.remove(), toastDuration(type, { compact }));
  return element;
}
