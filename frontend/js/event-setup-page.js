import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-auth.js';
import {
  collection, doc, getDoc, getDocs
} from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js';
import {
  buildCandidateRosterImport, candidateRowsFromMatrix, IMPORT_FIELD_LABELS
} from './candidate-roster-import.js';
import { createEventSetupRepository } from './event-setup-repository.js';
import { IntakeMoveBlockedError, createIntakeRepository } from './intake-repository.js';
import { intakeErrorMessage, moveBlockedMessage, normalizeNewParticipantNumber, renumberProblem } from './intake-model.js';
import {
  ARTIFACT_STATUSES, EVENT_STATUSES, eventSetupReadiness, normalizeEventTeamId, eventTeamIds
} from './event-setup-model.js';
import { CLEARANCE_LABELS, padTeam, normalizeCandidateProfile } from './formation-operations-model.js';
import { EVENT_STAFF_ROLES, ROLES, roleLabel, roleNeedsTeam } from './roles.js';
import { buildScheduleImport, scheduleImportTemplateCsv } from './schedule-excel-adapter.js';
import { scheduleIssues, SCHEDULE_MAX_TEAMS } from './schedule-model.js';
import { createScheduleRepository } from './schedule-repository.js';
import { openFirestore, signOutAndClearCache, getDocPatiently } from './firestore-cache.js';
import { createForegroundGate } from './load-priority.js';
import { mountMessageCenter } from './message-center.js';
import { mountEventMapEditor } from './event-map.js';
import { showToast } from './toast.js';
import { createFormationCatalogRepository, browserCatalogDefaults } from './formation-catalog-repository.js';
import { FORMATION_TYPES } from './formation-catalog.js';

const firebaseApp = initializeApp(window.FIREBASE_CONFIG);
const auth = getAuth(firebaseApp);
const db = openFirestore(firebaseApp);
const catalogs = createFormationCatalogRepository(db, browserCatalogDefaults());
let eventCatalog = null;

let currentUser = null;
let repository = null;
let scheduleRepository = null;
let currentEventId = '';
let bundle = null;
let users = [];
let rosterBusy = false;
let candidateImportPreview = null;
let stationTypes = { ...(window.DEFAULT_STATION_TYPES || {}) };
// הודעות פנימיות הן עבודת רקע: מתחילות אחרי שמסך ההגדרה נטען.
const foreground = createForegroundGate();
let messageCenter = null;
let mapEditor = null;

const escapeHtml = value => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const activeStaff = () => (bundle?.staff || []).filter(member => member.active !== false);
const teamIds = () => eventTeamIds(bundle || {});

function teamIdsFromInput() {
  const tokens = document.getElementById('team-numbers').value.split(/[,;\s]+/).filter(Boolean);
  const invalid = tokens.find(token => !normalizeEventTeamId(token));
  if (invalid) throw new Error(`מספר הצוות "${invalid}" אינו תקין. ניתן להזין 1–${SCHEDULE_MAX_TEAMS}.`);
  return [...new Set(tokens.map(normalizeEventTeamId))];
}

function showAlert(message, type = 'warning') {
  const element = document.getElementById('page-alert');
  element.className = `alert alert-${type}`;
  element.textContent = message;
  element.hidden = !message;
}

function setBusy(button, busy, label = 'שומר…') {
  if (!button) return;
  if (busy) {
    button.dataset.originalLabel = button.textContent;
    button.textContent = label;
  } else if (button.dataset.originalLabel) button.textContent = button.dataset.originalLabel;
  button.disabled = busy;
}

function defaultStationMap() {
  return Object.fromEntries((eventCatalog?.order || window.DEFAULT_STATION_ORDER || []).map((typeId, index) => [
    String(index + 1).padStart(2, '0'), typeId
  ]));
}

function lockRosterWorkspace() {
  rosterBusy = true;
  const controls = [...document.querySelectorAll('#setup-workspace button, #setup-workspace input, #setup-workspace select, #existing-events, #create-event-button, #new-event-name')];
  const states = controls.map(control => control.disabled);
  controls.forEach(control => { control.disabled = true; });
  return () => {
    controls.forEach((control, index) => { control.disabled = states[index]; });
    rosterBusy = false;
  };
}

window.addEventListener('beforeunload', event => {
  if (!rosterBusy) return;
  event.preventDefault();
  event.returnValue = '';
});

function stationMapForTeam(team) {
  return bundle?.teams?.find(item => item.id === team)?.stationMap || defaultStationMap();
}

function stationCatalogByTeam(ids = teamIds()) {
  return Object.fromEntries(ids.map(team => [team, Object.entries(stationMapForTeam(team)).map(([id, typeId]) => ({
    id, name:stationTypes[typeId]?.name || `תחנה ${Number(id)}`, aliases:stationTypes[typeId]?.aliases || []
  }))]));
}

async function workbookMatrix(file) {
  if (!file) throw new Error('יש לבחור קובץ.');
  if (!window.XLSX) throw new Error('רכיב קריאת Excel לא נטען. בדוק חיבור לאינטרנט ונסה שוב.');
  const workbook = window.XLSX.read(await file.arrayBuffer(), { type:'array', cellDates:true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error('הקובץ אינו מכיל גיליון.');
  return window.XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header:1, raw:true, defval:'' });
}

async function loadUsers() {
  const snapshot = await getDocs(collection(db, 'users'));
  users = snapshot.docs.map(item => ({ uid:item.id, ...item.data() }))
    .filter(user => user.role !== ROLES.ADMIN && user.approved === true)
    .sort((left, right) => String(left.name || left.email || '').trim().localeCompare(String(right.name || right.email || '').trim(), 'he') || String(left.uid).localeCompare(String(right.uid)));
}

async function refreshBundle({ render = true } = {}) {
  if (!currentEventId) return;
  const requestedId = currentEventId;
  const [loaded, otherActive] = await Promise.all([repository.load(requestedId), otherActiveEvent()]);
  const catalog = await catalogs.loadEvent(loaded.event);
  if (requestedId !== currentEventId) return;
  eventCatalog = catalog;
  stationTypes = catalog.types;
  bundle = { ...loaded, otherActiveEvent:otherActive };
  if (render) renderWorkspace();
}

