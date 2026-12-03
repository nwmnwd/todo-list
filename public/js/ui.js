
/** Ingat halaman terakhir (view, klien, ruang kerja) agar reload kembali ke sana. */
function saveNav() { try { localStorage.setItem('dt:nav', JSON.stringify({ view: S.view, client: S.client, ws: S.ws || S.wsWant || '' })); } catch (e) {} }
function setView(v) {
  S.view = v; toggleSide(false); leaveWs(); saveNav();
  if (v === 'calendar') { S.scrollCal = true; load(); } else render();
}
function setClient(c) { S.client = c; toggleSide(false); leaveWs(); saveNav(); render(); }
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

function toggleSide(open) { $('#side').classList.toggle('open', open); $('#scrim').classList.toggle('open', open); }
function shiftDate(n) {
  const d = new Date(S.date + 'T00:00');
  if (S.view === 'calendar' && S.calMode === 'month') { d.setDate(1); d.setMonth(d.getMonth() + n); }
  else d.setDate(d.getDate() + n * (S.view === 'calendar' ? 7 : 1));
  S.date = ymd(d);
  load();
}

function visible() {
  const q = S.q.trim().toLowerCase();
  return S.tasks.filter(t => (!S.client || t.client === S.client) &&
    (!q || [t.title, t.client, t.notes, ...getLinks(t).map(l => l.url + ' ' + linkLabel(l.url)), ...realSubs(t).map(s => s.title)].join(' ').toLowerCase().includes(q)));
}
const active = t => t.status !== 'Selesai';

/* ---------- Periode bulanan (Board & List) ----------
   Tugas Selesai masuk bulan tanggal diselesaikan; tugas yang belum selesai tetap di bulannya (tidak ikut pindah):
   `period` bila ditambahkan sambil melihat bulan lain (mis. bulan depan), selain itu bulan dibuat.
   Tidak ada data yang dipindah: bulan hanya filter tampilan. Reload selalu kembali ke bulan berjalan. */
const curMonth = () => ymd(new Date()).slice(0, 7);
const viewMonth = () => S.month || curMonth();
function taskMonth(t) {
  return ((t.status === 'Selesai' && t.doneAt) || t.period || t.recurDate || t.createdAt || t.deadline || ymd(new Date())).slice(0, 7);
}
function monthName(k, short) { const [y, m] = k.split('-').map(Number); return (short ? MONTHS[m - 1].slice(0, 3) : MONTHS[m - 1]) + ' ' + y; }
/** Tugas di bulan yang sedang dilihat. Saat mencari: semua bulan. */
function monthTasks() { const all = visible(); return S.q.trim() ? all : all.filter(t => taskMonth(t) === viewMonth()); }
function setMonth(k) { S.month = k && k !== curMonth() ? k : ''; render(); $('#view').scrollTop = 0; }
function shiftMonth(n) { const [y, m] = viewMonth().split('-').map(Number); setMonth(ymd(new Date(y, m - 1 + n, 1)).slice(0, 7)); }
/** Baris info di atas Board/List: hasil cari lintas bulan, atau pengingat tugas lama yang belum selesai. */
function monthBanner() {
  if (S.q.trim()) return `<div class="mbanner">${icon('i-search')}Mencari di semua bulan</div>`;
  if (viewMonth() > curMonth()) return ''; // bulan depan: rencana saja, tanpa pengingat tugas tertinggal
  const old = visible().filter(t => active(t) && taskMonth(t) < viewMonth());
  if (!old.length) return '';
  const last = old.map(taskMonth).sort().pop();
  return `<div class="mbanner warn">${icon('i-flag')}<span><b>${old.length} tugas</b> belum selesai dari bulan sebelumnya</span>
    <button class="btn" onclick="setMonth('${last}')">Lihat ${monthName(last)}</button></div>`;
}
function renderMonthNav() {
  const on = ['board', 'list'].includes(S.view) && !S.ws, cur = !S.month;
  $('#monthnav').style.display = on ? '' : 'none';
  if (!on) return;
  $('#monthLabel').textContent = monthName(viewMonth());
  $('#monthNow').hidden = cur;
}
