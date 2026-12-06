/* ---------- Date & time picker (gaya shadcn/ui) ----------
   Setiap .picker terhubung ke <input type="hidden">: data-for="nama" (field di form) atau data-target="#id". */

import { $, A, actions, DICT, avatar, esc, expose, icon, L, LOCALE, on, opts, prioIcon, S, STATUSES, statusIcon, t, TYPE_TAG, TYPES, ymd } from './core.js';
import { encKey } from './crypto.js';
import { endDay } from './domain.js';
import { toast } from './sync.js';
import { clientColor, tintIcon } from './folders.js';
import { closeForm } from './tasks.js';

const MONTHS = DICT.months, DOW = DICT.dow;
const P = { picker: null, month: null };
const pickerInput = p => p.dataset.for ? $('#form form')[p.dataset.for] : $(p.dataset.target);
const toMin = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const hm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
function dur(a, b) {
  const d = toMin(b) - toMin(a), h = Math.floor(d / 60), m = d % 60;
  return t('picker.dur', { h, m });
}
function longDate(s) { return new Date(s + 'T00:00').toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); }
function offsetDate(n) { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); }

const SELECT_OPTIONS = { type: TYPES, status: STATUSES, priority: ['Tinggi', 'Sedang', 'Rendah'] };
const PRIO_COLOR = { Tinggi: 'var(--danger)', Sedang: 'var(--s-yellow)', Rendah: 'var(--muted)' };

/** Tampilan satu opsi select: status = titik warna, jenis = tag, prioritas = bendera berwarna. */
/** Daftar opsi picker select: dari data-for (field form tugas) atau data-opts (nama daftar; boleh fungsi). */
const pickField = p => p.dataset.for || p.dataset.opts;
function selectOpts(p) { const o = SELECT_OPTIONS[pickField(p)]; return typeof o === 'function' ? o() : o || []; }
function optLabel(field, v) {
  if (field === 'rstatus') return rsIcon(v) + esc(v);
  if (field === 'freq') return (v === 'weekly' ? t('picker.weekly') : t('picker.monthly'));
  if (field === 'wday') return t('picker.everyDay', { day: DAY_NAMES[+v - 1] });
  if (field === 'rstate') return v === 'paused' ? '<span class="tag gray">' + t('picker.paused') + '</span>' : statusIcon('Proses') + t('picker.active');
  if (field === 'mday') return v === 'last' ? t('picker.lastDay') : t('picker.day', { n: v });
  if (field === 'wsPic') return v ? avatar(v, 18) + esc(v) : icon('i-users') + t('picker.allPics');
  if (field === 'status') return statusIcon(v) + esc(L(v));
  if (field === 'type') return `<span class="tag ${TYPE_TAG[v] || 'gray'}">${esc(L(v))}</span>`;
  if (field === 'priority') return prioIcon(v) + esc(L(v));
  return esc(v);
}

function initPickers() {
  document.querySelectorAll('.picker').forEach(p => {
    const k = p.dataset.kind;
    p.innerHTML = `<button type="button" class="trigger"${on('click', ['openPicker', A.parent])}>
      ${k === 'select' ? '' : icon(k === 'date' ? 'i-cal' : 'i-clock')}<span class="v"></span>${icon('i-chev-down')}</button>`;
  });
}

function refreshPickers() {
  document.querySelectorAll('.picker').forEach(p => {
    const v = pickerInput(p).value, b = p.querySelector('.trigger'), k = p.dataset.kind;
    const start = p.dataset.for === 'end' && endSameDay() && $('#form form').start.value;
    b.classList.toggle('empty', !v);
    b.querySelector('.v').innerHTML = !v ? esc(p.dataset.placeholder || t('picker.select'))
      : k === 'select' ? optLabel(pickField(p), v)
      : k === 'date' ? esc(longDate(v))
      : v + (start && v > start ? ' · ' + dur(start, v) : '');
  });
}

function openPicker(p) {
  if (P.picker === p) return closePop();
  closePop();
  P.picker = p;
  const v = pickerInput(p).value;
  const base = v && p.dataset.kind === 'date' ? new Date(v + 'T00:00') : new Date();
  P.month = new Date(base.getFullYear(), base.getMonth(), 1);
  showPop();
  p.querySelector('.trigger').classList.add('open');
  const list = $('#pop .time-list');
  if (list) {
    const t = list.querySelector('.sel') || list.querySelector('[data-t="09:00"]') || list.firstElementChild;
    if (t) list.scrollTop = t.offsetTop - list.clientHeight / 2 + t.offsetHeight / 2;
    const inp = $('#pop .time-type');
    if (inp && matchMedia('(hover: hover)').matches) { inp.focus(); inp.select(); } // HP: jangan langsung munculkan keyboard
  }
}

