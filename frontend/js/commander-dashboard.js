import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-auth.js';
import {
  collection, doc, getDoc, onSnapshot, query, where
} from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js';
import { isSessionEffectivelyRunning, serverNowMs } from './session-policy.js';
import { measureClockOffset } from './clock-offset.js';
import { EVALUATION_SCHEMA_VERSION, isGeneralStationType } from './evaluation-model.js';
import {
  CANDIDATE_STATUSES, DROPOUT_REASONS, buildFormationDashboardSnapshot,
  clearanceStatusLabel, dropoutReasonLabel, searchFormationCandidates
} from './formation-operations-model.js';
import { buildFormationAlerts } from './formation-alerts-model.js';
import { createFormationOperationsRepository } from './formation-operations-repository.js';
import { ISSUE_REPORT_SCHEMA_VERSION } from './issue-report.js';
import { ROLES, canManageFormation, destinationForRole } from './roles.js';
import { stationOperationalStatusLabel } from './station-operational-status.js';
import './station-operational-dialog.js';
import { resolveActiveUserContext } from './active-user-context.js';
import { createForegroundGate, markLoad } from './load-priority.js';
import { openFirestore, signOutAndClearCache, getDocPatiently } from './firestore-cache.js';
import { startLoadWatchdog } from './load-watchdog.js';
import { mountMessageCenter } from './message-center.js';
import { activeEventIdFromPointer } from './messages-model.js';
import { createFormationCatalogRepository, browserCatalogDefaults } from './formation-catalog-repository.js';
import { initCollapsibleCards } from './collapsible-cards.js';
import { mountEventMapEditor } from './event-map.js';
import {
  createCommanderCandidateCardLoader, ensureCommanderCandidateCardStyles,
  renderCommanderCandidateCardHtml, renderCommanderCandidateProfilePanelHtml,
  renderCommanderCandidateTabsShellHtml
} from './commander-candidate-card.js';

initCollapsibleCards();
ensureCommanderCandidateCardStyles();

const firebaseApp = initializeApp(window.FIREBASE_CONFIG);
const auth = getAuth(firebaseApp);
const db = openFirestore(firebaseApp);

let currentUser = null;
let repository = null;
let eventId = '';
let eventData = null;
let teams = [];
let candidates = [];
let unassignedCount = 0;
let recommendations = [];
let races = [];
let publishedSchedule = null;
let issueReports = [];
let eventSubscriptions = [];
let activeEventSubscription = null;
let catalogRepository = null;
let stationCatalogEventId = '';
let eventSnapshotGeneration = 0;
let stationOrder = [];
let refreshTimer = null;
let pendingStatusTarget = null;
let pendingIdentityTarget = null;
let expandedTeam = '';
let openCandidateDetailsTarget = null;
let candidateDetailsRequestToken = 0;
let latestDashboardSnapshot = null;
let mapEditor = null;
let effectiveRaceSignature = '';
let stationTypes = {};
let candidateSearchQuery = '';
// הודעות פנימיות הן עבודת רקע: מתחילות אחרי שהדשבורד הוצג (או שנחסם).
const foreground = createForegroundGate();
// דשבורד שנתקע על "טוען" (מטמון מקומי שלא עונה) נטען שוב ישירות מהשרת
const loadWatchdog = startLoadWatchdog();
let messageCenter = null;

const text = (id, value) => {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
};
const escapeHtml = value => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const candidateCardLoader = createCommanderCandidateCardLoader({
  db,
  getEventId: () => eventId,
  getFormationTypeId: () => eventData?.formationTypeId || '',
  getStationTypes: () => stationTypes,
  getStationOrder: () => stationOrder,
  getScheduleRows: () => publishedSchedule?.rows || [],
  getTeamStationMap: team => teams.find(item => String(item.teamNumber || item.id).padStart(2, '0') === team)?.stationMap || {},
  getTeamParticipants: team => teams.find(item => String(item.teamNumber || item.id).padStart(2, '0') === team)?.participantIds || [],
  getTeamCandidates: team => candidates.filter(item => String(item.team || '').padStart(2, '0') === team),
  getTeamRaces: team => races.filter(item => String(item.team || '').padStart(2, '0') === team)
});

function clearEventSubscriptions() {
  eventSnapshotGeneration += 1;
  stationCatalogEventId = '';
  eventSubscriptions.forEach(unsubscribe => unsubscribe());
  eventSubscriptions = [];
  eventId = '';
  eventData = null;
  teams = [];
  candidates = [];
  unassignedCount = 0;
  recommendations = [];
  races = [];
  publishedSchedule = null;
  issueReports = [];
  candidateCardLoader.invalidate();
}

