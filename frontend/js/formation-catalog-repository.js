import { doc, getDoc, onSnapshot, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js';
import {
  FORMATION_TYPES, legacyCatalog, seedFormationCatalogs, validateCatalog, assertEventCatalog, isTypedEvent,
  catalogUpgradeIssues, catalogUpgradeSummary
} from './formation-catalog.js';

// Repository lifetime = one authenticated page. No module-global cache that can
// leak a previous user's/event's configuration. Rejected reads are retryable.
export function createFormationCatalogRepository(db, defaults) {
  const pending = new Map();
  const headRef = id => doc(db, 'formationTypes', id);
  const versionRef = (id, revision) => doc(db, 'formationTypes', id, 'versions', String(revision));
  const legacy = async () => {
    const snapshot = await getDoc(doc(db, 'settings', 'stationTypes'));
    return legacyCatalog(defaults.types, defaults.order, snapshot.exists() ? snapshot.data().types : {}, defaults.traitIds);
  };
  return {
    subscribeLegacy(onValue, onError) {
      return onSnapshot(doc(db, 'settings', 'stationTypes'), snapshot => {
        try { onValue(legacyCatalog(defaults.types, defaults.order, snapshot.exists() ? snapshot.data().types : {}, defaults.traitIds)); }
        catch (error) { onError(error); }
      }, onError);
    },
    async loadEvent(event) {
      if (!isTypedEvent(event)) return legacy();
      const key = `${event.id}:${event.formationTypeId}:${event.formationTypeRevision}`;
      if (!pending.has(key)) {
        const read = getDoc(doc(db, 'events', event.id, 'configuration', 'stations')).then(snapshot => {
          if (!snapshot.exists()) throw new Error('הגדרות התחנות של האירוע חסרות. לא ניתן להשתמש בברירות מחדל.');
          return assertEventCatalog(event, snapshot.data());
        });
        pending.set(key, read);
        read.catch(() => pending.delete(key));
      }
      // Consumers include editors. Never hand out shared mutable cache objects.
      return JSON.parse(JSON.stringify(assertEventCatalog(event, await pending.get(key))));
    },
    async initialize(uid) {
      // Both independent templates are seeded together, exactly once. Reading
      // the legacy settings inside the transaction prevents a concurrent edit
      // from being lost during the initial clone.
      try { await runTransaction(db, async transaction => {
        const ids = Object.keys(FORMATION_TYPES);
        const heads = await Promise.all(ids.map(id => transaction.get(headRef(id))));
        if (heads.every(item => item.exists())) return;
        if (heads.some(item => item.exists())) throw new Error('קטלוג סוגי הגיבוש הוגדר חלקית. נדרשת בדיקת מנהל.');
        const settings = await transaction.get(doc(db, 'settings', 'stationTypes'));
        const baseline = legacyCatalog(defaults.types, defaults.order, settings.exists() ? settings.data().types : {}, defaults.traitIds);
        for (const catalog of seedFormationCatalogs(baseline)) {
          transaction.set(versionRef(catalog.formationTypeId, 1), catalog);
          transaction.set(headRef(catalog.formationTypeId), { revision:1, updatedAt:serverTimestamp(), updatedBy:uid });
        }
      }); } catch (error) {
        // Two initializers may both read missing versions. Immutable-version
        // rules can reject the loser before SDK transaction retry. Accept only
        // a fully committed, readable, valid catalog pair; all other errors
        // remain errors (including missing permissions or partial setup).
        if (!['permission-denied', 'failed-precondition', 'aborted'].includes(error?.code)) throw error;
        try {
          for (const id of Object.keys(FORMATION_TYPES)) {
            const head = await getDoc(headRef(id));
            if (!head.exists()) throw error;
            const version = await getDoc(versionRef(id, head.data().revision));
            if (!version.exists()) throw error;
            const catalog = validateCatalog(version.data());
            if (catalog.formationTypeId !== id || catalog.revision !== head.data().revision) throw error;
          }
        } catch (_) { throw error; }
      }
    },
    async loadType(id) {
      if (!Object.hasOwn(FORMATION_TYPES, id)) throw new Error('סוג גיבוש לא מוכר.');
      const head = await getDoc(headRef(id));
      if (!head.exists()) throw new Error('סוג הגיבוש טרם הוגדר.');
      const version = await getDoc(versionRef(id, head.data().revision));
      if (!version.exists()) throw new Error('גרסת סוג הגיבוש חסרה.');
      const catalog = validateCatalog(version.data());
      if (catalog.formationTypeId !== id || catalog.revision !== head.data().revision) throw new Error('גרסת סוג הגיבוש אינה תואמת.');
      return catalog;
    },
    // יש גרסה חדשה יותר של התבנית מזו שהאירוע נעול עליה? מחזיר מה תשנה והאם מותר להחיל.
    async eventUpgrade(event) {
      if (!isTypedEvent(event)) return null;
      const head = await getDoc(headRef(event.formationTypeId));
      if (!head.exists() || !(head.data().revision > event.formationTypeRevision)) return null;
      const [current, version] = await Promise.all([
        getDoc(doc(db, 'events', event.id, 'configuration', 'stations')), getDoc(versionRef(event.formationTypeId, head.data().revision))
      ]);
      if (!current.exists() || !version.exists()) return null;
      const next = validateCatalog(version.data());
      return { revision:next.revision, issues:catalogUpgradeIssues(current.data(), next), changes:catalogUpgradeSummary(current.data(), next) };
    },
    // מחיל את הגרסה האחרונה של התבנית על אירוע קיים — עותק האירוע והגרסה שלו יחד,
    // באותה טרנזקציה. חסום אם השינוי עלול לפגוע בנתונים שכבר נאספו (catalogUpgradeIssues).
    async upgradeEvent(eventId, uid) {
      return runTransaction(db, async transaction => {
        const eventRef = doc(db, 'events', String(eventId));
        const configRef = doc(db, 'events', String(eventId), 'configuration', 'stations');
        const eventSnapshot = await transaction.get(eventRef);
        if (!eventSnapshot.exists()) throw new Error('האירוע אינו קיים.');
        const event = { id:eventSnapshot.id, ...eventSnapshot.data() };
        if (!isTypedEvent(event)) throw new Error('לאירוע זה אין סוג גיבוש — אין מה לעדכן.');
        const [current, head] = await Promise.all([transaction.get(configRef), transaction.get(headRef(event.formationTypeId))]);
        if (!current.exists()) throw new Error('הגדרות התחנות של האירוע חסרות.');
        assertEventCatalog(event, current.data());
        if (!head.exists()) throw new Error('סוג הגיבוש טרם הוגדר.');
        const version = await transaction.get(versionRef(event.formationTypeId, head.data().revision));
        if (!version.exists()) throw new Error('גרסת סוג הגיבוש חסרה.');
        const next = validateCatalog(version.data());
        const issues = catalogUpgradeIssues(current.data(), next);
        if (issues.length) throw new Error(issues.join(' '));
        transaction.set(configRef, version.data());
        transaction.update(eventRef, { formationTypeRevision:next.revision, updatedAt:serverTimestamp(), updatedBy:uid });
        return { revision:next.revision, changes:catalogUpgradeSummary(current.data(), next) };
      });
    },
    async publish(catalog, uid) {
      const base = validateCatalog(JSON.parse(JSON.stringify(catalog)));
      const next = validateCatalog({ ...base, revision:base.revision + 1 });
      await runTransaction(db, async transaction => {
        const head = await transaction.get(headRef(base.formationTypeId));
        if (!head.exists() || head.data().revision !== base.revision) throw new Error('ההגדרות שונו במכשיר אחר. יש לטעון אותן מחדש לפני שמירה.');
        transaction.set(versionRef(next.formationTypeId, next.revision), next);
        transaction.update(headRef(next.formationTypeId), { revision:next.revision, updatedAt:serverTimestamp(), updatedBy:uid });
      });
      return next;
    }
  };
}

export function browserCatalogDefaults() {
  return { types:window.DEFAULT_STATION_TYPES || {}, order:window.DEFAULT_STATION_ORDER || [], traitIds:window.TRAIT_IDS_BY_NAME || {} };
}
