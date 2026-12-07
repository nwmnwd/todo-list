
/** Ingat halaman terakhir (view, klien, ruang kerja) agar reload kembali ke sana. */
import { $, actions, esc, expose, icon, L, on, prioIcon, S, t, TYPE_TAG, TYPES, ymd } from './core.js';
import { active, EMPTY_FILTER, filterCount, matchFilter, SORTS, taskMonth } from './domain.js';
import { load } from './sync.js';

function saveNav() { try { localStorage.setItem('dt:nav', JSON.stringify({ view: S.view, client: S.client, folder: S.folder, ws: S.ws || S.wsWant || '' })); } catch (e) {} }
function setView(v) {
  S.view = v; toggleSide(false); leaveWs(); saveNav();
  if (v === 'calendar') { S.scrollCal = true; load(); } else render();
}
function setClient(c) { S.client = c; S.folder = ''; toggleSide(false); leaveWs(); saveNav(); render(); }
function leaveWs() { S.wsWant = ''; if (!S.ws) return; S.ws = null; if ($('#rForm').open) $('#rForm').close(); }
function toggleCollapse(force) {
  const on = $('.app').classList.toggle('collapsed', force);
  try { localStorage.setItem('sidebarCollapsed', on ? '1' : ''); } catch (e) {}
}
try { if (localStorage.getItem('sidebarCollapsed')) $('.app').classList.add('collapsed'); } catch (e) {}
document.addEventListener('keydown', e => {
  if (e.key === '[' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !$('#form').open) toggleCollapse();
});
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
function isDark() { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : darkMQ.matches; }
function toggleTheme() {
  const t = isDark() ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch (e) {}
  renderTheme();
}
function renderTheme() {
  const dark = isDark();
  $('#themeIcon use').setAttribute('href', dark ? '#i-sun' : '#i-moon');
  $('#themeSwitch').classList.toggle('on', dark);
}
darkMQ.addEventListener('change', renderTheme);
document.addEventListener('keydown', e => {
  if (e.key === '\\' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !$('#form').open) toggleTheme();
});
renderTheme();

/* ---------- Lebar panel kanan: tiap panel (tugas, rutin, item ruang kerja) punya lebarnya sendiri ----------
   Seret tepi kiri panel yang sedang terbuka; lebarnya diingat per panel di perangkat ini. Klik ganda = ukuran awal. */
const SHEET_W0 = 500, SHEETS = ['form', 'recurForm', 'rForm'];
const openSheet = () => document.querySelector('dialog.sheet[open]');
const sheetKey = d => 'sheetW:' + (d ? d.id : '');
function setSheetW(w, save) {
  w = Math.round(Math.max(380, Math.min(w, innerWidth * 0.5))); // paling lebar setengah layar agar konten tetap terbaca
  document.documentElement.style.setProperty('--sheet-w', w + 'px');
  const d = openSheet();
  if (save && d) try { localStorage.setItem(sheetKey(d), w); } catch (e) {}
  return w;
}
/** Panel dibuka / berganti → pakai lebar tersimpan panel itu. */
function applySheetW() {
  const d = openSheet(); if (!d) return;
  let w = 0; try { w = +localStorage.getItem(sheetKey(d)); } catch (e) {}
  setSheetW(w || SHEET_W0);
}
const sheetObs = new MutationObserver(applySheetW);
addEventListener('resize', applySheetW); // jendela diperkecil → panel ikut dibatasi 50%
SHEETS.forEach(id => { const d = document.getElementById(id); if (d) sheetObs.observe(d, { attributes: true, attributeFilter: ['open', 'class'] }); });
/* ---------- Klik di luar panel kanan → panel tertutup ----------
   Diputuskan SETELAH klik diproses (listener ini terdaftar sesudah event delegation di core.js): bila klik itu membuka
   item lain di panel yang sama (kartu / baris lain), panel tetap terbuka berisi item baru. Klik di menu pop-up, toast
   (mis. Urungkan), dialog lain, atau pegangan lebar panel tidak menutup. */