/** Combobox klien: daftar tersaring saat mengetik, bisa juga mengetik nama klien baru. */
function openCombo(wrap, typing) {
  if (P.picker !== wrap) { closePop(); P.picker = wrap; }
  P.filter = !!typing; // saat dibuka tampilkan semua klien; saring hanya ketika mengetik
  if (!comboItems().length && !wrap.querySelector('input').value.trim()) { $('#pop').style.display = 'none'; return; }
  showPop();
}
/** Klik pada kolom klien: buka daftar, atau tutup bila sedang terbuka. */
function toggleCombo(wrap) {
  if (P.picker === wrap && $('#pop').style.display === 'block') closePop();
  else openCombo(wrap);
}
function comboItems() {
  const q = P.filter ? $('#form form').client.value.trim().toLowerCase() : '';
  return (S.clients || []).filter(c => c.toLowerCase().includes(q));
}

function showPop() {
  const p = P.picker, k = p.dataset.kind, el = $('#pop'), r = p.getBoundingClientRect();
  (p.closest('dialog') || document.body).appendChild(el); // picker di dalam form → popover di dalam dialog agar tampil di atasnya
  el.classList.toggle('menu', k === 'select' || k === 'combo');
  el.style.width = k === 'date' ? '' : Math.max(r.width, k === 'time' ? 210 : 160) + 'px';
  drawPop();
  el.style.display = 'block';
  el.style.animation = 'none'; // ukur tanpa transform animasi
  const w = el.offsetWidth, h = el.offsetHeight;
  const L = Math.max(8, Math.min(r.left, innerWidth - w - 8));
  const T = r.bottom + 6 + h > innerHeight && r.top - 6 - h > 0 ? r.top - 6 - h : r.bottom + 6;
  el.style.left = L + 'px'; el.style.top = T + 'px';
  el.style.animation = '';
}

function drawPop() {
  const k = P.picker.dataset.kind;
  $('#pop').innerHTML = k === 'date' ? calHTML() : k === 'time' ? timeHTML() : k === 'select' ? selectHTML() : comboHTML();
}

function selectHTML() {
  const field = pickField(P.picker), cur = pickerInput(P.picker).value;
  return `<div class="opt-list">${selectOpts(P.picker).map((v, i) => `<button type="button" class="slot-opt ${v === cur ? 'sel' : ''}"
     ${on('click', ['pickOpt', i])}><span class="opt-l">${optLabel(field, v)}</span>${v === cur ? icon('i-check') : ''}</button>`).join('')}</div>`;
}

function comboHTML() {
  const typed = $('#form form').client.value.trim(), items = comboItems();
  const isNew = typed && !(S.clients || []).some(c => c.toLowerCase() === typed.toLowerCase());
  return `<div class="opt-list">
    ${items.map((c, i) => `<button type="button" class="slot-opt ${c === typed ? 'sel' : ''}" ${on('click', ['pickCombo', i])}>
      <span class="opt-l">${tintIcon('i-folder', clientColor(c))}${esc(c)}</span>${c === typed ? icon('i-check') : ''}</button>`).join('')}
    ${isNew ? `<button type="button" class="slot-opt new"${on('click', ['closePop'])}><span class="opt-l">${icon('i-plus')}${t('picker.newClient', { name: esc(typed) })}</span></button>` : ''}
  </div>`;
}