// אירוע אחר שכבר פעיל חוסם הפעלה. נבדק לפני כל כתיבה: הניסיון הקודם פרסם
// קודם את לו״ז הטיוטה ורק אז נכשל על "כבר קיים אירוע פעיל".
async function otherActiveEvent() {
  try {
    const pointer = await getDoc(doc(db, 'settings', 'activeEvent'));
    const data = pointer.exists() ? pointer.data() : null;
    if (data?.status !== 'active' || !data.eventId || data.eventId === currentEventId) return null;
    const event = await getDoc(doc(db, 'events', String(data.eventId)));
    return { id:String(data.eventId), name:event.exists() ? String(event.data().name || data.eventId) : String(data.eventId) };
  } catch (error) {
    return null; // הבדיקה בשרת ב-activate() נשארת קו ההגנה
  }
}

function renderEventPicker(events) {
  const wrap = document.getElementById('existing-events-wrap');
  const select = document.getElementById('existing-events');
  wrap.hidden = events.length === 0;
  select.innerHTML = '<option value="">— בחירת אירוע —</option>' + events.map(event =>
    `<option value="${escapeHtml(event.id)}">${escapeHtml(event.name || event.id)} · ${event.status === 'active' ? 'פעיל' : 'טיוטה'}</option>`
  ).join('');
}

function renderCandidateTeamOptions() {
  const select = document.getElementById('candidate-team');
  const previous = select.value;
  select.innerHTML = teamIds().map(team => `<option value="${team}">צוות ${Number(team)}</option>`).join('');
  if (teamIds().includes(previous)) select.value = previous;
  renderCandidateRows();
}

function clearanceOptions(selected) {
  return Object.entries(CLEARANCE_LABELS).map(([value, label]) =>
    `<option value="${value}" ${Number(value) === Number(selected) ? 'selected' : ''}>${escapeHtml(label)}</option>`
  ).join('');
}

function candidateRow(candidate = {}) {
  const saved = Boolean(candidate.id);
  const removalDisabled = Boolean(saved && bundle?.event?.status === EVENT_STATUSES.ACTIVE);
  candidate = normalizeCandidateProfile(candidate);
  const number = escapeHtml(candidate.participantId === '0' ? '' : candidate.participantId || '');
  // מועמד שמור: המספר משתנה רק דרך "שנה" — בדיקת ייחודיות בכל האירוע ושמירת הפרטים.
  const numberField = saved
    ? `<div class="candidate-number-cell"><input class="form-input" data-field="participantId" inputmode="numeric" value="${number}" readonly
        title="לשינוי המספר לחץ על שנה"><button class="btn btn-ghost" type="button" data-renumber-candidate="${number}"
        title="שינוי מספר מתגבש (אם הוזן מספר שגוי)">שנה</button></div>`
    : `<input class="form-input" data-field="participantId" inputmode="numeric" value="${number}" placeholder="מספר">`;
  return `<div class="candidate-row" data-candidate-row>
    <label><span>מספר מועמד</span>${numberField}</label>
    <label><span>שם מלא</span><input class="form-input" data-field="fullName" maxlength="80" value="${escapeHtml(candidate.fullName === '0' ? '' : candidate.fullName || '')}" placeholder="0 אם חסר"></label>
    <label><span>תעודת זהות</span><input class="form-input" data-field="nationalId" inputmode="numeric" value="${escapeHtml(candidate.nationalId === '0' ? '' : candidate.nationalId || '')}" placeholder="0 אם חסר"></label>
    <label><span>טלפון חירום</span><input class="form-input" data-field="emergencyContactPhone" inputmode="tel" value="${escapeHtml(candidate.emergencyContactPhone === '0' ? '' : candidate.emergencyContactPhone || '')}" placeholder="0 אם חסר"></label>
    <label><span>כשירות רופא</span><select class="form-select" data-field="doctorClearance">${clearanceOptions(candidate.doctorClearance || 0)}</select></label>
    <label><span>כשירות חובש</span><select class="form-select" data-field="medicClearance">${clearanceOptions(candidate.medicClearance || 0)}</select></label>
    <button class="btn btn-ghost" data-remove-candidate type="button" ${removalDisabled ? 'disabled title="באירוע פעיל משנים סטטוס דרך מסך המועמד"' : ''}>הסר</button>
  </div>`;
}

function renderCandidateRows() {
  const team = document.getElementById('candidate-team').value;
  const rows = (bundle?.candidates || []).filter(candidate => candidate.team === team)
    .sort((left, right) => Number(left.participantId) - Number(right.participantId));
  const container = document.getElementById('candidate-table');
  container.innerHTML = `<div class="candidate-row header">
    <span>מספר מועמד</span><span>שם מלא</span><span>תעודת זהות</span><span>טלפון חירום</span>
    <span>כשירות רופא</span><span>כשירות חובש</span><span></span>
  </div>${rows.map(candidateRow).join('')}`;
  if (!rows.length) container.insertAdjacentHTML('beforeend', candidateRow());
}

function staffMemberSelection(user) {
  return activeStaff().find(member => member.uid === user.uid) || null;
}

function staffSearchText(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('he').trim();
}

function filterStaff() {
  const terms = staffSearchText(document.getElementById('staff-search').value).split(/\s+/).filter(Boolean);
  const rows = [...document.querySelectorAll('[data-staff-row]')];
  let visible = 0;
  let selected = 0;
  // Hide existing cards instead of rebuilding them: unsaved assignments survive
  // every search, and saving includes selected cards outside the current filter.
  for (const row of rows) {
    row.hidden = !terms.every(term => row.dataset.search.includes(term));
    if (!row.hidden) visible++;
    const checked = row.querySelector('[data-field="selected"]').checked;
    if (checked) selected++;
    row.classList.toggle('is-selected', checked);
  }
  document.getElementById('staff-count').textContent = `${visible} מתוך ${rows.length} אנשי צוות · ${selected} נבחרו לשיבוץ`;
  document.getElementById('staff-search-empty').hidden = !rows.length || visible > 0;
}

