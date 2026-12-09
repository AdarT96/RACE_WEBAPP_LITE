// =====================================================
//  summary-evaluation-ui.js — מסך "📋 הערכה מסכמת"
// =====================================================
// רשת המספרים של הצוות; לחיצה פותחת את אותו חלון הערכה (bottom sheet) של
// התחנות, עם "✓ סיום" ו"הבא בלי הערכה ←". כל לחיצה נשמרת מיד במכשיר.
// "חזור" של הטלפון סוגר את החלון ולא יוצא מהמסך.

import { summaryEntryHasData, summaryFields, toggleSummaryScore, normalizeSummaryEntry } from './summary-sheet-model.js';
import { createSheetHistory } from './sheet-history.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

export function mountSummaryEvaluation(container, deps) {
  const { repository, getEventId, getTeam, getParticipants, isWithdrawn, getFormationTypeId, showToast } = deps;
  let entries = {};
  let selected = null;
  let unsubscribe = null;
  let subscribedKey = '';
  let noteTimer = null;

  container.innerHTML = `
    <div class="section-title-group" style="margin-bottom:8px">
      <span class="section-kicker">לכל הגיבוש · לא קשור לתחנה</span>
      <h2>📋 הערכה מסכמת</h2>
    </div>
    <p class="summary-help" style="font-size:12px; color:var(--text-muted); margin:0 0 12px">
      מידת ההתאמה לתפקיד, פעם אחת לכל מתגבש, בכל שלב בגיבוש — אפשר לעדכן עד הסוף.
      נקודה ירוקה = כבר נתת הערכה. מתגבש שפרש מסומן בקו.</p>
    <div class="summary-info" style="font-size:12px; margin-bottom:8px"></div>
    <div class="note-picker-grid summary-picker"></div>
    <div class="summary-empty" style="text-align:center; padding:16px; color:var(--text-muted)" hidden>אין מתגבשים בצוות.</div>
    <div class="eval-sheet-backdrop summary-backdrop" hidden></div>
    <div class="eval-sheet summary-sheet" role="dialog" aria-modal="true" style="display:none">
      <div class="eval-sheet-head">
        <strong class="eval-sheet-num summary-num"></strong>
        <div class="eval-sheet-meta"><b>📋 הערכה מסכמת</b><span class="eval-sheet-saved summary-saved">כל לחיצה נשמרת מיד</span></div>
      </div>
      <div class="eval-sheet-body summary-body"></div>
      <div class="eval-sheet-foot">
        <button type="button" class="btn eval-sheet-next summary-next">הבא בלי הערכה ←</button>
        <button type="button" class="btn eval-sheet-done summary-done">✓ סיום</button>
      </div>
    </div>`;
  const $ = selector => container.querySelector(selector);
  const picker = $('.summary-picker');
  const sheet = $('.summary-sheet');
  const backdrop = $('.summary-backdrop');
  const body = $('.summary-body');

  function participants() {
    return (getParticipants() || []).map(String).filter(Boolean).sort((a, b) => Number(a) - Number(b));
  }

  function renderGrid() {
    const ids = participants();
    $('.summary-empty').hidden = ids.length > 0;
    const done = ids.filter(pid => summaryEntryHasData(entries[pid])).length;
    $('.summary-info').textContent = ids.length ? `${done} מתוך ${ids.length} עם הערכה מסכמת` : '';
    picker.style.setProperty('--participant-columns', String(Math.min(5, Math.max(4, Math.ceil(Math.sqrt(ids.length || 1))))));
    picker.innerHTML = ids.map(pid => {
      const classes = ['note-picker-btn'];
      if (summaryEntryHasData(entries[pid])) classes.push('has-data');
      if (pid === selected) classes.push('selected');
      const out = isWithdrawn(pid);
      return `<button type="button" class="${classes.join(' ')}" data-pid="${esc(pid)}"
        ${out ? 'style="opacity:.45; text-decoration:line-through" title="פרש"' : ''}>${esc(pid)}</button>`;
    }).join('');
  }

  function scoreRow(key, value) {
    return `<div class="sn-score-row">${[1, 2, 3, 4, 5, 6, 7].map(score =>
      `<button type="button" class="sn-score-btn ${value === score ? 'selected' : ''}" data-key="${key}" data-score="${score}">${score}</button>`
    ).join('')}</div>`;
  }

  function renderSheet() {
    if (!selected) return;
    const entry = normalizeSummaryEntry(entries[selected]);
    $('.summary-num').textContent = selected;
    const noteFocused = document.activeElement?.classList?.contains('summary-note');
    const fieldsHtml = summaryFields(getFormationTypeId()).map(field => `
      <div class="sn-param">
        <div class="sn-param-head"><span class="sn-param-name">${esc(field.label)}</span>
          <span class="sn-param-hint">ציון 1–7 · לחיצה שנייה מנקה</span></div>
        ${scoreRow(field.key, entry[field.key])}
      </div>`).join('');
    if (noteFocused) {
      // לא בונים מחדש תיבה שהמשתמש מקליד בה
      body.querySelectorAll('.sn-param').forEach(element => element.remove());
      body.insertAdjacentHTML('afterbegin', fieldsHtml);
      return;
    }
    body.innerHTML = `${fieldsHtml}
      <div class="sn-param">
        <div class="sn-param-head"><span class="sn-param-name">הערה מסכמת</span><span class="sn-param-hint">רשות</span></div>
        <textarea class="form-input summary-note" rows="2" maxlength="1000" placeholder="נימוק קצר…"
          style="width:100%; font-family:inherit">${esc(entry.note)}</textarea>
      </div>`;
  }

  function flashSaved() {
    const saved = $('.summary-saved');
    saved.textContent = '✓ נשמר';
    saved.classList.add('just-saved');
    clearTimeout(saved.resetTimer);
    saved.resetTimer = setTimeout(() => { saved.textContent = 'כל לחיצה נשמרת מיד'; saved.classList.remove('just-saved'); }, 1000);
  }

  function save(pid, entry) {
    entries = { ...entries, [pid]: entry };
    renderGrid();
    repository.save(getEventId(), getTeam(), pid, entry)
      .catch(error => showToast('ההערכה המסכמת לא נשמרה: ' + (error?.message || error), 'error'));
    flashSaved();
  }

  const sheetHistory = createSheetHistory({ key: 'summarySheet', onUserBack: () => close() });
  function setOpen(open) {
    const wasOpen = sheet.style.display !== 'none';
    sheet.style.display = open ? 'flex' : 'none';
    backdrop.hidden = !open;
    document.body.classList.toggle('eval-sheet-open', open);
    if (open && !wasOpen) sheetHistory.opened(() => sheet.style.display !== 'none');
    if (!open && wasOpen) sheetHistory.closed();
  }

  function open(pid) {
    selected = String(pid);
    renderGrid();
    renderSheet();
    setOpen(true);
    body.scrollTop = 0;
  }

  function close() {
    flushNote();
    selected = null;
    document.activeElement?.blur?.();
    setOpen(false);
    renderGrid();
  }

  function flushNote() {
    clearTimeout(noteTimer);
    const textarea = body.querySelector('.summary-note');
    if (!selected || !textarea) return;
    const current = normalizeSummaryEntry(entries[selected]);
    if (textarea.value !== current.note) save(selected, { ...current, note: textarea.value });
  }

  picker.addEventListener('click', event => {
    const button = event.target.closest('[data-pid]');
    if (button) open(button.dataset.pid);
  });
  body.addEventListener('click', event => {
    const button = event.target.closest('[data-score]');
    if (!button || !selected) return;
    save(selected, toggleSummaryScore(entries[selected], button.dataset.key, Number(button.dataset.score)));
    renderSheet();
  });
  body.addEventListener('input', event => {
    if (!event.target.classList.contains('summary-note')) return;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(flushNote, 800);
  });
  body.addEventListener('focusout', event => { if (event.target.classList.contains('summary-note')) flushNote(); });
  backdrop.addEventListener('click', close);
  $('.summary-done').addEventListener('click', close);
  $('.summary-next').addEventListener('click', () => {
    flushNote();
    const ids = participants().filter(pid => !isWithdrawn(pid));
    const start = ids.indexOf(selected);
    const next = [...ids.slice(start + 1), ...ids.slice(0, Math.max(start, 0))]
      .find(pid => !summaryEntryHasData(entries[pid]));
    if (!next) { showToast('לכל המתגבשים כבר יש הערכה מסכמת ✓', 'success'); close(); return; }
    open(next);
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && selected) close(); });

  function subscribe() {
    const eventId = getEventId();
    const team = getTeam();
    const key = eventId && team ? `${eventId}|${team}` : '';
    if (key === subscribedKey) return;
    unsubscribe?.();
    unsubscribe = null;
    subscribedKey = key;
    entries = {};
    if (!key) return;
    unsubscribe = repository.subscribe(eventId, team, value => {
      entries = value;
      renderGrid();
      if (selected) renderSheet();
    }, error => showToast('טעינת ההערכה המסכמת נכשלה: ' + (error?.message || error), 'error'));
  }

  return {
    show() { container.hidden = false; subscribe(); renderGrid(); },
    hide() { if (selected) close(); container.hidden = true; },
    refresh() { subscribe(); renderGrid(); if (selected) renderSheet(); }
  };
}
