/* ---------- Tugas rutin (mingguan / bulanan) ----------
   Template disimpan sebagai baris terenkripsi kind 'recur' { title, client, type, priority, freq, day, start, end,
   notes, checklist[], from, last, rev, paused }. Untuk setiap jadwal yang jatuh tempo dibuat TUGAS BIASA
   (id tetap: rt-<template>-<tanggal>-<rev>) → otomatis tampil di Board, List, Kalender & Jadwal, bisa dicentang,
   diberi subtask/komentar seperti tugas lain. Jadwal yang lebih jauh tampil sebagai pratinjau putus-putus di Kalender/Jadwal.
   Aman dari balapan antar perangkat: id tetap (insert ganda = konflik, bukan duplikat) + penanda `last`. */

import { $, A, actions, esc, expose, fmtDate, icon, L, on, S, statusIcon, t, ymd } from './core.js';
import { addDays, encKey } from './crypto.js';
import { active } from './domain.js';
import { getLinks } from './ops.js';
import { DB, SY, mutate, newId, toast, todayStr } from './sync.js';
import { evId, gcal, syncTaskToCalendar } from './gcal.js';
import { RC_PILL, recurPill, renderMain, setHTML } from './render.js';
import { defaultClient, inScope } from './folders.js';
import { ensureClient, updateTask } from './tasks.js';
import { ATT, attBusy, attDeleteObjects, attLinkClose, attLinks, getFiles, renderAttach } from './links.js';
import { getSubs, newSubId } from './subtasks.js';
import { autoGrow } from './forms.js';
import { MONTHS, P, SELECT_OPTIONS, closePop, longDate, refreshPickers } from './picker.js';
import { askConfirm } from './ws-ui.js';

const DAY_NAMES = [t('recur.days.mon'), t('recur.days.tue'), t('recur.days.wed'), t('recur.days.thu'), t('recur.days.fri'), t('recur.days.sat'), t('recur.days.sun')];
const recurs = () => DB.recurs || [];
const recurById = id => recurs().find(r => r._id === id);
const monthLast = (y, m) => new Date(y, m + 1, 0).getDate();

/** Semua tanggal jadwal template r di antara a..b (inklusif, 'YYYY-MM-DD'). */
function occurrences(r, a, b) {
  const out = [];
  if (!r || a > b) return out;
  if (r.freq === 'weekly') {
    const d = new Date(a + 'T00:00');
    d.setDate(d.getDate() + ((+r.day - 1) - (d.getDay() + 6) % 7 + 7) % 7); // hari pertama yang cocok ≥ a
    for (let s = ymd(d); s <= b; s = addDays(s, 7)) out.push(s);
  } else {
    const d = new Date(a.slice(0, 7) + '-01T00:00');
    for (let i = 0; i < 400; i++, d.setMonth(d.getMonth() + 1)) {
      const y = d.getFullYear(), m = d.getMonth(), L = monthLast(y, m);
      const s = ymd(new Date(y, m, r.day === 'last' ? L : Math.min(+r.day, L)));
      if (s > b) break;
      if (s >= a) out.push(s);
    }
  }
  return out;
}
/** Jadwal berikutnya pada/sesudah tanggal ds. */
const nextOcc = (r, ds) => occurrences(r, ds, addDays(ds, r.freq === 'weekly' ? 6 : 62))[0];
function periodStart(r, ds) {
  if (r.freq === 'weekly') { const d = new Date(ds + 'T00:00'); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return ymd(d); }
  return ds.slice(0, 7) + '-01';
}
function recurLabel(r) {
  const when = r.freq === 'weekly' ? t('recur.everyWeekday', { day: DAY_NAMES[+r.day - 1] }) : r.day === 'last' ? t('recur.monthEnd') : t('recur.monthDay', { day: r.day });
  return when + (r.start ? ' · ' + r.start + (r.end ? '–' + r.end : '') : '');
}
const instancesOf = id => DB.tasks.filter(t => t.recur === id);