function renderStaff() {
  const teams = teamIds();
  const container = document.getElementById('staff-list');
  container.innerHTML = users.map(user => {
    const selected = staffMemberSelection(user);
    const role = selected?.role || (EVENT_STAFF_ROLES.includes(user.role) ? user.role : ROLES.EVALUATOR);
    const team = selected?.team || padTeam(user.team) || teams[0] || '';
    const shadowing = selected ? Boolean(selected.shadowing) : Boolean(user.shadowing);
    return `<div class="staff-row" data-staff-row data-uid="${escapeHtml(user.uid)}" data-search="${escapeHtml(staffSearchText(`${user.name || ''} ${user.email || ''}`))}">
      <label class="staff-identity"><input data-field="selected" type="checkbox" ${selected ? 'checked' : ''}>
        <span><strong>${escapeHtml(user.name || user.email || user.uid)}</strong><br><small>${escapeHtml(user.email || '')}</small></span></label>
      <select class="form-select" data-field="role" aria-label="תפקיד של ${escapeHtml(user.name || user.email || user.uid)}">
        ${EVENT_STAFF_ROLES.map(value =>
          `<option value="${value}" ${role === value ? 'selected' : ''}>${escapeHtml(roleLabel(value))}</option>`).join('')}
      </select>
      <select class="form-select" data-field="team" aria-label="צוות של ${escapeHtml(user.name || user.email || user.uid)}" ${roleNeedsTeam(role) ? '' : 'disabled hidden'}>
        ${teams.map(id => `<option value="${id}" ${id === team ? 'selected' : ''}>צוות ${Number(id)}</option>`).join('')}
      </select>
      <span data-team-scope ${roleNeedsTeam(role) ? 'hidden' : ''}>כל הגיבוש</span>
      <label class="staff-shadowing" data-shadowing-wrap ${role === ROLES.EVALUATOR ? '' : 'hidden'}
             title="מעריך שלישי בחפיפה — ממלא הכל והנתונים מוצגים, אך אינם נכנסים לחישובים">
        <input type="checkbox" data-field="shadowing" ${shadowing ? 'checked' : ''}>
        <span>חפיפה</span>
      </label>
    </div>`;
  }).join('') || '<p>אין משתמשים זמינים לשיבוץ. יש לאשר משתמשים בפאנל המנהל.</p>';
  filterStaff();
}

function scheduleErrors() {
  if (!bundle?.schedule) return [];
  return scheduleIssues(bundle.schedule, {
    stationIdsByTeam:Object.fromEntries(teamIds().map(team => [team, Object.keys(stationMapForTeam(team))]))
  });
}

function readiness() {
  const state = eventSetupReadiness({ ...bundle, scheduleErrors:scheduleErrors() });
  if (bundle?.otherActiveEvent && bundle.event?.status === EVENT_STATUSES.DRAFT) {
    state.blockers.unshift(`האירוע "${bundle.otherActiveEvent.name}" פעיל כעת. יש לסגור אותו בפאנל המנהל לפני הפעלת אירוע זה.`);
    state.canActivate = false;
  }
  return state;
}

function renderReadiness() {
  const state = readiness();
  const list = (id, items, empty) => {
    const element = document.getElementById(id);
    element.parentElement.classList.toggle('has-issues', items.length > 0);
    element.innerHTML = items.length
      ? items.map(item => `<li>${escapeHtml(item)}</li>`).join('') : `<li>${escapeHtml(empty)}</li>`;
  };
  list('readiness-blockers', state.blockers, 'אין בעיות חוסמות.');
  list('readiness-warnings', state.warnings, 'אין אזהרות.');
  document.getElementById('activation-summary').textContent =
    `${state.counts.teams} צוותים · ${state.counts.candidates} מועמדים` +
    `${state.counts.unassigned ? ` · ${state.counts.unassigned} כלליים (ללא צוות)` : ''} · ${state.counts.staff} אנשי צוות`;
  const button = document.getElementById('activate-event-button');
  button.disabled = !state.canActivate || bundle.event.status !== EVENT_STATUSES.DRAFT;
  button.textContent = bundle.event.status === EVENT_STATUSES.ACTIVE ? 'האירוע פעיל' : 'פרסם לו״ז והפעל אירוע';
}

// גרסה חדשה של תבנית סוג הגיבוש (למשל מדדי הערכה שנוספו לתחנה) — אפשר להחיל אותה
// גם על אירוע שכבר פעיל, כל עוד היא לא משנה תחנות או סוג מדידה (catalogUpgradeIssues).
async function renderCatalogUpgrade(event) {
  const box = document.getElementById('catalog-upgrade');
  box.hidden = true;
  if (!event?.formationTypeId || ![EVENT_STATUSES.DRAFT, EVENT_STATUSES.ACTIVE].includes(event.status)) return;
  let upgrade = null;
  try { upgrade = await catalogs.eventUpgrade(event); } catch (_) { return; }
  if (!upgrade || currentEventId !== event.id) return;
  document.getElementById('catalog-upgrade-title').textContent =
    `קיימת גרסת הגדרות ${upgrade.revision} ל${FORMATION_TYPES[event.formationTypeId]} (האירוע על גרסה ${event.formationTypeRevision}).`;
  document.getElementById('catalog-upgrade-changes').replaceChildren(...(upgrade.issues.length ? upgrade.issues : upgrade.changes)
    .map(text => Object.assign(document.createElement('li'), { textContent:text })));
  const button = document.getElementById('catalog-upgrade-button');
  button.hidden = upgrade.issues.length > 0;
  document.getElementById('catalog-upgrade-note').textContent = upgrade.issues.length
    ? 'לא ניתן להחיל את הגרסה על אירוע קיים, כי היא משנה דברים שכבר נאספו בהם נתונים. היא תחול על אירועים חדשים.'
    : event.status === EVENT_STATUSES.ACTIVE
      ? 'העדכון לא משנה תחנות או נתונים שנאספו. אחרי העדכון יש לרענן את האפליקציה במכשירי המעריכים.'
      : 'העדכון לא משנה תחנות או נתונים שנאספו.';
  box.hidden = false;
}

document.getElementById('catalog-upgrade-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  if (!currentEventId) return;
  if (!confirm('להחיל את הגדרות התחנות החדשות על האירוע? הפעולה לא משנה תחנות או נתונים שכבר נאספו.')) return;
  setBusy(button, true, 'מעדכן…');
  try {
    const result = await catalogs.upgradeEvent(currentEventId, currentUser.uid);
    await refreshBundle();
    showToast(`הגדרות האירוע עודכנו לגרסה ${result.revision}.`, 'success');
  } catch (error) { showToast(error.message, 'error'); }
  finally { setBusy(button, false); }
});

