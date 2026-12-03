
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