function showBlocking(message) {
  loadWatchdog.done();
  foreground.release();
  const block = document.getElementById('blocking-message');
  block.textContent = message;
  block.hidden = false;
  document.getElementById('dashboard-content').hidden = true;
}

function subscribeToActiveEvent() {
  activeEventSubscription?.();
  activeEventSubscription = onSnapshot(doc(db, 'settings', 'activeEvent'), snapshot => {
    const pointer = snapshot.exists() ? snapshot.data() : null;
    const nextEventId = activeEventIdFromPointer(pointer);
    messageCenter?.setEventId(nextEventId);
    if (!nextEventId) {
      clearEventSubscriptions();
      text('event-name', 'דשבורד גיבוש');
      text('event-status', 'אין אירוע פעיל');
      showBlocking('מנהל המערכת צריך ליצור אירוע פעיל לפני שימוש בדשבורד.');
      return;
    }
    if (nextEventId !== eventId) attachEvent(nextEventId);
  }, error => showBlocking('לא ניתן לקרוא את האירוע הפעיל: ' + error.message));
}

function attachEvent(nextEventId) {
  clearEventSubscriptions();
  stationCatalogEventId = '';
  stationTypes = {};
  stationOrder = [];
  eventId = nextEventId;
  // המפה כבדה (עד ~700KB) — נטענת אחרי שהדשבורד הוצג
  foreground.background(() => mapEditor?.refresh());
  const fail = label => error => showBlocking(`טעינת ${label} נכשלה: ${error.message}`);
  let legacySubscriptionStarted = false;
  eventSubscriptions.push(onSnapshot(doc(db, 'events', eventId), async snapshot => {
    if (snapshot.id !== eventId) return;
    const generation = ++eventSnapshotGeneration;
    if (!snapshot.exists() || snapshot.data().status !== 'active') {
      eventData = null;
      stationCatalogEventId = '';
      showBlocking('האירוע אינו פעיל עוד.');
      return;
    }
    eventData = { id: snapshot.id, ...snapshot.data() };
    try {
      const catalog = await catalogRepository.loadEvent(eventData);
      if (snapshot.id !== eventId || generation !== eventSnapshotGeneration) return;
      stationTypes = catalog.types;
      stationOrder = catalog.order;
      stationCatalogEventId = eventId;
      if (!eventData.formationTypeId && !legacySubscriptionStarted) {
        legacySubscriptionStarted = true;
        eventSubscriptions.push(catalogRepository.subscribeLegacy(next => {
          if (nextEventId !== eventId) return;
          stationTypes = next.types;
          stationOrder = next.order;
          renderDashboard();
        }, error => { if (nextEventId === eventId) fail('הגדרות התחנות')(error); }));
      }
    } catch (error) {
      if (snapshot.id === eventId && generation === eventSnapshotGeneration) {
        stationCatalogEventId = '';
        showBlocking('טעינת הגדרות התחנות נכשלה: ' + error.message);
      }
      return;
    }
    markLoad('event loaded');
    renderDashboard();
    loadWatchdog.done();
    foreground.release();
  }, fail('האירוע')));
  eventSubscriptions.push(onSnapshot(collection(db, 'events', eventId, 'teams'), snapshot => {
    // צוות שהוסר מהאירוע מסומן active:false ואינו מוצג (גם לא המועמדים שלו)
    teams = snapshot.docs.filter(item => item.data().active !== false)
      .map(item => ({ id: item.id, ...item.data() }));
    renderDashboard();
  }, fail('הצוותים')));
  eventSubscriptions.push(onSnapshot(collection(db, 'events', eventId, 'candidates'), snapshot => {
    candidates = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
    renderDashboard();
  }, fail('המועמדים')));
  // מועמדים כלליים מהקליטה (שלישות) — רק מניין, לתזכורת שיש מי שעוד לא שובץ
  eventSubscriptions.push(onSnapshot(collection(db, 'events', eventId, 'unassignedCandidates'), snapshot => {
    unassignedCount = snapshot.size;
    renderDashboard();
  }, () => {
    unassignedCount = 0;
    renderDashboard();
  }));
  eventSubscriptions.push(onSnapshot(collection(db, 'events', eventId, 'dropoutRecommendations'), snapshot => {
    recommendations = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
    renderDashboard();
  }, fail('ההמלצות')));
  eventSubscriptions.push(onSnapshot(query(collection(db, 'races'),
    where('eventId', '==', eventId),
    where('evaluationSchemaVersion', '==', EVALUATION_SCHEMA_VERSION)), snapshot => {
    races = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
    markLoad(`races loaded (${races.length})`);
    renderDashboard();
  }, fail('מצב התחנות')));
  eventSubscriptions.push(onSnapshot(doc(db, 'events', eventId, 'schedule', 'master'), snapshot => {
    publishedSchedule = snapshot.exists() ? { id:snapshot.id, ...snapshot.data() } : null;
    renderDashboard();
  }, () => {
    publishedSchedule = null;
    renderDashboard();
  }));
  // ראיונות: רק כמה הזין כל מעריך (מסמכי הספירה, בלי תוכן). ברקע, אחרי הדשבורד.
  foreground.background(() => {
    const subscribedFor = nextEventId;
    if (eventId !== subscribedFor) return;
    eventSubscriptions.push(onSnapshot(collection(db, 'events', subscribedFor, 'interviewCounts'), snapshot => {
      renderInterviewCounts(snapshot.docs.map(item => ({
        name: String(item.data().interviewerName || item.id), count: (item.data().participantIds || []).length
      })));
    }, () => renderInterviewCounts(null)));
  });
  eventSubscriptions.push(onSnapshot(query(collection(db, 'issue_reports'),
    where('eventId', '==', eventId),
    where('schemaVersion', '==', ISSUE_REPORT_SCHEMA_VERSION)), snapshot => {
    issueReports = snapshot.docs.map(item => ({ id:item.id, ...item.data() }));
    renderDashboard();
  }, () => {
    issueReports = [];
    renderDashboard();
  }));
}

