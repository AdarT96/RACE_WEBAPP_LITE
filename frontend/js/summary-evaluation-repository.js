// =====================================================
//  summary-evaluation-repository.js — שמירת ההערכה המסכמת
// =====================================================
// מסמך אחד לכל מעריך/מפק״צ בצוות: events/{eventId}/summaryEvaluations/{team}_{uid}
// עם entries: { [מספר מתגבש]: { fit, integrity, note, updatedAt } }.
// כמו הערכות התחנה: כל אחד רואה וכותב רק את שלו; המנהל קורא את כולם.
// הכתיבה נשמרת קודם במכשיר ונשלחת כשיש קליטה (setDoc עם merge, בלי טרנזקציה).

import {
  collection, doc, getDocs, onSnapshot, serverTimestamp, setDoc
} from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js';
import { SUMMARY_SCHEMA_VERSION, normalizeSummaryEntry } from './summary-sheet-model.js';

const pad2 = value => String(Number(String(value ?? '').replace(/\D+/g, '')) || '').padStart(2, '0');

export function createSummaryEvaluationRepository(db, user) {
  const uid = String(user?.uid || '');
  const reference = (eventId, team) =>
    doc(db, 'events', String(eventId), 'summaryEvaluations', `${pad2(team)}_${uid}`);

  return {
    // onValue(entries) — רק המסמך של המשתמש עצמו
    subscribe(eventId, team, onValue, onError) {
      return onSnapshot(reference(eventId, team), snapshot => {
        const entries = snapshot.exists() ? snapshot.data().entries || {} : {};
        onValue(Object.fromEntries(Object.entries(entries).map(([pid, entry]) => [pid, normalizeSummaryEntry(entry)])));
      }, onError);
    },

    save(eventId, team, participantId, entry) {
      const value = normalizeSummaryEntry(entry);
      return setDoc(reference(eventId, team), {
        evaluatorUid: uid,
        evaluatorName: String(user?.name || '').slice(0, 120),
        role: String(user?.role || ''),
        team: pad2(team),
        schemaVersion: SUMMARY_SCHEMA_VERSION,
        updatedAt: serverTimestamp(),
        entries: { [String(participantId)]: { ...value, updatedAt: Date.now() } }
      }, { merge: true });
    },

    // מנהל: כל ההערכות המסכמות של האירוע (ל"סדין כולל")
    async listAll(eventId) {
      const snapshot = await getDocs(collection(db, 'events', String(eventId), 'summaryEvaluations'));
      return snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
    }
  };
}
