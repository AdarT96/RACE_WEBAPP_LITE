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
  // No invented assessment rubrics. Individual observations work immediately;
  // the administrator can supply the approved parameters in a later revision.
  const additions = {
    combined: { name:'משולבת', aliases:['תרגיל משולב'], measure:'reps', measureInput:'tap',
      measureLabel:'מספר הקפות', intensity:3,
      markingNote:'יש לסמן השלמת הקפה לכל מועמדת. ההקפות רציפות ואינן סבבים משותפים.', params:[] },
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