/** Kalender Deadline di panel tugas: tidak boleh sebelum tanggal jadwal ('' = bebas). */
const minDate = () => (P.picker && P.picker.dataset.for === 'deadline' ? $('#form form').date.value : '');
function calHTML() {
  const v = pickerInput(P.picker).value, today = ymd(new Date()), m = P.month, lo = minDate();
  const start = new Date(m); start.setDate(1 - (m.getDay() + 6) % 7); // mulai dari Senin
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const s = ymd(d);
    const off = lo && s < lo;
    const cls = [d.getMonth() !== m.getMonth() && 'out', s === today && 'today', s === v && 'sel', off && 'off'].filter(Boolean).join(' ');
    cells += off ? `<button type="button" class="day ${cls}" disabled title="${t('picker.beforeSchedule')}">${d.getDate()}</button>`
      : `<button type="button" class="day ${cls}"${on('click', ['setPicked', s])}>${d.getDate()}</button>`;
  }
  return `<div class="cal-head">
      <button type="button" class="cal-nav"${on('click', ['calMove', -1])} aria-label="${t('picker.prevMonth')}"><svg class="i" style="transform:scaleX(-1)"><use href="#i-chev"/></svg></button>
      <span>${t('picker.monthYear', { month: MONTHS[m.getMonth()], year: m.getFullYear() })}</span>
      <button type="button" class="cal-nav"${on('click', ['calMove', 1])} aria-label="${t('picker.nextMonth')}"><svg class="i"><use href="#i-chev"/></svg></button>
    </div>
    <div class="cal-grid">${DOW.map(d => `<div class="dow">${d}</div>`).join('')}${cells}</div>
    <div class="presets">
      ${[[0, t('picker.today')], [1, t('picker.tomorrow')], [7, t('picker.plusWeek')]].map(([n, label]) =>
        `<button type="button"${lo && offsetDate(n) < lo ? ' disabled' : on('click', ['pickOffset', n])}>${label}</button>`).join('')}
      ${P.picker.hasAttribute('data-required') ? '' : `<button type="button" class="clear"${on('click', ['setPicked', ''])}>${t('picker.clear')}</button>`}
    </div>`;
}

function timeHTML() {
  const v = pickerInput(P.picker).value;
  const start = P.picker.dataset.for === 'end' && endSameDay() ? $('#form form').start.value : '';
  const slots = [];
  for (let m = 0; m < 24 * 60; m += 15) { const t = hm(m); if (!start || t > start) slots.push(t); }
  return `<input class="time-type" placeholder="${t('picker.typeTime')}" inputmode="numeric" autocomplete="off" spellcheck="false"
      value="${v}"${on('input', ['timeTypeScroll', A.value])}${on('keydown', ['timeTypeKey', A.event])}>
    <div class="time-list">${slots.map(t => `<button type="button" data-t="${t}"
      class="slot-opt ${t === v ? 'sel' : ''} ${t.endsWith(':00') ? 'hour' : ''}"${on('click', ['setPicked', t])}>
      <span>${t}</span>${start ? `<small>${dur(start, t)}</small>` : ''}</button>`).join('')}</div>
    ${v ? `<div class="presets"><button type="button" class="clear"${on('click', ['setPicked', ''])}>${t('picker.clearTime')}</button></div>` : ''}`;
}

/** Teks jam bebas → "HH:MM" ('' bila tak valid). Contoh: 9 · 930 · 0930 · 9:30 · 9.30 · 14.05 · 2pm · 2.30 pm */
function parseTime(s) {
  const m = String(s).trim().toLowerCase().replace(/\s+/g, '').match(/^(\d{1,2})(?:[:.]?(\d{2}))?(am|pm|pagi|siang|sore|malam)?$/);
  if (!m) return '';
  let h = +m[1]; const min = +(m[2] || 0), ap = m[3];
  if (ap === 'pm' || ap === 'sore' || ap === 'malam' || (ap === 'siang' && h < 11)) { if (h < 12) h += 12; }
  else if ((ap === 'am' || ap === 'pagi') && h === 12) h = 0;
  return h > 23 || min > 59 ? '' : hm(h * 60 + min);
}
/** Saat mengetik: gulir daftar ke jam terdekat. */
function timeTypeScroll(s) {
  const t = parseTime(s), list = $('#pop .time-list');
  if (!t || !list) return;
  const opts = [...list.querySelectorAll('[data-t]')];
  const near = opts.find(o => o.dataset.t >= t) || opts[opts.length - 1];
  if (near) list.scrollTop = near.offsetTop - list.clientHeight / 2 + near.offsetHeight / 2;
}
/** Enter → pakai jam yang diketik; Esc → tutup. */
function timeTypeKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return closePop(); }
  if (e.key !== 'Enter') return;
  e.preventDefault(); e.stopPropagation();
  const tm = parseTime(e.target.value);
  if (!tm) return toast(t('picker.badTime'));
  const f = $('#form form');
  if (P.picker.dataset.for === 'end' && endSameDay() && f.start.value && tm <= f.start.value) return toast(t('picker.endAfterStart'));
  setPicked(tm);
}

function calMove(n) { P.month.setMonth(P.month.getMonth() + n); drawPop(); }

/** Jam selesai di hari yang sama dengan jam mulai? (tidak bila deadline sesudah tanggal jadwal) */
function endSameDay() { const f = $('#form form'); return endDay({ date: f.date.value, deadline: f.deadline.value }) === f.date.value; }