function renderWorkspace() {
  document.getElementById('event-picker').hidden = true;
  document.getElementById('setup-workspace').hidden = false;
  document.getElementById('event-name').value = bundle.event.name || '';
  document.getElementById('event-formation-type').textContent = bundle.event.formationTypeId
    ? `${FORMATION_TYPES[bundle.event.formationTypeId]} · גרסת הגדרות ${bundle.event.formationTypeRevision}`
    : 'אירוע קיים · הגדרות תחנות ותיקות';
  renderCatalogUpgrade(bundle.event);
  document.getElementById('event-status').textContent = bundle.event.status === EVENT_STATUSES.ACTIVE ? 'אירוע פעיל' : 'טיוטה';
  document.getElementById('team-numbers').value = teamIds().map(Number).join(', ');
  document.getElementById('open-schedule-button').href =
    `schedule.html?eventId=${encodeURIComponent(currentEventId)}&return=setup`;
  const schedule = bundle.schedule;
  document.getElementById('schedule-summary').textContent = schedule
    ? `${schedule.teamIds?.length || 0} צוותים · ${schedule.rows?.length || 0} שורות · ${bundle.publishedSchedule ? `פורסם בגרסה ${bundle.publishedSchedule.revision}` : 'טרם פורסם'}`
    : 'טרם הוגדר לו״ז.';
  renderCandidateTeamOptions();
  renderStaff();
  renderReadiness();
}

function selectedStaffFromDom() {
  return [...document.querySelectorAll('[data-staff-row]')].flatMap(row => {
    if (!row.querySelector('[data-field="selected"]').checked) return [];
    const role = row.querySelector('[data-field="role"]').value;
    const shadowing = role === 'evaluator' && Boolean(row.querySelector('[data-field="shadowing"]')?.checked);
    const user = users.find(item => item.uid === row.dataset.uid);
    return [{
      uid:row.dataset.uid,
      displayName:user?.name || user?.email || row.dataset.uid,
      role,
      team:roleNeedsTeam(role) ? row.querySelector('[data-field="team"]').value : '',
      shadowing,
      active:true
    }];
  });
}

async function selectEvent(eventId) {
  clearCandidateImportPreview();
  currentEventId = String(eventId || '');
  bundle = null;
  eventCatalog = null;
  stationTypes = {};
  document.getElementById('setup-workspace').hidden = true;
  document.getElementById('event-picker').hidden = false;
  if (!currentEventId) return;
  history.replaceState(null, '', `event-setup.html?eventId=${encodeURIComponent(currentEventId)}`);
  await refreshBundle();
  if (!mapEditor) {
    mapEditor = mountEventMapEditor({
      db, user: { uid: currentUser.uid, name: currentUser.name }, container: document.getElementById('event-map-editor'),
      getEventId: () => currentEventId
    });
  } else mapEditor.refresh();
}

// הרשימה בשדה היא רשימת הצוותים הרצויה. צוות שנמחק ממנה מוסר מהאירוע אחרי
// אישור: המועמדים שלו נשמרים בצד, הסגל שלו יוצא מהשיבוץ, והוא יוצא מטיוטת הלו״ז.
// הקלדה חוזרת של אותו מספר מחזירה את הצוות עם המועמדים שלו.
async function saveTeamTopology(ids) {
  const desired = [...new Set(ids.map(normalizeEventTeamId).filter(Boolean))]
    .sort((left, right) => Number(left) - Number(right));
  if (!desired.length) throw new Error('יש להגדיר לפחות צוות אחד באירוע.');
  const removed = teamIds().filter(team => !desired.includes(team));
  if (removed.length && !confirm(teamRemovalQuestion(removed))) return null;
  await repository.ensureTeams(currentEventId, desired, defaultStationMap);
  if (removed.length) {
    await repository.deactivateTeams(currentEventId, removed);
    await removeTeamsFromScheduleDraft(removed);
  }
  await refreshBundle();
  return { removed };
}

function teamRemovalQuestion(removed) {
  const lines = removed.map(team => {
    const candidates = (bundle?.candidates || []).filter(candidate => normalizeEventTeamId(candidate.team) === team).length;
    const staff = activeStaff().filter(member => normalizeEventTeamId(member.team) === team).length;
    const details = [
      candidates ? `${candidates} מועמדים יישמרו בצד ויחזרו אם הצוות יוחזר` : '',
      staff ? `${staff} אנשי סגל יוסרו מהשיבוץ` : '',
      bundle?.schedule?.teamIds?.map(normalizeEventTeamId).includes(team) ? 'השיבוצים שלו יוסרו מטיוטת הלו״ז' : ''
    ].filter(Boolean);
    return `• צוות ${Number(team)}${details.length ? ': ' + details.join(' · ') : ''}`;
  });
  const active = bundle?.event?.status === EVENT_STATUSES.ACTIVE
    ? '\n\nהאירוע פעיל: כדי שהשינוי בלו״ז יגיע לשטח יש לפרסם את הלו״ז.' : '';
  return `להסיר מהאירוע ${removed.length === 1 ? 'את הצוות' : 'את הצוותים'}:\n${lines.join('\n')}${active}`;
}

async function removeTeamsFromScheduleDraft(removed) {
  const schedule = bundle?.schedule;
  const scheduleTeams = (schedule?.teamIds || []).map(normalizeEventTeamId).filter(Boolean);
  if (!scheduleTeams.some(team => removed.includes(team))) return;
  const remainingTeams = scheduleTeams.filter(team => !removed.includes(team));
  await scheduleRepository.saveDraft({
    eventId:currentEventId,
    schedule:{ ...schedule, teamIds:remainingTeams },
    expectedPublishedRevision:Number(bundle.publishedSchedule?.revision || 0),
    expectedDraftRevision:Number(schedule?.draftRevision || 0),
    stationIdsByTeam:Object.fromEntries(remainingTeams.map(team => [team, Object.keys(stationMapForTeam(team))]))
  });
}

