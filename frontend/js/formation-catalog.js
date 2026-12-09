// Pure, versioned configuration. A formation type is a template, never a live
// parent of an event. Keep this module independent of Firebase and the DOM.
export const FORMATION_TYPES = Object.freeze({
  oketz_boys: 'גיבוש עוקץ בנים',
  oketz_girls: 'גיבוש עוקץ בנות'
});
export const CATALOG_SCHEMA_VERSION = 1;
// Fresh server transform on each semantic write: compatibility fence, not a credential.
export const CATALOG_WRITE_FIELD = 'catalogCheckedAt';
const clone = value => JSON.parse(JSON.stringify(value));
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const keyPattern = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

export function validateCatalog(value) {
  if (!value || value.schemaVersion !== CATALOG_SCHEMA_VERSION || !own(FORMATION_TYPES, value.formationTypeId) ||
      !Number.isSafeInteger(value.revision) || value.revision < 1 ||
      !Array.isArray(value.order) || !value.order.length || value.order.length > 80 ||
      new Set(value.order).size !== value.order.length || !value.types || typeof value.types !== 'object') {
    throw new Error('הגדרות סוג הגיבוש אינן תקינות או דורשות גרסת תוכנה חדשה.');
  }
  if (Object.keys(value.types).length !== value.order.length) throw new Error('רשימת התחנות אינה תואמת להגדרות.');
  const expectedMap = catalogStationMap(value);
  if (!value.stationMap || Object.keys(value.stationMap).length !== value.order.length ||
      Object.entries(expectedMap).some(([slot, id]) => value.stationMap[slot] !== id)) throw new Error('מיפוי התחנות אינו תואם לקטלוג.');
  for (const id of value.order) {
    const type = value.types[id];
    if (!keyPattern.test(id) || !own(value.types, id) || !type ||
        typeof type.name !== 'string' || !type.name.trim() || type.name.length > 160 ||
        !['place', 'reps', 'none', 'general'].includes(type.measure) ||
        (type.measureInput !== undefined && !['tap', 'manual'].includes(type.measureInput)) ||
        (type.rounds !== undefined && typeof type.rounds !== 'boolean') ||
        (type.rounds === false && type.measure === 'place') ||
        !Array.isArray(type.params) || type.params.length > 2 ||
        type.params.some(param => !param || typeof param.id !== 'string' || !param.id ||
          typeof param.name !== 'string' || !param.name.trim() || !Array.isArray(param.quickNotes) ||
          param.quickNotes.some(note => typeof note !== 'string')) ||
        new Set(type.params.map(param => param.id)).size !== type.params.length ||
        new Set(type.params.map(param => param.name)).size !== type.params.length ||
        (type.aliases !== undefined && (!Array.isArray(type.aliases) || type.aliases.some(alias => typeof alias !== 'string')))) {
      throw new Error(`הגדרת התחנה ${id} אינה תקינה.`);
    }
  }
  // Bound both parsing/rendering work and the Firestore document size, including
  // Hebrew UTF-8. Do not silently truncate administrators' evaluation content.
  if (new TextEncoder().encode(JSON.stringify(value)).length > 250000) throw new Error('הגדרות התחנות גדולות מדי.');
  return value;
}

export function legacyCatalog(defaultTypes, defaultOrder, savedTypes = {}, traitIds = {}) {
  const ids = [...new Set([...defaultOrder, ...Object.keys(savedTypes)])];
  const types = Object.fromEntries(ids.map(id => {
    const defaults = defaultTypes[id] || {};
    const saved = savedTypes[id] || {};
    const type = { ...clone(defaults), ...clone(saved) };
    type.params = (type.params || []).map((param, index) => ({
      ...clone(defaults.params?.[index] || {}), ...param,
      id:param.id || defaults.params?.[index]?.id || traitIds[param.name] || param.name || `custom_${id}_${index + 1}`,
      quickNotes:param.quickNotes ?? clone(defaults.params?.[index]?.quickNotes || [])
    }));
    return [id, type];
  }));
  const catalog = { schemaVersion:1, formationTypeId:'oketz_boys', revision:1, order:ids, types };
  return { ...catalog, stationMap:catalogStationMap(catalog) };
}

export function seedFormationCatalogs(legacy) {
  const boys = clone(validateCatalog(legacy));
  boys.formationTypeId = 'oketz_boys';
  boys.revision = 1;
  const girls = clone(boys);
  girls.formationTypeId = 'oketz_girls';
  // Only approved criteria are seeded. Station-specific behavioral notes can
  // be supplied by the administrator in a later revision.
  const additions = {
    combined: { name:'משולבת', aliases:['תרגיל משולב'], measure:'reps', measureInput:'tap',
      measureLabel:'מספר הקפות', intensity:3,
      markingNote:'יש לסמן השלמת הקפה לכל מועמדת. ההקפות רציפות ואינן סבבים משותפים.',
      params:[{ id:'resilience', name:'חוסן וכושר הסתגלות', quickNotes:[] }] },
    tentMarch: { name:'מסע אוהל', aliases:['מסע אהלים', 'מסע אוהלים', 'מסע אהל'], measure:'general', intensity:3,
      markingNote:'משימה קבוצתית; התצפיות וההערכה אישיות לכל מועמדת ונמשכות בין חלקי המסע.', params:[] },
    weaponAssembly: { name:'פירוק והרכבת נשק תחת לחץ', measure:'general', intensity:0,
      markingNote:'תצפיות אישיות בלבד. מדדים כמותיים ותוכן הערכה יוגדרו לאחר אישור.', params:[] }
  };
  for (const [id, type] of Object.entries(additions)) {
    if (own(girls.types, id)) throw new Error(`מזהה התחנה החדשה ${id} כבר קיים; נדרשת בדיקת מנהל.`);
    girls.order.push(id);
    girls.types[id] = type;
  }
  girls.stationMap = catalogStationMap(girls);
  return [validateCatalog(boys), validateCatalog(girls)];
}