function setPicked(v) {
  const p = P.picker, input = pickerInput(p), f = $('#form form');
  if (p.dataset.for === 'deadline' && v && f.date.value && v < f.date.value) return toast(t('picker.deadlineBeforeSchedule'));
  input.value = v;
  // jadwal dipindah melewati deadline → deadline ikut maju ke tanggal jadwal (deadline tidak boleh sebelum jadwal)
  if (p.dataset.for === 'date' && v && f.deadline.value && f.deadline.value < v) f.deadline.value = v;
  if (p.dataset.for === 'start') { // atur jam selesai otomatis (+1 jam) & tanggal bila kosong
    if (!v) f.end.value = '';
    else if (!f.date.value) f.date.value = S.date;
  }
  // jam selesai kosong, atau (di hari yang sama) tidak setelah jam mulai → mulai + 1 jam
  if (['start', 'date', 'deadline'].includes(p.dataset.for) && f.start.value && (!f.end.value || (endSameDay() && f.end.value <= f.start.value)))
    f.end.value = hm(Math.min(toMin(f.start.value) + 60, 23 * 60 + 59));
  closePop();
  refreshPickers();
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function closePop() {
  if (!P.picker) return;
  P.picker.querySelector('.trigger')?.classList.remove('open');
  P.picker = null;
  $('#pop').style.display = 'none';
}

$('#pop').addEventListener('mousedown', e => e.preventDefault()); // jangan curi fokus dari input combobox
document.addEventListener('mousedown', e => {
  if (P.picker && !e.target.closest('#pop') && !P.picker.contains(e.target)) closePop();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && P.picker && !$('#form').open) closePop(); });
$('#form').addEventListener('cancel', e => { if (P.picker) { e.preventDefault(); closePop(); } });
$('#form').addEventListener('close', closeForm);
// Panel samping non-modal tidak menutup sendiri dengan Esc — tangani manual
document.addEventListener('keydown', e => {
  const dlg = $('#form');
  if (e.key !== 'Escape' || !dlg.open || dlg.matches(':modal')) return;
  if (P.picker) closePop(); else dlg.close();
});
// Klik di luar panel/popup (area gelap) menutup form
document.querySelectorAll('dialog').forEach(dlg => dlg.addEventListener('mousedown', e => {
  if (e.target !== dlg || (dlg.id === 'auth' && !encKey)) return;
  const r = dlg.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
}));
$('#form').addEventListener('scroll', closePop);
window.addEventListener('resize', closePop);
initPickers();

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({
  comboArrow: (e, wrap) => { if (e.key === 'ArrowDown') { e.preventDefault(); openCombo(wrap); } },
  pickOpt: i => setPicked(selectOpts(P.picker)[i]),
  pickCombo: i => setPicked(comboItems()[i]),
  pickOffset: n => setPicked(offsetDate(n)),
});
actions({ calMove, closePop, openCombo, openPicker, setPicked, timeTypeKey, timeTypeScroll, toggleCombo });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { dur, longDate, offsetDate, selectOpts, optLabel, initPickers, refreshPickers, openPicker, openCombo, toggleCombo, comboItems, showPop, drawPop, selectHTML, comboHTML, calHTML, timeHTML, parseTime, timeTypeScroll, timeTypeKey, calMove, endSameDay, setPicked, closePop, MONTHS, DOW, P, pickerInput, toMin, hm, SELECT_OPTIONS, PRIO_COLOR, pickField };
expose({ dur: () => dur, longDate: () => longDate, offsetDate: () => offsetDate, selectOpts: () => selectOpts, optLabel: () => optLabel, initPickers: () => initPickers, refreshPickers: () => refreshPickers, openPicker: () => openPicker, openCombo: () => openCombo, toggleCombo: () => toggleCombo, comboItems: () => comboItems, showPop: () => showPop, drawPop: () => drawPop, selectHTML: () => selectHTML, comboHTML: () => comboHTML, calHTML: () => calHTML, timeHTML: () => timeHTML, parseTime: () => parseTime, timeTypeScroll: () => timeTypeScroll, timeTypeKey: () => timeTypeKey, calMove: () => calMove, endSameDay: () => endSameDay, setPicked: () => setPicked, closePop: () => closePop, MONTHS: () => MONTHS, DOW: () => DOW, P: () => P, pickerInput: () => pickerInput, toMin: () => toMin, hm: () => hm, SELECT_OPTIONS: () => SELECT_OPTIONS, PRIO_COLOR: () => PRIO_COLOR, pickField: () => pickField });