function renderInterviewCounts(rows) {
  const box = document.getElementById('interview-counts');
  if (!box) return;
  if (rows === null) { box.textContent = 'לא ניתן לטעון את ספירת הראיונות.'; return; }
  const list = rows.filter(row => row.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'he'));
  if (!list.length) { box.textContent = 'עוד לא הוזנו ראיונות.'; return; }
  const total = list.reduce((sum, row) => sum + row.count, 0);
  box.replaceChildren(...list.map(row => {
    const line = document.createElement('div');
    line.className = 'reason-bar';
    line.style.cssText = 'display:flex; justify-content:space-between; gap:8px; padding:4px 0';
    const name = document.createElement('span'); name.textContent = row.name;
    const count = document.createElement('strong'); count.textContent = String(row.count);
    line.append(name, count);
    return line;
  }), Object.assign(document.createElement('div'), {
    textContent: `סה״כ ${total} ראיונות`, style: 'margin-top:6px; color:var(--text-muted); font-size:12px'
  }));
}

function stationTypeOf(teamRow) {
  const typeId = teamRow.stationMap?.[teamRow.station] || stationOrder[Number(teamRow.station) - 1];
  return stationTypes[typeId] || null;
}

function stationName(teamRow) {
  if (!teamRow.station) return '—';
  return stationTypeOf(teamRow)?.name || `תחנה ${Number(teamRow.station)}`;
}

// בשורת הצוות מופיע גם מספר התחנה: מספר הסבב נספר בתוך התחנה ומתחיל שוב מ-1.
function stationLabelHtml(teamRow) {
  const name = stationTypeOf(teamRow)?.name;
  return name
    ? `${escapeHtml(name)}<span class="station-no">תחנה ${Number(teamRow.station)}</span>`
    : escapeHtml(stationName(teamRow));
}

// צוות שעבר תחנה מסומן "תחנה חדשה" לכמה דקות, כדי שהמעבר מסבב 4 לסבב 1 יהיה ברור.
const STATION_NEW_MS = 3 * 60 * 1000;
const teamStations = new Map();
function stationChangedRecently(teamRow, nowMs = serverNowMs()) {
  const seen = teamStations.get(teamRow.team);
  if (!seen || seen.station !== teamRow.station) {
    teamStations.set(teamRow.team, { station: teamRow.station, changedAt: seen?.station ? nowMs : 0 });
  }
  return nowMs - teamStations.get(teamRow.team).changedAt < STATION_NEW_MS;
}

// תחנה בלי סבבים ("כללית" או ספירה עם rounds: false) — "טרם התחילה" היה מטעה
function teamStatusLabel(teamRow) {
  const st = teamRow.station ? stationTypeOf(teamRow) : null;
  if (st && isGeneralStationType(st) && teamRow.raceStatus === 'not_started') {
    return st.measure === 'reps' ? 'ספירה · בלי סבבים' : 'כללית · בלי סבבים';
  }
  return stationOperationalStatusLabel(teamRow.raceStatus);
}

