// ============================================================
//  Google Apps Script — סנכרון גיבוש (גרסת LITE)
//  קובץ צוות (טאב לכל תחנה) · קובץ מעריך אישי (טאב לכל מועמד).
//  שורה לכל (תחנה × סבב × מעריך) — כל ההערכות, בלי ממוצע.
// ============================================================

// ---------- Settings ----------
var SHEET_ID       = "1MHJBLY5a7idjjQG783aYYf_lraHXmGmvivIZ1n0pqDE";
var API_SECRET_KEY = "YOUR_SECRET_KEY_HERE";

var TIMESTAMP_FORMAT = "yyyy-MM-dd HH:mm:ss";
var TIMEZONE         = "Asia/Jerusalem";

// רישומים בקובץ הראשי (מרכזייה בלבד — לא מחזיק נתוני הערכה)
var EVAL_REGISTRY_TAB     = "קבצי מעריכים";
var EVAL_FOLDER_NAME      = "קבצי מעריכים";
var EVAL_REGISTRY_HEADERS = ["UID", "שם מעריך", "צוות", "File ID", "קישור", "נוצר", "Event ID"];
var TEAM_REGISTRY_TAB     = "קבצי צוותים";
var TEAM_FOLDER_NAME      = "קבצי צוותים";
var TEAM_REGISTRY_HEADERS = ["צוות", "File ID", "קישור", "נוצר", "Event ID"];

// המקום היחיד שיוצר קבצים משויכים לאירוע. הודעות "חסר קובץ" מפנות לכאן —
// כפתורי היצירה הישנים בפאנל המנהל יצרו קבצים ללא Event ID, שהסנכרון לא מוצא.
var CREATE_FILES_HINT = "הגדרת אירוע → שלב 5 \"צור/בדוק קבצי אירוע\"";

// תיקיית האירוע ב-Drive — אחת לכל האירוע (2–4 ימים). ריק = מחושב אוטומטית
// "גיבוש <חודש> <שנה>" מהתאריך הנוכחי (אירוע אחד בחודש). אפשר לקבע שם ידני.
var EVENT_FOLDER_NAME = "";

// כותרות טאב מועמד (מבנה קבוע)
// קובץ המעריך — טאב לכל מועמד, שורה לכל (תחנה × מעריך). ההערכה שייכת לתחנה
// כולה; המקום/המדידה של כל סבב נכתבים באותו תא לפי סדר הסבבים ("3 / 5 / 2").
var PARTICIPANT_HEADERS = ["תחנה", "מס׳ תחנה", "מקום", "מספר", "פרמטר א׳", "ציון א׳", "פרמטר ב׳", "ציון ב׳", "מעריך", "הערות"];
var GENERAL_STATION_LABEL = "(הערה כללית)";

// קובץ הצוות — טאב לכל סוג תחנה: שורה לכל (מס׳ תחנה × מועמד × מעריך), כי
// שתי תחנות מאותו סוג הן תחנות נפרדות. ממוין לפי מס׳ תחנה ואז מועמד.
var STATION_HEADERS = ["מס׳ תחנה", "מקום", "מועמד", "זמן", "מדידה", "פרמטר א׳", "ציון א׳", "פרמטר ב׳", "ציון ב׳", "מעריך", "הערות"];
var GENERAL_NOTES_TAB     = "הערות כלליות";
var GENERAL_NOTES_HEADERS = ["מועמד", "מעריך", "הערה"];

// ---------- סוגי תחנות (מסונכרן עם frontend/js/station-types.js) ----------
var STATION_TYPES = {
  jerrycans: { name: "סחיבת ג׳ריקנים", measure: "reps", measureLabel: "מספר חזרות", params: ["חוסן וכושר הסתגלות"] },
  stretcher: { name: "אלונקה סוציומטרית", measure: "place", params: ["אקטיביות", "אינטליגנציה חברתית"] },
  crawls: { name: "זחילות", measure: "reps", measureLabel: "מספר חזרות", params: ["חוסן וכושר הסתגלות"] },
  sprints: { name: "ספרינטים", measure: "place", params: ["חוסן וכושר הסתגלות"] },
  ironNerves: { name: "עצבים מברזל", measure: "reps", measureLabel: "מספר ברגים", params: ["חוסן וכושר הסתגלות"] },
  magen: { name: "מגנן", measure: "none", params: ["אינטליגנציה חברתית", "אקטיביות"] },
  dynamicFitness: { name: "תרגיל כושר דינמי", measure: "general", params: ["חוסן וכושר הסתגלות"] },
  tent: { name: "אוהל", measure: "none", params: ["אקטיביות", "אינטליגנציה חברתית"] },
  checkers: { name: "דמקה", measure: "none", params: ["אסרטיביות", "ניתוח מידע ושיקול דעת"] },
  spiderWeb: { name: "קורי עכביש", measure: "none", params: ["אינטליגנציה חברתית", "אקטיביות"] },
  pullup: { name: "מתח", measure: "none", params: ["חוסן וכושר הסתגלות"] },
  minefield: { name: "שדה מוקשים", measure: "none", params: ["אקטיביות", "אסרטיביות"] },
  sackFill: { name: "מילוי שק", measure: "reps", measureLabel: "מספר חזרות", params: ["אקטיביות"] },
  ladder: { name: "צא מזה – סולם ההצלחה", measure: "reps", measureLabel: "שלב שהגיע אליו", params: ["חוסן וכושר הסתגלות", "ניתוח מידע ושיקול דעת"] },
  puzzleA: { name: "פאזל + בניית A", measure: "none", params: ["חוסן וכושר הסתגלות", "אינטליגנציה חברתית"] },
  debate: { name: "דיבייט", measure: "none", params: ["אסרטיביות"] },
  discussion: { name: "דיון", measure: "none", params: ["אינטליגנציה חברתית"] }
};
var STATION_ORDER = ["jerrycans", "stretcher", "crawls", "sprints", "ironNerves", "magen", "dynamicFitness", "tent", "checkers", "spiderWeb", "pullup", "minefield", "sackFill", "ladder", "puzzleA", "debate", "discussion"];

// ---------- Router ----------
// נאסף במהלך הבקשה ומצורף לתשובה. Apps Script מאתחל גלובלים בכל הרצה,
// כך שאין דליפה בין בקשות.
var REQUEST_WARNINGS = [];
function addRequestWarning_(message) {
  if (REQUEST_WARNINGS.indexOf(message) === -1) REQUEST_WARNINGS.push(message);
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  REQUEST_WARNINGS = [];
  try {
    lock.waitLock(20000);
    var payload = JSON.parse(e.postData.contents || "{}");

    if (API_SECRET_KEY && API_SECRET_KEY !== "YOUR_SECRET_KEY_HERE") {
      if (payload.key !== API_SECRET_KEY) return buildResponse(false, "Unauthorized");
    }

    var ss = openSpreadsheet_(SHEET_ID,
      "הקובץ הראשי (SHEET_ID) לא נגיש — נמחק, הועבר לסל, או שאין לסקריפט הרשאה אליו. " +
      "בדוק את SHEET_ID ב-Code.gs ואת הרשאות הפריסה");
    var type = String(payload.type || "").trim();

    if (type === "general_note")           return handleGeneralNote_(ss, payload);
    if (type === "ensure_evaluator_sheet") return handleEnsureEvaluatorSheet_(ss, payload);
    if (type === "ensure_team_sheet")      return handleEnsureTeamSheet_(ss, payload);
    if (type === "ensure_files")           return handleEnsureFiles_(ss, payload);
    if (type === "audit_files")            return handleAuditFiles_(ss, payload);
    if (type === "sync_batch")             return handleSyncBatch_(ss, payload);
    if (type === "reset_registries")       return handleResetRegistries_(ss, payload);
    if (type === "set_drive_target")       return handleSetDriveTarget_(payload);
    if (type === "get_drive_target")       return handleGetDriveTarget_();
    if (type === "write_summary_sheet")    return handleWriteSummarySheet_(payload);
    return handleRaceRow_(ss, payload);

  } catch (err) {
    return buildResponse(false, "Error: " + err.message);
  } finally {
    // חשוב: לשטוף כתיבות (כולל רישום קובץ צוות/מעריך חדש) לפני שחרור הנעילה,
    // כדי שהבקשה המקבילה הבאה תראה את הרישום ולא תיצור קובץ כפול.
    try { SpreadsheetApp.flush(); } catch (ignored) {}
    try { lock.releaseLock(); } catch (ignored) {}
  }
}

// פתיחת כתובת ה-exec בדפדפן מחזירה את הגרסה הפרוסה בפועל.
// בלי זה אין דרך להבדיל בין "הקוד נשמר בעורך" לבין "הקוד נפרס" —
// שמירה לבדה אינה מעלה לאוויר, וזה בדיוק המקום שבו טעינו.
// לעדכן את CODE_VERSION בכל שינוי מהותי ב-Code.gs.
var CODE_VERSION = "2026-12-11-interviews-sheet-v1";