export function catalogStationMap(catalog) {
  return Object.fromEntries(catalog.order.map((id, index) => [String(index + 1).padStart(2, '0'), id]));
}

export function assertEventCatalog(event, catalog) {
  validateCatalog(catalog);
  if (event.formationConfigSchemaVersion !== CATALOG_SCHEMA_VERSION ||
      event.formationTypeId !== catalog.formationTypeId || event.formationTypeRevision !== catalog.revision) {
    throw new Error('הגדרות התחנות אינן תואמות לאירוע. יש לרענן ולנסות שוב.');
  }
  return catalog;
}

export function isTypedEvent(event) {
  return Boolean(event?.formationTypeId || event?.formationConfigSchemaVersion || event?.formationTypeRevision);
}

// עדכון הגדרות של אירוע קיים (גם פעיל) לגרסה חדשה של התבנית — רק שינויים שלא
// פוגעים בנתונים שכבר נאספו: הוספת מדדי הערכה, הערות מהירות, הנחיה, כינויים, עצימות
// ותווית מדידה. אסור: להוסיף/להסיר/להזיז תחנה, לשנות שם תחנה (טאב ב-Sheets),
// לשנות סוג מדידה, או להסיר/לשנות מזהה של מדד קיים (ציונים שכבר ניתנו).
// מחזיר רשימת סיבות לחסימה; רשימה ריקה = מותר.
export function catalogUpgradeIssues(current, next) {
  const issues = [];
  if (!current || !next) return ['חסרות הגדרות להשוואה.'];
  if (next.formationTypeId !== current.formationTypeId) issues.push('סוג הגיבוש בגרסה החדשה שונה מסוג האירוע.');
  if (!(Number(next.revision) > Number(current.revision))) issues.push('אין גרסה חדשה יותר מזו של האירוע.');
  const sameList = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
  if (!sameList(current.order, next.order)) issues.push('רשימת התחנות או הסדר שלהן השתנו — לא ניתן להחיל על אירוע קיים.');
  const map = value => JSON.stringify(Object.entries(value || {}).sort(([a], [b]) => a.localeCompare(b)));
  if (map(current.stationMap) !== map(next.stationMap)) issues.push('מיפוי התחנות השתנה — לא ניתן להחיל על אירוע קיים.');
  for (const id of current.order || []) {
    const before = current.types?.[id], after = next.types?.[id];
    if (!before || !after) continue;
    const name = before.name || id;
    if (after.name !== before.name) issues.push(`שם התחנה "${name}" השתנה (משנה את הטאב ב-Sheets).`);
    if (after.measure !== before.measure || (after.measureInput || 'tap') !== (before.measureInput || 'tap')) {
      issues.push(`סוג המדידה בתחנה "${name}" השתנה.`);
    }
    if ((after.rounds === false) !== (before.rounds === false)) {
      issues.push(`מצב הסבבים בתחנה "${name}" השתנה.`);
    }
    const nextIds = new Set((after.params || []).map(param => param.id));
    (before.params || []).filter(param => !nextIds.has(param.id))
      .forEach(param => issues.push(`המדד "${param.name}" הוסר מהתחנה "${name}" — ציונים שכבר ניתנו בו יאבדו.`));
  }
  return issues;
}

// השוואה שאינה תלויה בסדר השדות (Firestore לא מבטיח סדר שדות במפה)
const stable = value => JSON.stringify(value, (key, item) => (item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]])) : item));

// תיאור קצר של מה שהעדכון מוסיף, להצגה למנהל לפני האישור.
export function catalogUpgradeSummary(current, next) {
  const lines = [];
  for (const id of next?.order || []) {
    const before = current?.types?.[id], after = next?.types?.[id];
    if (!before || !after) continue;
    const known = new Set((before.params || []).map(param => param.id));
    const added = (after.params || []).filter(param => !known.has(param.id)).map(param => param.name);
    const renamed = (after.params || []).filter(param => {
      const old = (before.params || []).find(item => item.id === param.id);
      return old && old.name !== param.name;
    }).map(param => param.name);
    const other = stable({ ...before, params: undefined }) !== stable({ ...after, params: undefined }) ||
      stable((before.params || []).map(p => p.quickNotes)) !== stable((after.params || []).filter(p => known.has(p.id)).map(p => p.quickNotes));
    if (added.length) lines.push(`${after.name}: נוספו מדדים — ${added.join(', ')}`);
    if (renamed.length) lines.push(`${after.name}: שם מדד עודכן — ${renamed.join(', ')}`);
    if (!added.length && !renamed.length && other) lines.push(`${after.name}: עודכנו הנחיה / הערות מהירות`);
  }
  return lines;
}