/** Buat tugas untuk jadwal yang sudah tiba: dari awal periode ini sampai jadwal terdekat ≥ hari ini.
    (Jadwal yang terlewat lebih lama tidak ditumpuk; tugas yang sudah dihapus tidak dibuat ulang.) */
let recurBusy = false;
function ensureRecurring() {
  if (recurBusy || !encKey) return;
  recurBusy = true;
  try {
    const today = todayStr();
    for (const r of recurs()) {
      if (r.paused || !r.freq || !r.day) continue;
      const next = nextOcc(r, today); if (!next) continue;
      const from = [r.from || today, periodStart(r, today), r.last ? addDays(r.last, 1) : ''].sort().pop();
      const dates = occurrences(r, from, next);
      if (!dates.length) continue;
      const have = new Set(instancesOf(r._id).map(t => t.recurDate));
      for (const d of dates) if (!have.has(d)) makeInstance(r, d);
      mutate('recur', r._id, { t: 'set', f: { last: dates[dates.length - 1] } });
    }
  } finally { recurBusy = false; }
}
function makeInstance(r, d) {
  const id = 'rt-' + r._id + '-' + d + '-' + (r.rev || 0);
  if (SY.base[id] || (SY.queue[id] || []).length) return; // sudah ada / sudah pernah dihapus
  const obj = { id, title: r.title, client: r.client || '', type: r.type || 'Desain', priority: r.priority || 'Sedang', status: 'To Do',
    notes: r.notes || '', deadline: d, date: r.start ? d : '', start: r.start || '', end: r.start ? r.end || '' : '',
    subtasks: (r.checklist || []).filter(Boolean).map(t => ({ id: newSubId(), title: t, done: false })),
    files: (r.files || []).map(f => ({ ...f })), links: (r.links || []).map(l => ({ ...l })), // lampiran template ikut (file dipakai bersama)
    createdAt: todayStr(), doneAt: '', recur: r._id, recurFreq: r.freq, recurDate: d };
  mutate('task', id, { t: 'create', obj });
  syncTaskToCalendar(id);
}

/** Hapus acara Google Calendar milik tugas (sama seperti saat tugas dihapus). */
function gcalDrop(t) {
  if (!gcal.connected) return;
  if (t.eventId || (t.date && t.start)) gcal.del(t.eventId || evId(t, 'ev')).catch(() => {});
  if (t.deadlineEventId || t.deadline) gcal.del(t.deadlineEventId || evId(t, 'dl')).catch(() => {});
}

/** Pratinjau jadwal yang belum dibuat (untuk Kalender & Jadwal). */
function recurGhosts(ds) {
  const out = [];
  for (const r of recurs()) {
    if (r.paused || !r.freq || ds < (r.from || '') || ds <= (r.last || '')) continue;
    if (!inScope(r.client)) continue;
    if (occurrences(r, ds, ds).length && !instancesOf(r._id).some(t => t.recurDate === ds)) out.push(r);
  }
  return out;
}

