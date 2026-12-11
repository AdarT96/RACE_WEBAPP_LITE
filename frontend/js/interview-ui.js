// =====================================================
//  interview-ui.js — מסך "🎤 ראיונות" של המעריך
// =====================================================
// נטען רק כשהמעריך בוחר "🎤 ראיונות" ברשימת התחנות, ודחיסת התמונה וקריאת
// הטופס (Gemini) נטענות רק כשסורקים — שאר האפליקציה לא נטענת מזה בכלל.
// המעריך מקליד מספר משתתף מכל צוות, ורואה רק את הראיונות שהוא עצמו ערך;
// שום נתון על המשתתף אינו מוצג.

import { createSheetHistory } from './sheet-history.js';
import {
  INTERVIEW_FIELDS, INTERVIEW_SCORE_LABEL, mergeExtracted, normalizeInterviewFields, normalizeParticipantNumber
} from './interview-model.js';

const MAX_IMAGES = 4;
const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const timeLabel = ms => (ms ? new Date(ms).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) : '');
const dateTimeLabel = ms => (ms ? new Date(ms).toLocaleString('he-IL',
  { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export function mountInterviews(container, { repository, getEventId, showToast, isAdmin = () => false }) {
  let mine = [];
  let all = [];                // מנהל: כל הראיונות באירוע
  let teamOf = new Map();
  let unsubscribeAll = null;
  let allEvent = '';
  const expanded = new Set();
  let unsubscribe = null;
  let subscribedEvent = '';
  let current = null;          // { participantId, created, fields, score, dirty }
  let scanning = false;

  container.innerHTML = `
    <div class="section-title-group" style="margin-bottom:8px">
      <span class="section-kicker">מכל הצוותים באירוע</span>
      <h2>🎤 ראיונות</h2>
    </div>
    <p style="font-size:12px; color:var(--text-muted); margin:0 0 12px">
      הקלד מספר משתתף — מכל צוות. אפשר לצלם את טופס הראיון והשדות יתמלאו אוטומטית; תמיד לבדוק ולתקן לפני השמירה.
      רק אתה רואה את הראיונות שערכת.</p>
    <div style="display:flex; gap:8px; align-items:stretch; margin-bottom:6px">
      <input class="form-input interview-number" inputmode="numeric" maxlength="9" dir="ltr" placeholder="מספר משתתף"
        style="flex:1; font-size:20px; font-weight:800; text-align:center">
      <button type="button" class="btn btn-primary interview-open" style="min-height:48px; padding:0 18px">פתח ראיון</button>
    </div>
    <div class="alert alert-danger interview-number-error" role="alert" hidden></div>
    <div class="interview-list-title" style="font-size:12px; color:var(--text-muted); margin:12px 0 6px"></div>
    <div class="note-picker-grid interview-list" style="--participant-columns:4"></div>
    <div class="interview-admin" hidden style="margin-top:20px; border-top:1px solid var(--border); padding-top:14px">
      <div class="section-title-group" style="margin-bottom:6px">
        <span class="section-kicker">מנהל בלבד</span>
        <h2 style="font-size:17px">כל הראיונות באירוע</h2>
      </div>
      <input class="form-input interview-admin-search" inputmode="numeric" maxlength="9" dir="ltr"
        placeholder="חיפוש לפי מספר משתתף" style="width:100%; margin-bottom:8px; text-align:center">
      <div class="interview-admin-count" style="font-size:12px; color:var(--text-muted); margin-bottom:8px"></div>
      <div class="interview-admin-list"></div>
    </div>
    <div class="eval-sheet-backdrop interview-backdrop" hidden></div>
    <div class="eval-sheet interview-sheet" role="dialog" aria-modal="true" style="display:none">
      <div class="eval-sheet-head">
        <strong class="eval-sheet-num interview-num"></strong>
        <div class="eval-sheet-meta"><b>🎤 ראיון</b><span class="eval-sheet-saved interview-state"></span></div>
      </div>
      <div class="eval-sheet-body interview-body"></div>
      <div class="eval-sheet-foot">
        <button type="button" class="btn eval-sheet-next interview-close">סגור</button>
        <button type="button" class="btn eval-sheet-done interview-save">✓ שמור</button>
      </div>
    </div>`;
  const $ = selector => container.querySelector(selector);
  const sheet = $('.interview-sheet');
  const body = $('.interview-body');

  function renderList() {
    $('.interview-list-title').textContent = mine.length ? `הראיונות שלי (${mine.length})` : 'עוד לא ערכת ראיונות.';
    $('.interview-list').innerHTML = mine
      .slice().sort((a, b) => Number(a.participantId) - Number(b.participantId))
      .map(item => `<button type="button" class="note-picker-btn has-data" data-pid="${esc(item.participantId)}"
        title="עודכן ${esc(timeLabel(item.updatedAtMs))}">${esc(item.participantId)}</button>`).join('');
  }

  // ── מנהל: כל הראיונות, מקובצים לפי משתתף, חיפוש לפי מספר ──
  function renderAdmin() {
    if (!isAdmin()) return;
    const query = normalizeParticipantNumber($('.interview-admin-search').value) ||
      String($('.interview-admin-search').value || '').replace(/\D+/g, '');
    const byParticipant = new Map();
    for (const item of all) {
      if (!item.participantId) continue;
      if (!byParticipant.has(item.participantId)) byParticipant.set(item.participantId, []);
      byParticipant.get(item.participantId).push(item);
    }
    const ids = [...byParticipant.keys()].sort((a, b) => Number(a) - Number(b))
      .filter(pid => !query || pid.startsWith(query));
    const interviewers = new Set(all.map(item => item.interviewerUid)).size;
    $('.interview-admin-count').textContent = all.length
      ? `${all.length} ראיונות · ${byParticipant.size} משתתפים · ${interviewers} מראיינים${query ? ` · מוצגים ${ids.length}` : ''}`
      : 'עוד לא הוזנו ראיונות באירוע.';
    $('.interview-admin-list').innerHTML = ids.map(pid => {
      const items = byParticipant.get(pid).slice().sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      const team = teamOf.get(pid);
      const open = expanded.has(pid);
      const details = open ? items.map(item => {
        const lines = INTERVIEW_FIELDS.filter(field => item.fields[field.key]?.trim()).map(field =>
          `<div style="margin-top:6px"><div style="font-size:11px; color:var(--text-muted)">${esc(field.label)}</div>
            <div style="white-space:pre-wrap">${esc(item.fields[field.key])}</div></div>`).join('');
        return `<div class="gn-note-row" style="display:block">
          <div style="display:flex; justify-content:space-between; gap:8px">
            <strong>${esc(item.interviewerName || 'ללא שם')}</strong>
            <span style="font-size:12px; color:var(--text-muted)">${item.score != null ? `ציון ${item.score} · ` : ''}${esc(dateTimeLabel(item.updatedAtMs))}</span>
          </div>${lines || '<div style="margin-top:6px; color:var(--text-muted)">אין טקסט</div>'}</div>`;
      }).join('') : '';
      return `<div style="margin-bottom:8px">
        <button type="button" class="btn btn-ghost" data-admin-pid="${esc(pid)}" aria-expanded="${open}"
          style="width:100%; display:flex; justify-content:space-between; min-height:46px">
          <span><strong style="font-family:monospace; direction:ltr">${esc(pid)}</strong>
            <span style="color:var(--text-muted)"> · ${team ? `צוות ${Number(team)}` : 'לא נמצא באירוע'}</span></span>
          <span>${items.length} ${items.length === 1 ? 'ראיון' : 'ראיונות'} ${open ? '▴' : '▾'}</span>
        </button>${details ? `<div style="margin-top:6px">${details}</div>` : ''}</div>`;
    }).join('');
  }

  function subscribeAdmin() {
    const eventId = getEventId();
    if (!isAdmin() || !eventId || eventId === allEvent) return;
    unsubscribeAll?.();
    allEvent = eventId;
    all = [];
    repository.teamOfMap(eventId).then(map => { teamOf = map; renderAdmin(); }).catch(() => {});
    unsubscribeAll = repository.subscribeAll(eventId, value => { all = value; renderAdmin(); },
      error => showToast('טעינת כל הראיונות נכשלה: ' + (error?.message || error), 'error'));
  }

  function setState(text) { $('.interview-state').textContent = text; }

  function renderSheet() {
    $('.interview-num').textContent = current.participantId;
    setState(current.created ? 'ראיון חדש' : 'ראיון קיים — אפשר לעדכן');
    body.innerHTML = `
      <div class="sn-param">
        <div class="sn-param-head"><span class="sn-param-name">📷 טופס בכתב יד</span>
          <span class="sn-param-hint">עד ${MAX_IMAGES} תמונות · התמונות לא נשמרות</span></div>
        <label class="btn btn-ghost" style="display:flex; justify-content:center; min-height:48px; align-items:center; cursor:pointer">
          📷 צלם / בחר תמונה של הטופס
          <input type="file" class="interview-scan" accept="image/*" capture="environment" multiple hidden>
        </label>
        <div class="interview-scan-status" style="font-size:13px; margin-top:8px" role="status" aria-live="polite"></div>
      </div>
      ${INTERVIEW_FIELDS.map(field => `
        <div class="sn-param">
          <div class="sn-param-head"><span class="sn-param-name">${esc(field.label)}</span>
            ${field.hint ? `<span class="sn-param-hint">${esc(field.hint)}</span>` : ''}</div>
          <textarea class="form-input interview-field" data-key="${esc(field.key)}" rows="2" maxlength="4000"
            style="width:100%; font-family:inherit; resize:vertical">${esc(current.fields[field.key])}</textarea>
        </div>`).join('')}
      <div class="sn-param">
        <div class="sn-param-head"><span class="sn-param-name">${esc(INTERVIEW_SCORE_LABEL)}</span>
          <span class="sn-param-hint">רשות · לחיצה שנייה מנקה</span></div>
        <div class="sn-score-row">${[1, 2, 3, 4, 5, 6, 7].map(score =>
          `<button type="button" class="sn-score-btn ${current.score === score ? 'selected' : ''}" data-score="${score}">${score}</button>`).join('')}</div>
      </div>
      ${current.created ? '' : '<button type="button" class="btn btn-ghost interview-delete" style="color:var(--danger); margin-top:4px">🗑 מחק את הראיון</button>'}`;
    body.querySelectorAll('.interview-field').forEach(autoGrow);
  }

  function autoGrow(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight + 2, 420)}px`;
  }

  const sheetHistory = createSheetHistory({ key: 'interviewSheet', onUserBack: () => close({ force: false }) });
  function setOpen(open) {
    const wasOpen = sheet.style.display !== 'none';
    sheet.style.display = open ? 'flex' : 'none';
    $('.interview-backdrop').hidden = !open;
    document.body.classList.toggle('eval-sheet-open', open);
    if (open && !wasOpen) sheetHistory.opened(() => sheet.style.display !== 'none');
    if (!open && wasOpen) sheetHistory.closed();
  }

  async function open(participantId) {
    const id = normalizeParticipantNumber(participantId);
    const error = $('.interview-number-error');
    if (!id) { error.textContent = 'הקלד מספר משתתף (ספרות בלבד).'; error.hidden = false; return; }
    error.hidden = true;
    const known = mine.find(item => item.participantId === id);
    let existing = known || null;
    if (!existing) {
      try { existing = await repository.get(getEventId(), id); } catch (_) { existing = null; }
    }
    current = {
      participantId: id, created: !existing,
      fields: normalizeInterviewFields(existing?.fields), score: existing?.score ?? null, dirty: false
    };
    renderSheet();
    setOpen(true);
    body.scrollTop = 0;
    $('.interview-number').value = '';
  }

  function close({ force = true } = {}) {
    if (!current) { setOpen(false); return; }
    if (current.dirty && !force && !confirm('יש שינויים שלא נשמרו. לסגור בלי לשמור?')) {
      sheetHistory.opened(() => sheet.style.display !== 'none');   // "חזור" בוטל — מחזירים את הרשומה
      return;
    }
    current = null;
    document.activeElement?.blur?.();
    setOpen(false);
  }

  async function save() {
    if (!current) return;
    const button = $('.interview-save');
    const hasContent = current.score != null || Object.values(current.fields).some(text => text.trim());
    if (!hasContent) { showToast('הראיון ריק — אין מה לשמור.', 'error'); return; }
    button.disabled = true;
    try {
      // נשמר במכשיר מיד ונשלח לשרת ברקע; לא מחכים לשרת כדי לא להיתקע בלי קליטה
      repository.save(getEventId(), current, { created: current.created })
        .catch(error => showToast('הראיון לא נשמר בשרת: ' + (error?.message || error), 'error'));
      showToast(`ראיון ${current.participantId} נשמר.`, 'success');
      current.dirty = false;
      close();
    } finally {
      button.disabled = false;
    }
  }

  async function scan(files) {
    if (!current || scanning) return;
    const list = [...files].filter(file => /^image\//.test(file.type)).slice(0, MAX_IMAGES);
    if (!list.length) return;
    const status = body.querySelector('.interview-scan-status');
    const pid = current.participantId;
    scanning = true;
    try {
      status.textContent = `⏳ מכין ${list.length} תמונות…`;
      const [{ compressImageForReading }, { readInterviewForm }] = await Promise.all([
        import('./image-compress.js'), import('./interview-ai.js')
      ]);
      const images = [];
      for (const file of list) images.push(await compressImageForReading(file));
      const kb = Math.round(images.reduce((sum, image) => sum + image.bytes, 0) / 1024);
      status.textContent = `⏳ קורא את הטופס (${kb}KB)…`;
      const result = await readInterviewForm(images, undefined, {
        onAttempt: (model, index) => {
          if (index > 0) status.textContent = `⏳ המודל הקודם הגיע למכסה — קורא עם מודל גיבוי (${model})…`;
        }
      });
      if (!current || current.participantId !== pid) return;
      current.fields = mergeExtracted(readFields(), result.fields);
      if (current.score == null && result.score != null) current.score = result.score;
      current.dirty = true;
      renderSheet();
      const filled = Object.values(result.fields).filter(text => text.trim()).length;
      const numberNote = result.participantNumber && result.participantNumber !== pid
        ? ` ⚠ בטופס כתוב מספר ${result.participantNumber}, והראיון פתוח למספר ${pid} — ודא שזה הטופס הנכון.` : '';
      body.querySelector('.interview-scan-status').textContent =
        `✓ מולאו ${filled} שדות מהטופס. בדוק ותקן לפני השמירה.${numberNote}` +
        (result.fallback ? ` (נקרא במודל גיבוי ${result.model} — בדוק בעיון)` : '');
    } catch (error) {
      const target = body.querySelector('.interview-scan-status');
      if (target) target.textContent = '⚠ ' + (error?.message || error);
    } finally {
      scanning = false;
    }
  }

  function readFields() {
    const fields = { ...current.fields };
    body.querySelectorAll('.interview-field').forEach(textarea => { fields[textarea.dataset.key] = textarea.value; });
    return fields;
  }

  $('.interview-open').addEventListener('click', () => open($('.interview-number').value));
  $('.interview-number').addEventListener('keydown', event => { if (event.key === 'Enter') open(event.target.value); });
  $('.interview-list').addEventListener('click', event => {
    const button = event.target.closest('[data-pid]');
    if (button) open(button.dataset.pid);
  });
  $('.interview-backdrop').addEventListener('click', () => close({ force: false }));
  $('.interview-close').addEventListener('click', () => close({ force: false }));
  $('.interview-save').addEventListener('click', save);
  body.addEventListener('input', event => {
    if (!current || !event.target.classList.contains('interview-field')) return;
    current.fields[event.target.dataset.key] = event.target.value;
    current.dirty = true;
    autoGrow(event.target);
  });
  body.addEventListener('change', event => {
    if (event.target.classList.contains('interview-scan')) { scan(event.target.files); event.target.value = ''; }
  });
  body.addEventListener('click', async event => {
    const scoreButton = event.target.closest('[data-score]');
    if (scoreButton && current) {
      current.fields = readFields();
      const score = Number(scoreButton.dataset.score);
      current.score = current.score === score ? null : score;
      current.dirty = true;
      body.querySelectorAll('[data-score]').forEach(button =>
        button.classList.toggle('selected', Number(button.dataset.score) === current.score));
      return;
    }
    if (event.target.closest('.interview-delete') && current) {
      if (!confirm(`למחוק את הראיון של משתתף ${current.participantId}? אי אפשר לשחזר.`)) return;
      const pid = current.participantId;
      repository.remove(getEventId(), pid).catch(error => showToast('המחיקה נכשלה: ' + (error?.message || error), 'error'));
      showToast(`ראיון ${pid} נמחק.`, 'success');
      current.dirty = false;
      close();
    }
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && current) close({ force: false }); });

  function subscribe() {
    const eventId = getEventId();
    if (eventId === subscribedEvent) return;
    unsubscribe?.();
    subscribedEvent = eventId;
    mine = [];
    if (!eventId) return;
    unsubscribe = repository.subscribeMine(eventId, value => { mine = value; renderList(); },
      error => showToast('טעינת הראיונות נכשלה: ' + (error?.message || error), 'error'));
  }

  $('.interview-admin-search').addEventListener('input', renderAdmin);
  $('.interview-admin-list').addEventListener('click', event => {
    const button = event.target.closest('[data-admin-pid]');
    if (!button) return;
    const pid = button.dataset.adminPid;
    if (expanded.has(pid)) expanded.delete(pid); else expanded.add(pid);
    renderAdmin();
  });

  return {
    show() {
      container.hidden = false;
      subscribe();
      renderList();
      $('.interview-admin').hidden = !isAdmin();
      if (isAdmin()) { subscribeAdmin(); renderAdmin(); }
    },
    hide() { if (current) close({ force: false }); if (!current) container.hidden = true; }
  };
}
