/* ---------- Subtask ----------
 * Tugas lama: setiap perubahan subtask (tambah, ganti nama, centang, hapus) LANGSUNG tersimpan sebagai operasi
 * kecil per subtask (berdasarkan id), jadi dua perangkat yang mencentang subtask berbeda tidak saling menimpa.
 * Tugas baru: subtask dikumpulkan dulu di S.newSubs lalu ikut tersimpan saat tugas dibuat. */
import { $, A, actions, esc, expose, icon, on, S, segBar, STATUS_COLOR, t } from './core.js';
import { mutate, toast, todayStr } from './sync.js';
import { renderMain, setHTML } from './render.js';
import { setStatus, taskById } from './tasks.js';
import { closeLinkPop } from './links.js';

const getSubs = t => (t && Array.isArray(t.subtasks) ? t.subtasks : []);
const realSubs = t => getSubs(t).filter(s => (s.title || '').trim());
const subStats = t => { const r = realSubs(t); return { n: r.length, d: r.filter(s => s.done).length }; };
const newSubId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 10);
const formSubs = () => S.editing ? getSubs(taskById(S.editing)) : (S.newSubs || []);

function renderSubs() {
  const subs = formSubs(), { n, d } = subStats({ subtasks: subs });
  setHTML($('#subs'), subs.map(s => `<div class="sub-row${s.done ? ' done' : ''}" id="sub-${s.id}">
    <input type="checkbox" class="check" ${s.done ? 'checked' : ''}${on('change', ['subToggle', s.id, A.checked])} aria-label="${t('subtasks.markDone')}">
    <input class="sub-title" value="${esc(s.title || '')}" placeholder="${t('subtasks.placeholder')}" autocomplete="off" spellcheck="false"
     ${on('input', ['subTyping', s.id, A.value])}${on('keydown', ['subKey', A.event, s.id])}${on('paste', ['subPaste', A.event, s.id])}${on('blur', ['subBlur', s.id, A.value])}>
    <button type="button" class="btn lk-btn"${on('click', ['subRemove', s.id])} title="${t('subtasks.delete')}">${icon('i-x')}</button>
  </div>`).join(''));
  $('#subProg').textContent = n ? t('subtasks.progress', { d, n }) : '';
  $('#subHead').style.display = n ? '' : 'none';
  updateTabCounts();
  $('#subBarWrap').style.display = n ? '' : 'none';
  const st = S.editing ? (taskById(S.editing) || {}).status : $('#form form').status.value;
  setHTML($('#subBarWrap'), n ? segBar(d, n, STATUS_COLOR[st]) : '');
}
const subT = {}; // ketikan judul subtask → disimpan setelah jeda (per subtask, tercatat untuk tugas mana)
function subTyping(sid, v) {
  if (!S.editing) { const s = S.newSubs.find(x => x.id === sid); if (s) s.title = v; return; }
  clearTimeout(subT[sid] && subT[sid].timer);
  const task = S.editing;
  subT[sid] = { task, v, timer: setTimeout(() => subFlush(sid), 500) };
}
function subFlush(sid) {
  const p = subT[sid]; if (!p) return;
  clearTimeout(p.timer); delete subT[sid];
  const s = getSubs(taskById(p.task)).find(x => x.id === sid);
  if (s && s.title !== p.v) mutate('task', p.task, { t: 'subTitle', id: sid, title: p.v });
}
function subBlur(sid, v) {
  subFlush(sid);
  if (!v.trim() && formSubs().some(s => s.id === sid)) subRemove(sid); // baris kosong ditinggalkan → hapus
}
function subAdd(afterId, focus, title = '') {
  const s = { id: newSubId(), title, done: false };
  if (!S.editing) { const a = S.newSubs, j = a.findIndex(x => x.id === afterId); j >= 0 ? a.splice(j + 1, 0, s) : a.push(s); }
  else mutate('task', S.editing, { t: 'sub+', s, after: afterId || null });
  renderSubs();
  if (focus) { const el = $('#sub-' + s.id + ' .sub-title'); if (el) el.focus(); }
  return s.id;
}
function subRemove(sid) {
  if (subT[sid]) { clearTimeout(subT[sid].timer); delete subT[sid]; }
  if (!S.editing) S.newSubs = S.newSubs.filter(s => s.id !== sid);
  else mutate('task', S.editing, { t: 'sub-', id: sid });
  renderSubs();
}
function subToggle(sid, done) {
  if (!S.editing) { const s = S.newSubs.find(x => x.id === sid); if (s) s.done = done; return renderSubs(); }
  setSubDone(S.editing, sid, done);
}
function subKey(e, sid) {
  const inp = e.target, row = inp.closest('.sub-row');
  if (e.key === 'Enter') { // baris baru di bawahnya (bukan submit form)
    e.preventDefault();
    if (!inp.value.trim()) return;
    subFlush(sid); subAdd(sid, true);
  } else if (e.key === 'Backspace' && !inp.value) { // baris kosong → hapus, pindah ke baris sebelumnya
    e.preventDefault();
    const prev = row.previousElementSibling && row.previousElementSibling.querySelector('.sub-title');
    subRemove(sid);
    if (prev) { prev.focus(); prev.setSelectionRange(prev.value.length, prev.value.length); }
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    const sib = e.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
    const el = sib && sib.querySelector('.sub-title');
    if (el) { e.preventDefault(); el.focus(); }
  }
}
/** Tempel beberapa baris (mis. checklist dari brief) → jadi beberapa subtask; tanda "-", "1.", "[ ]" dibuang. */
function subPaste(e, sid) {
  const lines = (e.clipboardData.getData('text') || '').split(/\r?\n/)
    .map(l => l.replace(/^\s*(?:[-*•–]|\d+[.)]|\[[ xX]?\])\s*/, '').trim()).filter(Boolean);
  if (lines.length < 2) return;
  e.preventDefault();
  const inp = e.target;
  if (!inp.value.trim()) { inp.value = lines.shift(); subTyping(sid, inp.value); subFlush(sid); }
  let after = sid;
  for (const l of lines) after = subAdd(after, false, l);
  const last = $('#sub-' + after + ' .sub-title'); if (last) last.focus();
}