function renderTeams(snapshot) {
  const body = document.getElementById('teams-table');
  if (!snapshot.teams.length) {
    body.innerHTML = '<tr><td colspan="6" class="empty-panel">אין צוותים באירוע.</td></tr>';
    return;
  }
  if (expandedTeam && !snapshot.teams.some(team => team.team === expandedTeam)) expandedTeam = '';
  body.innerHTML = snapshot.teams.map(team => {
    const expanded = team.team === expandedTeam;
    const candidateRows = team.candidates.slice().sort((a, b) =>
      a.participantId.localeCompare(b.participantId, 'he', { numeric: true })).map(candidate => {
      const withdrawn = candidate.status === CANDIDATE_STATUSES.WITHDRAWN;
      return `<div class="team-candidate-row">
        <button type="button" class="team-candidate-primary team-candidate-open"
                onclick="openCandidateDetails('${escapeHtml(candidate.team)}','${escapeHtml(candidate.participantId)}')">
          <strong>מועמד ${escapeHtml(candidate.participantId)}</strong>
          <span>${escapeHtml(candidate.fullName || 'שם לא הוזן')}</span>
          <small>פתח תמונת מצב מועמד</small>
        </button>
        <div><span class="formation-status ${withdrawn ? 'withdrawn' : 'active'}">${withdrawn ? 'נשר' : 'פעיל'}</span></div>
        <div>${withdrawn ? escapeHtml(candidate.reasonLabel) : candidate.hasOpenRecommendation
          ? '<span class="updated-at">המלצה ממתינה</span>' : '—'}</div>
        <div class="candidate-action">${withdrawn
          ? `<button class="btn btn-ghost" onclick="reactivateCandidate('${escapeHtml(candidate.team)}','${escapeHtml(candidate.participantId)}')">החזר לפעילות</button>`
          : candidate.hasOpenRecommendation
            ? '<span class="updated-at">טיפול באזור ההמלצות</span>'
            : `<button class="btn btn-danger" onclick="openWithdrawModal('${escapeHtml(candidate.team)}','${escapeHtml(candidate.participantId)}')">סמן נשירה</button>`}</div>
      </div>`;
    }).join('');
    return `
    <tr class="team-summary-row">
      <td data-label="צוות"><button class="team-toggle" type="button" aria-expanded="${expanded}"
          onclick="toggleTeam('${escapeHtml(team.team)}')"><span aria-hidden="true">${expanded ? '▾' : '◂'}</span> צוות ${Number(team.team)}</button></td>
      <td data-label="פעילים">${team.active} מתוך ${team.total}</td>
      <td data-label="נשרו">${team.withdrawn}</td>
      <td data-label="תחנה">${team.station
        ? `<button type="button" class="team-station-open" onclick="openTeamStationDetails('${escapeHtml(team.team)}')">${stationLabelHtml(team)}${stationChangedRecently(team) ? '<span class="station-new">תחנה חדשה</span>' : ''}<small>פרטי תחנה</small></button>`
        : '—'}</td>
      <td data-label="סבב בתחנה">${team.round || '—'}</td>
      <td data-label="מצב"><span class="formation-status ${escapeHtml(team.raceStatus)}">${escapeHtml(teamStatusLabel(team))}</span></td>
    </tr>
    ${expanded ? `<tr class="team-details-row"><td colspan="6" class="team-details-cell">
      <div class="team-candidate-heading"><strong>מועמדי צוות ${Number(team.team)}</strong><span>${team.total} מועמדים</span></div>
      <div class="team-candidate-list">${candidateRows || '<div class="empty-panel">אין מועמדים בצוות.</div>'}</div>
    </td></tr>` : ''}`;
  }).join('');
}

window.toggleTeam = team => {
  expandedTeam = expandedTeam === String(team) ? '' : String(team);
  if (latestDashboardSnapshot) renderTeams(latestDashboardSnapshot);
};

window.openTeamStationDetails = teamValue => {
  const team = latestDashboardSnapshot?.teams.find(item => item.team === String(teamValue));
  if (!team?.station) return;
  document.getElementById('station-operational-dialog')?.show({
    team: team.team, stationId: team.station, stationName: stationName(team),
    races, nowMs: serverNowMs()
  });
};

function findDashboardCandidate(team, participantId) {
  const normalizedTeam = String(team);
  const normalizedParticipant = String(participantId);
  const teamCandidate = latestDashboardSnapshot?.teams
    .find(item => item.team === normalizedTeam)?.candidates
    .find(item => item.participantId === normalizedParticipant);
  return teamCandidate || latestDashboardSnapshot?.candidates.find(item =>
    item.team === normalizedTeam && item.participantId === normalizedParticipant);
}

let candidateDetailsActiveTab = 'performance';
window.onCommanderCandidateTabChange = tab => {
  candidateDetailsActiveTab = tab === 'profile' ? 'profile' : 'performance';
};