/* ---------- View "Rutin" ---------- */
function renderRecur() {
  const list = recurs().filter(r => inScope(r.client)), today = todayStr();
  const q = S.q.trim().toLowerCase();
  const shown = list.filter(r => !q || [r.title, r.client, r.notes].join(' ').toLowerCase().includes(q));
  const head = `<div class="rc-intro">${t('recur.intro')}</div>`;
  if (!list.length) return head + `<div class="empty rc-empty">${icon('i-routine')}<b>${t('recur.emptyTitle')}</b>
    <span>${t('recur.emptyHint')}</span>
    <button class="btn primary"${on('click', ['openRecurForm'])}>${icon('i-plus')}${t('recur.newRecurringTask')}</button></div>`;
  // dua kolom berdampingan: Mingguan (biru) | Bulanan (ungu)
  const col = (freq, label, empty, tip) => {
    const rs = shown.filter(r => r.freq === freq).sort((a, b) => (nextOcc(a, today) || '').localeCompare(nextOcc(b, today) || ''));
    const cls = freq === 'weekly' ? 'rc-wk' : 'rc-mo';
    return `<section class="rc-col ${cls}">
      <div class="rc-col-head">${recurIcon(freq)}<span>${label}</span><span class="n">${rs.length}</span>
        <button${on('click', ['openRecurForm', null, freq])} title="${tip}">${icon('i-plus')}</button></div>
      <div class="rc-col-body">${rs.length ? rs.map(r => recurRow(r, today)).join('')
        : `<div class="rc-col-empty">${q ? t('recur.noMatches') : empty}</div>`}</div>
      <button class="add-new"${on('click', ['openRecurForm', null, freq])}>${icon('i-plus')}${t('recur.add')}</button>
    </section>`;
  };
  return head + `<div class="rc-cols">${col('weekly', t('recur.weekly'), t('recur.noWeekly'), t('recur.newWeekly'))}${col('monthly', t('recur.monthly'), t('recur.noMonthly'), t('recur.newMonthly'))}</div>`;
}
/** Ikon Rutin berwarna: biru = mingguan, ungu = bulanan. */
const recurIcon = freq => `<span class="rc-ic2 ${freq === 'weekly' ? 'rc-wk' : 'rc-mo'}">${icon('i-routine')}</span>`;
function recurRow(r, today) {
  const n = (r.checklist || []).filter(Boolean).length, na = getFiles(r).length + getLinks(r).length;
  return `<div class="lrow rcrow${r.paused ? ' paused' : ''}"${on('click', ['openRecurForm', r._id])}>
    <span class="r-main"><span class="r-title">${esc(r.title)}${r.paused ? `<span class="tag gray">${t('recur.paused')}</span>` : ''}</span>
      <span class="r-det">${esc([recurLabel(r), r.client, n ? t('recur.checklistN', { n }) : '', na ? t('recur.attachN', { n: na }) : ''].filter(Boolean).join(' · '))}</span>
      ${recurTrail(r, today)}</span>
  </div>`;
}
/** Jejak jadwal di kartu Rutin: 3 jadwal terakhir yang sudah jadi tugas (selesai / telat / berjalan) + 2 jadwal berikutnya. */
function recurTrail(r, today) {
  const inst = instancesOf(r._id).filter(t => t.recurDate).sort((a, b) => a.recurDate.localeCompare(b.recurDate)).slice(-3);
  const lastD = inst.length ? inst[inst.length - 1].recurDate : '';
  let from = [today, r.from || '', lastD ? addDays(lastD, 1) : ''].sort().pop();
  const fut = r.paused ? [] : occurrences(r, from, addDays(from, r.freq === 'weekly' ? 50 : 200)).slice(0, 2);
  if (!inst.length && !fut.length) return '';
  const item = tk => {
    const late = active(tk) && tk.recurDate < today, done = tk.status === 'Selesai';
    const tip = done ? t('recur.done') : late ? t('recur.missed', { status: L(tk.status) }) : L(tk.status);
    return `<button type="button" class="rt rc-open${late ? ' late' : ''}${done ? ' done' : ''}" title="${esc(t('recur.openTaskTip', { date: fmtDate(tk.recurDate), tip }))}"
     ${on('click', ['stop'], ['openForm', tk.id])}>${late ? '<i class="rt-late"></i>' : statusIcon(tk.status)}${fmtDate(tk.recurDate)}</button>`;
  };
  return `<span class="rc-trail">${inst.map(item).join('')}${fut.map(d =>
    `<span class="rt next" title="${t('recur.nextTip')}"><i class="rt-o"></i>${fmtDate(d)}</span>`).join('')}</span>`;
}
/** Pratinjau tugas rutin untuk bulan k ('YYYY-MM') di Board/List: jadwal setelah hari ini yang belum jadi tugas, satu entri per template. */
function recurMonthGhosts(k) {
  const today = todayStr(), q = S.q.trim().toLowerCase();
  if (k < today.slice(0, 7) || q) return [];
  const a = [k + '-01', addDays(today, 1)].sort().pop(), b = ymd(new Date(+k.slice(0, 4), +k.slice(5, 7), 0));
  const out = [];
  for (const r of recurs()) {
    if (r.paused || !r.freq || !r.day || !inScope(r.client)) continue;
    const have = new Set(instancesOf(r._id).map(t => t.recurDate));
    const dates = occurrences(r, [a, r.from || ''].sort().pop(), b).filter(d => !have.has(d) && d > (r.last || ''));
    if (dates.length) out.push({ r, dates });
  }
  return out.sort((x, y) => x.dates[0].localeCompare(y.dates[0]));
}
const ghostDates = ds => ds.map(d => +d.slice(8)).join(', ') + ' ' + MONTHS[+ds[0].slice(5, 7) - 1].slice(0, 3);
function recurGhostCard({ r, dates }) {
  const f = RC_PILL[r.freq] ? r.freq : 'other';
  return `<div class="tcard ghost-card rc-card ${RC_PILL[f][0]}" draggable="false"${on('click', ['openRecurForm', r._id])} title="${t('recur.ghostTip')}">
    <div class="tc-top"><span class="tc-client">${esc(r.client || t('recur.noClient'))}</span>${recurPill(f)}</div>
    <div class="tc-title">${esc(r.title)}</div>
    <div class="tc-foot"><span class="tc-meta"><span>${icon('i-cal')}${ghostDates(dates)}</span></span></div></div>`;
}
function recurGhostRow({ r, dates }) {
  return `<div class="lrow ghost-row"${on('click', ['openRecurForm', r._id])} title="${t('recur.ghostTip')}">
    <span class="l-main"><span class="l-text"><span class="l-line"><span class="l-title">${esc(r.title)}</span>${recurPill(RC_PILL[r.freq] ? r.freq : 'other')}</span>
      <span class="l-sub">${t('recur.appearsAuto', { label: recurLabel(r) })}</span></span></span>
    <span class="l-client">${r.client ? icon('i-folder') + `<span>${esc(r.client)}</span>` : ''}</span>
    <span class="l-type"></span><span class="l-due tc-foot"><span>${icon('i-cal')}${ghostDates(dates)}</span></span>
    <span class="l-meta"></span><span class="l-prio"></span><span></span></div>`;
}