const sheetSubject = d => ({ form: S.editing, recurForm: S.recurEditing, rForm: S.rEditing, briefForm: S.briefEditing })[d.id];
const keepSheet = (el, d) => !el || !el.isConnected || d.contains(el) || !!el.closest('#pop, #toast, .sheet-resize, dialog[open]:not(.sheet)');
let sheetDown = null;
document.addEventListener('pointerdown', e => {
  const d = openSheet();
  sheetDown = d && e.button === 0 && !keepSheet(e.target, d) ? { d, key: sheetSubject(d) } : null;
}, true);
document.addEventListener('click', e => {
  const o = sheetDown; sheetDown = null;
  if (!o || !o.d.open || !o.d.classList.contains('sheet')) return;
  if (sheetSubject(o.d) !== o.key || keepSheet(e.target, o.d)) return; // klik membuka item lain / elemen pengecualian
  o.d.close();
});
function sheetDrag(e) {
  if (e.button) return;
  e.preventDefault();
  let w = 0;
  const move = ev => { w = setSheetW(innerWidth - ev.clientX); };
  const up = () => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up);
    document.body.classList.remove('resizing');
    if (w) setSheetW(w, true);
  };
  document.body.classList.add('resizing');
  addEventListener('pointermove', move); addEventListener('pointerup', up);
}

function toggleSide(open) { $('#side').classList.toggle('open', open); $('#scrim').classList.toggle('open', open); }
function shiftDate(n) {
  const d = new Date(S.date + 'T00:00');
  if (S.view === 'calendar' && S.calMode === 'month') { d.setDate(1); d.setMonth(d.getMonth() + n); }
  else d.setDate(d.getDate() + n * (S.view === 'calendar' ? 7 : 1));
  S.date = ymd(d);
  load();
}

/** Tugas di klien/folder yang dipilih, tanpa saringan pencarian (untuk angka di sidebar). */
function visibleNoQuery() { return S.tasks.filter(t => inScope(t.client)); }
function visible() {
  const q = S.q.trim().toLowerCase(), today = ymd(new Date());
  return S.tasks.filter(t => inScope(t.client) && matchFilter(t, S.filter, today) &&
    (!q || [t.title, t.client, t.notes, ...getLinks(t).map(l => l.url + ' ' + linkLabel(l.url)), ...realSubs(t).map(s => s.title)].join(' ').toLowerCase().includes(q)));
}

/* ---------- Periode bulanan (Board & List) ----------
   Tugas Selesai masuk bulan tanggal diselesaikan; tugas yang belum selesai tetap di bulannya (tidak ikut pindah):
   `period` bila ditambahkan sambil melihat bulan lain (mis. bulan depan), selain itu bulan dibuat.
   Tidak ada data yang dipindah: bulan hanya filter tampilan. Reload selalu kembali ke bulan berjalan. */