// FEATURES מפורט כאן ונבדק מול הראוטר בבדיקה למטה, כדי ש-doGet לא יוכל
// להצהיר על יכולת שאינה קיימת בפריסה. הצהרה לא מדויקת גרועה מכלום:
// היא גורמת לבדיקת הפריסה לעבור בזמן שהיא בעצם נכשלת.
var FEATURES = ["ensure_team_sheet", "audit_files", "reset_registries", "sync_batch",
                "set_drive_target", "get_drive_target", "event_scoped_files", "ensure_files", "formation_catalog_v1",
                "summary_sheet_v1", "interviews_sheet_v1"];

function doGet(e) {
  return buildDataResponse_(true, "Gibush sync alive", {
    version: CODE_VERSION,
    features: FEATURES,
    driveAccess: driveProbe_()
  });
}

// ════════════════════════════════════════════════════════════
//  להריץ מהעורך פעם אחת: Run ▶ authorizeDrive
// ════════════════════════════════════════════════════════════
// הרצת doGet או פונקציה אחרת לא תבקש הרשאת Drive, כי הן לא נוגעות
// ב-DriveApp — האישור נדרש רק כשקריאה אמיתית מתבצעת. הפונקציה הזו
// קיימת בשביל לגרום למסך ההרשאות להופיע.
//
// אחרי האישור חובה לפרוס מחדש (Deploy → Manage deployments → ✏️ →
// New version): אפליקציית ה-web רצה עם ההרשאות שהיו בזמן הפריסה.
function authorizeDrive() {
  var root = DriveApp.getRootFolder().getName();
  var main = DriveApp.getFileById(SHEET_ID).getName();

  // חייב להפעיל createFolder בפועל: היא דורשת הרשאת Drive מלאה, רחבה
  // יותר מקריאה. בלי הקריאה הזו מסך ההרשאות מבקש רק את הצר — וזה בדיוק
  // מה שהפיל את יצירת הקבצים ביעד החדש.
  var probe = DriveApp.getRootFolder().createFolder("gibush-permission-probe");
  probe.setTrashed(true);

  Logger.log("Drive OK — root: %s | main sheet: %s | createFolder: OK", root, main);
  return "Drive OK (כולל יצירת תיקיות) — " + main;
}

// בודקת אם לסקריפט באמת יש הרשאת Drive פעילה. זו החשודה המרכזית
// בכפילויות: כשהיא חסרה, כל בדיקת קיום קובץ נכשלת.
function driveProbe_() {
  try {
    DriveApp.getRootFolder().getName();
    return "ok";
  } catch (err) {
    return "FAILED: " + err.message;
  }
}

// ---------- זיהוי סוג התחנה ----------
function resolveType_(payload) {
  if (payload.formation_config_schema_version !== undefined || payload.formation_type_id !== undefined ||
      payload.formation_type_revision !== undefined) {
    // Typed events describe their immutable snapshot; never use legacy slot defaults.
    if (payload.formation_config_schema_version !== 1 ||
        ["oketz_boys", "oketz_girls"].indexOf(payload.formation_type_id) < 0 ||
        !Number.isSafeInteger(payload.formation_type_revision) || payload.formation_type_revision < 1 ||
        !eventId_(payload) || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(payload.station_type || "") ||
        typeof payload.station_name !== "string" || !payload.station_name.trim() ||
        ["place", "reps", "none", "general"].indexOf(payload.measure) < 0 ||
        !Array.isArray(payload.params) || payload.params.length > 2 ||
        payload.params.some(function (p) { return typeof p !== "string" || !p.trim(); }) ||
        new Set(payload.params).size !== payload.params.length) {
      throw new Error("Invalid formation catalog row — no data was written");
    }
    return { id:payload.station_type, def:{ name:payload.station_name, measure:payload.measure,
      measureLabel:String(payload.measure_label || ""), params:payload.params.slice() } };
  }
  var id = String(payload.station_type || "").trim();
  if (id && STATION_TYPES[id]) return { id: id, def: STATION_TYPES[id] };

  var name = String(payload.station_name || "").trim();
  if (name) for (var k in STATION_TYPES) if (STATION_TYPES[k].name === name) return { id: k, def: STATION_TYPES[k] };

  var n = parseInt(String(payload.station || "").replace(/\D+/g, ""), 10);
  if (n >= 1 && STATION_ORDER[n - 1]) { var kk = STATION_ORDER[n - 1]; return { id: kk, def: STATION_TYPES[kk] }; }
  return null;
}

// ---------- Race row handler ----------
function handleRaceRow_(ss, payload) {
  var pid = participantId_(payload);
  if (!pid) return buildResponse(false, "Missing id");
  var t = resolveType_(payload);
  if (!t) return buildResponse(false, "Unknown station");

  // הגדרה אפקטיבית: מעדיף מה שה-app שלח (משקף עריכות מנהל ב-Firestore),
  // ונופל חזרה ל-STATION_TYPES המוטמע כאן.
  var def = effectiveDef_(payload, t.def);

  var team = teamId_(payload);
  if (!team) return buildResponse(false, "Missing team");

  // נתיב חם — כתיבה בלבד. קובץ חסר הוא שגיאה, לא טריגר ליצירה.
  var teamSs = findTeamFile_(ss, team, eventId_(payload));
  if (!teamSs) return buildResponse(false, missingTeamFileMsg_(team));
  writeStationRow_(teamSs, payload, def);   // קובץ צוות — טאב לפי תחנה

  var warning = mirrorToEvaluatorFile_(ss, payload, function (evalSs) {
    writeParticipantRow_(evalSs, payload, def);  // קובץ מעריך — טאב לפי מועמד
  });

  return buildDataResponse_(true, "OK: " + def.name + " / מועמד " + pid, { warning: warning });
}

// ---------- קובץ צוות: טאב לכל תחנה ----------
// מבנה מקביל לקובץ "תוצאות": כל הצוות בטאב אחד לכל תחנה, ממוין לפי
// סבב ואז מקום. אותם נתונים כמו בקובץ המעריך, מקובצים אחרת.
function writeStationRow_(ss, payload, def) {
  var pid = participantId_(payload);
  if (!pid) return;

  var sheet = getOrCreateSheet_(ss, String(def.name));
  ensureHeaders_(sheet, STATION_HEADERS, "#0f766e");

  var stationNo = stationNumber_(payload);
  var evalName  = String(payload.evaluator_name || "");
  var vals      = buildStationRow_(payload, def, stationNo, evalName, pid);

  var rowIndex = findStationRow_(sheet, pid, stationNo, evalName);
  if (rowIndex > 0) sheet.getRange(rowIndex, 1, 1, STATION_HEADERS.length).setValues([vals]);
  else sheet.appendRow(vals);

  sortStationTab_(sheet);
}

// עמודות: מס׳ תחנה·מקום·מועמד·זמן·מדידה·פרמטר א׳·ציון א׳·פרמטר ב׳·ציון ב׳·מעריך·הערות
function buildStationRow_(payload, def, stationNo, evalName, pid) {
  var vals = [];
  for (var i = 0; i < STATION_HEADERS.length; i++) vals.push("");

  vals[0] = stationNo;
  if (def.measure === "place") vals[1] = roundsCell_(roundPlaces_(payload));
  vals[2] = pid;
  vals[3] = (def.measure === "reps" && Array.isArray(payload.rep_durations_list))
    ? repDurationsCell_(payload.rep_durations_list, payload.reps_manual_list)
    : roundsCell_(roundTimes_(payload).map(msToClock_));
  if (def.measure === "reps") vals[4] = roundsCell_(roundReps_(payload));

  var scores = payload.scores || {};
  var params = def.params || [];
  if (params[0]) { vals[5] = params[0]; vals[6] = scoreVal_(scores[params[0]]); }
  if (params[1]) { vals[7] = params[1]; vals[8] = scoreVal_(scores[params[1]]); }

  vals[9]  = evalName;
  vals[10] = notesToCell_(payload.comments);
  return vals;
}

// זהות שורה בטאב תחנה: מס׳ תחנה + מועמד + מעריך (בטאב מועמד: תחנה + מס׳ תחנה + מעריך)
function findStationRow_(sheet, pid, stationNo, evalName) {
  var last = sheet.getLastRow();
  if (last < 2) return -1;
  var vals = sheet.getRange(2, 1, last - 1, STATION_HEADERS.length).getValues();
  for (var i = vals.length - 1; i >= 0; i--) {
    if (Number(vals[i][0]) === Number(stationNo) &&
        String(vals[i][2]) === String(pid) &&
        String(vals[i][9] || "") === String(evalName)) {
      return 2 + i;
    }
  }
  return -1;
}

// מס׳ תחנה עולה, ובתוכו מועמד עולה.
// knownLast (אופציונלי): מספר השורה האחרונה כשהמיזוג כבר יודע אותו —
// חוסך קריאת getLastRow. בלעדיו (הנתיב הישן) מתנהג כמו תמיד.
function sortStationTab_(sheet, knownLast) {
  var last = knownLast || sheet.getLastRow();
  if (last < 3) return; // אין מה למיין
  sheet.getRange(2, 1, last - 1, STATION_HEADERS.length)
       .sort([{ column: 1, ascending: true }, { column: 3, ascending: true }]);
}