/* ---------- Panel tugas rutin ----------
   Sama seperti panel tugas: template yang sudah ada → panel kanan, setiap perubahan tersimpan otomatis;
   template baru → popup dengan tombol Simpan. Checklist diedit per baris seperti subtask. */
const RC_OPTS = { freq: ['weekly', 'monthly'], wday: ['1', '2', '3', '4', '5', '6', '7'],
  mday: [...Array.from({ length: 31 }, (_, i) => String(i + 1)), 'last'], rstate: ['on', 'paused'] };
Object.assign(SELECT_OPTIONS, RC_OPTS);
try { S.recurTab = localStorage.getItem('recurTab') || 'list'; } catch (e) { S.recurTab = 'list'; }

function openRecurForm(id, freq) {
  const r = id ? recurById(id) : null, f = $('#recurForm form'), dlg = $('#recurForm');
  recurFlush();
  if ($('#form').open) $('#form').close();
  if ($('#rForm').open) $('#rForm').close();
  S.recurEditing = id || null;
  f.title.value = r ? r.title : '';
  f.freq.value = r ? r.freq : freq || 'weekly';
  f.wday.value = r && r.freq === 'weekly' ? r.day : String((new Date().getDay() + 6) % 7 + 1);
  f.mday.value = r && r.freq === 'monthly' ? r.day : String(new Date().getDate());
  f.rstart.value = r ? r.start || '' : ''; f.rend.value = r ? r.end || '' : '';
  f.client.value = r ? r.client || '' : defaultClient();
  f.rtype.value = r ? r.type || 'Desain' : 'Desain'; f.rprio.value = r ? r.priority || 'Sedang' : 'Sedang';
  f.rstate.value = r && r.paused ? 'paused' : 'on';
  f.notes.value = r ? r.notes || '' : '';
  S.rcList = r ? (r.checklist || []).slice() : [];
  S.rcLinks = r ? getLinks(r).map(l => l.url) : []; S.rcNewFiles = r ? null : [];
  $('#rcTitle').textContent = r ? '' : t('page.recurForm.newRecurringTask');
  $('#rcDel').style.display = r ? '' : 'none';
  $('#rcActions').style.display = r ? 'none' : '';
  $('#rcStateK').style.display = $('#rcStateV').style.display = r ? '' : 'none';
  $('#rcClients').innerHTML = (S.clients || []).map(c => `<option value="${esc(c)}">`).join('');
  $('#rcSave').textContent = '';
  // yang sudah ada: panel kanan non-modal (halaman tetap bisa diklik); baru: popup
  if (dlg.open && dlg.classList.contains('sheet') !== !!r) dlg.close();
  dlg.classList.toggle('sheet', !!r);
  if (r) { if (!dlg.open) dlg.show(); $('.app').classList.add('sheet-open'); dlg.scrollTop = 0; if (dlg.contains(document.activeElement)) document.activeElement.blur(); }
  else dlg.showModal();
  attLinkClose('recur'); renderAttach('recur');
  recurRefresh(); renderRcList(); setRecurTab(S.recurTab);
  autoGrow(f.title);
  if (!r) f.title.focus();
}
/** Tampilan yang bergantung pada isian: hari/tanggal, keterangan jadwal berikutnya, jumlah di tab. */
function recurRefresh() {
  const f = $('#recurForm form'), w = f.freq.value === 'weekly';
  $('#rcWday').style.display = w ? '' : 'none'; $('#rcMday').style.display = w ? 'none' : '';
  refreshPickers();
  const r = { freq: f.freq.value, day: w ? f.wday.value : f.mday.value }, next = nextOcc(r, todayStr());
  $('#rcMeta').textContent = f.rstate.value === 'paused' ? t('recur.paused') : next ? t('recur.nextOn', { date: longDate(next) }) : '';
  const n = S.rcList.filter(x => x.trim()).length;
  $('#rcListN').textContent = n || '';
  $('#rcNoteDot').classList.toggle('on', !!f.notes.value.trim());
  const na = ATT.recur.files().length + attLinks('recur').length;
  $('#rcAttN').textContent = na || '';
}
function setRecurTab(tab) {
  S.recurTab = tab;
  try { localStorage.setItem('recurTab', tab); } catch (e) {}
  document.querySelectorAll('#recurForm .ftabs [data-tab]').forEach(b => { b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab); });
  document.querySelectorAll('#recurForm .tabpane').forEach(p => { p.hidden = p.dataset.pane !== tab; });
  if (tab === 'notes') autoGrow($('#recurForm form').notes);
}

