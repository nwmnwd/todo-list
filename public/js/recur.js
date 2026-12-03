/* ---------- Tugas rutin (mingguan / bulanan) ----------
   Template disimpan sebagai baris terenkripsi kind 'recur' { title, client, type, priority, freq, day, start, end,
   notes, checklist[], from, last, rev, paused }. Untuk setiap jadwal yang jatuh tempo dibuat TUGAS BIASA
   (id tetap: rt-<template>-<tanggal>-<rev>) → otomatis tampil di Board, List, Kalender & Jadwal, bisa dicentang,
   diberi subtask/komentar seperti tugas lain. Jadwal yang lebih jauh tampil sebagai pratinjau putus-putus di Kalender/Jadwal.
   Aman dari balapan antar perangkat: id tetap (insert ganda = konflik, bukan duplikat) + penanda `last`. */

const DAY_NAMES = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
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
  const when = r.freq === 'weekly' ? 'Setiap ' + DAY_NAMES[+r.day - 1] : r.day === 'last' ? 'Setiap akhir bulan' : 'Setiap tanggal ' + r.day;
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
  const obj = { id, title: r.title, client: r.client || '', type: r.type || 'Desain', priority: r.priority || 'Sedang', status: 'Brief',
    notes: r.notes || '', deadline: d, date: r.start ? d : '', start: r.start || '', end: r.start ? r.end || '' : '',
    subtasks: (r.checklist || []).filter(Boolean).map(t => ({ id: newSubId(), title: t, done: false })),
    createdAt: todayStr(), doneAt: '', recur: r._id, recurDate: d };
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
    if (S.client && r.client !== S.client) continue;
    if (occurrences(r, ds, ds).length && !instancesOf(r._id).some(t => t.recurDate === ds)) out.push(r);
  }
  return out;
}

/* ---------- View "Rutin" ---------- */
function renderRecur() {
  const list = recurs().filter(r => !S.client || r.client === S.client), today = todayStr();
  const q = S.q.trim().toLowerCase();
  const shown = list.filter(r => !q || [r.title, r.client, r.notes].join(' ').toLowerCase().includes(q));
  const head = `<div class="rc-intro">Tugas yang berulang tiap minggu atau tiap bulan. Saat jadwalnya tiba, tugasnya otomatis muncul di
    Board, List, Kalender & Jadwal — lengkap dengan checklist-nya.</div>`;
  if (!list.length) return head + `<div class="empty rc-empty">${icon('i-repeat')}<b>Belum ada tugas rutin</b>
    <span>Contoh: "Laporan mingguan" setiap Jumat, atau "Invoice klien" setiap tanggal 25.</span>
    <button class="btn primary" onclick="openRecurForm()">${icon('i-plus')}Tugas Rutin Baru</button></div>`;
  const group = (freq, label) => {
    const rs = shown.filter(r => r.freq === freq).sort((a, b) => (nextOcc(a, today) || '').localeCompare(nextOcc(b, today) || ''));
    if (!rs.length) return '';
    return `<section class="lgroup"><div class="lg-head static">${icon('i-repeat')}<span>${label}</span><span class="n">${rs.length}</span></div>
      ${rs.map(r => recurRow(r, today)).join('')}</section>`;
  };
  return head + `<div class="lgroups">${group('weekly', 'Mingguan')}${group('monthly', 'Bulanan')}</div>`;
}
function recurRow(r, today) {
  const next = nextOcc(r, today), inst = instancesOf(r._id).filter(active).sort((a, b) => a.recurDate.localeCompare(b.recurDate));
  const n = (r.checklist || []).filter(Boolean).length;
  return `<div class="lrow rcrow${r.paused ? ' paused' : ''}" onclick="openRecurForm('${r._id}')">
    <span class="rc-ic">${icon('i-repeat')}</span>
    <span class="r-main"><span class="r-title">${esc(r.title)}${r.paused ? '<span class="tag gray">Dijeda</span>' : ''}</span>
      <span class="r-det">${esc(recurLabel(r))}${n ? ' · ' + n + ' checklist' : ''}</span></span>
    <span class="l-client">${esc(r.client || '')}</span>
    <span class="rc-next">${r.paused ? '—' : inst.length
      ? `<button class="rc-open" onclick="event.stopPropagation(); openForm('${inst[0].id}')" title="Buka tugasnya">${statusIcon(inst[0].status)}${fmtDate(inst[0].recurDate)}</button>`
      : next ? 'Berikutnya ' + fmtDate(next) : ''}</span>
  </div>`;
}

/* ---------- Form tugas rutin ---------- */
const RC_OPTS = { freq: ['weekly', 'monthly'], wday: ['1', '2', '3', '4', '5', '6', '7'],
  mday: [...Array.from({ length: 31 }, (_, i) => String(i + 1)), 'last'] };