// מספר התחנה בלוח הזמנים ("03" → 3). שורה בלי תחנה (לקוח ישן) נכתבת לפי הסבב.
function stationNumber_(payload) {
  var n = parseInt(String(payload.station || "").replace(/D+/g, ""), 10);
  return Number.isFinite(n) ? n : Number(payload.round || 0);
}

// ערכי הסבבים של שורת תחנה, לפי סדר הסבבים. לקוח ישן שולח ערך יחיד.
function roundValues_(list, single) {
  var values = Array.isArray(list) ? list : [single];
  var out = [];
  for (var i = 0; i < values.length; i++) {
    if (values[i] !== undefined && values[i] !== null && values[i] !== "") out.push(values[i]);
  }
  return out;
}
function roundPlaces_(payload) {
  return roundValues_(payload.places, payload.place)
    .map(function (v) { return Number(v) || ""; })
    .filter(function (v) { return v !== ""; });
}
function roundReps_(payload) {
  return roundValues_(payload.reps_list, payload.reps).map(Number);
}
function roundTimes_(payload) {
  return Array.isArray(payload.first_ms_list) ? payload.first_ms_list : [payload.first_ms];
}

// סבב יחיד נשאר מספר (למיון ולנוסחאות); כמה סבבים — "3 / 5 / 2"
function roundsCell_(values) {
  if (!values.length) return "";
  if (values.length === 1) return values[0];
  return values.join(" / ");
}

// תחנת ספירה: משך כל חזרה, "1:10, 1:25, 1:40"; כמה סבבים מופרדים ב-" / "
// סבב שהספירה בו תוקנה ידנית מסומן: הזמנים נשארים, אבל לא תואמים לספירה בהכרח.
var MANUAL_REPS_MARK = "⚠ תוקן ידנית, הזמנים לא תואמים לספירה";
function repDurationsCell_(lists, manualFlags) {
  var parts = [], any = false;
  var manual = Array.isArray(manualFlags) ? manualFlags : [];
  for (var i = 0; i < lists.length; i++) {
    var list = Array.isArray(lists[i]) ? lists[i] : [];
    var times = [];
    for (var j = 0; j < list.length; j++) times.push(msToClock_(list[j]) || "0:00");
    var part = times.join(", ");
    if (manual[i] === true) part = MANUAL_REPS_MARK + (part ? ": " + part : "");
    if (part) any = true;
    parts.push(part);
  }
  return any ? parts.join(" / ") : "";
}

function msToClock_(ms) {
  var n = Number(ms || 0);
  if (!n) return "";
  var total = Math.floor(n / 1000);
  return Math.floor(total / 60) + ":" + ("0" + (total % 60)).slice(-2);
}

function missingTeamFileMsg_(team) {
  return "אין קובץ לצוות " + team + " באירוע הזה — צור אותו ב" + CREATE_FILES_HINT + " לפני הסנכרון";
}

// שמות פרמטרים/מדידה/שם תחנה — מה-payload אם הגיע, אחרת מברירת המחדל
function effectiveDef_(payload, def) {
  var params = (Array.isArray(payload.params) && payload.params.length) ? payload.params.slice() : def.params;
  return {
    name:         payload.station_name  ? String(payload.station_name) : def.name,
    measure:      payload.measure        ? String(payload.measure)      : def.measure,
    measureLabel: (payload.measure_label !== undefined) ? String(payload.measure_label) : def.measureLabel,
    params:       params
  };
}

// כותב שורת הערכה לטאב המועמד בקובץ נתון (קובץ צוות או קובץ מעריך)
function writeParticipantRow_(ss, payload, def) {
  var pid = participantId_(payload);
  if (!pid) return;
  var sheet = getOrCreateSheet_(ss, String(pid));
  ensureHeaders_(sheet, PARTICIPANT_HEADERS, "#4a86e8");

  var stationNo = stationNumber_(payload);
  var evalName  = String(payload.evaluator_name || "");
  var vals      = buildParticipantRow_(payload, def, stationNo, evalName);

  var rowIndex = findParticipantRow_(sheet, def.name, stationNo, evalName);
  if (rowIndex > 0) sheet.getRange(rowIndex, 1, 1, PARTICIPANT_HEADERS.length).setValues([vals]);
  else sheet.appendRow(vals);
}

// עמודות: תחנה·מס׳ תחנה·מקום·מספר·פרמטר א׳·ציון א׳·פרמטר ב׳·ציון ב׳·מעריך·הערות
function buildParticipantRow_(payload, def, stationNo, evalName) {
  var vals = [];
  for (var i = 0; i < PARTICIPANT_HEADERS.length; i++) vals.push("");
  vals[0] = def.name;
  vals[1] = stationNo;

  if (def.measure === "place") vals[2] = roundsCell_(roundPlaces_(payload));
  else if (def.measure === "reps") vals[3] = roundsCell_(roundReps_(payload));

  var scores = payload.scores || {};
  var params = def.params || [];
  if (params[0]) { vals[4] = params[0]; vals[5] = scoreVal_(scores[params[0]]); }
  if (params[1]) { vals[6] = params[1]; vals[7] = scoreVal_(scores[params[1]]); }

  vals[8] = evalName;
  vals[9] = notesToCell_(payload.comments);
  return vals;
}

function findParticipantRow_(sheet, stationName, stationNo, evalName) {
  var last = sheet.getLastRow();
  if (last < 2) return -1;
  var vals = sheet.getRange(2, 1, last - 1, PARTICIPANT_HEADERS.length).getValues();
  for (var i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][0]) === String(stationName) &&
        Number(vals[i][1]) === Number(stationNo) &&
        String(vals[i][8] || "") === String(evalName)) {
      return 2 + i;
    }
  }
  return -1;
}

// בקובץ הצוות אין טאב מועמד, והערה כללית אינה שייכת לאף תחנה —
// ולכן היא מקבלת טאב משלה. בקובץ המעריך היא נשארת בטאב המועמד.
function writeTeamGeneralNoteRow_(ss, payload) {
  var pid  = parseInt(payload.participant_id, 10);
  var note = String(payload.note || "");
  if (!pid || !note) return;
  var evalName = String(payload.evaluator_name || "");

  var sheet = getOrCreateSheet_(ss, GENERAL_NOTES_TAB);
  ensureHeaders_(sheet, GENERAL_NOTES_HEADERS, "#9333ea");

  // dedup: אותה הערה מאותו מעריך לאותו מועמד לא נוספת פעמיים
  var last = sheet.getLastRow();
  if (last >= 2) {
    var vals = sheet.getRange(2, 1, last - 1, GENERAL_NOTES_HEADERS.length).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (String(vals[i][0]) === String(pid) &&
          String(vals[i][1] || "") === evalName &&
          String(vals[i][2] || "") === note) return;
    }
  }
  sheet.appendRow([pid, evalName, note]);
}

// ---------- General note handler ----------
function handleGeneralNote_(ss, payload) {
  var pid  = parseInt(payload.participant_id, 10);
  var note = String(payload.note || "");
  if (!pid || !note) return buildResponse(false, "Missing pid/note");

  var team = parseInt(String(payload.team_id || "").replace(/\D+/g, ""), 10);
  if (!team) return buildResponse(false, "Missing team");

  var teamSs = findTeamFile_(ss, team, eventId_(payload));
  if (!teamSs) return buildResponse(false, missingTeamFileMsg_(team));
  writeTeamGeneralNoteRow_(teamSs, payload);  // טאב ייעודי — הערה כללית אינה שייכת לתחנה

  var warning = mirrorToEvaluatorFile_(ss, payload, function (evalSs) {
    writeGeneralNoteRow_(evalSs, payload);
  });

  return buildDataResponse_(true, "Note recorded for pid " + pid, { warning: warning });
}

function writeGeneralNoteRow_(ss, payload) {
  var pid  = parseInt(payload.participant_id, 10);
  var note = String(payload.note || "");
  if (!pid || !note) return;
  var evalName = String(payload.evaluator_name || "");

  var sheet = getOrCreateSheet_(ss, String(pid));
  ensureHeaders_(sheet, PARTICIPANT_HEADERS, "#4a86e8");

  // dedup: אותה הערה כללית מאותו מעריך לא נוספת פעמיים
  var last = sheet.getLastRow();
  if (last >= 2) {
    var vals = sheet.getRange(2, 1, last - 1, PARTICIPANT_HEADERS.length).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (String(vals[i][0]) === GENERAL_STATION_LABEL &&
          String(vals[i][8] || "") === evalName &&
          String(vals[i][9] || "") === note) return;
    }
  }
  var row = [];
  for (var j = 0; j < PARTICIPANT_HEADERS.length; j++) row.push("");
  row[0] = GENERAL_STATION_LABEL;
  row[8] = evalName;
  row[9] = note;
  sheet.appendRow(row);
}