const curMonth = () => ymd(new Date()).slice(0, 7);
const viewMonth = () => S.month || curMonth();
const taskMonthOf = t => taskMonth(t, ymd(new Date())); // aturan di js/domain.js
function monthName(k, short) { const [y, m] = k.split('-').map(Number); return (short ? MONTHS[m - 1].slice(0, 3) : MONTHS[m - 1]) + ' ' + y; }
/** Tugas di bulan yang sedang dilihat. Saat mencari: semua bulan. */
function monthTasks() { const all = visible(); return S.q.trim() ? all : all.filter(t => taskMonthOf(t) === viewMonth()); }
function setMonth(k) { S.month = k && k !== curMonth() ? k : ''; render(); $('#view').scrollTop = 0; }
function shiftMonth(n) { const [y, m] = viewMonth().split('-').map(Number); setMonth(ymd(new Date(y, m - 1 + n, 1)).slice(0, 7)); }
/** Baris info di atas Board/List: hasil cari lintas bulan, atau pengingat tugas lama yang belum selesai. */
function monthBanner() {
  // perangkat baru: tugas lama masih dimuat di belakang (js/sync.js loadOlder) → hasil cari / bulan lalu bisa belum lengkap
  const older = S.olderLoading && (S.q.trim() || viewMonth() < curMonth()) ? `<div class="mbanner">${icon('i-clock')}${t('ui.loadingOlder')}</div>` : '';
  const n = filterCount(S.filter); // filter aktif → jelaskan kenapa ada tugas yang tidak tampil
  const fl = n ? `<div class="mbanner">${icon('i-filter')}<span>${t('ui.filtered', { n })}</span>
    <button class="btn"${on('click', ['clearFilters'])}>${t('ui.clearFilters')}</button></div>` : '';
  return older + fl + monthNote();
}
function monthNote() {
  if (S.q.trim()) return `<div class="mbanner">${icon('i-search')}${t('ui.searchingAllMonths')}</div>`;
  if (viewMonth() > curMonth()) return ''; // bulan depan: rencana saja, tanpa pengingat tugas tertinggal
  const old = visible().filter(t => active(t) && taskMonthOf(t) < viewMonth());
  if (!old.length) return '';
  const last = old.map(taskMonth).sort().pop();
  return `<div class="mbanner warn">${icon('i-flag')}<span>${t('ui.unfinished', { n: old.length })}</span>
    <button class="btn"${on('click', ['setMonth', last])}>${t('ui.viewMonth', { month: monthName(last) })}</button></div>`;
}
/* ---------- Cari, filter & urutan di toolbar ----------
   Cari = S.q (sama dengan kolom cari di sidebar; keduanya selalu sama isinya). Filter berlaku di Board, List, Kalender & Jadwal
   (js/domain.js matchFilter); urutan di Board & List (taskSorter). Pilihan diingat di perangkat ini. */
try { S.filter = { ...EMPTY_FILTER, ...JSON.parse(localStorage.getItem('dt:filter') || '{}') }; } catch (e) { S.filter = { ...EMPTY_FILTER }; }
try { S.sort = SORTS.includes(localStorage.getItem('dt:sort')) ? localStorage.getItem('dt:sort') : 'deadline'; } catch (e) { S.sort = 'deadline'; }
const DUES = ['overdue', 'today', 'week', 'none'];
function saveViewOpts() { try { localStorage.setItem('dt:filter', JSON.stringify(S.filter)); localStorage.setItem('dt:sort', S.sort); } catch (e) {} }
function viewChanged() { saveViewOpts(); renderViewTools(); renderMain(); }
function toggleFilter(group, v) {
  if (group === 'due') S.filter = { ...S.filter, due: S.filter.due === v ? '' : v };
  else { const cur = S.filter[group] || []; S.filter = { ...S.filter, [group]: cur.includes(v) ? cur.filter(x => x !== v) : [...cur, v] }; }
  viewChanged();
  const list = $('#pop .opt-list'); if (list && S.viewMenu === 'filter') list.innerHTML = filterMenuHTML(); // menu tetap terbuka
}
function clearFilters() { S.filter = { ...EMPTY_FILTER }; viewChanged(); }
function setSort(k) { S.sort = k; viewChanged(); }
const checkRow = (on_, label, ...calls) => `<button type="button" class="slot-opt check-opt${on_ ? ' sel' : ''}"${on('click', ...calls)}>
  <span class="opt-l">${label}</span>${on_ ? icon('i-check') : ''}</button>`;