/* Daftar per baris (checklist rutin): Enter = baris baru, Backspace di baris kosong = hapus,
   tempel banyak baris = banyak item. Tiap daftar didaftarkan di LINES: { list(): array, el, ph, changed(), refresh(), link? } */
const LINES = {};
function lnRender(k) {
  const L = LINES[k], arr = L.list();
  setHTML($(L.el), arr.map((v, i) => `<div class="sub-row" data-i="${i}">
    <span class="rc-dot"></span>
    <input class="sub-title" value="${esc(v)}" placeholder="${esc(L.ph)}" autocomplete="off" spellcheck="false"
     ${on('input', ['lnSet', k, i, A.value])}${on('keydown', ['lnKey', k, A.event, i])}${on('paste', ['lnPaste', k, A.event, i])}${on('blur', ['lnBlur', k, i])}>
    ${L.link && /^https?:\/\/\S+$/i.test(v.trim()) ? `<a class="btn lk-btn" href="${esc(v.trim())}" target="_blank" rel="noopener" title="${t('recur.openLink')}">${icon('i-external')}</a>` : ''}
    <button type="button" class="btn lk-btn"${on('click', ['lnRemove', k, i])} title="${t('recur.delete')}">${icon('i-x')}</button>
  </div>`).join(''));
  L.refresh();
}
const lnInput = (k, i) => $(`${LINES[k].el} .sub-row[data-i="${i}"] .sub-title`);
const cleanItem = s => s.replace(/^\s*(?:[-*•–]|\d+[.)]|\[[ xX]?\])\s*/, '').trim();
function lnSet(k, i, v) { LINES[k].list()[i] = v; LINES[k].changed(); }
function lnAdd(k, after, focus, text = '') {
  const arr = LINES[k].list(), at = after < 0 ? arr.length : after + 1;
  arr.splice(at, 0, text); lnRender(k);
  if (focus) { const el = lnInput(k, at); if (el) el.focus(); }
  return at;
}
function lnRemove(k, i) { LINES[k].list().splice(i, 1); lnRender(k); LINES[k].changed(); }
function lnBlur(k, i) {
  const arr = LINES[k].list(), empty = () => arr[i] !== undefined && !arr[i].trim();
  if (empty()) setTimeout(() => { if (empty() && document.activeElement !== lnInput(k, i)) lnRemove(k, i); });
  else if (LINES[k].link) lnRender(k); // tampilkan tombol "buka link" setelah selesai mengetik URL
}
function lnKey(k, e, i) {
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (e.target.value.trim()) lnAdd(k, i, true); }
  else if (e.key === 'Backspace' && !e.target.value) { e.preventDefault(); lnRemove(k, i); const p = lnInput(k, i - 1); if (p) p.focus(); }
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { const el = lnInput(k, i + (e.key === 'ArrowUp' ? -1 : 1)); if (el) { e.preventDefault(); el.focus(); } }
}
function lnPaste(k, e, i) {
  const lines = (e.clipboardData.getData('text') || '').split(/\r?\n/).map(cleanItem).filter(Boolean);
  if (lines.length < 2) return;
  e.preventDefault();
  const arr = LINES[k].list();
  if (!arr[i].trim()) arr[i] = lines.shift();
  let at = i; for (const l of lines) at = lnAdd(k, at, false, l);
  lnRender(k); LINES[k].changed();
  const el = lnInput(k, at); if (el) el.focus();
}
LINES.rc = { list: () => S.rcList, el: '#rcList', ph: t('recur.checklistItem'), changed: () => recurChanged(), refresh: () => recurRefresh() };
const renderRcList = () => lnRender('rc'), rcAdd = (a, f, t) => lnAdd('rc', a, f, t);