// ---------- קבצי צוותים ----------
// חיפוש בלבד — ללא יצירה וללא DriveApp. זהו הנתיב שרץ בכל שורת סנכרון.
// אם הקובץ הרשום נמחק או שאין אליו גישה, openById נכשל ברעש — וזה רצוי:
// הגרסה הקודמת בלעה את הכשל וייצרה קובץ חדש בכל בקשה.
function findTeamFile_(ss, team, eventId) {
  var entry = findTeamEntry_(ss, team, eventId);
  if (!entry || !entry.fileId) return null;
  return openSpreadsheet_(entry.fileId,
    "קובץ הצוות " + team + " רשום אבל לא נגיש (נמחק או הועבר לסל). " +
    CREATE_FILES_HINT + " ייצור קובץ חדש במקומו");
}

// יצירה — נקראת אך ורק מ-handleEnsureTeamSheet_ (פעולה יזומה מהגדרת האירוע),
// לעולם לא מנתיב הסנכרון.
function createTeamFile_(ss, team, eventId, eventName) {
  var suffix = eventName || eventId || "גיבוש";
  var newSs = SpreadsheetApp.create("צוות " + team + " — " + safeDriveName_(suffix));
  var placement = placeCreatedFile_(newSs.getId(), teamFolder_(eventId, eventName));

  var first = newSs.getSheets()[0];
  first.setName("אודות");
  first.getRange(1, 1).setValue("קובץ צוות " + team + " — טאב לכל תחנה");
  first.getRange(2, 1).setValue("טאב לכל תחנה, ממוין לפי סבב ואז מקום. הערות כלליות בטאב \"" + GENERAL_NOTES_TAB + "\".");
  first.getRange(1, 1, 2, 1).setFontWeight("bold");

  var reg = getTeamRegistrySheet_(ss);
  reg.appendRow([String(team), newSs.getId(), newSs.getUrl(),
                 Utilities.formatDate(new Date(), TIMEZONE, TIMESTAMP_FORMAT), String(eventId || "")]);
  return { ss: newSs, placement: placement };
}

// הקצאה יזומה מהגדרת האירוע. idempotent: אם כבר יש קובץ חי — מחזיר אותו.
// הלוגיקה בפונקציה פנימית שמחזירה אובייקט פשוט, כדי ש-ensure_files יריץ
// בדיוק אותה לוגיקה לכל פריט בלי לעבור דרך ContentService.
// מחזירה { ok:false, message } | { ok:true, created, url, fileId, warning? }.
function ensureTeamFile_(ss, payload) {
  var team = parseInt(String(payload.team || "").replace(/\D+/g, ""), 10);
  if (!team) return { ok: false, message: "Missing team" };

  // force: יוצר קובץ חדש ביעד הנוכחי גם כשקיים קובץ במקום אחר. הרישום
  // מכריע לפי השורה האחרונה, ולכן הקובץ החדש הופך למקור מרגע זה.
  // הישן נשאר בשלמותו כארכיון של האירוע הקודם.
  var force = payload.force === true || String(payload.force) === "true";

  var eventId = eventId_(payload);
  var eventName = String(payload.eventName || "").trim();
  var entry = findTeamEntry_(ss, team, eventId);
  if (!force && entry && entry.fileId && fileState_(entry.fileId) === "alive") {
    return { ok: true, created: false, url: entry.url, fileId: entry.fileId };
  }

  var created = createTeamFile_(ss, team, eventId, eventName);
  return { ok: true, created: true, url: created.ss.getUrl(), fileId: created.ss.getId(), warning: created.placement };
}

function handleEnsureTeamSheet_(ss, payload) {
  var r = ensureTeamFile_(ss, payload);
  if (!r.ok) return buildResponse(false, r.message);
  if (!r.created) return buildDataResponse_(true, "Team sheet exists", { url: r.url, fileId: r.fileId });
  return buildDataResponse_(true, "Team sheet created", { url: r.url, fileId: r.fileId, warning: r.warning });
}

function findTeamEntry_(ss, team, eventId) {
  var sheet = ss.getSheetByName(TEAM_REGISTRY_TAB);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues();
  var found = null;
  for (var i = 0; i < vals.length; i++) {
    var rowEventId = String(vals[i][4] || "").trim();
    if (Number(vals[i][0]) === Number(team) && rowEventId === String(eventId || "")) {
      found = { fileId: String(vals[i][1] || ""), url: String(vals[i][2] || "") };
    }
  }
  return found;
}

function getTeamRegistrySheet_(ss) {
  var sheet = getOrCreateSheet_(ss, TEAM_REGISTRY_TAB);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(TEAM_REGISTRY_HEADERS);
    sheet.getRange(1, 1, 1, TEAM_REGISTRY_HEADERS.length)
         .setFontWeight("bold").setBackground("#0f766e").setFontColor("white");
    sheet.setFrozenRows(1);
  } else {
    sheet.getRange(1, 1, 1, TEAM_REGISTRY_HEADERS.length).setValues([TEAM_REGISTRY_HEADERS]);
  }
  return sheet;
}

function teamFolder_(eventId, eventName)      { return getOrCreateFolderIn_(eventFolder_(eventId, eventName), TEAM_FOLDER_NAME); }
function evaluatorFolder_(eventId, eventName) { return getOrCreateFolderIn_(eventFolder_(eventId, eventName), EVAL_FOLDER_NAME); }

// תיקיית האירוע — לצד הקובץ הראשי, כל קבצי הצוותים והמעריכים בתוכה
function eventFolder_(eventId, eventName) {
  var scopedName = eventId ? (safeDriveName_(eventName || "אירוע") + " — " + safeDriveName_(eventId)) : "";
  var name = scopedName || EVENT_FOLDER_NAME ||
             ("גיבוש " + hebMonth_() + " " + Utilities.formatDate(new Date(), TIMEZONE, "yyyy"));
  return getOrCreateFolderIn_(driveParent_(), name);
}

