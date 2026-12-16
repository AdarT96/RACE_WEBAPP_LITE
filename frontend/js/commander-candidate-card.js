// =====================================================
//  commander-candidate-card.js — טעינה ותצוגת כרטיס מועמד למפקד הגיבוש ולמנהל
// =====================================================
// משותף ל-commander.html (מפקד הגיבוש + מנהל) ול-app.html (מנהל).
// טעינה ביעילות O(צוות) עם מטמון בזיכרון ואיחוד בקשות מקבילות — פתיחת מועמדים
// נוספים מאותו צוות מיידית ללא קריאה חוזרת של הערכות התחנות.

import {
  collection, getDocs, query, where
} from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js';
import {
  EVALUATION_SCHEMA_VERSION, generalStationRace, isGeneralStationRace, normalizeAssessment
} from './evaluation-model.js';
import { formatMetric } from './team-snapshot-model.js';
import { buildMultiCommanderCandidateCard } from './commander-candidate-card-model.js';

const TEAM_CACHE_TTL_MS = 45 * 1000;

const escHtml = value => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const pad2 = value => {
  const num = Number(String(value ?? '').replace(/\D+/g, ''));
  return Number.isInteger(num) && num > 0 ? String(num).padStart(2, '0') : '';
};

export function ensureCommanderCandidateCardStyles(docRef = globalThis.document) {
  if (typeof globalThis.window !== 'undefined' && typeof globalThis.window.switchCommanderCandidateTab !== 'function') {
    globalThis.window.switchCommanderCandidateTab = (buttonEl, tabId) => {
      const targetTab = tabId === 'profile' ? 'profile' : 'performance';
      const root = buttonEl?.closest?.('.cc-card-root') || docRef;
      if (!root) return;
      root.querySelectorAll('[data-cc-tab-btn]').forEach(btn => {
        const active = btn.getAttribute('data-cc-tab-btn') === targetTab;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      root.querySelectorAll('[data-cc-tab-panel]').forEach(panel => {
        panel.hidden = panel.getAttribute('data-cc-tab-panel') !== targetTab;
      });
      if (typeof globalThis.window.onCommanderCandidateTabChange === 'function') {
        globalThis.window.onCommanderCandidateTabChange(targetTab);
      }
    };
  }
  if (!docRef || docRef.getElementById('commander-candidate-card-styles')) return;
  const style = docRef.createElement('style');
  style.id = 'commander-candidate-card-styles';
  style.textContent = `
    .cc-card-root { display: grid; gap: 14px; text-align: right; direction: rtl; }
    .cc-tabs {
      display: grid; grid-template-columns: 1fr 1fr; gap: 6px; padding: 5px;
      border-radius: 11px; border: 1px solid var(--border); background: var(--surface);
    }
    .cc-tab-btn {
      appearance: none; border: 1px solid transparent; background: transparent; color: var(--text-muted);
      font-family: inherit; font-size: 13px; font-weight: 800; padding: 9px 10px; border-radius: 8px;
      cursor: pointer; transition: background .15s ease, color .15s ease, border-color .15s ease;
    }
    .cc-tab-btn.active {
      background: var(--card); color: var(--text); border-color: var(--accent);
      box-shadow: 0 1px 3px rgba(0,0,0,.18);
    }
    .cc-tab-panel { display: grid; gap: 14px; }
    .cc-tab-panel[hidden] { display: none !important; }
    .cc-profile-grid {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px;
    }
    .cc-profile-item {
      padding: 11px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--card);
      display: grid; gap: 4px;
    }
    .cc-profile-item span { font-size: 11.5px; color: var(--text-muted); }
    .cc-profile-item strong, .cc-profile-item a { font-size: 14px; font-weight: 800; color: var(--text); word-break: break-word; }
    .cc-profile-item a { color: #60a5fa; text-decoration: none; }
    body.outdoor-mode .cc-profile-item a { color: #1d4ed8; text-decoration: underline; }
    @media (max-width: 480px) {
      .cc-profile-grid { grid-template-columns: 1fr; }
    }
    .cc-status-bar {
      display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
      padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface);
    }
    .cc-badge {
      display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px;
      font-size: 11px; font-weight: 800; border: 1px solid var(--border); background: var(--card); color: var(--text);
    }
    .cc-badge.active { color: #4ade80; background: rgba(34,197,94,.13); border-color: rgba(34,197,94,.38); }
    .cc-badge.withdrawn { color: #f87171; background: rgba(239,68,68,.13); border-color: rgba(239,68,68,.4); }
    .cc-badge.operator { color: #38bdf8; background: rgba(56,189,248,.13); border-color: rgba(56,189,248,.38); }
    .cc-badge.evaluator { color: #a5b4fc; background: rgba(99,102,241,.14); border-color: rgba(99,102,241,.4); }
    .cc-badge.shadowing { color: #fcd34d; background: rgba(245,158,11,.14); border-color: rgba(245,158,11,.45); border-style: dashed; }
    .cc-rec-alert {
      padding: 11px 13px; border-radius: 10px; border: 1px solid rgba(245,158,11,.48);
      background: rgba(245,158,11,.1); font-size: 13px; display: grid; gap: 4px;
    }
    .cc-kpis {
      display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 9px;
    }
    .cc-kpi {
      padding: 12px 10px; border-radius: 11px; border: 1px solid var(--border); background: var(--surface);
      text-align: center; display: grid; gap: 3px;
    }
    .cc-kpi strong { font-size: 23px; font-weight: 900; line-height: 1.1; font-variant-numeric: tabular-nums; direction: ltr; }
    .cc-kpi span { font-size: 11px; color: var(--text-muted); }
    .cc-section {
      border: 1px solid var(--border); border-radius: 12px; padding: 12px; background: var(--surface);
      display: grid; gap: 9px;
    }
    .cc-section-head {
      display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap;
    }
    .cc-section-head h3 { margin: 0; font-size: 14px; font-weight: 900; }
    .cc-section-head small { font-size: 11px; color: var(--text-muted); }
    .cc-eval-pills { display: flex; flex-wrap: wrap; gap: 7px; }
    .cc-eval-pill {
      display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 9px;
      border: 1px solid var(--border); background: var(--card); font-size: 12px;
    }
    .cc-eval-pill.is-shadow { border-style: dashed; border-color: rgba(245,158,11,.45); opacity: .92; }
    .cc-traits-grid {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(135px, 1fr)); gap: 8px;
    }
    .cc-trait-box {
      padding: 9px 10px; border-radius: 9px; border: 1px solid var(--border); background: var(--card);
      display: grid; gap: 2px;
    }
    .cc-trait-box strong { font-size: 18px; font-weight: 900; font-variant-numeric: tabular-nums; direction: ltr; text-align: right; }
    .cc-trait-box .cc-trait-name { font-size: 12px; font-weight: 700; }
    .cc-trait-box .cc-trait-sub { font-size: 10px; color: var(--text-muted); }
    .cc-rows { display: grid; gap: 8px; }
    .cc-author-row {
      padding: 9px 11px; border-radius: 9px; border: 1px solid var(--border); background: var(--card);
      display: grid; gap: 6px; font-size: 12px;
    }
    .cc-author-row.is-shadow {
      border-style: dashed; border-color: rgba(245,158,11,.45); background: rgba(245,158,11,.04);
    }
    .cc-author-top {
      display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
    }
    .cc-chip-list { display: flex; flex-wrap: wrap; gap: 5px; }
    .cc-chip {
      display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 6px;
      font-size: 11px; font-weight: 700; border: 1px solid var(--border); background: var(--surface);
    }
    .cc-chip.measure { color: #93c5fd; background: rgba(59,130,246,.13); border-color: rgba(59,130,246,.38); }
    .cc-note-text {
      color: var(--text); font-size: 12.5px; line-height: 1.45; white-space: pre-wrap;
      padding-top: 3px; border-top: 1px dashed rgba(148,163,184,.2);
    }
    .cc-stations-list { display: grid; gap: 10px; }
    .cc-station-card {
      border: 1px solid var(--border); border-radius: 11px; background: var(--card); overflow: hidden;
    }
    .cc-station-summary {
      list-style: none; cursor: pointer; padding: 10px 12px;
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      background: rgba(255,255,255,.02);
    }
    .cc-station-summary::-webkit-details-marker { display: none; }
    .cc-station-title { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .cc-station-score {
      display: flex; align-items: center; gap: 8px; flex-shrink: 0;
    }
    .cc-station-score strong {
      font-size: 18px; font-weight: 900; font-variant-numeric: tabular-nums; direction: ltr;
    }
    .cc-station-body {
      padding: 10px 12px; border-top: 1px solid var(--border); display: grid; gap: 7px; background: var(--surface);
    }
    .cc-empty { color: var(--text-muted); font-size: 12px; padding: 8px 4px; text-align: center; }
    body.outdoor-mode .cc-badge.active { color: #166534; background: #dcfce7; border-color: #16a34a; }
    body.outdoor-mode .cc-badge.withdrawn { color: #991b1b; background: #fee2e2; border-color: #dc2626; }
    body.outdoor-mode .cc-badge.operator { color: #075985; background: #e0f2fe; border-color: #0284c7; }
    body.outdoor-mode .cc-badge.evaluator { color: #1e1b4b; background: #e0e7ff; border-color: #4338ca; }
    body.outdoor-mode .cc-badge.shadowing { color: #92400e; background: #fef3c7; border-color: #d97706; }
    body.outdoor-mode .cc-chip.measure { color: #1e3a8a; background: #dbeafe; border-color: #2563eb; }
    @media (max-width: 520px) {
      .cc-kpis { grid-template-columns: 1fr 1fr; }
      .cc-kpis .cc-kpi:first-child { grid-column: 1 / -1; }
    }
  `;
  docRef.head.appendChild(style);
}

export function createCommanderCandidateCardLoader({
  db,
  getEventId,
  getFormationTypeId = () => '',
  getStationTypes = () => ({}),
  getStationOrder = () => [],
  getScheduleRows = () => [],
  getTeamStationMap = () => ({}),
  getTeamParticipants = () => [],
  getTeamCandidates = () => [],
  getTeamRaces = null
}) {
  let staffCache = { eventId: '', fetchedAt: 0, list: [] };
  const teamEvalCache = new Map();
  const inflightByKey = new Map();

  async function ensureStaff(eventId) {
    const now = Date.now();
    if (staffCache.eventId === eventId && now - staffCache.fetchedAt < TEAM_CACHE_TTL_MS) {
      return staffCache.list;
    }
    const snap = await getDocs(collection(db, 'events', String(eventId), 'staff'));
    const list = snap.docs.map(item => ({ uid: item.id, ...item.data() }));
    staffCache = { eventId, fetchedAt: Date.now(), list };
    return list;
  }

  async function ensureTeamEvaluationBundle(eventId, team) {
    const normalizedTeam = pad2(team);
    const cacheKey = `${eventId}:${normalizedTeam}`;
    const cached = teamEvalCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < TEAM_CACHE_TTL_MS) {
      return cached;
    }
    if (inflightByKey.has(cacheKey)) return inflightByKey.get(cacheKey);

    const promise = (async () => {
      const stationMap = getTeamStationMap(normalizedTeam) || {};
      const catalogTypes = getStationTypes() || {};
      const stationOrder = getStationOrder() || [];

      const [staff, realRaces, stationEvalSnap, summariesSnap] = await Promise.all([
        ensureStaff(eventId),
        typeof getTeamRaces === 'function'
          ? Promise.resolve(getTeamRaces(normalizedTeam))
          : getDocs(query(
              collection(db, 'races'),
              where('eventId', '==', String(eventId)),
              where('team', '==', normalizedTeam),
              where('evaluationSchemaVersion', '==', EVALUATION_SCHEMA_VERSION)
            )).then(s => s.docs.map(d => ({ id: d.id, ...d.data() }))),
        getDocs(query(
          collection(db, 'events', String(eventId), 'stationEvaluations'),
          where('team', '==', normalizedTeam)
        )),
        getDocs(query(
          collection(db, 'events', String(eventId), 'summaryEvaluations'),
          where('team', '==', normalizedTeam)
        ))
      ]);

      const cleanRealRaces = (Array.isArray(realRaces) ? realRaces : [])
        .filter(r => !isGeneralStationRace(r) && pad2(r.team) === normalizedTeam);

      const assessmentsByRaceAndUid = new Map();
      const generalRacesById = new Map();
      stationEvalSnap.forEach(docItem => {
        const data = docItem.data();
        const stId = String(data.station || '');
        const evUid = String(data.evaluatorUid || '');
        if (!stId || !evUid) return;
        const virtual = generalStationRace({ eventId, team: normalizedTeam, station: stId });
        if (!generalRacesById.has(virtual.id)) generalRacesById.set(virtual.id, virtual);
        if (!assessmentsByRaceAndUid.has(virtual.id)) assessmentsByRaceAndUid.set(virtual.id, new Map());
        assessmentsByRaceAndUid.get(virtual.id).set(evUid, normalizeAssessment(data, evUid));
      });

      const placeRaces = cleanRealRaces.filter(race => {
        const typeId = stationMap[pad2(race.station)] || stationMap[race.station] || stationOrder[Number(race.station) - 1];
        return catalogTypes[typeId]?.measure === 'place';
      });

      const [realAssessmentSnaps, placeArrivalSnaps] = await Promise.all([
        Promise.all(cleanRealRaces.map(race =>
          getDocs(collection(db, 'races', String(race.id), 'evaluatorAssessments'))
        )),
        Promise.all(placeRaces.map(race =>
          getDocs(collection(db, 'races', String(race.id), 'evaluatorArrivals'))
        ))
      ]);

      realAssessmentSnaps.forEach((snap, idx) => {
        const raceId = String(cleanRealRaces[idx].id);
        const byUid = assessmentsByRaceAndUid.get(raceId) || new Map();
        snap.forEach(docItem => {
          const evUid = String(docItem.data()?.evaluatorUid || docItem.id);
          byUid.set(evUid, normalizeAssessment(docItem.data(), evUid));
        });
        assessmentsByRaceAndUid.set(raceId, byUid);
      });

      const arrivalsByRaceAndUid = new Map();
      placeArrivalSnaps.forEach((snap, idx) => {
        const raceId = String(placeRaces[idx].id);
        const byUid = new Map();
        snap.forEach(docItem => byUid.set(String(docItem.id), docItem.data()));
        arrivalsByRaceAndUid.set(raceId, byUid);
      });

      const summaries = summariesSnap.docs.map(d => ({ id: d.id, ...d.data() }));
      const bundle = {
        fetchedAt: Date.now(),
        staff,
        races: [...cleanRealRaces, ...generalRacesById.values()],
        assessmentsByRaceAndUid,
        arrivalsByRaceAndUid,
        summaries
      };
      teamEvalCache.set(cacheKey, bundle);
      return bundle;
    })();

    inflightByKey.set(cacheKey, promise);
    try {
      return await promise;
    } finally {
      inflightByKey.delete(cacheKey);
    }
  }

  async function loadCandidateGeneralNotes(eventId, team, participantId) {
    const docId = `${pad2(team)}_${String(participantId).trim()}`;
    const snap = await getDocs(collection(db, 'events', String(eventId), 'generalNotes', docId, 'authors'));
    return snap.docs.map(d => ({ authorUid: d.id, ...(d.data() || {}) }));
  }

  return {
    invalidate(team = '') {
      const eventId = String(getEventId() || '');
      if (!team) {
        teamEvalCache.clear();
        staffCache = { eventId: '', fetchedAt: 0, list: [] };
        return;
      }
      teamEvalCache.delete(`${eventId}:${pad2(team)}`);
    },

    async loadCard({ team, participantId, candidate = null, recommendation = null, forceRefresh = false }) {
      const eventId = String(getEventId() || '').trim();
      if (!eventId) throw new Error('אין אירוע גיבוש פעיל.');
      const normalizedTeam = pad2(team);
      if (forceRefresh) this.invalidate(normalizedTeam);

      const [bundle, generalNoteDocs] = await Promise.all([
        ensureTeamEvaluationBundle(eventId, normalizedTeam),
        loadCandidateGeneralNotes(eventId, normalizedTeam, participantId)
      ]);

      return buildMultiCommanderCandidateCard({
        team: normalizedTeam,
        participantId: String(participantId),
        candidate,
        recommendation,
        teamParticipants: getTeamParticipants(normalizedTeam) || [],
        candidates: getTeamCandidates(normalizedTeam) || [],
        staff: bundle.staff,
        races: bundle.races,
        assessmentsByRaceAndUid: bundle.assessmentsByRaceAndUid,
        arrivalsByRaceAndUid: bundle.arrivalsByRaceAndUid,
        summaries: bundle.summaries,
        generalNoteDocs,
        stationMap: getTeamStationMap(normalizedTeam) || {},
        catalogTypes: getStationTypes() || {},
        stationOrder: getStationOrder() || [],
        scheduleRows: getScheduleRows() || [],
        formationTypeId: getFormationTypeId() || ''
      });
    }
  };
}

function roleBadgeClass(role, shadowing) {
  if (shadowing) return 'shadowing';
  if (role === 'operator' || role === 'מפק״צ') return 'operator';
  return 'evaluator';
}

export function renderCommanderCandidateProfilePanelHtml(profileSource = {}) {
  const profile = profileSource.profile || profileSource || {};
  const clean = val => {
    const str = String(val ?? '').trim();
    return str && str !== '0' ? str : '';
  };
  const fullName = clean(profile.fullName ?? profileSource.fullName ?? profileSource.firstName);
  const nationalId = clean(profile.nationalId ?? profileSource.nationalId);
  const phone = clean(profile.emergencyContactPhone ?? profileSource.emergencyContactPhone);
  const doctorLabel = profile.doctorClearanceLabel || 'טרם נבדק';
  const medicLabel = profile.medicClearanceLabel || 'טרם נבדק';
  const teamNum = Number(profileSource.team) || escHtml(profileSource.team || '—');
  const pid = escHtml(profileSource.participantId || '—');
  const withdrawn = Boolean(profileSource.withdrawn || profileSource.status === 'withdrawn');
  const reasonText = withdrawn
    ? (profileSource.reasonLabel || 'נשר')
    : (profileSource.openRecommendation
        ? `המלצת מפק״צ ממתינה (${profileSource.openRecommendation.reasonLabel})`
        : (profileSource.hasOpenRecommendation ? 'המלצת מפק״צ ממתינה' : '—'));

  return `<section class="cc-section">
    <div class="cc-section-head">
      <h3>🪪 פרטים אישיים, קליטה וכשירות רפואית</h3>
      <small>זמין למפקד הגיבוש ולמנהל</small>
    </div>
    <div class="cc-profile-grid">
      <div class="cc-profile-item">
        <span>שם מלא</span>
        <strong>${escHtml(fullName || 'לא הוזן')}</strong>
      </div>
      <div class="cc-profile-item">
        <span>מספר מועמד וצוות</span>
        <strong>מועמד #${pid} · צוות ${teamNum}</strong>
      </div>
      <div class="cc-profile-item">
        <span>תעודת זהות</span>
        <strong dir="ltr" style="text-align:right">${escHtml(nationalId || 'לא הוזנה')}</strong>
      </div>
      <div class="cc-profile-item">
        <span>איש קשר חירום</span>
        ${phone
          ? `<a href="tel:${escHtml(phone)}" dir="ltr" style="text-align:right">${escHtml(phone)}</a>`
          : '<strong>לא הוזן</strong>'}
      </div>
      <div class="cc-profile-item">
        <span>כשירות רופא</span>
        <strong>${escHtml(doctorLabel)}</strong>
      </div>
      <div class="cc-profile-item">
        <span>כשירות חובש</span>
        <strong>${escHtml(medicLabel)}</strong>
      </div>
      <div class="cc-profile-item">
        <span>מצב בגיבוש</span>
        <strong>${withdrawn ? 'נשר' : 'פעיל'}</strong>
      </div>
      <div class="cc-profile-item">
        <span>סיבה / המלצה</span>
        <strong>${escHtml(reasonText)}</strong>
      </div>
    </div>
  </section>`;
}

export function renderCommanderCandidateTabsShellHtml({
  performanceHtml,
  profileHtml,
  activeTab = 'performance'
}) {
  const isProfile = activeTab === 'profile';
  return `<div class="cc-card-root">
    <div class="cc-tabs" role="tablist" aria-label="תצוגות כרטיס מועמד">
      <button type="button" role="tab" class="cc-tab-btn ${!isProfile ? 'active' : ''}"
              aria-selected="${!isProfile}" data-cc-tab-btn="performance"
              onclick="switchCommanderCandidateTab(this, 'performance')">📊 תמונת מצב וביצועים</button>
      <button type="button" role="tab" class="cc-tab-btn ${isProfile ? 'active' : ''}"
              aria-selected="${isProfile}" data-cc-tab-btn="profile"
              onclick="switchCommanderCandidateTab(this, 'profile')">🪪 פרטים אישיים וקליטה</button>
    </div>
    <div class="cc-tab-panel" data-cc-tab-panel="performance" ${isProfile ? 'hidden' : ''}>
      ${performanceHtml}
    </div>
    <div class="cc-tab-panel" data-cc-tab-panel="profile" ${!isProfile ? 'hidden' : ''}>
      ${profileHtml}
    </div>
  </div>`;
}

export function renderCommanderCandidateCardHtml(card, { activeTab = 'performance', showProfileTab = true } = {}) {
  const statusBadge = card.withdrawn
    ? `<span class="cc-badge withdrawn">נשר${card.reasonLabel ? ' · ' + escHtml(card.reasonLabel) : ''}</span>`
    : `<span class="cc-badge active">פעיל בגיבוש</span>`;

  const staffSummaryParts = [];
  if (card.roster.operators.length) {
    staffSummaryParts.push(`מפק״צ: ${card.roster.operators.map(o => escHtml(o.name)).join(', ')}`);
  }
  if (card.roster.regularEvaluators.length) {
    staffSummaryParts.push(`מעריכים: ${card.roster.regularEvaluators.map(e => escHtml(e.name)).join(', ')}`);
  }
  if (card.roster.shadowingEvaluators.length) {
    staffSummaryParts.push(`חפיפה: ${card.roster.shadowingEvaluators.map(e => escHtml(e.name)).join(', ')}`);
  }

  const recommendationHtml = card.openRecommendation
    ? `<div class="cc-rec-alert">
         <strong>⚠️ המלצת מפק״צ ממתינה: ${escHtml(card.openRecommendation.reasonLabel)} (${escHtml(card.openRecommendation.recommendedByName)})</strong>
         ${card.openRecommendation.details ? `<span>${escHtml(card.openRecommendation.details)}</span>` : ''}
       </div>`
    : '';

  const rankDisplay = card.withdrawn
    ? 'נשר'
    : (card.teamRank != null ? `${card.teamRank} / ${card.totalActiveCount}` : '—');
  const rankSub = card.withdrawn
    ? (card.reasonLabel || 'מחוץ לדירוג הפעיל')
    : (card.teamRank != null ? `דירוג בצוות (${card.rankedActiveCount} דורגו)` : 'טרם דורג בצוות');

  const evaluatorPillsHtml = card.evaluatorOveralls.length
    ? `<div class="cc-eval-pills">${card.evaluatorOveralls.map(ev => `
        <div class="cc-eval-pill ${ev.shadowing ? 'is-shadow' : ''}">
          <span class="cc-badge ${roleBadgeClass('evaluator', ev.shadowing)}">${escHtml(ev.roleLabel)}</span>
          <strong>${escHtml(ev.name)}:</strong>
          <strong dir="ltr">${ev.overallScore != null ? escHtml(formatMetric(ev.overallScore)) : '—'}</strong>
          <span style="color:var(--text-muted)">(${ev.scoredStationCount} תחנות${ev.shadowing ? ' · ללא שקלול' : ''})</span>
        </div>`).join('')}</div>`
    : '<div class="cc-empty">טרם הוזנו הערכות מעריכים בצוות.</div>';

  const scoredTraits = card.traitAverages.filter(t => t.score != null);
  const traitsHtml = scoredTraits.length
    ? `<div class="cc-traits-grid">${card.traitAverages.map(trait => `
        <div class="cc-trait-box">
          <strong>${trait.score != null ? escHtml(formatMetric(trait.score)) : '—'}</strong>
          <span class="cc-trait-name">${escHtml(trait.name)}</span>
          <span class="cc-trait-sub">${trait.stationCount ? `${trait.stationCount} תחנות` : 'טרם הוערך'}</span>
        </div>`).join('')}</div>`
    : '<div class="cc-empty">טרם הוזנו ציוני מדדים מספריים בתחנות.</div>';

  const summaryAvgChips = card.summaryEvaluation.averages
    .filter(avg => avg.score != null)
    .map(avg => `<span class="cc-chip">${escHtml(avg.label)}: <strong>${escHtml(formatMetric(avg.score))}</strong> (${avg.authorCount})</span>`)
    .join('');

  const summaryRowsWithData = card.summaryEvaluation.rows.filter(r => r.hasData);
  const summarySectionHtml = `
    <section class="cc-section">
      <div class="cc-section-head">
        <h3>📋 הערכה מסכמת — מפקדים ומעריכים</h3>
        <small>מפק״צ ומעריכים קבועים משוקללים · חפיפה מוצגת בלבד</small>
      </div>
      ${summaryAvgChips ? `<div class="cc-chip-list">${summaryAvgChips}</div>` : ''}
      ${summaryRowsWithData.length ? `<div class="cc-rows">${summaryRowsWithData.map(row => {
        const scoreChips = card.summaryEvaluation.fields
          .filter(f => row.scores[f.key] != null)
          .map(f => `<span class="cc-chip">${escHtml(f.label)}: <strong>${escHtml(String(row.scores[f.key]))}</strong></span>`)
          .join('');
        return `<div class="cc-author-row ${row.shadowing ? 'is-shadow' : ''}">
          <div class="cc-author-top">
            <div>
              <strong>${escHtml(row.name)}</strong>
              <span class="cc-badge ${roleBadgeClass(row.role, row.shadowing)}" style="margin-inline-start:6px">${escHtml(row.roleLabel)}</span>
            </div>
            ${row.shadowing ? '<small style="color:var(--text-muted)">מוצג בלבד · לא בחישוב</small>' : ''}
          </div>
          ${scoreChips ? `<div class="cc-chip-list">${scoreChips}</div>` : ''}
          ${row.note ? `<div class="cc-note-text">${escHtml(row.note)}</div>` : ''}
        </div>`;
      }).join('')}</div>` : '<div class="cc-empty">טרם הוזנה הערכה מסכמת על־ידי מפק״צ או מעריכי הצוות.</div>'}
    </section>`;

  const generalNotesHtml = `
    <section class="cc-section">
      <div class="cc-section-head">
        <h3>🗒 הערות כלליות בגיבוש (${card.generalNotes.length})</h3>
        <small>מכל מפקדי ומעריכי הצוות</small>
      </div>
      ${card.generalNotes.length ? `<div class="cc-rows">${card.generalNotes.map(note => `
        <div class="cc-author-row ${note.shadowing ? 'is-shadow' : ''}">
          <div class="cc-author-top">
            <div>
              <strong>${escHtml(note.authorName)}</strong>
              <span class="cc-badge ${roleBadgeClass(note.roleLabel === 'מפק״צ' ? 'operator' : 'evaluator', note.shadowing)}" style="margin-inline-start:6px">${escHtml(note.roleLabel)}</span>
            </div>
            <small style="color:var(--text-muted)">${note.createdAt ? escHtml(new Date(note.createdAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })) : ''}</small>
          </div>
          <div class="cc-note-text" style="border-top:0; padding-top:0">${escHtml(note.text)}</div>
        </div>`).join('')}</div>` : '<div class="cc-empty">אין הערות כלליות רשומות למועמד זה.</div>'}
    </section>`;

  const stationsHtml = card.stations.length
    ? `<div class="cc-stations-list">${card.stations.map(st => {
        const roundTag = st.roundCount > 0 ? ` · ${st.roundCount} סבבים` : '';
        const evalRowsHtml = st.evaluatorRows.map(evRow => {
          const traitChips = evRow.paramScores
            .map(p => `<span class="cc-chip">${escHtml(p.name)}: <strong>${p.score != null ? escHtml(String(p.score)) : '—'}</strong></span>`)
            .join('');
          const measureChip = evRow.measureText
            ? `<span class="cc-chip measure">${escHtml(evRow.measureText)}</span>`
            : '';
          const commentsHtml = evRow.comments.length
            ? `<div class="cc-note-text">${evRow.comments.map(c => `• ${escHtml(c.text)}`).join('\n')}</div>`
            : '';
          return `<div class="cc-author-row ${evRow.shadowing ? 'is-shadow' : ''}">
            <div class="cc-author-top">
              <div>
                <strong>${escHtml(evRow.evaluatorName)}</strong>
                <span class="cc-badge ${roleBadgeClass('evaluator', evRow.shadowing)}" style="margin-inline-start:6px">${escHtml(evRow.roleLabel)}</span>
              </div>
              <span style="font-weight:800; font-size:12px">
                ${evRow.stationScore != null ? `ציון: ${escHtml(formatMetric(evRow.stationScore))}` : 'ללא ציון'}${evRow.shadowing ? ' · ללא שקלול' : ''}
              </span>
            </div>
            ${(traitChips || measureChip) ? `<div class="cc-chip-list">${traitChips}${measureChip}</div>` : ''}
            ${commentsHtml}
          </div>`;
        }).join('');

        return `<details class="cc-station-card" ${st.hasAnyCandidateData ? 'open' : ''}>
          <summary class="cc-station-summary">
            <div class="cc-station-title">
              <div><strong>${escHtml(st.name)}</strong> <small style="color:var(--text-muted)">(תחנה ${Number(st.stationId) || escHtml(st.stationId)}${escHtml(roundTag)})</small></div>
              ${st.combinedMeasureText ? `<div><span class="cc-chip measure">${escHtml(st.combinedMeasureText)}</span></div>` : ''}
            </div>
            <div class="cc-station-score">
              <strong>${st.combinedScore != null ? escHtml(formatMetric(st.combinedScore)) : '—'}</strong>
              <span style="color:var(--text-muted); font-size:12px">▾</span>
            </div>
          </summary>
          <div class="cc-station-body">
            ${evalRowsHtml || '<div class="cc-empty">אין נתוני מעריכים בתחנה זו.</div>'}
          </div>
        </details>`;
      }).join('')}</div>`
    : '<div class="cc-empty">הצוות טרם ביצע או העריך תחנות בגיבוש.</div>';

  const performanceHtml = `
    <div class="cc-status-bar">
      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap">
        ${statusBadge}
        <span style="font-size:12px; color:var(--text-muted)">צוות ${Number(card.team) || escHtml(card.team)}</span>
      </div>
      <div style="font-size:11.5px; color:var(--text-muted)">${staffSummaryParts.join(' · ')}</div>
    </div>

    ${recommendationHtml}

    <div class="cc-kpis">
      <div class="cc-kpi">
        <strong>${card.overallScore != null ? escHtml(formatMetric(card.overallScore)) : '—'}</strong>
        <span>ציון משולב בגיבוש (1–7)</span>
      </div>
      <div class="cc-kpi">
        <strong>${escHtml(rankDisplay)}</strong>
        <span>${escHtml(rankSub)}</span>
      </div>
      <div class="cc-kpi">
        <strong>${card.scoredStationCount} / ${card.visitedStationCount}</strong>
        <span>תחנות עם ציון מספרי</span>
      </div>
    </div>

    <section class="cc-section">
      <div class="cc-section-head">
        <h3>👥 השוואה רוחבית בין מעריכי הצוות</h3>
        <small>משקל שווה לכל תחנה שהוערכה</small>
      </div>
      ${evaluatorPillsHtml}
    </section>

    <section class="cc-section">
      <div class="cc-section-head">
        <h3>📊 מדדי הערכה בגיבוש עד כה</h3>
        <small>ממוצע משולב של המעריכים הקבועים</small>
      </div>
      ${traitsHtml}
    </section>

    ${summarySectionHtml}
    ${generalNotesHtml}

    <section class="cc-section">
      <div class="cc-section-head">
        <h3>🏁 פירוט מלא לפי תחנה (${card.stations.length})</h3>
        <small>ציונים, מדידות והערות של כלל מעריכי הצוות</small>
      </div>
      ${stationsHtml}
    </section>`;

  if (!showProfileTab) {
    return `<div class="cc-card-root">${performanceHtml}</div>`;
  }
  return renderCommanderCandidateTabsShellHtml({
    performanceHtml,
    profileHtml: renderCommanderCandidateProfilePanelHtml(card),
    activeTab
  });
}