function renderCandidateDetails() {
  if (!openCandidateDetailsTarget) return;
  const candidate = findDashboardCandidate(
    openCandidateDetailsTarget.team, openCandidateDetailsTarget.participantId
  );
  if (!candidate) { closeCandidateDetails(); return; }
  const withdrawn = candidate.status === CANDIDATE_STATUSES.WITHDRAWN;
  const displayName = candidate.fullName && candidate.fullName !== '0' ? candidate.fullName : 'שם לא הוזן';
  text('candidate-details-title', `מועמד #${candidate.participantId} · ${displayName}`);
  text('candidate-details-subtitle', `צוות ${Number(candidate.team)} · תמונת מצב משולבת מכלל מפקדי ומעריכי הצוות`);
  const actions = [];
  if (withdrawn) {
    actions.push(`<button class="btn btn-ghost" type="button" onclick="reactivateCandidate('${escapeHtml(candidate.team)}','${escapeHtml(candidate.participantId)}')">החזר לפעילות</button>`);
  } else if (!candidate.hasOpenRecommendation) {
    actions.push(`<button class="btn btn-danger" type="button" onclick="openWithdrawModal('${escapeHtml(candidate.team)}','${escapeHtml(candidate.participantId)}')">סמן נשירה</button>`);
  }
  if (currentUser?.role === ROLES.ADMIN) {
    actions.push(`<button class="btn btn-ghost" type="button" onclick="openIdentityModal('${escapeHtml(candidate.team)}','${escapeHtml(candidate.participantId)}')">ערוך פרטי קליטה</button>`);
  }
  document.getElementById('candidate-details-actions').innerHTML = actions.join('');
}

async function loadCandidateEvaluationDetails({ forceRefresh = false } = {}) {
  if (!openCandidateDetailsTarget) return;
  const { team, participantId } = openCandidateDetailsTarget;
  const candidate = findDashboardCandidate(team, participantId);
  if (!candidate) return;
  const openRec = latestDashboardSnapshot?.openRecommendations?.find(item =>
    String(item.team) === String(team) && String(item.participantId) === String(participantId)
  ) || null;
  const instantProfileHtml = renderCommanderCandidateProfilePanelHtml({
    ...candidate,
    profile: {
      fullName: candidate.fullName,
      nationalId: candidate.nationalId,
      emergencyContactPhone: candidate.emergencyContactPhone,
      doctorClearanceLabel: clearanceStatusLabel(candidate.doctorClearance),
      medicClearanceLabel: clearanceStatusLabel(candidate.medicClearance)
    },
    openRecommendation: openRec ? { reasonLabel: dropoutReasonLabel(openRec.reasonCode) } : null
  });
  const content = document.getElementById('candidate-details-content');
  const token = ++candidateDetailsRequestToken;
  content.innerHTML = renderCommanderCandidateTabsShellHtml({
    performanceHtml: '<div class="empty-panel">⏳ טוען הערכות מכל מפקדי ומעריכי הצוות…</div>',
    profileHtml: instantProfileHtml,
    activeTab: candidateDetailsActiveTab
  });

  try {
    const card = await candidateCardLoader.loadCard({
      team,
      participantId,
      candidate,
      recommendation: openRec ? { ...openRec, status: 'open' } : null,
      forceRefresh
    });
    if (token !== candidateDetailsRequestToken || !openCandidateDetailsTarget) return;
    content.innerHTML = renderCommanderCandidateCardHtml(card, { activeTab: candidateDetailsActiveTab });
  } catch (error) {
    if (token !== candidateDetailsRequestToken) return;
    content.innerHTML = renderCommanderCandidateTabsShellHtml({
      performanceHtml: `<div class="formation-alert" data-severity="critical">
        <strong>לא ניתן לטעון את תמונת המצב של המועמד כרגע</strong>
        <span>${escapeHtml(error?.message || error)}</span>
      </div>`,
      profileHtml: instantProfileHtml,
      activeTab: candidateDetailsActiveTab
    });
  }
}

window.openCandidateDetails = (team, participantId) => {
  candidateDetailsActiveTab = 'performance';
  openCandidateDetailsTarget = { team:String(team), participantId:String(participantId) };
  renderCandidateDetails();
  document.getElementById('candidate-details-modal').hidden = false;
  loadCandidateEvaluationDetails({ forceRefresh: false });
};

window.refreshCandidateDetails = () => {
  if (!openCandidateDetailsTarget) return;
  renderCandidateDetails();
  loadCandidateEvaluationDetails({ forceRefresh: true });
};

function closeCandidateDetails() {
  candidateDetailsRequestToken += 1;
  openCandidateDetailsTarget = null;
  document.getElementById('candidate-details-modal').hidden = true;
}
window.closeCandidateDetails = closeCandidateDetails;