function safeDriveName_(value) {
  return String(value || "").replace(/[\\/:*?\"<>|]/g, "-").trim().slice(0, 120) || "אירוע";
}

// ההורה של תיקיית האירוע: היעד שהמנהל בחר, ואם לא נבחר — התיקייה שבה
// יושב הקובץ הראשי, כמו קודם.
function driveParent_() {
  var target = getDriveTarget_();
  if (target.folderId) {
    try {
      return DriveApp.getFolderById(target.folderId);
    } catch (err) {
      // יעד שנמחק אסור שישתק את יצירת הקבצים. בלי הנפילה חזרה הזו, מחיקת
      // תיקייה אחת ב-Drive הפילה כל הקצאה עם שגיאת Drive גולמית, רחוק מהסיבה.
      addRequestWarning_("תיקיית היעד אינה נגישה (נמחקה או הוסרה ההרשאה) — " +
        "הקובץ נוצר לצד הקובץ הראשי. פאנל מנהל → יעד השמירה ב-Drive [" + err.message + "]");
    }
  }
  return defaultParentFolder_();
}

function defaultParentFolder_() {
  try {
    var parents = DriveApp.getFileById(SHEET_ID).getParents();
    return parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  } catch (e) { return DriveApp.getRootFolder(); }
}

// ---------- יעד ב-Drive (נבחר מהפאנל) ----------
// נשמר ב-Script Properties: זה מאפיין של שכבת הסנכרון, לא של האפליקציה,
// ולכן אינו נשלח בכל בקשה.
var DRIVE_TARGET_PROP = "DRIVE_TARGET";

function getDriveTarget_() {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(DRIVE_TARGET_PROP);
    if (!raw) return { folderId: "", shareWith: [] };
    var parsed = JSON.parse(raw);
    return {
      folderId: String(parsed.folderId || ""),
      shareWith: Array.isArray(parsed.shareWith) ? parsed.shareWith : []
    };
  } catch (err) {
    return { folderId: "", shareWith: [] };
  }
}

// מקבל מזהה תיקייה או כתובת Drive מלאה. מאמת גישה בפועל לפני שמירה —
// יעד שאי אפשר לפתוח היה מפיל כל יצירת קובץ בהמשך, ורחוק מהסיבה.
function handleSetDriveTarget_(payload) {
  var folderId = extractFolderId_(String(payload.folderId || payload.folderUrl || "").trim());
  var shareWith = normalizeEmails_(payload.shareWith);

  if (!folderId) {
    PropertiesService.getScriptProperties().deleteProperty(DRIVE_TARGET_PROP);
    return buildDataResponse_(true, "יעד אופס — קבצים חדשים ייווצרו לצד הקובץ הראשי",
                              { folderId: "", folderName: "", shareWith: [] });
  }

  var folder;
  try {
    folder = DriveApp.getFolderById(folderId);
  } catch (err) {
    return buildResponse(false,
      "אין גישה לתיקייה " + folderId + " — ודא שהיא משותפת עם החשבון שמריץ את הסקריפט [" +
      err.message + "]");
  }

  PropertiesService.getScriptProperties().setProperty(DRIVE_TARGET_PROP,
    JSON.stringify({ folderId: folderId, shareWith: shareWith }));

  return buildDataResponse_(true, "יעד נשמר", {
    folderId: folderId, folderName: folder.getName(), shareWith: shareWith
  });
}

function handleGetDriveTarget_() {
  var target = getDriveTarget_();
  var name = "", reachable = true, error = "";
  if (target.folderId) {
    try { name = DriveApp.getFolderById(target.folderId).getName(); }
    catch (err) { reachable = false; error = err.message; }
  }
  return buildDataResponse_(true, "Drive target", {
    folderId: target.folderId, folderName: name,
    shareWith: target.shareWith, reachable: reachable, error: error
  });
}

// מקבל גם מזהה נקי וגם כתובת מלאה: .../folders/<id>?usp=...
function extractFolderId_(value) {
  if (!value) return "";
  var m = value.match(/[-\w]{25,}/);
  return m ? m[0] : "";
}

function normalizeEmails_(list) {
  var arr = Array.isArray(list) ? list
          : String(list || "").split(/[,;\s]+/);
  var out = [];
  for (var i = 0; i < arr.length; i++) {
    var e = String(arr[i] || "").trim();
    if (e && e.indexOf("@") > 0 && out.indexOf(e) === -1) out.push(e);
  }
  return out;
}

// העברה ליעד ושיתוף. מחזירה תיאור תקלה או "" — כשל כאן משאיר את הקובץ
// ב-My Drive של בעל הסקריפט במקום ביעד, וזה חייב להיראות.
function placeCreatedFile_(fileId, folder) {
  var problems = [];
  try {
    DriveApp.getFileById(fileId).moveTo(folder);
  } catch (err) {
    problems.push("העברה ליעד נכשלה: " + err.message);
  }
  var emails = getDriveTarget_().shareWith;
  for (var i = 0; i < emails.length; i++) {
    try { DriveApp.getFileById(fileId).addEditor(emails[i]); }
    catch (err2) { problems.push("שיתוף עם " + emails[i] + " נכשל: " + err2.message); }
  }
  return problems.join(" · ");
}

// יצירת תיקייה דורשת הרשאת Drive מלאה, רחבה יותר ממה שנדרש לכתיבה
// לקבצים קיימים. אם ההרשאה חסרה, עדיף לשים את הקובץ ישירות ביעד מאשר
// להפיל את ההקצאה כולה — הארגון בתיקיות הוא נוחות, לא תנאי לנכונות.
function getOrCreateFolderIn_(parent, name) {
  var it = parent.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  try {
    return parent.createFolder(name);
  } catch (err) {
    addRequestWarning_("לא ניתן ליצור את התיקייה \"" + name + "\" — הקובץ נשמר ישירות ביעד. " +
                       "להרשאה מלאה: הרץ authorizeDrive בעורך ואשר מחדש [" + err.message + "]");
    return parent;
  }
}

function hebMonth_() {
  var months = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני",
                "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
  var mm = parseInt(Utilities.formatDate(new Date(), TIMEZONE, "MM"), 10);
  return months[mm - 1] || "";
}

// ---------- קבצי מעריכים ----------
// כמו ensureTeamFile_: גוף הטיפול כפונקציה פנימית, משותף ל-ensure_files.
function ensureEvaluatorFile_(ss, payload) {
  var uid  = String(payload.uid || "").trim();
  var name = String(payload.name || "").trim();
  var eventId = eventId_(payload);
  var eventName = String(payload.eventName || "").trim();
  if (!uid && !name) return { ok: false, message: "Missing uid/name" };

  var force = payload.force === true || String(payload.force) === "true";
  var entry = findEvaluatorEntry_(ss, uid, name, eventId);
  if (!force && entry && entry.fileId && fileState_(entry.fileId) === "alive") {
    return { ok: true, created: false, url: entry.url, fileId: entry.fileId };
  }

  var newSs = SpreadsheetApp.create("שיט מעריך — " + (name || uid) +
    (eventId ? " — " + safeDriveName_(eventName || eventId) : ""));
  var placement = placeCreatedFile_(newSs.getId(), evaluatorFolder_(eventId, eventName));

  var first = newSs.getSheets()[0];
  first.setName("אודות");
  first.getRange(1, 1).setValue("קובץ שיט אישי — " + (name || uid));
  first.getRange(2, 1).setValue("טאב לכל מועמד שהערכת ייווצר אוטומטית עם הסנכרון.");
  first.getRange(1, 1, 2, 1).setFontWeight("bold");

  var reg = getEvalRegistrySheet_(ss);
  reg.appendRow([uid, name, String(payload.team || ""), newSs.getId(), newSs.getUrl(),
                 Utilities.formatDate(new Date(), TIMEZONE, TIMESTAMP_FORMAT), eventId]);

  return { ok: true, created: true, url: newSs.getUrl(), fileId: newSs.getId(), warning: placement };
}

function handleEnsureEvaluatorSheet_(ss, payload) {
  var r = ensureEvaluatorFile_(ss, payload);
  if (!r.ok) return buildResponse(false, r.message);
  if (!r.created) return buildDataResponse_(true, "Evaluator sheet exists", { url: r.url, fileId: r.fileId });
  return buildDataResponse_(true, "Evaluator sheet created", { url: r.url, fileId: r.fileId, warning: r.warning });
}

// ---------- בדיקת/יצירת קבצים לכל הפריטים בבקשה אחת ----------
// עד עכשיו כל צוות וכל מעריך שילמו בקשת HTTP משלהם (הפעלת סקריפט + נעילה +
// פתיחת הקובץ הראשי). כאן הכול רץ בהרצה אחת, עם אותה לוגיקה בדיוק לכל פריט
// (ensureTeamFile_ / ensureEvaluatorFile_). כשל בפריט אחד לא עוצר את השאר.
// שימוש: POST { type:"ensure_files", eventId, eventName, teams:[..], evaluators:[{uid,name,team}] }
var ENSURE_FILES_BUDGET_MS = 300000; // מתחת לתקרת 6 הדקות של Apps Script

function handleEnsureFiles_(ss, payload) {
  var t0 = Date.now();
  var eventId = String(payload.eventId || "");
  var eventName = String(payload.eventName || "");
  var teams = Array.isArray(payload.teams) ? payload.teams : [];
  var evaluators = Array.isArray(payload.evaluators) ? payload.evaluators : [];
  var results = [];
  var teamMs = 0, evalMs = 0;

  var runItem = function (kind, key, fn) {
    if (Date.now() - t0 > ENSURE_FILES_BUDGET_MS) {
      results.push({ kind: kind, key: key, ok: false, created: false, error: "נגמר הזמן להרצה — הרץ שוב" });
      return;
    }
    try {
      var r = fn();
      if (!r.ok) {
        results.push({ kind: kind, key: key, ok: false, created: false, error: r.message });
      } else {
        var item = { kind: kind, key: key, ok: true, created: !!r.created, url: r.url, fileId: r.fileId };
        if (r.warning) item.warning = r.warning;
        results.push(item);
      }
    } catch (err) {
      results.push({ kind: kind, key: key, ok: false, created: false, error: String((err && err.message) || err) });
    }
  };

  var tTeams = Date.now();
  for (var i = 0; i < teams.length; i++) {
    (function (team) {
      runItem("team", String(team), function () {
        return ensureTeamFile_(ss, { team: team, eventId: eventId, eventName: eventName });
      });
    })(teams[i]);
  }
  teamMs = Date.now() - tTeams;

  var tEvals = Date.now();
  for (var j = 0; j < evaluators.length; j++) {
    (function (ev) {
      ev = ev || {};
      var key = String(ev.uid || ev.name || "");
      runItem("evaluator", key, function () {
        return ensureEvaluatorFile_(ss, {
          uid: ev.uid, name: ev.name, team: ev.team, eventId: eventId, eventName: eventName
        });
      });
    })(evaluators[j]);
  }
  evalMs = Date.now() - tEvals;

  return buildDataResponse_(true, "Files checked", {
    results: results,
    timings: { teamsMs: teamMs, evaluatorsMs: evalMs, totalMs: Date.now() - t0, items: results.length }
  });
}

function getEvalRegistrySheet_(ss) {
  var sheet = getOrCreateSheet_(ss, EVAL_REGISTRY_TAB);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(EVAL_REGISTRY_HEADERS);
    sheet.getRange(1, 1, 1, EVAL_REGISTRY_HEADERS.length)
         .setFontWeight("bold").setBackground("#9333ea").setFontColor("white");
    sheet.setFrozenRows(1);
  } else {
    sheet.getRange(1, 1, 1, EVAL_REGISTRY_HEADERS.length).setValues([EVAL_REGISTRY_HEADERS]);
  }
  return sheet;
}

function findEvaluatorEntry_(ss, uid, name, eventId) {
  var sheet = ss.getSheetByName(EVAL_REGISTRY_TAB);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 7).getValues();
  var found = null;
  for (var i = 0; i < vals.length; i++) {
    var rowUid  = String(vals[i][0] || "").trim();
    var rowName = String(vals[i][1] || "").trim();
    var rowEventId = String(vals[i][6] || "").trim();
    var matches = (uid && rowUid && rowUid === uid) || (!uid && name && rowName === name) ||
                  (uid && !rowUid && name && rowName === name);
    if (matches && rowEventId === String(eventId || "")) {
      found = { fileId: String(vals[i][3] || ""), url: String(vals[i][4] || "") };
    }
  }
  return found;
}

