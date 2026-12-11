// =====================================================
//  interview-ai.js — קריאת טופס ראיון ב-Gemini (Firebase AI Logic)
// =====================================================
// ה-SDK של Firebase AI Logic (firebase-ai) קיים רק בגרסאות חדשות, והאפליקציה
// עובדת עם 10.7.0. לכן נטען כאן מופע נפרד של Firebase 13.3.0 (אפליקציה בשם
// "interview-ai") רק לקריאת הטופס, בטעינה עצלה — לא משפיע על שאר האפליקציה.
// התמונות נשלחות למודל ולא נשמרות בשום מקום.
//
// הגדרות ב-firebase-config.js → APP_CONFIG.interviewAi:
//   backend: 'googleai' (Gemini Developer API) | 'agentplatform' (Vertex, דורש חיוב)
//   model:   מזהה המודל, למשל 'gemini-4-hydrogen'
//   location: אזור ל-agentplatform (ברירת מחדל global)
//   appCheckSiteKey: מפתח האתר (Site key) של reCAPTCHA v3 שנרשם ב-App Check

import { INTERVIEW_FIELDS, extractionPrompt, parseExtraction } from './interview-model.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.3.0';
export const DEFAULT_INTERVIEW_MODEL = 'gemini-4-hydrogen';

let modelPromise = null;

function settings() {
  const config = (typeof window !== 'undefined' && window.APP_CONFIG?.interviewAi) || {};
  return {
    backend: config.backend === 'agentplatform' ? 'agentplatform' : 'googleai',
    model: String(config.model || DEFAULT_INTERVIEW_MODEL),
    location: String(config.location || 'global'),
    appCheckSiteKey: String(config.appCheckSiteKey || ''),
    appCheckProvider: config.appCheckProvider === 'v3' ? 'v3' : 'enterprise'
  };
}

// App Check (Fraud Defense / reCAPTCHA) רק על המופע הנפרד של Gemini: השרת דוחה בקשה בלי
// אסימון תקף, כך שאי אפשר להשתמש במכסת Gemini של הפרויקט מחוץ לאפליקציה.
// שאר האפליקציה (Firestore, התחברות) לא משתמשת ב-App Check ולא מושפעת.
async function loadModel(fields) {
  const [{ initializeApp, getApps }, ai, appCheck] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-ai.js`),
    import(`${SDK}/firebase-app-check.js`)
  ]);
  const { getAI, getGenerativeModel, GoogleAIBackend, AgentPlatformBackend, Schema } = ai;
  const { appCheckSiteKey, appCheckProvider } = settings();
  if (!appCheckSiteKey) throw new Error('App Check לא הוגדר לקריאת טפסים (חסר appCheckSiteKey). פנה למנהל המערכת.');
  let app = getApps().find(item => item.name === 'interview-ai');
  if (!app) {
    app = initializeApp(window.FIREBASE_CONFIG, 'interview-ai');
    appCheck.initializeAppCheck(app, {
      provider: appCheckProvider === 'v3'
        ? new appCheck.ReCaptchaV3Provider(appCheckSiteKey)
        : new appCheck.ReCaptchaEnterpriseProvider(appCheckSiteKey),
      isTokenAutoRefreshEnabled: true
    });
  }
  const { backend, model, location } = settings();
  const instance = getAI(app, {
    backend: backend === 'agentplatform' ? new AgentPlatformBackend(location) : new GoogleAIBackend()
  });
  const properties = Object.fromEntries(fields.map(field => [field.key, Schema.string()]));
  properties.score = Schema.integer();
  properties.participantNumber = Schema.string();
  return getGenerativeModel(instance, {
    model,
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: Schema.object({ properties })
    }
  });
}

// images: [{ mimeType, base64 }] → { fields, score, participantNumber }
export async function readInterviewForm(images, fields = INTERVIEW_FIELDS) {
  if (!images?.length) throw new Error('לא נבחרה תמונה.');
  if (typeof window !== 'undefined' && typeof window.__interviewAiOverride === 'function') {
    // הזרקה לסימולציה בלבד (אין שם גישה ל-Gemini)
    return parseExtraction(await window.__interviewAiOverride(images, extractionPrompt(fields)), fields);
  }
  modelPromise ||= loadModel(fields).catch(error => { modelPromise = null; throw error; });
  const model = await modelPromise;
  let result;
  try {
    result = await model.generateContent([
      extractionPrompt(fields),
      ...images.map(image => ({ inlineData: { mimeType: image.mimeType, data: image.base64 } }))
    ]);
  } catch (error) {
    throw new Error(aiErrorMessage(error));
  }
  return parseExtraction(result.response.text(), fields);
}

export function aiErrorMessage(error) {
  const text = String(error?.message || error || '');
  if (/api-not-enabled|not been used|disabled|SERVICE_DISABLED|AI Logic/i.test(text)) {
    return 'קריאת הטופס לא מופעלת בפרויקט (Firebase AI Logic). פנה למנהל המערכת. אפשר להקליד את השדות ידנית.';
  }
  if (/App Check|app-check|appCheck/i.test(text)) {
    return 'אימות האפליקציה מול שירות הקריאה נכשל (App Check). רענן ונסה שוב; אם חוזר — פנה למנהל. אפשר להקליד ידנית.';
  }
  if (/quota|429|RESOURCE_EXHAUSTED/i.test(text)) return 'עומס על שירות הקריאה. נסה שוב בעוד דקה, או הקלד ידנית.';
  if (/network|fetch|Failed to fetch|offline/i.test(text)) return 'אין חיבור לשרת. אפשר להקליד ידנית ולסרוק שוב כשיש קליטה.';
  return 'קריאת הטופס נכשלה: ' + text.slice(0, 160);
}