/* Simpan */
function recurData() {
  const f = $('#recurForm form'), w = f.freq.value === 'weekly';
  return { title: f.title.value.trim(), freq: f.freq.value, day: w ? f.wday.value : f.mday.value,
    start: f.rstart.value, end: f.rstart.value ? f.rend.value : '', client: f.client.value.trim(), type: f.rtype.value,
    priority: f.rprio.value, notes: f.notes.value.trim(), checklist: S.rcList.map(cleanItem).filter(Boolean),
    links: attLinks('recur').map(url => ({ url })),
    paused: f.rstate.value === 'paused' };
}
function recurEdited(e) {
  if (e && e.target && e.target.closest && e.target.closest('#rcList')) return; // ditangani rcSet
  recurChanged(e && e.type === 'change' && e.target.type === 'hidden');
}
/** Perubahan di panel: template baru menunggu Simpan; yang sudah ada disimpan otomatis (pilihan langsung, ketikan setelah jeda). */
function recurChanged(now) {
  recurRefresh();
  if (!S.recurEditing) return;
  $('#rcSave').textContent = t('recur.saving');
  clearTimeout(recurFlush.t);
  recurFlush.t = setTimeout(recurFlush, now ? 0 : 600);
}
function recurFlush() {
  clearTimeout(recurFlush.t); recurFlush.t = null;
  const id = S.recurEditing, r = id && recurById(id);
  if (!r) return;
  const d = recurData();
  if (!d.title) { $('#rcSave').textContent = t('recur.titleRequired'); return; }
  if (d.start && d.end && d.end <= d.start) { $('#rcSave').textContent = t('recur.endAfterStartShort'); return; }
  saveRecur(id, d);
  $('#rcSave').textContent = t('recur.saved');
}
function submitRecur(e) {
  e.preventDefault();
  if (S.recurEditing) return recurFlush();
  const d = recurData(), f = e.target;
  if (!d.title) return f.title.focus();
  if (d.start && d.end && d.end <= d.start) return toast(t('recur.endAfterStart'));
  if (attBusy('recur')) return toast(t('recur.uploadBusy'));
  const files = S.rcNewFiles || []; S.rcNewFiles = null; // sudah milik template → jangan dihapus saat popup ditutup
  $('#recurForm').close();
  ensureClient(d.client);
  mutate('recur', newId(), { t: 'create', obj: { ...d, files, paused: false, from: todayStr(), last: '', rev: 0 } });
  toast(t('recur.created', { label: recurLabel(d) }));
  ensureRecurring();
}
/** Simpan perubahan template + sesuaikan tugas terdekat yang belum disentuh (status To Do, checklist belum dicentang).
    Ganti hari/tanggal → tugas itu dibuat ulang di tanggal baru; perubahan lain → tugasnya diperbarui di tempat. */