// מחזירה "" בהצלחה, או תיאור תקלה קריא. שורת הצוות כבר נכתבה בשלב זה,
// ולכן כשל כאן אינו מפיל את הבקשה — אבל הוא כן מדווח חזרה ל-app.
// הגרסה הקודמת בלעה כל שגיאה בשקט, וזו הסיבה שקבצי המעריכים נשארו ריקים.
function mirrorToEvaluatorFile_(ss, payload, fn) {
  var uid  = String(payload.evaluator_uid || "").trim();
  var name = String(payload.evaluator_name || "").trim();
  if (!uid && !name) return "השורה נשלחה בלי זיהוי מעריך";

  var entry = findEvaluatorEntry_(ss, uid, name, eventId_(payload));
  if (!entry || !entry.fileId) {
    return "אין קובץ רשום למעריך " + (name || uid) + " באירוע הזה — צור אותו ב" + CREATE_FILES_HINT;
  }
  var evalSs;
  try {
    evalSs = openSpreadsheet_(entry.fileId,
      "קובץ המעריך " + (name || uid) + " רשום אבל לא נגיש (נמחק או הועבר לסל). " +
      CREATE_FILES_HINT + " ייצור קובץ חדש במקומו");
  } catch (err) {
    return err.message;
  }
  try {
    fn(evalSs);
    return "";
  } catch (err2) {
    return "כתיבה לקובץ המעריך " + (name || uid) + " נכשלה: " + err2.message;
  }
}

// פותח גיליון עם הודעת שגיאה שאומרת מה לעשות, במקום חריגה גולמית באנגלית.
// חשוב במיוחד עכשיו: מאז שהיצירה יצאה מהנתיב החם, קובץ חסר כבר לא "מתקן"
// את עצמו בשקט — ולכן ההודעה היא כל מה שמכוון את המשתמש.
function openSpreadsheet_(id, hint) {
  try {
    return SpreadsheetApp.openById(id);
  } catch (err) {
    throw new Error(hint + " [" + err.message + "]");
  }
}

// "alive" | "trashed" | "missing" — ורק אלה. שגיאת הרשאה/מכסה/תקלה זמנית
// נזרקת הלאה במקום להתחזות ל"לא קיים": ההתחזות הזו היא שגרמה ליצירת
// קובץ צוות חדש בכל בקשת סנכרון. נקראת רק בהקצאה יזומה, לא בנתיב החם.
function fileState_(id) {
  try {
    return DriveApp.getFileById(id).isTrashed() ? "trashed" : "alive";
  } catch (err) {
    var msg = String((err && err.message) || err);
    if (/not found|no item with the given id|נמצא/i.test(msg)) return "missing";
    throw err;
  }
}

// ============================================================
//  סנכרון אצווה — כל השורות בבקשה אחת
// ============================================================
// הנתיב הישן שלח בקשת HTTP לכל שורה, וכל אחת תפסה את נעילת הסקריפט,
// פתחה את הקבצים וקראה את הטאב מחדש. באצווה כל זה קורה פעם אחת:
// פתיחה אחת לקובץ, קריאה אחת לטאב, setValues אחד, מיון אחד.
//
// שימוש: POST { type: "sync_batch", rows: [ <אותן שורות כמו בנתיב הישן> ] }
function handleSyncBatch_(ss, payload) {
  var rows = Array.isArray(payload.rows) ? payload.rows : [];
  if (!rows.length) return buildResponse(false, "Empty batch");
  // Validate before writing either copy, preventing a partial invalid typed batch.
  rows.forEach(function (row) { if (String(row.type || "") !== "general_note") resolveType_(row); });

  var warnings = [];
  var written  = 0;
  var tStart = Date.now();
  var teamsMs = 0, evaluatorsMs = 0;

  var byTeam = {};
  for (var i = 0; i < rows.length; i++) {
    var team = batchRowTeam_(rows[i]);
    if (!team) { warnings.push("שורה ללא צוות — דולגה"); continue; }
    var eventId = eventId_(rows[i]);
    var groupKey = eventId + "::" + team;
    if (!byTeam[groupKey]) byTeam[groupKey] = { team: team, eventId: eventId, rows: [] };
    byTeam[groupKey].rows.push(rows[i]);
  }

  var tTeams = Date.now();
  for (var teamKey in byTeam) {
    var teamGroup = byTeam[teamKey];
    var teamSs;
    try {
      teamSs = findTeamFile_(ss, teamGroup.team, teamGroup.eventId);
    } catch (err) {
      warnings.push(err.message);
      continue;
    }
    if (!teamSs) { warnings.push(missingTeamFileMsg_(teamGroup.team)); continue; }
    written += writeTeamBatch_(teamSs, teamGroup.rows, warnings);
  }

  teamsMs = Date.now() - tTeams;

  var tEvals = Date.now();
  mirrorEvaluatorBatches_(ss, rows, warnings);
  evaluatorsMs = Date.now() - tEvals;

  return buildDataResponse_(true, "Batch written", {
    rows: rows.length, written: written, warnings: warnings,
    timings: { teamFilesMs: teamsMs, evaluatorFilesMs: evaluatorsMs, totalMs: Date.now() - tStart }
  });
}

function batchRowTeam_(row) {
  if (String(row.type || "") === "general_note") {
    return parseInt(String(row.team_id || "").replace(/\D+/g, ""), 10) || 0;
  }
  return teamId_(row);
}

// ---------- אצווה: קובץ צוות ----------
function writeTeamBatch_(teamSs, rows, warnings) {
  var byTab = {}, notes = [];

  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (String(row.type || "") === "general_note") { notes.push(row); continue; }

    var t = resolveType_(row);
    if (!t) { warnings.push("תחנה לא מזוהה — שורה דולגה"); continue; }
    var pid = participantId_(row);
    if (!pid) { warnings.push("שורה ללא מספר מועמד — דולגה"); continue; }

    var def = effectiveDef_(row, t.def);
    var tab = String(def.name);
    (byTab[tab] = byTab[tab] || []).push(
      buildStationRow_(row, def, stationNumber_(row), String(row.evaluator_name || ""), pid));
  }

  var count = 0;
  var tabs = openTabIndex_(teamSs);   // getSheets פעם אחת במקום getSheetByName לכל טאב
  for (var tabName in byTab) {
    var merged = mergeIntoTab_(tabs, tabName, STATION_HEADERS, "#0f766e", stationRowKey_, byTab[tabName]);
    count += byTab[tabName].length;
    sortStationTab_(merged.sheet, merged.lastRow);   // פעם אחת לטאב, לא אחרי כל שורה
  }

  if (notes.length) count += writeTeamNotesBatch_(teamSs, notes, tabs);
  return count;
}

function writeTeamNotesBatch_(teamSs, notes, tabs) {
  var vals = [];
  for (var i = 0; i < notes.length; i++) {
    var pid  = parseInt(notes[i].participant_id, 10);
    var note = String(notes[i].note || "");
    if (!pid || !note) continue;
    vals.push([pid, String(notes[i].evaluator_name || ""), note]);
  }
  if (!vals.length) return 0;

  tabs = tabs || openTabIndex_(teamSs);
  mergeIntoTab_(tabs, GENERAL_NOTES_TAB, GENERAL_NOTES_HEADERS, "#9333ea", noteRowKey_, vals);
  return vals.length;
}

// ---------- אצווה: קבצי מעריכים ----------
function mirrorEvaluatorBatches_(ss, rows, warnings) {
  var byEval = {};
  for (var i = 0; i < rows.length; i++) {
    var evaluatorKey = String(rows[i].evaluator_uid || "").trim() ||
                       String(rows[i].evaluator_name || "").trim();
    if (!evaluatorKey) continue;
    var key = eventId_(rows[i]) + "::" + evaluatorKey;
    (byEval[key] = byEval[key] || []).push(rows[i]);
  }

  for (var evalKey in byEval) {
    var group = byEval[evalKey];
    var name  = String(group[0].evaluator_name || "").trim();
    var uid   = String(group[0].evaluator_uid || "").trim();

    var entry = findEvaluatorEntry_(ss, uid, name, eventId_(group[0]));
    if (!entry || !entry.fileId) {
      warnings.push("אין קובץ רשום למעריך " + (name || evalKey) + " באירוע הזה — צור אותו ב" + CREATE_FILES_HINT);
      continue;
    }
    try {
      writeEvaluatorBatch_(openSpreadsheet_(entry.fileId,
        "קובץ המעריך " + (name || evalKey) + " רשום אבל לא נגיש"), group);
    } catch (err) {
      warnings.push(err.message);
    }
  }
}