function renderCandidateSearch(snapshot) {
  const container = document.getElementById('candidate-search-results');
  const results = searchFormationCandidates(snapshot, candidateSearchQuery, 20);
  if (!candidateSearchQuery) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  container.hidden = false;
  if (!results.length) {
    container.innerHTML = '<div class="empty-panel">לא נמצא מועמד מתאים.</div>';
    return;
  }
  container.innerHTML = results.map(candidate => `<button type="button" class="candidate-search-result"
    onclick="openCandidateDetails('${escapeHtml(candidate.team)}','${escapeHtml(candidate.participantId)}')">
    <strong>מועמד ${escapeHtml(candidate.participantId)}</strong>
    <span>${escapeHtml(candidate.fullName || 'שם לא הוזן')} · צוות ${Number(candidate.team)}</span>
  </button>`).join('');
}

window.updateCandidateSearch = value => {
  candidateSearchQuery = String(value || '').trim();
  if (latestDashboardSnapshot) renderCandidateSearch(latestDashboardSnapshot);
};

function renderOperationalAlerts(snapshot) {
  const alerts = buildFormationAlerts({
    dashboard:snapshot, races, publishedSchedule, issueReports, now:new Date()
  });
  const container = document.getElementById('anomalies');
  document.getElementById('alert-count').textContent = String(alerts.length);
  container.innerHTML = alerts.length ? alerts.map(alert => `
    <article class="formation-alert" data-severity="${escapeHtml(alert.severity)}">
      <strong>${escapeHtml(alert.title)}</strong><span>${escapeHtml(alert.detail)}</span>
    </article>`).join('') : '<div class="formation-alert-empty">אין חריגות פעילות.</div>';
}

function renderRecommendations(snapshot) {
  const container = document.getElementById('recommendations');
  if (!snapshot.openRecommendations.length) {
    container.innerHTML = '<div class="empty-panel">אין המלצות שממתינות להחלטה.</div>';
    return;
  }
  container.innerHTML = snapshot.openRecommendations.map(item => `
    <article class="recommendation-item">
      <div class="recommendation-title">
        <button type="button" class="team-candidate-open" style="padding:2px 6px; margin:-2px -6px; font-weight:800"
                onclick="openCandidateDetails('${escapeHtml(item.team)}','${escapeHtml(item.participantId)}')">
          מועמד ${escapeHtml(item.participantId)} · ${escapeHtml(item.candidate.fullName || 'שם לא הוזן')} <small>(כרטיס מועמד)</small>
        </button>
        <span>צוות ${Number(item.team)}</span>
      </div>
      <div class="recommendation-details"><strong>${escapeHtml(dropoutReasonLabel(item.reasonCode))}</strong> · ${escapeHtml(item.recommendedByName || 'מפק״צ')}${item.details ? `\n${escapeHtml(item.details)}` : ''}</div>
      <div class="recommendation-actions">
        <button class="btn btn-danger" onclick="resolveRecommendation('${escapeHtml(item.team)}','${escapeHtml(item.participantId)}','accept')">אשר נשירה</button>
        <button class="btn btn-ghost" onclick="resolveRecommendation('${escapeHtml(item.team)}','${escapeHtml(item.participantId)}','reject')">דחה</button>
      </div>
    </article>`).join('');
}

function renderReasonBars(snapshot) {
  const maximum = Math.max(1, ...Object.values(snapshot.reasonCounts));
  document.getElementById('reason-bars').innerHTML = Object.entries(DROPOUT_REASONS).map(([code, label]) => {
    const count = snapshot.reasonCounts[code] || 0;
    return `<div class="reason-row"><span>${escapeHtml(label)}</span><div class="reason-track"><div class="reason-fill" style="width:${Math.round(count / maximum * 100)}%"></div></div><strong>${count}</strong></div>`;
  }).join('');
}

window.renderDashboard = () => {
  if (eventData?.status !== 'active' || stationCatalogEventId !== eventId) return;
  const snapshot = buildFormationDashboardSnapshot({
    event: eventData, teams, candidates, recommendations, races,
    nowMs: serverNowMs(), isRaceRunning: isSessionEffectivelyRunning
  });
  latestDashboardSnapshot = snapshot;
  document.getElementById('blocking-message').hidden = true;
  document.getElementById('dashboard-content').hidden = false;
  text('event-name', eventData.name || 'אירוע גיבוש');
  text('event-status', `אירוע פעיל · ${snapshot.teams.length} צוותים`);
  text('last-updated', `עודכן ${new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`);
  text('kpi-candidates', snapshot.totals.candidates);
  text('kpi-active', snapshot.totals.active);
  text('kpi-withdrawn', snapshot.totals.withdrawn);
  text('kpi-teams', snapshot.teams.length);
  text('kpi-running', snapshot.totals.teamsRunning);
  text('kpi-unassigned', unassignedCount);
  renderOperationalAlerts(snapshot);
  renderTeams(snapshot);
  renderCandidateSearch(snapshot);
  renderRecommendations(snapshot);
  renderReasonBars(snapshot);
  renderCandidateDetails();
  document.getElementById('station-operational-dialog')?.refresh({ races, nowMs: serverNowMs() });
  effectiveRaceSignature = snapshot.teams.map(team => `${team.team}:${team.raceStatus}:${team.currentRace?.id || ''}`).join('|');
};

