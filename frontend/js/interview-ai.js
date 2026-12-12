// =====================================================
//  interview-ai.js — קריאת טופס ראיון ב-Gemini (Firebase AI Logic)
// =====================================================
// ה-SDK של Firebase AI Logic (firebase-ai) קיים רק בגרסאות חדשות, והאפליקציה
// עובדת עם 10.7.0. לכן נטען כאן מופע נפרד של Firebase 13.3.0 (אפליקציה בשם
// "interview-ai") רק לקריאת הטופס, בטעינה עצלה — לא משפיע על שאר האפליקציה.
// התמונות נשלחות למודל ולא נשמרות בשום מקום.
//
// שרשרת מודלים: בתוכנית החינמית לכל מודל מכסה נפרדת (hydrogen ו-3.8-flash:
// 5 בדקה ו-20 ביום; 3.5-flash-lite: 15 בדקה ו-500 ביום). כשמודל מגיע
// למכסה (429) עוברים לבא בתור, והמכשיר זוכר לכמה זמן לדלג עליו — דקה במכסה
// לדקה, עד איפוס המכסה היומית (חצות שעון קליפורניה) במכסה היומית.
//
// הגדרות ב-firebase-config.js → APP_CONFIG.interviewAi:
//   backend: 'googleai' (Gemini Developer API) | 'agentplatform' (Vertex, דורש חיוב)
//   models:  סדר המודלים, הטוב קודם (ברירת מחדל DEFAULT_INTERVIEW_MODELS)
//   location: אזור ל-agentplatform (ברירת מחדל global)
//   appCheckProvider / appCheckSiteKey: App Check (Fraud Defense או reCAPTCHA v3)

import { HANDWRITING_INSTRUCTION, INTERVIEW_FIELDS, extractionPrompt, parseExtraction } from './interview-model.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.3.0';
export const DEFAULT_INTERVIEW_MODELS = Object.freeze(['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']);
const COOLDOWN_KEY = 'interview-ai-cooldowns';
const MINUTE_MS = 60 * 1000;

let basePromise = null;
const modelCache = new Map();

function settings() {
  const config = (typeof window !== 'undefined' && window.APP_CONFIG?.interviewAi) || {};
  const models = Array.isArray(config.models) && config.models.length ? config.models.map(String)
    : config.model ? [String(config.model)] : [...DEFAULT_INTERVIEW_MODELS];
  return {
    backend: config.backend === 'agentplatform' ? 'agentplatform' : 'googleai',
    models,
    location: String(config.location || 'global'),
    appCheckSiteKey: String(config.appCheckSiteKey || ''),
    appCheckProvider: config.appCheckProvider === 'v3' ? 'v3' : 'enterprise'
  };
}