function writeEvaluatorBatch_(evalSs, rows) {
  var byPid = {};

  for (var i = 0; i < rows.length; i++) {
    var row    = rows[i];
    var isNote = String(row.type || "") === "general_note";
    var pid    = isNote ? parseInt(row.participant_id, 10) : participantId_(row);
    if (!pid) continue;

    var vals;
    if (isNote) {
      var note = String(row.note || "");
      if (!note) continue;
      vals = [];
      for (var z = 0; z < PARTICIPANT_HEADERS.length; z++) vals.push("");
      vals[0] = GENERAL_STATION_LABEL;
      vals[8] = String(row.evaluator_name || "");
      vals[9] = note;
    } else {
      var t = resolveType_(row);
      if (!t) continue;
      var def = effectiveDef_(row, t.def);
      vals = buildParticipantRow_(row, def, stationNumber_(row), String(row.evaluator_name || ""));
    }
    (byPid[pid] = byPid[pid] || []).push(vals);
  }

  var tabs = openTabIndex_(evalSs);   // קובץ מעריך = טאב לכל מועמד; getSheets פעם אחת
  for (var p in byPid) {
    mergeIntoTab_(tabs, String(p), PARTICIPANT_HEADERS, "#4a86e8", participantRowKey_, byPid[p]);
  }
}

// ---------- מיזוג אצווה לתוך טאב ----------
// אינדקס שמות הטאבים של קובץ: ss.getSheets() פעם אחת, ואחריו חיפוש בזיכרון.
// קודם כל טאב עלה getSheetByName משלו (וקובץ מעריך מחזיק טאב לכל מועמד).
function openTabIndex_(ss) {
  var byName = {};
  var all = ss.getSheets();
  for (var i = 0; i < all.length; i++) byName[all[i].getName()] = all[i];
  return { ss: ss, byName: byName };
}

// מיזוג לטאב בקריאה אחת: כותרת + נתונים ב-getValues אחד, בדיקת כותרת ומיזוג
// בזיכרון, וכתיבה אחת (כותרת רק אם השתנתה — בלוק אחד ביחד עם השורות).
// מוסיף או מחליף בלבד — לעולם אינו מקצר את הטבלה, כדי ששורות שאינן
// באצווה (סבב אחר, מעריך אחר, סנכרון קודם) לא יימחקו בטעות.
// טאב חדש מקבל בדיוק את העיצוב שנתן ensureHeaders_: מודגש, רקע, גופן לבן, שורה קפואה.
// מחזיר { sheet, lastRow } — lastRow הוא השורה האחרונה אחרי הכתיבה.
function mergeIntoTab_(tabs, name, headers, bg, keyOf, newRows) {
  var width = headers.length;
  var sheet = tabs.byName[name];
  var isNew = !sheet;
  if (isNew) {
    sheet = tabs.ss.insertSheet(name);
    tabs.byName[name] = sheet;
  }

  var last = isNew ? 0 : sheet.getLastRow();
  var block = (last >= 1) ? sheet.getRange(1, 1, last, width).getValues() : [];
  var headerChanged = false;

  if (last === 0) {
    // טאב ריק (חדש, או קיים וריק) — כמו ensureHeaders_ הישן: כותרת + עיצוב
    block = [headers.slice()];
    headerChanged = true;
  } else {
    for (var h = 0; h < width; h++) {
      if (String(block[0][h] || "") !== String(headers[h])) { headerChanged = true; break; }
    }
    if (headerChanged) block[0] = headers.slice();
  }

  var existing = block.slice(1);
  var index = {};
  for (var i = 0; i < existing.length; i++) index[keyOf(existing[i])] = i;

  for (var j = 0; j < newRows.length; j++) {
    var key = keyOf(newRows[j]);
    if (index[key] !== undefined) existing[index[key]] = newRows[j];
    else { existing.push(newRows[j]); index[key] = existing.length - 1; }
  }

  // כותרת שהשתנתה (או טאב חדש) נכתבת יחד עם השורות בבלוק אחד;
  // כותרת תקינה לא נוגעים בה ורק השורות נכתבות.
  var out = headerChanged ? [block[0]].concat(existing) : existing;
  var startRow = headerChanged ? 1 : 2;
  sheet.getRange(startRow, 1, out.length, width).setValues(out);

  if (last === 0) {
    sheet.getRange(1, 1, 1, width)
         .setFontWeight("bold").setBackground(bg).setFontColor("white");
    sheet.setFrozenRows(1);
  }
  return { sheet: sheet, lastRow: existing.length + 1 };
}

// המפתחות זהים לאלה שהנתיב הישן חיפש לפיהם, כדי שסנכרון חוזר ידרוס
// את אותה שורה בדיוק ולא ייצור כפילות.
function stationRowKey_(row) {           // סבב | מועמד | מעריך
  return [row[0], row[2], row[9]].join("\u0000");
}

function participantRowKey_(row) {       // תחנה | סבב | מעריך
  if (String(row[0]) === GENERAL_STATION_LABEL) {
    return ["GN", row[8], row[9]].join("\u0000");  // הערה כללית: מעריך | טקסט
  }
  return [row[0], row[1], row[8]].join("\u0000");
}

function noteRowKey_(row) {              // מועמד | מעריך | הערה
  return [row[0], row[1], row[2]].join("\u0000");
}

// ---------- ביקורת קבצים (קריאה בלבד) ----------
// מדווח מה באמת קיים: כמה רשומות יש לכל צוות/מעריך, מה מצב כל קובץ,
// וכמה נתונים יש בו. לא יוצר, לא מוחק, לא משנה — רק מדווח.
// שימוש: POST { type: "audit_files" }
// פתיחת כל קובץ רשום חוצה את מגבלת 6 הדקות ברגע שהרישום גדל (80 קבצים
// הספיקו), והבקשה חוזרת ריקה — כלי האבחון הפך למכשול. לכן פתיחת הקבצים
// מתרחשת רק כשמבקשים קבוצה מסוימת; בלי מסנן מוחזר סיכום הרישום בלבד.
//
//   { type:"audit_files" }                    → מהיר, בלי פתיחת קבצים
//   { type:"audit_files", team:"99" }         → בדיקה מלאה לצוות אחד
//   { type:"audit_files", evaluator:"שם" }    → בדיקה מלאה למעריך אחד
function handleAuditFiles_(ss, payload) {
  var teamKey = String((payload && payload.team) || "").trim();
  var evalKey = String((payload && payload.evaluator) || "").trim();

  return buildDataResponse_(true, "Audit complete", {
    inspected:  !!(teamKey || evalKey),
    teams:      auditRegistry_(ss, TEAM_REGISTRY_TAB, 5, 1, 0, teamKey, 4),
    evaluators: auditRegistry_(ss, EVAL_REGISTRY_TAB, 7, 3, 1, evalKey, 6)
  });
}

// keyCol/fileCol הם אינדקסים מבוססי-0 בתוך שורת הרישום.
// filterKey ריק = לא פותחים קבצים, רק סופרים רשומות.
function auditRegistry_(ss, tabName, width, fileCol, keyCol, filterKey, eventCol) {
  var sheet = ss.getSheetByName(tabName);
  if (!sheet || sheet.getLastRow() < 2) return [];

  var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues();
  var byKey = {};
  var order = [];

  for (var i = 0; i < vals.length; i++) {
    var baseKey = String(vals[i][keyCol] || "").trim();
    var rowEventId = eventCol === undefined ? "" : String(vals[i][eventCol] || "").trim();
    var key    = rowEventId ? rowEventId + " / " + baseKey : baseKey;
    var fileId = String(vals[i][fileCol] || "").trim();
    if (!key && !fileId) continue;
    if (filterKey && baseKey !== filterKey) continue;
    if (!byKey[key]) { byKey[key] = { key: key, rows: [] }; order.push(key); }
    byKey[key].rows.push({ registryRow: i + 2, fileId: fileId, state: "", tabs: 0, dataRows: 0 });
  }

  for (var k = 0; k < order.length; k++) {
    var group = byKey[order[k]];
    if (filterKey) {
      for (var r = 0; r < group.rows.length; r++) inspectFile_(group.rows[r]);
      group.withData = group.rows.filter(function (x) { return x.dataRows > 0; }).length;
    }
    group.duplicateRows = group.rows.length;
  }

  return order.map(function (key) { return byKey[key]; });
}

function inspectFile_(row) {
  if (!row.fileId) { row.state = "no-id"; return; }
  try {
    row.state = fileState_(row.fileId);
  } catch (err) {
    row.state = "error: " + err.message;
    return;
  }
  // גם קובץ בסל המחזור נמדד: הוא עדיין נפתח לפי ID, ו"בסל" אינו ראיה
  // לכך שהוא ריק. בלי המדידה הזו ניקוי עלול למחוק נתונים שלא ראינו.
  if (row.state !== "alive" && row.state !== "trashed") return;
  try {
    var sheets = SpreadsheetApp.openById(row.fileId).getSheets();
    for (var i = 0; i < sheets.length; i++) {
      if (sheets[i].getName() === "אודות") continue;
      row.tabs++;
      row.dataRows += Math.max(0, sheets[i].getLastRow() - 1);
    }
  } catch (err2) {
    row.state = "open-failed: " + err2.message;
  }
}

