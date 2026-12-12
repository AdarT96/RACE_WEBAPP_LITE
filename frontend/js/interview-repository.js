// =====================================================
//  interview-repository.js — שמירת ראיונות
// =====================================================
// events/{eventId}/interviews/{uid}_{participantId}: ראיון אחד לכל מעריך
// ומשתתף. המעריך קורא רק את המסמכים שלו; המנהל קורא את כולם.
// events/{eventId}/interviewCounts/{uid}: רשימת המספרים שהמעריך ראיין (בלי
// תוכן) — כך מפקד הגיבוש והמנהל רואים כמה ראיונות הזין כל מעריך. נכתב באותה
// כתיבה עם הראיון (writeBatch), והחוקים בשרת אוכפים את הקשר.

import {
  arrayRemove, arrayUnion, collection, doc, getDoc, getDocs, onSnapshot, query, serverTimestamp, where, writeBatch
} from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js';
import {
  INTERVIEW_FIELDS, INTERVIEW_SCHEMA_VERSION, interviewId, normalizeInterview, normalizeInterviewFields,
  normalizeParticipantNumber
} from './interview-model.js';

export function createInterviewRepository(db, user) {
  const uid = String(user?.uid || '');
  const name = String(user?.name || '').slice(0, 120);
  const reference = (eventId, participantId) =>
    doc(db, 'events', String(eventId), 'interviews', interviewId(uid, participantId));
  const countsRef = eventId => doc(db, 'events', String(eventId), 'interviewCounts', uid);

  return {
    subscribeMine(eventId, onValue, onError) {
      return onSnapshot(query(collection(db, 'events', String(eventId), 'interviews'),
        where('interviewerUid', '==', uid)), snapshot => {
        onValue(snapshot.docs.map(item => normalizeInterview(item.data())));
      }, onError);
    },

    async get(eventId, participantId) {
      const snapshot = await getDoc(reference(eventId, participantId));
      return snapshot.exists() ? normalizeInterview(snapshot.data()) : null;
    },

    // created: ראיון חדש — נכתבים createdAt והמספר ברשימת הספירה, באותה כתיבה.
    // הכתיבה נשמרת קודם במכשיר ונשלחת כשיש קליטה.
    save(eventId, { participantId, fields, score }, { created = false } = {}) {
      const id = normalizeParticipantNumber(participantId);
      const batch = writeBatch(db);
      batch.set(reference(eventId, id), {
        participantId: id, interviewerUid: uid, interviewerName: name,
        fields: normalizeInterviewFields(fields, INTERVIEW_FIELDS),
        score: Number.isInteger(score) && score >= 1 && score <= 7 ? score : null,
        schemaVersion: INTERVIEW_SCHEMA_VERSION, updatedAt: serverTimestamp(),
        ...(created ? { createdAt: serverTimestamp() } : {})
      }, { merge: !created });
      if (created) {
        batch.set(countsRef(eventId), {
          interviewerName: name, participantIds: arrayUnion(id), updatedAt: serverTimestamp()
        }, { merge: true });
      }
      return batch.commit();
    },

    remove(eventId, participantId) {
      const id = normalizeParticipantNumber(participantId);
      const batch = writeBatch(db);
      batch.delete(reference(eventId, id));
      batch.set(countsRef(eventId), {
        interviewerName: name, participantIds: arrayRemove(id), updatedAt: serverTimestamp()
      }, { merge: true });
      return batch.commit();
    },

    // מפקד הגיבוש ומנהל: כמה ראיונות הזין כל מעריך (בלי תוכן)
    subscribeCounts(eventId, onValue, onError) {
      return onSnapshot(collection(db, 'events', String(eventId), 'interviewCounts'), snapshot => {
        onValue(snapshot.docs.map(item => ({
          uid: item.id, name: String(item.data().interviewerName || ''),
          count: (item.data().participantIds || []).length
        })).filter(item => item.count > 0)
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'he')));
      }, onError);
    },

    // מנהל: כל הראיונות של האירוע, בזמן אמת (מסך "כל הראיונות")
    subscribeAll(eventId, onValue, onError) {
      return onSnapshot(collection(db, 'events', String(eventId), 'interviews'), snapshot => {
        onValue(snapshot.docs.map(item => normalizeInterview(item.data())));
      }, onError);
    },

    // מנהל: צוות לכל מספר משתתף, מרשימות הצוותים
    async teamOfMap(eventId) {
      const snapshot = await getDocs(collection(db, 'events', String(eventId), 'teams'));
      const teamOf = new Map();
      snapshot.docs.filter(item => item.data().active !== false).forEach(item =>
        (item.data().participantIds || []).forEach(pid => teamOf.set(String(pid), item.id)));
      return teamOf;
    },

    // מנהל: כל הראיונות של האירוע (לקובץ "ראיונות")
    async listAll(eventId) {
      const snapshot = await getDocs(collection(db, 'events', String(eventId), 'interviews'));
      return snapshot.docs.map(item => item.data());
    }
  };
}
