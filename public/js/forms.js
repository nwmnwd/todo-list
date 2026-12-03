/** Dipanggil mesin sinkron setiap kali sebuah tugas berubah (lokal atau dari perangkat lain). */
function onTaskChanged(id, remote) {
  if ($('#subPop').style.display === 'block' && $('#subPop').dataset.for === id) renderSubPop(id);
  if (S.editing === id && $('#form').open) {
    renderSubs();
    if (remote) syncOpenForm();
  }
}
/** Panel edit terbuka & tugas diubah di perangkat lain: perbarui field yang BELUM Anda sentuh. */
function syncOpenForm() {
  const id = S.editing, t = taskById(id), snap = S.formSnap, f = $('#form form');
  if (!snap) return;
  if (!t) { if (!pendingDeletes[id]) { $('#form').close(); toast('Tugas ini dihapus di perangkat lain'); } return; }
  let changed = false;
  for (const k of TASK_FIELDS) {
    const nv = t[k] || '', ov = snap[k] || '';
    if (nv !== ov && (f[k].value || '') === ov) { f[k].value = nv; snap[k] = nv; changed = true; }
  }
  const urls = l => JSON.stringify(l.map(x => x.url));
  if (urls(getLinks(t)) !== urls(getLinks(snap)) && urls(readLinkRows()) === urls(getLinks(snap))) {
    renderLinkRows(getLinks(t).map(l => l.url)); snap.links = clone(getLinks(t)); delete snap.link; changed = true;
  }
  if (changed) {
    refreshPickers();
    const m = $('#formMeta'), prev = m.dataset.base ?? m.textContent;
    m.dataset.base = prev; m.textContent = (prev ? prev + ' · ' : '') + 'Diperbarui dari perangkat lain';
    clearTimeout(syncOpenForm.t); syncOpenForm.t = setTimeout(() => { m.textContent = m.dataset.base; delete m.dataset.base; }, 4000);
  }
}

function submitForm(e) {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  delete data.lk; // input baris link — dibaca terpisah
  data.links = readLinkRows();
  if (data.start && !data.end) {
    const [h, m] = data.start.split(':').map(Number);
    data.end = String(Math.min(h + 1, 23)).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }
  if (data.start && !data.date) data.date = S.date;
  if (!data.start) data.end = '';
  if (data.start && data.end <= data.start) return toast('Jam selesai harus setelah jam mulai.');
  const editing = S.editing, snap = S.formSnap, links = data.links;
  $('#form').close();
  if (!editing) {
    data.subtasks = (S.newSubs || []).filter(s => s.title.trim());
    return createTask(data, 'Tersimpan');
  }
  // Edit: kirim HANYA field yang Anda ubah sejak panel dibuka → perubahan lain (dari perangkat lain,
  // dari kartu, dari kalender) yang terjadi selama panel terbuka tidak tertimpa.
  // Subtask tidak lewat sini — setiap perubahan subtask langsung tersimpan sendiri.
  const f = {};
  for (const k of TASK_FIELDS) if ((data[k] || '') !== ((snap && snap[k]) || '')) f[k] = data[k] || '';
  const urls = l => JSON.stringify(l.map(x => x.url));
  if (urls(links) !== urls(getLinks(snap || {}))) f.links = links;
  Object.keys(f).length ? updateTask(editing, f, 'Tersimpan') : toast('Tersimpan');
}

function openClientForm() {
  toggleSide(false);
  const f = $('#clientForm form');
  f.reset();
  $('#clientForm').showModal();
}

function submitClient(e) {
  e.preventDefault();
  const name = e.target.clientName.value.trim();
  if (!name) return;
  $('#clientForm').close();
  const existing = DB.clients.find(c => c.name.toLowerCase() === name.toLowerCase());
  if (existing) { setClient(existing.name); return toast('Klien "' + existing.name + '" sudah ada'); }
  S.client = name;
  mutate('client', newId(), { t: 'create', obj: { name, createdAt: todayStr() } });
  toast('Klien "' + name + '" ditambahkan');
}

/** Hapus: tugas langsung hilang + toast "Urungkan". Baru dihapus di Supabase setelah 5 detik. */
function removeTask() {
  const id = S.editing, t = DB.tasks.find(x => x.id === id);
  if (!t) return;
  $('#form').close();
  pendingDeletes[id] = setTimeout(() => {
    delete pendingDeletes[id];
    const last = taskById(id) || t; // versi terbaru (eventId bisa saja baru terisi)
    mutate('task', id, { t: 'del' });
    if (gcal.connected) {
      if (last.eventId || (last.date && last.start)) gcal.del(last.eventId || evId(last, 'ev')).catch(() => {});
      if (last.deadlineEventId || last.deadline) gcal.del(last.deadlineEventId || evId(last, 'dl')).catch(() => {});
    }
  }, UNDO_MS);
  load(); // tersembunyi oleh filter pendingDeletes
  toast('Tugas "' + t.title + '" dihapus', { label: 'Urungkan', fn: () => {
    clearTimeout(pendingDeletes[id]); delete pendingDeletes[id];
    load();
    toast('Penghapusan dibatalkan');
  } });
}
// Halaman ditutup sebelum 5 detik → kirim penghapusan yang tertunda (best-effort)
addEventListener('pagehide', () => {
  Object.keys(pendingDeletes).forEach(id => {
    clearTimeout(pendingDeletes[id]); delete pendingDeletes[id];
    if (encKey) mutate('task', id, { t: 'del' });
  });
});

function submitLog(e) {
  e.preventDefault();
  const fields = Object.fromEntries(new FormData(e.target));
  const row = DB.logs.find(l => l.date === S.date && (l.client || '') === (S.client || ''));
  const f = { ...fields, updatedAt: ymd(new Date()) + ' ' + new Date().toTimeString().slice(0, 5) };
  if (row) mutate('log', row._id, { t: 'set', f });
  else mutate('log', newId(), { t: 'create', obj: { date: S.date, client: S.client || '', ...f } });
  toast('Log ' + (S.client || 'umum') + ' tersimpan');
}