window.resolveRecommendation = async (team, participantId, decision) => {
  const verb = decision === 'accept' ? 'לאשר את הנשירה' : 'לדחות את ההמלצה';
  if (!confirm(`${verb} של מועמד ${participantId} מצוות ${Number(team)}?`)) return;
  try {
    await repository.resolveRecommendation(eventId, team, participantId, decision);
  } catch (error) {
    alert('הפעולה נכשלה: ' + error.message);
  }
};

window.openWithdrawModal = (team, participantId) => {
  closeCandidateDetails();
  pendingStatusTarget = { team, participantId };
  const candidate = findDashboardCandidate(team, participantId);
  const identity = candidate?.fullName ? ` · ${candidate.fullName}` : '';
  text('status-modal-summary', `מועמד ${participantId}${identity} · צוות ${Number(team)}`);
  document.getElementById('status-reason').value = '';
  document.getElementById('status-details').value = '';
  document.getElementById('status-modal').hidden = false;
  document.getElementById('status-reason').focus();
};

window.closeStatusModal = () => {
  pendingStatusTarget = null;
  document.getElementById('status-modal').hidden = true;
};

window.openIdentityModal = (team, participantId) => {
  if (currentUser?.role !== ROLES.ADMIN) return;
  closeCandidateDetails();
  const candidate = findDashboardCandidate(team, participantId);
  if (!candidate) return;
  pendingIdentityTarget = { team, participantId };
  text('identity-modal-summary', `מועמד ${participantId} · צוות ${Number(team)}`);
  document.getElementById('identity-first-name').value = candidate.fullName || '';
  document.getElementById('identity-national-id').value = candidate.nationalId || '';
  document.getElementById('identity-emergency-phone').value = candidate.emergencyContactPhone || '';
  document.getElementById('identity-doctor-clearance').value = candidate.doctorClearance;
  document.getElementById('identity-medic-clearance').value = candidate.medicClearance;
  document.getElementById('identity-modal').hidden = false;
  document.getElementById('identity-first-name').focus();
};

window.closeIdentityModal = () => {
  pendingIdentityTarget = null;
  document.getElementById('identity-modal').hidden = true;
};

window.confirmCandidateIdentity = async event => {
  event.preventDefault();
  if (!pendingIdentityTarget || currentUser?.role !== ROLES.ADMIN) return;
  const button = document.getElementById('identity-submit');
  button.disabled = true;
  try {
    await repository.updateCandidateProfile(
      eventId, pendingIdentityTarget.team, pendingIdentityTarget.participantId,
      {
        fullName: document.getElementById('identity-first-name').value,
        nationalId: document.getElementById('identity-national-id').value,
        emergencyContactPhone: document.getElementById('identity-emergency-phone').value,
        doctorClearance: Number(document.getElementById('identity-doctor-clearance').value),
        medicClearance: Number(document.getElementById('identity-medic-clearance').value)
      }
    );
    closeIdentityModal();
  } catch (error) {
    alert('עדכון פרטי המועמד נכשל: ' + error.message);
  } finally {
    button.disabled = false;
  }
};

window.confirmCandidateStatus = async event => {
  event.preventDefault();
  if (!pendingStatusTarget) return;
  const reason = document.getElementById('status-reason').value;
  const details = document.getElementById('status-details').value;
  if (!DROPOUT_REASONS[reason]) return;
  const button = document.getElementById('status-submit');
  button.disabled = true;
  try {
    await repository.setCandidateStatus(eventId, pendingStatusTarget.team, pendingStatusTarget.participantId,
      CANDIDATE_STATUSES.WITHDRAWN, reason, details);
    closeStatusModal();
  } catch (error) {
    alert('עדכון המועמד נכשל: ' + error.message);
  } finally {
    button.disabled = false;
  }
};

window.reactivateCandidate = async (team, participantId) => {
  const candidate = findDashboardCandidate(team, participantId);
  const identity = candidate?.fullName ? ` (${candidate.fullName})` : '';
  if (!confirm(`להחזיר את מועמד ${participantId}${identity} מצוות ${Number(team)} לפעילות?`)) return;
  try {
    await repository.setCandidateStatus(eventId, team, participantId, CANDIDATE_STATUSES.ACTIVE);
  } catch (error) {
    alert('עדכון המועמד נכשל: ' + error.message);
  }
};

