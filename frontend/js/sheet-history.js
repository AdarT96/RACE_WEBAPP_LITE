// =====================================================
//  sheet-history.js — "חזור" של הטלפון סוגר חלון הערכה
// =====================================================
// חלון שנפתח מוסיף רשומת היסטוריה אחת, כך ש"חזור" סוגר אותו ולא יוצא מהמסך.
// סגירה בכפתור מוציאה את הרשומה (history.back), וזה אסינכרוני: אם פותחים
// מיד חלון נוסף (סיום ואז מספר הבא), ה-popstate של הסגירה הקודמת מגיע אחרי
// הפתיחה וסגר את החלון החדש — והציון הבא לא נשמר. לכן פתיחה ממתינה לסיום
// ה-back הקודם, ו-popstate שנגרם על ידינו אינו נחשב ל"חזור" של המשתמש.

export function createSheetHistory({ key, onUserBack }) {
  let pushed = false;
  let pendingBack = null;

  function push() {
    if (pushed) return;
    history.pushState({ ...(history.state || {}), [key]: true }, '');
    pushed = true;
  }

  window.addEventListener('popstate', () => {
    if (pendingBack || !pushed || history.state?.[key]) return;
    pushed = false;            // "חזור" של המשתמש כבר הוציא את הרשומה
    onUserBack();
  });

  return {
    opened(isStillOpen = () => true) {
      if (pendingBack) pendingBack.then(() => { if (isStillOpen()) push(); });
      else push();
    },
    closed() {
      if (!pushed) return;
      pushed = false;
      if (!history.state?.[key]) return;
      pendingBack = new Promise(resolve => {
        const done = () => {
          window.removeEventListener('popstate', done);
          clearTimeout(timer);
          pendingBack = null;
          resolve();
        };
        const timer = setTimeout(done, 600);
        window.addEventListener('popstate', done);
      });
      history.back();
    }
  };
}