// ── מכסות (טהור, נבדק ביחידה) ──
export function isQuotaError(error) {
  const text = String(error?.message || error || '');
  return Number(error?.customErrorData?.status) === 429 || /\[429\b|RESOURCE_EXHAUSTED|quota/i.test(text);
}

// כמה זמן לדלג על מודל אחרי 429: מכסה יומית — עד האיפוס הבא (חצות בשעון
// הפסיפי, 08:00 UTC; בשעון קיץ אמריקאי 07:00 — לוקחים את המאוחר); אחרת לפי
// "retry in Ns" שהשרת מציין, או דקה.
export function quotaCooldownMs(error, nowMs = Date.now()) {
  const text = String(error?.message || error || '');
  if (/per\s*day|PerDay|requests?_per_day|daily/i.test(text)) {
    const reset = new Date(nowMs);
    reset.setUTCHours(8, 0, 0, 0);
    if (reset.getTime() <= nowMs) reset.setUTCDate(reset.getUTCDate() + 1);
    return reset.getTime() - nowMs;
  }
  const seconds = Number((text.match(/retry in\s+([\d.]+)\s*s/i) || text.match(/"retryDelay"\s*:\s*"([\d.]+)s"/i) || [])[1]);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(Math.ceil(seconds * 1000) + 1000, 10 * MINUTE_MS) : MINUTE_MS;
}

// סדר הניסיון: מודלים שלא בהשהיה, לפי הסדר. אם כולם בהשהיה — כולם (אולי התאפסו).
export function modelOrder(models, cooldowns = {}, nowMs = Date.now()) {
  const ready = models.filter(model => !(Number(cooldowns[model]) > nowMs));
  return ready.length ? ready : [...models];
}

function readCooldowns() {
  try { return JSON.parse(localStorage.getItem(COOLDOWN_KEY) || '{}') || {}; } catch (_) { return {}; }
}
function writeCooldown(model, untilMs) {
  try {
    const all = readCooldowns();
    all[model] = untilMs;
    localStorage.setItem(COOLDOWN_KEY, JSON.stringify(all));
  } catch (_) { /* גלישה פרטית — רק בלי זיכרון */ }
}

// App Check (Fraud Defense / reCAPTCHA) רק על המופע הנפרד של Gemini: השרת דוחה בקשה בלי
// אסימון תקף, כך שאי אפשר להשתמש במכסת Gemini של הפרויקט מחוץ לאפליקציה.
// שאר האפליקציה (Firestore, התחברות) לא משתמשת ב-App Check ולא מושפעת.
async function loadBase() {
  const [{ initializeApp, getApps }, ai, appCheck] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-ai.js`),
    import(`${SDK}/firebase-app-check.js`)
  ]);
  const { getAI, GoogleAIBackend, AgentPlatformBackend } = ai;
  const { appCheckSiteKey, appCheckProvider, backend, location } = settings();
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
  const instance = getAI(app, {
    backend: backend === 'agentplatform' ? new AgentPlatformBackend(location) : new GoogleAIBackend()
  });
  return { ai, instance };
}

async function generativeModel(name, fields) {
  if (modelCache.has(name)) return modelCache.get(name);
  basePromise ||= loadBase().catch(error => { basePromise = null; throw error; });
  const { ai, instance } = await basePromise;
  const { getGenerativeModel, Schema } = ai;
  const properties = Object.fromEntries(fields.map(field => [field.key, Schema.string()]));
  properties.score = Schema.integer();
  properties.participantNumber = Schema.string();
  const model = getGenerativeModel(instance, {
    model: name,
    systemInstruction: HANDWRITING_INSTRUCTION,
    // בלי temperature: ב-Gemini 3 ומעלה Google ממליצה להשאיר את ברירת המחדל
    // (1.0) — ערך נמוך עלול לגרום ללולאות ולירידה באיכות. התשובה ממילא
    // מוגבלת לסכמת JSON, וההנחיה דורשת העתקה מדויקת.
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: Schema.object({ properties })
    }
  });
  modelCache.set(name, model);
  return model;
}

// images: [{ mimeType, base64 }] → { fields, score, participantNumber, model, fallback }
// onAttempt(model, index): לעדכון ההודעה במסך כשעוברים למודל גיבוי.
export async function readInterviewForm(images, fields = INTERVIEW_FIELDS, { onAttempt } = {}) {
  if (!images?.length) throw new Error('לא נבחרה תמונה.');
  if (typeof window !== 'undefined' && typeof window.__interviewAiOverride === 'function') {
    // הזרקה לסימולציה בלבד (אין שם גישה ל-Gemini)
    const models = modelOrder(settings().models, readCooldowns());
    for (let index = 0; index < models.length; index++) {
      onAttempt?.(models[index], index);
      try {
        const text = await window.__interviewAiOverride(images, extractionPrompt(fields), models[index], HANDWRITING_INSTRUCTION);
        return { ...parseExtraction(text, fields), model: models[index], fallback: models[index] !== settings().models[0] };
      } catch (error) {
        if (!isQuotaError(error)) throw new Error(aiErrorMessage(error));
        writeCooldown(models[index], Date.now() + quotaCooldownMs(error));
      }
    }
    throw new Error(allExhaustedMessage());
  }
  const { models: configured } = settings();
  const models = modelOrder(configured, readCooldowns());
  const content = [
    extractionPrompt(fields),
    ...images.map(image => ({ inlineData: { mimeType: image.mimeType, data: image.base64 } }))
  ];
  for (let index = 0; index < models.length; index++) {
    const name = models[index];
    onAttempt?.(name, index);
    let result;
    try {
      result = await (await generativeModel(name, fields)).generateContent(content);
    } catch (error) {
      console.error(`[interview-ai] ${name} failed:`, error);
      if (isQuotaError(error)) {
        writeCooldown(name, Date.now() + quotaCooldownMs(error));
        continue;                                   // המודל הבא בשרשרת
      }
      throw new Error(aiErrorMessage(error));
    }
    return { ...parseExtraction(result.response.text(), fields), model: name, fallback: name !== configured[0] };
  }
  throw new Error(allExhaustedMessage());
}

function allExhaustedMessage() {
  const cooldowns = readCooldowns();
  const soonest = Math.min(...settings().models.map(model => Number(cooldowns[model]) || 0).filter(Boolean));
  const minutes = Number.isFinite(soonest) ? Math.max(1, Math.ceil((soonest - Date.now()) / MINUTE_MS)) : 1;
  return `כל מודלי הקריאה הגיעו כרגע למכסה. אפשר להקליד ידנית, או לנסות שוב בעוד ${minutes > 90 ? `${Math.round(minutes / 60)} שעות` : `${minutes} דקות`}.`;
}

// הודעה למעריך לפי הסיבה האמיתית. שגיאות של ה-SDK נראות כך:
// "AI: Error fetching from https://…: [404 Not Found] models/… is not found (AI/fetch-error)"
// — המילה fetching אינה אומרת שאין רשת; קובעים לפי הקוד שבסוגריים. הפרט
// מהשרת מצורף, כדי שאפשר יהיה לדעת מה לתקן.
export function aiErrorMessage(error) {
  const text = String(error?.message || error || '');
  const status = Number((text.match(/\[(\d{3})\b/) || [])[1] || error?.customErrorData?.status || 0);
  const detail = (text.includes(']') ? text.replace(/^[\s\S]*?\]\s*/, '') : '')
    .replace(/\s*\((?:AI|appCheck)\/[^)]*\)\s*$/, '').trim().slice(0, 180);
  const withDetail = message => (detail ? `${message} [${status || ''} ${detail}]` : message);
  if (/App Check|appCheck|app-check|recaptcha/i.test(text)) {
    return withDetail('אימות האפליקציה מול שירות הקריאה נכשל (App Check). רענן ונסה שוב; אם חוזר — פנה למנהל. אפשר להקליד ידנית.');
  }
  if (status === 404 || /is not found|not supported for generateContent/i.test(text)) {
    return withDetail('מודל הקריאה לא נמצא בשירות (הגדרת המודל). פנה למנהל. אפשר להקליד ידנית.');
  }
  if (status === 403 || /SERVICE_DISABLED|api-not-enabled|not been used|PERMISSION_DENIED/i.test(text)) {
    return withDetail('שירות הקריאה (Firebase AI Logic) לא מופעל או חסום בפרויקט. פנה למנהל. אפשר להקליד ידנית.');
  }
  if (status === 429 || /quota|RESOURCE_EXHAUSTED/i.test(text)) {
    return withDetail('עומס או מכסה על שירות הקריאה. נסה שוב בעוד דקה, או הקלד ידנית.');
  }
  if (status >= 400) return withDetail(`שירות הקריאה דחה את הבקשה (${status}). אפשר להקליד ידנית.`);
  if (/Failed to fetch|NetworkError|network request failed|offline|ERR_INTERNET/i.test(text)) {
    return 'אין חיבור לשרת. אפשר להקליד ידנית ולסרוק שוב כשיש קליטה.';
  }
  return 'קריאת הטופס נכשלה: ' + text.slice(0, 200);
}