function saveRecur(id, d) {
  const r = recurById(id); if (!r) return;
  const changed = Object.keys(d).filter(k => JSON.stringify(d[k] ?? '') !== JSON.stringify(r[k] ?? (k === 'checklist' || k === 'links' ? [] : k === 'paused' ? false : '')));
  if (!changed.length) return;
  const f2 = {}; changed.forEach(k => f2[k] = d[k]);
  if (changed.includes('client')) ensureClient(d.client);
  const today = todayStr();
  const stale = instancesOf(id).filter(t => t.recurDate >= today && t.status === 'To Do' && !getSubs(t).some(s => s.done));
  if (stale.length && changed.some(k => k === 'freq' || k === 'day' || (k === 'paused' && d.paused))) {
    stale.forEach(t => { mutate('task', t.id, { t: 'del' }); gcalDrop(t); });
    f2.last = addDays(today, -1); f2.rev = (r.rev || 0) + 1;
  } else if (stale.length) {
    const tf = {};
    for (const k of ['title', 'client', 'type', 'priority', 'notes', 'links']) if (changed.includes(k)) tf[k] = d[k];
    for (const t of stale) {
      const f = { ...tf };
      if (changed.includes('start') || changed.includes('end')) Object.assign(f, { date: d.start ? t.recurDate : '', start: d.start, end: d.start ? d.end : '' });
      if (changed.includes('checklist')) f.subtasks = d.checklist.map(x => ({ id: newSubId(), title: x, done: false }));
      if (Object.keys(f).length) updateTask(t.id, f);
    }
  }
  mutate('recur', id, { t: 'set', f: f2 });
  ensureRecurring();
}
/** Tugas terdekat dari template ini yang belum disentuh (status To Do, checklist belum dicentang) — ikut perubahan template. */
const untouched = id => { const today = todayStr(); return instancesOf(id).filter(tk => tk.recurDate >= today && tk.status === 'To Do' && !getSubs(tk).some(s => s.done)); };
/** File ditambah / dihapus di template → ikut di tugas terdekat yang belum disentuh (dipanggil dari js/links.js). */
function recurInstancesFiles(id, op) { for (const tk of untouched(id)) mutate('task', tk.id, { ...op }); }
function recurClosed() {
  recurFlush();
  // event 'close' datang belakangan: kalau panel sudah dibuka lagi (mis. dari popup ke panel), jangan reset
  if ($('#recurForm').open) return;
  // popup baru ditutup tanpa disimpan → file yang sempat diunggah dibuang dari Storage
  if (!S.recurEditing && S.rcNewFiles && S.rcNewFiles.length) attDeleteObjects(S.rcNewFiles.map(f => f.id));
  S.rcNewFiles = null;
  S.recurEditing = null;
  $('.app').classList.remove('sheet-open');
  renderMain();
}
$('#recurForm').addEventListener('close', recurClosed);
document.addEventListener('keydown', e => {
  const d = $('#recurForm');
  if (e.key === 'Escape' && d.open && d.classList.contains('sheet') && !document.querySelector('dialog:modal')) { if (P.picker) closePop(); else d.close(); }
});
function deleteRecur() {
  const r = recurById(S.recurEditing); if (!r) return;
  askConfirm({ title: t('recur.deleteTitle'), ok: t('recur.delete'), danger: true,
    html: t('recur.deleteHtml', { title: esc(r.title), n: instancesOf(r._id).length }) })
  .then(yes => {
    if (!yes) return;
    $('#recurForm').close(); mutate('recur', r._id, { t: 'del' }); toast(t('recur.deleted'));
    attDeleteObjects(getFiles(r).map(f => f.id)); // hanya yang tidak dipakai tugas mana pun lagi
  });
}

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({ rcAdd, deleteRecur, lnBlur, lnKey, lnPaste, lnRemove, lnSet, openRecurForm, recurEdited, setRecurTab, submitRecur });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { recurInstancesFiles, occurrences, periodStart, recurLabel, ensureRecurring, makeInstance, gcalDrop, recurGhosts, renderRecur, recurRow, recurTrail, recurMonthGhosts, recurGhostCard, recurGhostRow, openRecurForm, recurRefresh, setRecurTab, lnRender, lnSet, lnAdd, lnRemove, lnBlur, lnKey, lnPaste, recurData, recurEdited, recurChanged, recurFlush, submitRecur, saveRecur, recurClosed, deleteRecur, DAY_NAMES, recurs, recurById, monthLast, nextOcc, instancesOf, recurBusy, recurIcon, ghostDates, RC_OPTS, LINES, lnInput, cleanItem, renderRcList, rcAdd };
expose({ recurInstancesFiles: () => recurInstancesFiles, occurrences: () => occurrences, periodStart: () => periodStart, recurLabel: () => recurLabel, ensureRecurring: () => ensureRecurring, makeInstance: () => makeInstance, gcalDrop: () => gcalDrop, recurGhosts: () => recurGhosts, renderRecur: () => renderRecur, recurRow: () => recurRow, recurTrail: () => recurTrail, recurMonthGhosts: () => recurMonthGhosts, recurGhostCard: () => recurGhostCard, recurGhostRow: () => recurGhostRow, openRecurForm: () => openRecurForm, recurRefresh: () => recurRefresh, setRecurTab: () => setRecurTab, lnRender: () => lnRender, lnSet: () => lnSet, lnAdd: () => lnAdd, lnRemove: () => lnRemove, lnBlur: () => lnBlur, lnKey: () => lnKey, lnPaste: () => lnPaste, recurData: () => recurData, recurEdited: () => recurEdited, recurChanged: () => recurChanged, recurFlush: () => recurFlush, submitRecur: () => submitRecur, saveRecur: () => saveRecur, recurClosed: () => recurClosed, deleteRecur: () => deleteRecur, DAY_NAMES: () => DAY_NAMES, recurs: () => recurs, recurById: () => recurById, monthLast: () => monthLast, nextOcc: () => nextOcc, instancesOf: () => instancesOf, recurBusy: () => recurBusy, recurIcon: () => recurIcon, ghostDates: () => ghostDates, RC_OPTS: () => RC_OPTS, LINES: () => LINES, lnInput: () => lnInput, cleanItem: () => cleanItem, renderRcList: () => renderRcList, rcAdd: () => rcAdd });