// ---------- איפוס הרישום ----------
// מנקה את טבלאות הרישום כדי שהקצאה מחדש תתחיל מדף חלק.
// אינו נוגע בקבצים עצמם — רק מנתק את ההפניות אליהם ומחזיר את
// רשימת המזהים כדי שאפשר יהיה למחוק אותם ידנית מ-Drive.
//
// בטוח כי הגיליונות הם תוצר נגזר: כל שורה נבנית מ-Firestore בזמן
// הסנכרון, ולכן סנכרון אחד אחרי ההקצאה מחזיר את כל התוכן.
// שימוש: POST { type: "reset_registries", confirm: "RESET" }
function handleResetRegistries_(ss, payload) {
  if (String(payload.confirm || "") !== "RESET") {
    return buildResponse(false,
      'הפעולה מוחקת את טבלאות הרישום — נדרש confirm:"RESET" כדי לאשר');
  }
  return buildDataResponse_(true, "Registries cleared", {
    teams:      clearRegistry_(ss, TEAM_REGISTRY_TAB, 5, 1),
    evaluators: clearRegistry_(ss, EVAL_REGISTRY_TAB, 7, 3)
  });
}

function clearRegistry_(ss, tabName, width, fileCol) {
  var sheet = ss.getSheetByName(tabName);
  if (!sheet || sheet.getLastRow() < 2) return { removed: 0, fileIds: [] };

  var count = sheet.getLastRow() - 1;
  var vals  = sheet.getRange(2, 1, count, width).getValues();
  var ids   = [];
  for (var i = 0; i < vals.length; i++) {
    var id = String(vals[i][fileCol] || "").trim();
    if (id) ids.push(id);
  }
  sheet.deleteRows(2, count); // הכותרות נשארות
  return { removed: count, fileIds: ids };
}

// ---------- Generic helpers ----------
function ensureHeaders_(sheet, headers, bg) {
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length)
         .setFontWeight("bold").setBackground(bg).setFontColor("white");
    sheet.setFrozenRows(1);
    return;
  }
  var existing = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  var mismatch = false;
  for (var i = 0; i < headers.length; i++) {
    if (String(existing[i] || "") !== String(headers[i])) { mismatch = true; break; }
  }
  if (mismatch) sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
}

function scoreVal_(v) {
  return (v !== undefined && v !== "" && v !== null) ? Number(v) : "";
}

function notesToCell_(comments) {
  return String(comments || "").split("|")
    .map(function (s) { return s.trim(); })
    .filter(Boolean).join("; ");
}

function participantId_(payload) {
  if (payload.id !== undefined && String(payload.id).trim() !== "") {
    var n = parseInt(String(payload.id).replace(/\D+/g, ""), 10);
    return Number.isFinite(n) ? n : 0;
  }
  return pidFromEpc_(payload.epc);
}

function teamId_(payload) {
  var t = (payload.team !== undefined) ? payload.team : payload.evaluator_team;
  if (t !== undefined && String(t).trim() !== "") {
    var n = parseInt(String(t).replace(/\D+/g, ""), 10);
    if (Number.isFinite(n)) return n;
  }
  return teamFromEpc_(payload.epc);
}

function eventId_(payload) {
  var raw = String((payload && (payload.eventId || payload.event_id)) || "").trim();
  return /^[A-Za-z0-9_-]{1,128}$/.test(raw) ? raw : "";
}

// תאימות לאחור: EPC סינתטי ישן (TTPPPP)
function pidFromEpc_(epc) {
  var s = String(epc || "");
  if (s.length < 4) return 0;
  var n = parseInt(s.slice(-4), 10);
  return Number.isFinite(n) ? n : 0;
}
function teamFromEpc_(epc) {
  var s = String(epc || "");
  if (s.length < 6) return 0;
  var n = parseInt(s.slice(-6, -4), 10);
  return Number.isFinite(n) ? n : 0;
}

function getOrCreateSheet_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  return sh;
}

// ════════════════════════════════════════════════════════════
//  "סדין כולל" — כל התוצאות של האירוע בקובץ אחד
// ════════════════════════════════════════════════════════════
// האפליקציה (מנהל) בונה את הטבלה מכל הנתונים ושולחת אותה כאן: שתי שורות
// כותרת (תחנות ממוזגות בשורה 1; "מעריך N" ותכונות בשורה 2) ושורה לכל מתגבש.
// קובץ אחד לאירוע, בתיקיית האירוע. נבנה מחדש בכל שליחה (הנתונים באפליקציה
// הם המקור), ולכן שינוי ידני בקובץ יידרס בעדכון הבא.
var SUMMARY_SHEET_PROP_PREFIX = "SUMMARY_SHEET_";
var SUMMARY_SHEET_TAB = "סדין כולל";
// אותה פעולה כותבת גם את קובץ "ראיונות" (sheetKind: "interviews"): שורת כותרת
// אחת, שורה לכל ראיון. קובץ נפרד לאירוע, באותה תיקייה.
var RESULT_SHEET_KINDS = {
  summary:    { prop: SUMMARY_SHEET_PROP_PREFIX, title: "סדין כולל", tab: SUMMARY_SHEET_TAB },
  interviews: { prop: "INTERVIEWS_SHEET_", title: "ראיונות", tab: "ראיונות" }
};
var SUMMARY_MAX_COLUMNS = 2000;
var SUMMARY_MAX_ROWS = 1000;

function handleWriteSummarySheet_(payload) {
  var eventId = String(payload.eventId || "").trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(eventId)) return buildResponse(false, "Missing eventId");
  var kind = RESULT_SHEET_KINDS[String(payload.sheetKind || "summary")];
  if (!kind) return buildResponse(false, "Unknown sheetKind");
  var sheet = payload.sheet || {};
  var header1 = sheet.header1, header2 = sheet.header2 || [], rows = sheet.rows || [];
  if (!Array.isArray(header1) || !Array.isArray(header2) || !Array.isArray(rows) ||
      (header2.length && header1.length !== header2.length) || header1.length < 3 || header1.length > SUMMARY_MAX_COLUMNS ||
      rows.length > SUMMARY_MAX_ROWS ||
      rows.some(function (row) { return !Array.isArray(row) || row.length !== header1.length; })) {
    return buildResponse(false, "Invalid summary sheet — no data was written");
  }
  var width = header1.length;
  var props = PropertiesService.getScriptProperties();
  var propKey = kind.prop + eventId;
  var ss = null, created = false, placement = "";
  var knownId = props.getProperty(propKey);
  if (knownId) {
    try {
      if (!DriveApp.getFileById(knownId).isTrashed()) ss = SpreadsheetApp.openById(knownId);
    } catch (err) { ss = null; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create(kind.title + " — " + safeDriveName_(payload.eventName || eventId));
    placement = placeCreatedFile_(ss.getId(), eventFolder_(eventId, payload.eventName));
    props.setProperty(propKey, ss.getId());
    created = true;
  }
  var tab = ss.getSheetByName(kind.tab);
  if (!tab) {
    tab = ss.getSheets()[0];
    tab.setName(kind.tab);
  }
  tab.clear();
  var used = tab.getRange(1, 1, Math.max(1, tab.getMaxRows()), Math.max(1, tab.getMaxColumns()));
  used.breakApart();
  if (tab.getMaxColumns() < width) tab.insertColumnsAfter(tab.getMaxColumns(), width - tab.getMaxColumns());
  var headers = header2.length ? [header1, header2] : [header1];
  var values = headers.concat(rows).map(function (row) {
    return row.map(function (cell) { return cell === null || cell === undefined ? "" : cell; });
  });
  tab.getRange(1, 1, values.length, width).setValues(values);
  (sheet.merges || []).forEach(function (group) {
    var column = Number(group.column), span = Number(group.span);
    if (column >= 0 && span > 1 && column + span <= width) tab.getRange(1, column + 1, 1, span).merge();
  });
  tab.getRange(1, 1, 1, width).setFontWeight("bold").setBackground("#1e1b4b").setFontColor("#ffffff")
     .setHorizontalAlignment("center");
  if (header2.length) tab.getRange(2, 1, 1, width).setFontWeight("bold").setBackground("#e0e7ff").setHorizontalAlignment("center");
  tab.setRightToLeft(true);
  tab.setFrozenRows(headers.length);
  tab.setFrozenColumns(3);
  if (placement) addRequestWarning_(placement);
  return buildDataResponse_(true, created ? "summary sheet created" : "summary sheet updated", {
    url: ss.getUrl(), fileId: ss.getId(), created: created, rows: rows.length, columns: width
  });
}

function buildResponse(success, message) {
  return ContentService.createTextOutput(JSON.stringify({ success: success, message: message }))
                       .setMimeType(ContentService.MimeType.JSON);
}

function buildDataResponse_(success, message, data) {
  var out = { success: success, message: message };
  for (var k in data) out[k] = data[k];
  if (REQUEST_WARNINGS.length) {
    out.warnings = (out.warnings || []).concat(REQUEST_WARNINGS);
  }
  return ContentService.createTextOutput(JSON.stringify(out))
                       .setMimeType(ContentService.MimeType.JSON);
}
