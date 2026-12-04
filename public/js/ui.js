
/** Ingat halaman terakhir (view, klien, ruang kerja) agar reload kembali ke sana. */
import { $, actions, expose, icon, on, S, t, ymd } from './core.js';
import { active, taskMonth } from './domain.js';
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
  const q = S.q.trim().toLowerCase();
  return S.tasks.filter(t => inScope(t.client) &&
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
  return older + monthNote();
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
function renderMonthNav() {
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
actions({ setClient, setMonth, setView, sheetDrag, shiftDate, shiftMonth, toggleCollapse, toggleSide, toggleTheme });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { saveNav, setView, setClient, leaveWs, toggleCollapse, isDark, toggleTheme, renderTheme, setSheetW, applySheetW, sheetDrag, toggleSide, shiftDate, visibleNoQuery, visible, monthName, monthTasks, setMonth, shiftMonth, monthBanner, renderMonthNav, darkMQ, SHEET_W0, SHEETS, openSheet, sheetKey, sheetObs, curMonth, viewMonth, taskMonthOf };
expose({ saveNav: () => saveNav, setView: () => setView, setClient: () => setClient, leaveWs: () => leaveWs, toggleCollapse: () => toggleCollapse, isDark: () => isDark, toggleTheme: () => toggleTheme, renderTheme: () => renderTheme, setSheetW: () => setSheetW, applySheetW: () => applySheetW, sheetDrag: () => sheetDrag, toggleSide: () => toggleSide, shiftDate: () => shiftDate, visibleNoQuery: () => visibleNoQuery, visible: () => visible, monthName: () => monthName, monthTasks: () => monthTasks, setMonth: () => setMonth, shiftMonth: () => shiftMonth, monthBanner: () => monthBanner, renderMonthNav: () => renderMonthNav, darkMQ: () => darkMQ, SHEET_W0: () => SHEET_W0, SHEETS: () => SHEETS, openSheet: () => openSheet, sheetKey: () => sheetKey, sheetObs: () => sheetObs, curMonth: () => curMonth, viewMonth: () => viewMonth, taskMonthOf: () => taskMonthOf });