async function postToSheets(body) {
  if (!window.APP_CONFIG?.sheetsApiUrl || window.APP_CONFIG.sheetsApiUrl.startsWith('YOUR_')) {
    throw new Error('כתובת Google Apps Script לא הוגדרה.');
  }
  if (window.APP_CONFIG.sheetsApiKey && !window.APP_CONFIG.sheetsApiKey.startsWith('YOUR_')) {
    body.key = window.APP_CONFIG.sheetsApiKey;
  }
  const response = await fetch(window.APP_CONFIG.sheetsApiUrl, { method:'POST', body:JSON.stringify(body) });
  if (!response.ok) throw new Error(`Google Apps Script החזיר HTTP ${response.status}.`);
  const data = await response.json();
  if (!data.success) throw new Error(data.message || 'הפעולה נכשלה.');
  return data;
}

// מחזירה את היכולות של הפריסה, כדי לבחור בין בקשה אחת לכל הקבצים לבין בקשה לכל קובץ.
async function verifyEventDriveApi() {
  const response = await fetch(window.APP_CONFIG.sheetsApiUrl);
  if (!response.ok) throw new Error('לא ניתן לבדוק את פריסת Google Apps Script.');
  const data = await response.json();
  if (!Array.isArray(data.features) || !data.features.includes('event_scoped_files')) {
    throw new Error('גרסת Google Apps Script הפעילה עדיין אינה תומכת בקבצים לפי אירוע. יש לפרוס את Code.gs החדש לפני יצירת קבצים.');
  }
  return data.features;
}

// כל קבצי הצוותים והמעריכים בבקשות מעטות (ensure_files) במקום בקשה לכל קובץ —
// כל בקשה ל-Apps Script עולה שנייה ומעלה. מחזירה Map: מזהה יעד → תוצאה.
const ENSURE_FILES_CHUNK = 25;
async function ensureDriveTargetsBatched(targets, progress) {
  const outcomes = new Map();
  for (let start = 0; start < targets.length; start += ENSURE_FILES_CHUNK) {
    const chunk = targets.slice(start, start + ENSURE_FILES_CHUNK);
    progress.textContent = `יוצר קבצים ${start + 1}–${start + chunk.length} מתוך ${targets.length}…`;
    let results = [];
    let chunkError = '';
    try {
      const data = await postToSheets({
        type:'ensure_files', eventId:currentEventId, eventName:bundle.event.name,
        teams:chunk.filter(target => target.kind === 'team').map(target => target.team),
        evaluators:chunk.filter(target => target.kind === 'evaluator')
          .map(target => ({ uid:target.uid, name:target.name, team:target.team }))
      });
      results = Array.isArray(data.results) ? data.results : [];
    } catch (error) { chunkError = error.message; }
    for (const target of chunk) {
      const result = results.find(item => item.kind === target.kind && item.key === target.key);
      outcomes.set(target.id, result?.ok
        ? { ok:true, data:{ fileId:result.fileId || '', url:result.url || '', warning:result.warning || '' } }
        : { ok:false, message:result?.error || chunkError || 'לא התקבלה תשובה עבור הקובץ.' });
    }
  }
  return outcomes;
}

document.getElementById('create-event-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  setBusy(button, true, 'יוצר…');
  try {
    const name = document.getElementById('new-event-name').value;
    if (!name.trim()) throw new Error('יש להזין שם לאירוע.');
    const formationTypeId = document.getElementById('new-event-type').value;
    await catalogs.initialize(currentUser.uid);
    const id = await repository.createDraft(name, { formationTypeId });
    await selectEvent(id);
    showToast('טיוטת האירוע נוצרה.', 'success');
  } catch (error) { showToast(error.message, 'error'); }
  finally { setBusy(button, false); }
});

// כרטיסי השלבים מתקפלים כמו בפאנל המנהל. המצב נזכר במכשיר; קישור לשלב —
// מסרגל השלבים או מכתובת עם # (למשל מפאנל המנהל לשלב 5) — פותח את הכרטיס.
// את ה-# שומרים כבר עכשיו: selectEvent מחליף את הכתובת ומוחק אותו.
const initialCardId = location.hash.slice(1);
const collapseKey = id => `lite:setupCard:${id}`;

// סרגל השלבים נדבק מתחת לסרגל העליון. גובה הסרגל העליון משתנה (בטלפון שם
// המשתמש נשבר לכמה שורות), ולכן הוא נמדד ולא קבוע ב-CSS — אחרת סרגל השלבים
// נכנס מתחתיו ולחיצה על שלב פוגעת ב"פאנל מנהל" או ב"התנתק".
const setupNavbar = document.querySelector('.navbar');
const syncNavbarHeight = () => document.documentElement.style
  .setProperty('--setup-navbar-height', `${setupNavbar?.offsetHeight || 0}px`);
syncNavbarHeight();
if (setupNavbar && 'ResizeObserver' in window) new ResizeObserver(syncNavbarHeight).observe(setupNavbar);

function openSetupCard(id, { scroll = false } = {}) {
  const card = id ? document.getElementById(id) : null;
  if (card?.tagName !== 'DETAILS') return;
  card.open = true;
  if (scroll) card.scrollIntoView({ block: 'start' });
}

document.querySelectorAll('details.collapsible-card').forEach(card => {
  try {
    const saved = localStorage.getItem(collapseKey(card.id));
    if (saved !== null) card.open = saved === '1';
  } catch (_) { /* בלי אחסון — נשארים בברירת המחדל */ }
  card.addEventListener('toggle', () => {
    try { localStorage.setItem(collapseKey(card.id), card.open ? '1' : '0'); } catch (_) { /* לא קריטי */ }
  });
});
// הפתיחה קודמת לגלילה של הקישור עצמו, כך שהדפדפן גולל לכרטיס פתוח
document.querySelectorAll('.setup-steps a[href^="#"]').forEach(link => {
  link.addEventListener('click', () => openSetupCard(link.getAttribute('href').slice(1)));
});

document.getElementById('existing-events').addEventListener('change', event => {
  const eventId = event.target.value;
  selectEvent(eventId).catch(error => {
    if (currentEventId === eventId) showAlert('טעינת האירוע נכשלה: ' + error.message + ' — ניתן לבחור את האירוע מחדש.', 'danger');
  });
});
document.getElementById('logout-button').addEventListener('click', async () => {
  await signOutAndClearCache(auth, db); location.href = 'index.html';
});

