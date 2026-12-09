// =====================================================
//  load-watchdog.js — מסך שנתקע על "טוען" מתאושש לבד
// =====================================================
// בשטח נצפה מסך (בעיקר הלו״ז) שנשאר על "טוען" עד שסגרו ופתחו את האפליקציה.
// הסיבה הסבירה: המטמון המקומי של Firestore בדפדפן (IndexedDB) לא עונה — אחרי
// שהאפליקציה הייתה ברקע, או כשחלון אחר שלה מוקפא ומחזיק את המטמון. כל קריאה
// ממתינה לו בלי הגבלת זמן.
//
// השומר: אם המסך לא הוצג תוך זמן סביר, טוענים אותו שוב פעם אחת בלי המטמון
// המקומי — ישירות מהשרת, כמו אחרי סגירה ופתיחה. המצב נשמר רק ללשונית הנוכחית
// (sessionStorage), כך שפתיחה חדשה של האפליקציה חוזרת למטמון הרגיל. אם גם זה
// לא עזר — הודעה ברורה עם כפתור, במקום "טוען" אינסופי. בלי קליטה לא עושים
// דבר מלבד הודעה: טעינה מהשרת לא תעזור, והמטמון הוא מה שעובד אז.

export const LOAD_WATCHDOG_MS = 12000;
const MEMORY_CACHE_KEY = 'gibush-firestore-memory';

export function memoryCacheRequested(storage = globalThis.sessionStorage) {
  try { return storage?.getItem(MEMORY_CACHE_KEY) === '1'; }
  catch (_) { return false; }
}

function requestMemoryCache(storage = globalThis.sessionStorage) {
  try {
    storage.setItem(MEMORY_CACHE_KEY, '1');
    return storage.getItem(MEMORY_CACHE_KEY) === '1';
  } catch (_) { return false; }
}

// מה עושים כשהמסך לא נטען בזמן: 'wait-offline' | 'switch-to-server' | 'show-reload'
export function recoveryAction({ online = true, memoryMode = false } = {}) {
  if (!online) return 'wait-offline';
  return memoryMode ? 'show-reload' : 'switch-to-server';
}

export const RECOVERY_MESSAGES = Object.freeze({
  offline: 'אין חיבור לרשת. המסך ייטען כשהקליטה תחזור.',
  stuck: 'הטעינה נתקעה. נסה לטעון שוב, ואם זה חוזר — סגור את האפליקציה ופתח אותה מחדש.'
});

function banner() {
  let element = document.getElementById('load-watchdog-banner');
  if (element) return element;
  element = document.createElement('div');
  element.id = 'load-watchdog-banner';
  element.setAttribute('role', 'alert');
  element.dir = 'rtl';
  element.style.cssText = 'position:fixed; inset:auto 12px 12px 12px; z-index:6000; display:flex; gap:10px; ' +
    'align-items:center; justify-content:space-between; padding:12px 14px; border-radius:10px; ' +
    'background:#7c2d12; color:#fff7ed; font:600 14px/1.5 system-ui,sans-serif; box-shadow:0 6px 24px rgba(0,0,0,.35);';
  element.innerHTML = '<span data-text></span><button type="button" data-reload ' +
    'style="flex:none; min-height:40px; padding:6px 14px; border:0; border-radius:8px; background:#fff7ed; ' +
    'color:#7c2d12; font:700 14px system-ui,sans-serif">טען מחדש</button>';
  element.querySelector('[data-reload]').addEventListener('click', () => location.reload());
  (document.body || document.documentElement).appendChild(element);
  return element;
}

function showBanner(text, withReload) {
  const element = banner();
  element.querySelector('[data-text]').textContent = text;
  element.querySelector('[data-reload]').hidden = !withReload;
  element.hidden = false;
}

function hideBanner() {
  const element = document.getElementById('load-watchdog-banner');
  if (element) element.hidden = true;
}

// מתחיל למדוד מטעינת הדף. הדף קורא ל-done() כשהמסך הראשי (או הודעת שגיאה
// סופית) הוצג. מעבר לדף אחר מבטל את הטיימר ממילא.
export function startLoadWatchdog({ timeoutMs = LOAD_WATCHDOG_MS } = {}) {
  let finished = false;
  let timer = null;
  const arm = () => { timer = setTimeout(onTimeout, timeoutMs); };
  function onTimeout() {
    if (finished) return;
    const action = recoveryAction({ online: navigator.onLine !== false, memoryMode: memoryCacheRequested() });
    if (action === 'wait-offline') {
      showBanner(RECOVERY_MESSAGES.offline, false);
      window.addEventListener('online', () => { if (!finished) { hideBanner(); arm(); } }, { once: true });
      return;
    }
    if (action === 'switch-to-server' && requestMemoryCache()) {
      console.warn('[load-watchdog] screen did not load in time; reloading without the local cache');
      location.reload();
      return;
    }
    showBanner(RECOVERY_MESSAGES.stuck, true);
  }
  arm();
  return {
    done() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      hideBanner();
    }
  };
}