window.logout = async () => {
  await signOutAndClearCache(auth, db);
  location.href = 'index.html';
};

document.getElementById('status-modal').addEventListener('click', event => {
  if (event.target.id === 'status-modal') closeStatusModal();
});
document.getElementById('identity-modal').addEventListener('click', event => {
  if (event.target.id === 'identity-modal') closeIdentityModal();
});
document.getElementById('candidate-details-modal').addEventListener('click', event => {
  if (event.target.id === 'candidate-details-modal') closeCandidateDetails();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !document.getElementById('status-modal').hidden) closeStatusModal();
  if (event.key === 'Escape' && !document.getElementById('identity-modal').hidden) closeIdentityModal();
  if (event.key === 'Escape' && !document.getElementById('candidate-details-modal').hidden) closeCandidateDetails();
});

onAuthStateChanged(auth, async user => {
  if (!user) {
    messageCenter?.dispose();
    messageCenter = null;
    location.href = 'index.html';
    return;
  }
  markLoad('auth ready');
  // שעון הטלפון מול השרת — "סבב רץ / הסתיים" בדשבורד לפי הזמן המתוקן (ברקע, לא מעכב טעינה)
  measureClockOffset().then(() => renderDashboard?.());
  try {
    // מצביע האירוע נקרא במקביל לפרופיל; ה-catch רק מסמן את ההבטחה כמטופלת
    const pointerRead = getDocPatiently(doc(db, 'settings', 'activeEvent'));
    pointerRead.catch(() => {});
    const snapshot = await getDocPatiently(doc(db, 'users', user.uid));
    const rawProfile = snapshot.exists() ? snapshot.data() : null;
    const profile = rawProfile ? await resolveActiveUserContext(db, user.uid, rawProfile, { pointerRead }) : null;
    markLoad('profile resolved');
    // מאושר בלי גישה לדשבורד (שלישות, מפק״צ, מעריך) — לדף שלו, בלי לנתק אותו
    if (profile?.approved && profile.eventAccess !== false && !canManageFormation(profile.role) &&
        destinationForRole(profile.role) !== 'index.html') {
      location.replace(destinationForRole(profile.role));
      return;
    }
    if (!profile || (!profile.approved && profile.role !== ROLES.ADMIN) || !canManageFormation(profile.role)) {
      await signOut(auth);
      location.href = 'index.html';
      return;
    }
    if (profile.eventAccess === false) {
      showBlocking('המשתמש אינו משובץ בסגל האירוע הפעיל. פנה למנהל.');
      return;
    }
    currentUser = { ...profile, uid: user.uid };
    repository = createFormationOperationsRepository(db, currentUser);
    text('commander-user', currentUser.name || '');
    document.getElementById('admin-link').style.display = currentUser.role === ROLES.ADMIN ? '' : 'none';
    catalogRepository = createFormationCatalogRepository(db, browserCatalogDefaults());
    // המצביע כבר נקרא: מחברים את מנויי האירוע מיד, בלי לחכות לתשובה הראשונה
    // של מנוי המצביע. אותו מזהה אירוע לא יחובר פעמיים (attachEvent נבדק מולו).
    const pointer = await pointerRead.then(item => (item.exists() ? item.data() : null), () => null);
    if (pointer?.status === 'active' && pointer.eventId) attachEvent(String(pointer.eventId));
    messageCenter?.dispose();
    messageCenter = mountMessageCenter({
      db, user: { uid: user.uid, name: currentUser.name }, role: currentUser.role,
      anchor: document.querySelector('.navbar-actions'), gate: foreground,
      eventId: activeEventIdFromPointer(pointer)
    });
    setTimeout(() => foreground.release(), 5000);
    foreground.background(() => {
      mapEditor = mountEventMapEditor({
        db, user: { uid: user.uid, name: currentUser.name }, container: document.getElementById('event-map-editor'),
        getEventId: () => eventId
      });
    });
    subscribeToActiveEvent();
    clearInterval(refreshTimer);
    refreshTimer = setInterval(() => {
      if (!eventData) return;
      const snapshot = buildFormationDashboardSnapshot({
        event: eventData, teams, candidates, recommendations, races,
        nowMs: serverNowMs(), isRaceRunning: isSessionEffectivelyRunning
      });
      const signature = snapshot.teams
        .map(team => `${team.team}:${team.raceStatus}:${team.currentRace?.id || ''}`).join('|');
      if (signature !== effectiveRaceSignature) renderDashboard();
      document.getElementById('station-operational-dialog')?.refresh({ races, nowMs: serverNowMs() });
    }, 1000);
  } catch (error) {
    showBlocking('הכניסה לדשבורד נכשלה: ' + error.message);
  }
});