document.getElementById('save-details-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  setBusy(button, true);
  try {
    await repository.saveDetails(currentEventId, document.getElementById('event-name').value);
    await refreshBundle(); showToast('שם האירוע נשמר.', 'success');
  } catch (error) { showToast(error.message, 'error'); }
  finally { setBusy(button, false); }
});

document.getElementById('save-teams-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  setBusy(button, true);
  try {
    const ids = teamIdsFromInput();
    const result = await saveTeamTopology([...new Set(ids)]);
    if (result === null) return; // המשתמש ביטל את הסרת הצוותים
    showToast(result?.removed?.length
      ? `רשימת הצוותים נשמרה. הוסרו: ${result.removed.map(team => `צוות ${Number(team)}`).join(', ')}.`
      : 'רשימת הצוותים נשמרה באירוע. ניתן לשבץ אותם בלו״ז בנפרד.', 'success');
  } catch (error) { showToast(error.message, 'error'); }
  finally { setBusy(button, false); }
});

document.getElementById('download-schedule-template').addEventListener('click', () => {
  let ids = [];
  try { ids = teamIdsFromInput(); } catch (error) { showToast(error.message, 'error'); return; }
  const blob = new Blob([scheduleImportTemplateCsv(ids.length ? ids : [1])], { type:'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob); link.download = 'schedule-template.csv'; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

document.getElementById('import-schedule-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  setBusy(button, true, 'מייבא…');
  try {
    const matrix = await workbookMatrix(document.getElementById('schedule-file').files[0]);
    const imported = buildScheduleImport({ matrix, stationCatalogByTeam:stationCatalogByTeam(
      Array.from({ length:SCHEDULE_MAX_TEAMS }, (_, index) => String(index + 1).padStart(2, '0'))
    ) });
    if (imported.errors.length) throw new Error(imported.errors[0]);
    await scheduleRepository.saveDraft({
      eventId:currentEventId, schedule:imported.schedule,
      ensureTeamStationMaps:Object.fromEntries(imported.schedule.teamIds.map(team => [team, stationMapForTeam(team)])),
      expectedPublishedRevision:Number(bundle.publishedSchedule?.revision || 0),
      expectedDraftRevision:Number(bundle.schedule?.draftRevision || 0),
      stationIdsByTeam:Object.fromEntries(imported.schedule.teamIds.map(team => [team, Object.keys(stationMapForTeam(team))]))
    });
    await refreshBundle(); showToast('הלו״ז יובא ונשמר כטיוטה.', 'success');
  } catch (error) { showToast(error.message, 'error'); }
  finally { setBusy(button, false); }
});

document.getElementById('candidate-team').addEventListener('change', renderCandidateRows);
document.getElementById('add-candidate-button').addEventListener('click', () => {
  document.getElementById('candidate-table').insertAdjacentHTML('beforeend', candidateRow());
});
document.getElementById('candidate-table').addEventListener('click', event => {
  if (event.target.closest('[data-remove-candidate]')) event.target.closest('[data-candidate-row]').remove();
  const renumber = event.target.closest('[data-renumber-candidate]');
  if (renumber) renumberCandidate(renumber);
});

// שינוי מספר מתגבש שהוזן שגוי (למשל בקובץ ה-Excel): אותו צוות ואותם פרטים,
// מספר חדש ופנוי בכל האירוע (כל הצוותים, הכלליים ורישום המספרים). מותר רק
// כל עוד למועמד אין נתונים — סבבים, ציון בתחנה כללית, שינוי מצב או המלצת
// נשירה. השורה מתעדכנת במקום, כך ששינויים שלא נשמרו בשורות אחרות לא אובדים.
async function renumberCandidate(button) {
  if (rosterBusy) return;
  const team = document.getElementById('candidate-team').value;
  const current = button.dataset.renumberCandidate;
  const row = (bundle?.candidates || []).find(item => item.team === team && String(item.participantId) === current);
  if (!row) return;
  const name = row.fullName && row.fullName !== '0' ? ` (${row.fullName})` : '';
  const answer = prompt(`מספר מתגבש חדש למועמד ${current}${name}:`, '');
  if (answer === null) return;
  const problem = renumberProblem(bundle.candidates || [], row, answer);
  if (problem) { showToast(problem, 'error'); return; }
  const next = normalizeNewParticipantNumber(answer);
  const eventStatus = bundle?.event?.status || '';
  const unlock = lockRosterWorkspace();
  setBusy(button, true, 'בודק…');
  try {
    const intake = createIntakeRepository(db, { uid: currentUser.uid, role: currentUser.role });
    // בדיקה מוקדמת כדי לא לבקש אישור לשינוי שייחסם. הטרנזקציה בודקת שוב.
    const reasons = await intake.dataReasons(currentEventId, row, { eventStatus });
    if (reasons.length) throw new IntakeMoveBlockedError(reasons);
    if (!confirm(`לשנות את מספר המועמד${name} בצוות ${Number(team)} מ-${current} ל-${next}?\nהפרטים והצוות נשארים, ומספר ${current} יתפנה.`)) return;
    await intake.renumberCandidate(currentEventId, { participantId: current, team, newParticipantId: next },
      { eventStatus });
    row.participantId = next;
    row.id = `${team}_${next}`;
    const input = button.closest('[data-candidate-row]')?.querySelector('[data-field="participantId"]');
    if (input) input.value = next;
    button.dataset.renumberCandidate = next;
    showToast(`מספר המועמד שונה מ-${current} ל-${next}.`, 'success');
  } catch (error) {
    showToast(error instanceof IntakeMoveBlockedError
      ? moveBlockedMessage(error.reasons, { action: 'renumber' })
      : (error?.code ? intakeErrorMessage(error) : error.message), 'error');
  } finally { unlock(); setBusy(button, false); }
}

document.getElementById('save-candidates-button').addEventListener('click', async event => {
  if (rosterBusy) return;
  const button = event.currentTarget;
  const unlock = lockRosterWorkspace();
  setBusy(button, true);
  try {
    const team = document.getElementById('candidate-team').value;
    if (!team) throw new Error('יש להגדיר צוותים לפני הוספת מועמדים.');
    const candidates = [...document.querySelectorAll('[data-candidate-row]')].map(row => Object.fromEntries(
      [...row.querySelectorAll('[data-field]')].map(input => [input.dataset.field, input.value || '0'])
    )).filter(candidate => candidate.participantId && candidate.participantId !== '0');
    await repository.replaceTeamCandidates(currentEventId, team, candidates);
    await refreshBundle(); showToast(`מועמדי צוות ${Number(team)} נשמרו.`, 'success');
  } catch (error) { showToast(error.message, 'error'); }
  finally { unlock(); setBusy(button, false); }
});

function clearCandidateImportPreview() {
  candidateImportPreview = null;
  document.getElementById('candidate-import-preview').hidden = true;
  document.getElementById('confirm-candidate-import').hidden = true;
}

document.getElementById('candidate-file').addEventListener('change', clearCandidateImportPreview);

document.getElementById('import-candidates-button').addEventListener('click', async event => {
  if (rosterBusy) return;
  const button = event.currentTarget;
  const unlock = lockRosterWorkspace();
  setBusy(button, true, 'בודק…');
  clearCandidateImportPreview();
  try {
    const file = document.getElementById('candidate-file').files[0];
    const adapted = candidateRowsFromMatrix(await workbookMatrix(file));
    if (adapted.errors.length) throw new Error(adapted.errors.join('\n'));
    const result = buildCandidateRosterImport({ rows:adapted.rows,
      source:{ type:'excel', fileName:file.name }, allowIncompleteProfiles:true });
    if (result.errors.length) throw new Error(result.errors.join('\n'));
    const preview = document.getElementById('candidate-import-preview');
    preview.innerHTML = `<h3>${adapted.rows.length} מועמדים · ${result.teams.length} צוותים</h3>
      <p>ייבוא מעדכן פרטים שסופקו בקובץ. שדה ריק או עמודה חסרה לא מוחקים מידע קיים.
      באירוע פעיל הערכות וסטטוס מועמד נשמרים; בטיוטה רשימת כל צוות בקובץ מוחלפת.</p>
      <ul>${result.teams.map(group => `<li>צוות ${Number(group.team)}: ${group.candidates.length} מועמדים${teamIds().includes(group.team) ? '' : ' — צוות חדש'}</li>`).join('')}</ul>
      <table><thead><tr><th>שדה</th><th>עמודה שזוהתה</th></tr></thead><tbody>${Object.entries(adapted.mapping)
        .map(([field, header]) => `<tr><td>${escapeHtml(IMPORT_FIELD_LABELS[field])}</td><td>${escapeHtml(header || 'לא נמצאה')}</td></tr>`).join('')}</tbody></table>
      <ul>${adapted.warnings.map(warning => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>
      <details><summary>דוגמה לנתונים שייקלטו</summary><table><thead><tr><th>צוות</th><th>מועמד</th><th>שם מלא</th><th>תעודת זהות</th></tr></thead>
      <tbody>${adapted.rows.slice(0,5).map(candidate => `<tr><td>${escapeHtml(candidate.team)}</td><td>${escapeHtml(candidate.participantId)}</td><td>${escapeHtml(candidate.fullName)}</td><td dir="ltr">${escapeHtml(candidate.nationalId)}</td></tr>`).join('')}</tbody></table></details>`;
    candidateImportPreview = { eventId:currentEventId, result };
    preview.hidden = false;
    document.getElementById('confirm-candidate-import').hidden = false;
    document.getElementById('candidate-import-progress').textContent = 'הבדיקה הסתיימה. עדיין לא נשמר דבר — יש לאשר את הייבוא.';
  } catch (error) {
    document.getElementById('candidate-import-progress').textContent = error.message;
    showToast(error.message, 'error');
  } finally { unlock(); setBusy(button, false); }
});

document.getElementById('confirm-candidate-import').addEventListener('click', async event => {
  if (rosterBusy) return;
  const button = event.currentTarget;
  const unlock = lockRosterWorkspace();
  const progress = document.getElementById('candidate-import-progress');
  setBusy(button, true, 'מייבא…');
  progress.textContent = 'קורא את הקובץ ובודק את הנתונים…';
  let saved = false;
  try {
    if (!candidateImportPreview || candidateImportPreview.eventId !== currentEventId) throw new Error('יש לבדוק את הקובץ מחדש לפני הייבוא.');
    const { result } = candidateImportPreview;
    progress.textContent = 'טוען את הרשימות הקיימות ומכין את השמירה…';
    const summary = await repository.importCandidates(currentEventId, result.teams, result.source, {
      onProgress:({ completedTeams, totalTeams }) => {
        progress.textContent = `נשמרו ${completedTeams} מתוך ${totalTeams} צוותים…`;
      }
    });
    saved = true;
    clearCandidateImportPreview();
    progress.textContent = `נשמרו ${summary.importedCount} מועמדים ב־${summary.teams} צוותים. מרענן את המסך…`;
    await refreshBundle();
    progress.textContent = `הייבוא הושלם: ${summary.importedCount} מועמדים ב־${summary.teams} צוותים.`;
    showToast('ייבוא המועמדים הושלם.', 'success');
  } catch (error) {
    progress.textContent = saved
      ? 'הייבוא נשמר, אך רענון המסך נכשל. יש לרענן את הדף; אין צורך לייבא שוב.'
      : error.message;
    showToast(progress.textContent, 'error');
  }
  finally { unlock(); setBusy(button, false); }
});

document.getElementById('staff-list').addEventListener('change', event => {
  const row = event.target.closest('[data-staff-row]');
  if (!row) return;
  filterStaff();
  if (event.target.dataset.field !== 'role') return;
  const role = event.target.value;
  const teamSelect = row.querySelector('[data-field="team"]');
  teamSelect.disabled = !roleNeedsTeam(role);
  teamSelect.hidden = teamSelect.disabled;
  row.querySelector('[data-team-scope]').hidden = !teamSelect.disabled;
  const shadowWrap = row.querySelector('[data-shadowing-wrap]');
  if (shadowWrap) {
    shadowWrap.hidden = role !== ROLES.EVALUATOR;
    if (role !== ROLES.EVALUATOR) {
      const box = shadowWrap.querySelector('[data-field="shadowing"]');
      if (box) box.checked = false;
    }
  }
});
document.getElementById('staff-search').addEventListener('input', filterStaff);
document.getElementById('save-staff-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  setBusy(button, true);
  try {
    await repository.replaceStaff(currentEventId, selectedStaffFromDom(), { baseline:bundle?.staff || [] });
    await refreshBundle(); showToast('שיבוץ אנשי הצוות נשמר.', 'success');
  } catch (error) { showToast(error.message, 'error'); }
  finally { setBusy(button, false); }
});

document.getElementById('refresh-readiness-button').addEventListener('click', () => refreshBundle()
  .catch(error => showToast(error.message, 'error')));

document.getElementById('create-drive-files-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  setBusy(button, true, 'בודק פריסה…');
  const progress = document.getElementById('drive-progress');
  try {
    const features = await verifyEventDriveApi();
    const targets = [
      ...teamIds().map(team => ({ id:`team-${team}`, type:'ensure_team_sheet', kind:'team', key:String(team), team })),
      ...activeStaff().filter(member => member.role === ROLES.EVALUATOR).map(member => ({
        id:`evaluator-${member.uid}`, type:'ensure_evaluator_sheet', kind:'evaluator', key:String(member.uid),
        uid:member.uid, name:member.displayName, team:member.team
      }))
    ];
    let completed = 0;
    if (features.includes('ensure_files')) {
      const outcomes = await ensureDriveTargetsBatched(targets, progress);
      progress.textContent = 'שומר את מצב הקבצים…';
      await Promise.all(targets.map(target => {
        const outcome = outcomes.get(target.id);
        return repository.saveArtifact(currentEventId, target.id, outcome.ok
          ? { status:ARTIFACT_STATUSES.READY, fileId:outcome.data.fileId, url:outcome.data.url, message:outcome.data.warning }
          : { status:ARTIFACT_STATUSES.FAILED, message:outcome.message });
      }));
      completed = targets.length;
    }
    for (const target of features.includes('ensure_files') ? [] : targets) {
      progress.textContent = `יוצר קובץ ${completed + 1} מתוך ${targets.length}…`;
      try {
        const { id, kind, key, ...body } = target;
        const data = await postToSheets({ ...body, id, eventId:currentEventId, eventName:bundle.event.name });
        await repository.saveArtifact(currentEventId, target.id, {
          status:ARTIFACT_STATUSES.READY, fileId:data.fileId, url:data.url, message:data.warning || ''
        });
      } catch (error) {
        await repository.saveArtifact(currentEventId, target.id, {
          status:ARTIFACT_STATUSES.FAILED, message:error.message
        });
      }
      completed += 1;
    }
    progress.textContent = `הבדיקה הסתיימה: ${completed} יעדים.`;
    await refreshBundle();
  } catch (error) { progress.textContent = error.message; showToast(error.message, 'error'); }
  finally { setBusy(button, false); }
});

document.getElementById('activate-event-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  setBusy(button, true, 'מפעיל…');
  try {
    // מצב עדכני מהשרת לפני כל כתיבה — אירוע אחר אולי הופעל מאז טעינת הדף
    if (bundle) bundle.otherActiveEvent = await otherActiveEvent();
    let state = readiness();
    if (!state.canActivate) throw new Error(state.blockers[0]);
    if (state.warnings.length && !confirm(`קיימות ${state.warnings.length} אזהרות שאינן חוסמות. להפעיל את האירוע בכל זאת?`)) return;
    if (bundle.schedule?.draftRevision || !bundle.publishedSchedule) {
      await scheduleRepository.publishDraft({
        eventId:currentEventId,
        expectedPublishedRevision:Number(bundle.publishedSchedule?.revision || 0),
        expectedDraftRevision:Number(bundle.schedule?.draftRevision || 0),
        stationIdsByTeam:Object.fromEntries(teamIds().map(team => [team, Object.keys(stationMapForTeam(team))]))
      });
      await refreshBundle({ render:false });
      state = readiness();
    }
    await repository.activate(currentEventId, state, activeStaff());
    await refreshBundle();
    showToast('האירוע הופעל והלו״ז זמין לצוותים.', 'success');
  } catch (error) { showToast(error.message, 'error'); }
  finally {
    setBusy(button, false);
    // setBusy מחזיר את הטקסט והמצב שלפני הלחיצה. אחרי הפעלה מוצלחת זה החזיר
    // כפתור "הפעל" לחיץ באירוע פעיל — לחיצה נוספת הייתה מפרסמת שוב את הלו״ז.
    // מצב הכפתור נגזר תמיד ממצב האירוע.
    if (bundle?.event) renderReadiness();
  }
});