function filterMenuHTML() {
  const f = S.filter, n = filterCount(f);
  return `<div class="menu-label">${t('ui.fPriority')}</div>`
    + ['Tinggi', 'Sedang', 'Rendah'].map(v => checkRow((f.prio || []).includes(v), prioIcon(v) + esc(L(v)), ['toggleFilter', 'prio', v])).join('')
    + `<div class="menu-sep"></div><div class="menu-label">${t('ui.fType')}</div>`
    + TYPES.map(v => checkRow((f.type || []).includes(v), `<span class="tag ${TYPE_TAG[v]}">${esc(L(v))}</span>`, ['toggleFilter', 'type', v])).join('')
    + `<div class="menu-sep"></div><div class="menu-label">${t('ui.fDeadline')}</div>`
    + DUES.map(v => checkRow(f.due === v, t('ui.dueLabel', { v }), ['toggleFilter', 'due', v])).join('')
    + (n ? `<div class="menu-sep"></div>${checkRow(false, icon('i-x') + t('ui.clearFilters'), ['closePop'], ['clearFilters'])}` : '');
}
function filterMenu(wrap) { S.viewMenu = 'filter'; openMenu(wrap, filterMenuHTML()); }
function sortMenu(wrap) {
  S.viewMenu = 'sort';
  openMenu(wrap, `<div class="menu-label">${t('ui.sortBy')}</div>`
    + SORTS.map(k => checkRow(S.sort === k, t('ui.sortName', { k }), ['closePop'], ['setSort', k])).join(''));
}
/** Toolbar: tampil sesuai view, angka filter aktif, label urutan, isi kolom cari. */
function renderViewTools() {
  const el = $('#viewTools'); if (!el) return;
  const v = S.view, n = filterCount(S.filter);
  el.style.display = v === 'rutin' ? 'none' : '';
  const sep = $('#toolsSep'); if (sep) sep.style.display = el.style.display;
  $('#sortWrap').style.display = ['board', 'list'].includes(v) ? '' : 'none';
  $('#filterN').textContent = n || '';
  $('#filterBtn').classList.toggle('active', !!n);
  $('#sortLabel').textContent = t('ui.sortName', { k: S.sort });
  $('#sortBtn').title = t('ui.sortTitle', { name: t('ui.sortName', { k: S.sort }) });
  $('#filterBtn').title = n ? t('ui.filtered', { n }) : t('ui.filter');
  $('#sortBtn').classList.toggle('active', S.sort !== 'deadline');
  if (document.activeElement !== $('#tq')) $('#tq').value = S.q;
}

function renderMonthNav() {
  renderViewTools();
  const on = ['board', 'list'].includes(S.view) && !S.ws, cur = !S.month;
  $('#monthnav').style.display = on ? '' : 'none';
  if (!on) return;
  $('#monthLabel').textContent = monthName(viewMonth());
  $('#monthNow').hidden = cur;
}

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({
  sheetReset: () => setSheetW(SHEET_W0, true),
  searchFocus: () => { toggleCollapse(false); $('#q').focus(); },
  setDate: v => { S.date = v; load(); },
  goToday: () => { S.date = ymd(new Date()); load(); },
});
actions({ toggleFilter, clearFilters, setSort, filterMenu, sortMenu, setClient, setMonth, setView, sheetDrag, shiftDate, shiftMonth, toggleCollapse, toggleSide, toggleTheme });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { renderViewTools, filterMenuHTML, toggleFilter, clearFilters, setSort, saveNav, setView, setClient, leaveWs, toggleCollapse, isDark, toggleTheme, renderTheme, setSheetW, applySheetW, sheetDrag, toggleSide, shiftDate, visibleNoQuery, visible, monthName, monthTasks, setMonth, shiftMonth, monthBanner, renderMonthNav, darkMQ, SHEET_W0, SHEETS, openSheet, sheetKey, sheetObs, curMonth, viewMonth, taskMonthOf };
expose({ renderViewTools: () => renderViewTools, toggleFilter: () => toggleFilter, clearFilters: () => clearFilters, setSort: () => setSort, filterMenuHTML: () => filterMenuHTML, saveNav: () => saveNav, setView: () => setView, setClient: () => setClient, leaveWs: () => leaveWs, toggleCollapse: () => toggleCollapse, isDark: () => isDark, toggleTheme: () => toggleTheme, renderTheme: () => renderTheme, setSheetW: () => setSheetW, applySheetW: () => applySheetW, sheetDrag: () => sheetDrag, toggleSide: () => toggleSide, shiftDate: () => shiftDate, visibleNoQuery: () => visibleNoQuery, visible: () => visible, monthName: () => monthName, monthTasks: () => monthTasks, setMonth: () => setMonth, shiftMonth: () => shiftMonth, monthBanner: () => monthBanner, renderMonthNav: () => renderMonthNav, darkMQ: () => darkMQ, SHEET_W0: () => SHEET_W0, SHEETS: () => SHEETS, openSheet: () => openSheet, sheetKey: () => sheetKey, sheetObs: () => sheetObs, curMonth: () => curMonth, viewMonth: () => viewMonth, taskMonthOf: () => taskMonthOf });