Object.assign(SELECT_OPTIONS, RC_OPTS);
function openRecurForm(id) {
  const r = id ? recurById(id) : null, f = $('#recurForm form');
  S.recurEditing = id || null;
  f.title.value = r ? r.title : '';
  f.freq.value = r ? r.freq : 'weekly';
  f.wday.value = r && r.freq === 'weekly' ? r.day : String((new Date().getDay() + 6) % 7 + 1);
  f.mday.value = r && r.freq === 'monthly' ? r.day : String(new Date().getDate());
  f.rstart.value = r ? r.start || '' : ''; f.rend.value = r ? r.end || '' : '';
  f.client.value = r ? r.client || '' : S.client || '';
  f.rtype.value = r ? r.type || 'Desain' : 'Desain'; f.rprio.value = r ? r.priority || 'Sedang' : 'Sedang';
  f.checklist.value = r ? (r.checklist || []).join('\n') : '';
  f.notes.value = r ? r.notes || '' : '';
  f.paused.checked = !!(r && r.paused);
  $('#rcTitle').textContent = r ? 'Edit tugas rutin' : 'Tugas rutin baru';
  $('#rcDel').style.display = r ? '' : 'none';
  $('#rcPauseRow').style.display = r ? '' : 'none';
  $('#rcClients').innerHTML = (S.clients || []).map(c => `<option value="${esc(c)}">`).join('');
  recurFreqChanged();
  $('#recurForm').showModal();
  f.title.focus();
}
function recurFreqChanged() {
  const f = $('#recurForm form'), w = f.freq.value === 'weekly';
  $('#rcWday').style.display = w ? '' : 'none'; $('#rcMday').style.display = w ? 'none' : '';
  refreshPickers();
  const r = { freq: f.freq.value, day: w ? f.wday.value : f.mday.value };
  $('#rcPreview').textContent = 'Berikutnya: ' + longDate(nextOcc(r, todayStr())) + (f.paused.checked ? ' (dijeda)' : '');
}
function submitRecur(e) {
  e.preventDefault();
  const f = e.target, w = f.freq.value === 'weekly';
  const title = f.title.value.trim();
  if (!title) return f.title.focus();
  if (f.rstart.value && f.rend.value && f.rend.value <= f.rstart.value) return toast('Jam selesai harus setelah jam mulai');
  const data = { title, freq: f.freq.value, day: w ? f.wday.value : f.mday.value, start: f.rstart.value, end: f.rstart.value ? f.rend.value : '',
    client: f.client.value.trim(), type: f.rtype.value, priority: f.rprio.value, notes: f.notes.value.trim(),
    checklist: f.checklist.value.split('\n').map(s => s.replace(/^\s*(?:[-*•–]|\d+[.)]|\[[ xX]?\])\s*/, '').trim()).filter(Boolean),
    paused: f.paused.checked };
  $('#recurForm').close();
  const id = S.recurEditing;
  if (!id) {
    mutate('recur', newId(), { t: 'create', obj: { ...data, from: todayStr(), last: '', rev: 0 } });
    toast('Tugas rutin dibuat — ' + recurLabel(data));
  } else {
    const r = recurById(id); if (!r) return;
    const sched = ['freq', 'day', 'start', 'end', 'title', 'client', 'type', 'priority', 'notes'].some(k => (r[k] || '') !== (data[k] || ''))
      || JSON.stringify(r.checklist || []) !== JSON.stringify(data.checklist);
    const f2 = { ...data };
    if (sched) { // jadwal berikutnya yang belum disentuh dibuat ulang dengan pengaturan baru
      const today = todayStr(), stale = instancesOf(id).filter(t => t.recurDate >= today && t.status === 'Brief' && !getSubs(t).some(s => s.done));
      stale.forEach(t => { mutate('task', t.id, { t: 'del' }); gcalDrop(t); });
      if (stale.length) { f2.last = addDays(today, -1); f2.rev = (r.rev || 0) + 1; }
    }
    mutate('recur', id, { t: 'set', f: f2 });
    toast('Tugas rutin disimpan');
  }
  ensureRecurring();
}
function deleteRecur() {
  const r = recurById(S.recurEditing); if (!r) return;
  $('#recurForm').close();
  askConfirm({ title: 'Hapus tugas rutin?', ok: 'Hapus', danger: true,
    html: `<b>${esc(r.title)}</b> tidak akan dibuat lagi. Tugas yang sudah muncul (${instancesOf(r._id).length}) tetap ada di Board.` })
  .then(yes => { if (yes) { mutate('recur', r._id, { t: 'del' }); toast('Tugas rutin dihapus'); } });
}