onAuthStateChanged(auth, async user => {
  if (!user) { messageCenter?.dispose(); messageCenter = null; location.href = 'index.html'; return; }
  try {
    const snapshot = await getDocPatiently(doc(db, 'users', user.uid));
    if (!snapshot.exists() || snapshot.data().role !== ROLES.ADMIN) {
      await signOut(auth); location.href = 'index.html'; return;
    }
    currentUser = { uid:user.uid, ...snapshot.data() };
    messageCenter?.dispose();
    messageCenter = mountMessageCenter({
      db, user: { uid:user.uid, name:currentUser.name }, role: ROLES.ADMIN,
      anchor: document.querySelector('.navbar-actions'), gate: foreground
    });
    setTimeout(() => foreground.release(), 8000);
    document.getElementById('setup-user').textContent = `${currentUser.name || ''} · ${roleLabel(currentUser.role)}`;
    repository = createEventSetupRepository(db, currentUser, { stationMapFactory:defaultStationMap });
    scheduleRepository = createScheduleRepository(db, currentUser, {catalogAware:true});
    // לחיצה לפני שהמאגר נוצר נכשלה בשגיאה טכנית באנגלית — הכפתור נפתח רק עכשיו
    document.getElementById('create-event-button').disabled = false;
    // שלוש קריאות בלתי תלויות — יוצאות יחד
    const [events] = await Promise.all([repository.listEvents(), loadUsers()]);
    renderEventPicker(events);
    const requested = new URLSearchParams(location.search).get('eventId');
    if (requested) await selectEvent(requested);
    // סביבת העבודה הוסתרה בטעינה, ולכן הדפדפן לא גלל ל-# בעצמו
    if (requested) openSetupCard(initialCardId, { scroll: true });
  } catch (error) {
    showAlert('טעינת מסך ההגדרה נכשלה: ' + error.message, 'danger');
  } finally {
    foreground.release();
  }
});