/** Centang/batal centang satu subtask (dari panel atau dari kartu). */
function setSubDone(taskId, sid, done) {
  mutate('task', taskId, { t: 'subDone', id: sid, done, at: todayStr() });
  const task = taskById(taskId), { n, d } = subStats(task);
  if (done && n && d === n && task.status !== 'Selesai')
    toast(t('subtasks.allDone'), { label: t('subtasks.moveToDone'), fn: () => setStatus(taskId, 'Selesai') });
}

/* Tambah subtask langsung dari kartu Board */
function cardSubOpen(id) {
  S.cardAdd = id; renderMain();
  const el = $('#tcadd-' + id); if (el) el.focus();
}
function cardSubAdd(id, input) {
  const v = input.value.trim();
  if (!v || !taskById(id)) return false;
  input.value = '';
  cardSubAdd.busy = true; // kartu digambar ulang (checklist muncul) → kolom bisa berpindah; jangan anggap selesai
  mutate('task', id, { t: 'sub+', s: { id: newSubId(), title: v, done: false }, after: null }); // after: null → di akhir daftar
  cardSubAdd.busy = false;
  if (S.cardAdd === id) { const el = $('#tcadd-' + id); if (el && document.activeElement !== el) el.focus(); }
  return true;
}
function cardSubKey(e, id) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.target.value = ''; return e.target.blur(); }
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  if (!cardSubAdd(id, e.target)) e.target.blur(); // Enter di kolom kosong = selesai
}
function cardSubBlur(input, id) {
  if (S.cardAdd !== id || cardSubAdd.busy) return;
  S.cardAdd = null;
  cardSubAdd(id, input);                  // ketikan yang belum di-Enter tetap disimpan
  setTimeout(renderMain);
}

/* Popover checklist dari kartu Board */
function placePop(pop, btn) {
  const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  pop.style.top = (r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px';
}
function openSubPop(btn, id) {
  const pop = $('#subPop');
  if (pop.style.display === 'block' && pop.dataset.for === id) return closeSubPop();
  closeLinkPop();
  pop.dataset.for = id;
  pop.style.display = 'block';
  renderSubPop(id);
  placePop(pop, btn);
}
function renderSubPop(id) {
  const t = taskById(id), pop = $('#subPop');
  if (!t || !realSubs(t).length) return closeSubPop();
  const subs = realSubs(t), { n, d } = subStats(t);
  setHTML(pop, `<div class="sp-head"><span>${esc(t.title)}</span><b>${d}/${n}</b></div>
    ${segBar(d, n, STATUS_COLOR[t.status])}
    <div class="sp-list">${subs.map(s => `<label class="sp-row${s.done ? ' done' : ''}" id="sp-${s.id}">
      <input type="checkbox" class="check" ${s.done ? 'checked' : ''}${on('change', ['setSubDone', id, s.id, A.checked])}>
      <span>${esc(s.title)}</span></label>`).join('')}</div>`);
}
function closeSubPop() { const p = $('#subPop'); p.style.display = 'none'; p.dataset.for = ''; }
document.addEventListener('mousedown', e => { if (!e.target.closest('#subPop, .tc-subs, .tc-more')) closeSubPop(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSubPop(); });
addEventListener('resize', closeSubPop);
document.addEventListener('scroll', e => { if (!(e.target instanceof Element && e.target.closest('#subPop'))) closeSubPop(); }, true);

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({ cardSubBlur, cardSubKey, cardSubOpen, openSubPop, setSubDone, subAdd, subBlur, subKey, subPaste, subRemove, subToggle, subTyping });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { renderSubs, subTyping, subFlush, subBlur, subAdd, subRemove, subToggle, subKey, subPaste, setSubDone, cardSubOpen, cardSubAdd, cardSubKey, cardSubBlur, placePop, openSubPop, renderSubPop, closeSubPop, getSubs, realSubs, subStats, newSubId, formSubs, subT };
expose({ renderSubs: () => renderSubs, subTyping: () => subTyping, subFlush: () => subFlush, subBlur: () => subBlur, subAdd: () => subAdd, subRemove: () => subRemove, subToggle: () => subToggle, subKey: () => subKey, subPaste: () => subPaste, setSubDone: () => setSubDone, cardSubOpen: () => cardSubOpen, cardSubAdd: () => cardSubAdd, cardSubKey: () => cardSubKey, cardSubBlur: () => cardSubBlur, placePop: () => placePop, openSubPop: () => openSubPop, renderSubPop: () => renderSubPop, closeSubPop: () => closeSubPop, getSubs: () => getSubs, realSubs: () => realSubs, subStats: () => subStats, newSubId: () => newSubId, formSubs: () => formSubs, subT: () => subT });
