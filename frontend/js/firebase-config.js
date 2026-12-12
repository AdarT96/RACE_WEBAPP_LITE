// =====================================================
//  Firebase Configuration — deployed client configuration
//  Firebase web keys are public identifiers; authorization lives in Firestore rules.
// =====================================================

const FIREBASE_CONFIG = {
  apiKey:            "AIzaSyCRjVAsc0A3apWmwFAHWD3q4riABLKdFRA",
  authDomain:        "race-webapp-lite.firebaseapp.com",
  projectId:         "race-webapp-lite",
  storageBucket:     "race-webapp-lite.firebasestorage.app",
  messagingSenderId: "118416374883",
  appId:             "1:118416374883:web:fb6ae38f231412f5d70c56"
};

// =====================================================
//  App Settings
// =====================================================
const APP_CONFIG = {
  appVersion: "lite-v1.4-formation-catalogs",

  // Google Apps Script endpoint (same Sheet as the full ESP32 app; irrelevant fields sent empty).
  // פריסת 23.08.2026. הפריסה הקודמת (AKfycbwctfnIiKlonwevxWfG6X4H_dL-BxBwUb4cIpJtVPCGnT3CWALBpDkmdufgDn8-xgCTFg…) עדיין קיימת ומריצה קוד ישן —
  // כל עוד הכתובת כאן לא מצביעה על הפריסה הפעילה, הקוד החדש לא מגיע לאפליקציה.
  sheetsApiUrl: "https://script.google.com/macros/s/AKfycbwctfnIiKlonwevxWfG6X4H_dL-BxBwUb4cIpJtVPCGnT3CWALBpDkmdufgDn8-xgCTFg/exec",
  sheetsApiKey: "YOUR_SECRET_KEY_HERE",

  // Team count for registration.
  maxTeamNumber: 20,

  // תחנת "ראיונות": קריאת טופס בכתב יד ב-Gemini דרך Firebase AI Logic.
  // backend: 'googleai' = Gemini Developer API; 'agentplatform' = Vertex AI
  // (דורש חיוב, והתוכן לא משמש לאימון מודלים). יש להפעיל את AI Logic
  // בקונסולת Firebase של הפרויקט לפני השימוש.
  // App Check: AI Logic דוחה בקשות בלי אסימון App Check תקף. appCheckSiteKey הוא
  // מפתח האתר (ציבורי) שנרשם ב-App Check; appCheckProvider: "enterprise" (Fraud
  // Defense / reCAPTCHA Enterprise) או "v3" (reCAPTCHA Classic).
  interviewAi: {
    // models: סדר הניסיון — כשמודל מגיע למכסה עוברים לבא (בחינם: 20, 20 ו-500 ביום)
    backend: "googleai", models: ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.5-flash-lite"], location: "global",
    appCheckProvider: "enterprise", appCheckSiteKey: "6LfB-UQuAAAAALTgr2FA-sVwx1-xOWceKsF2331X"
  },

  // 17 station types are defined in js/station-types.js. Per-team ordering lives in Firestore `teams/{teamNumber}.stationMap`.
  stationCount: 17,
  defaultStationNames: {
    "01": "מילוי שק",
    "02": "ספרינטים",
    "03": "דמקה",
    "04": "אלונקה סוציומטרי",
    "05": "עצבים מברזל",
    "06": "זחילות",
    "07": "תחנה 07",
    "08": "תחנה 08"
  },

  commentTags: ["טכניקה", "מצוינות", "מהירות", "עבודת צוות", "דיוק", "מנהיגות"]
};

window.FIREBASE_CONFIG = FIREBASE_CONFIG;
window.APP_CONFIG = APP_CONFIG;
