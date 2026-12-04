/** Dipanggil mesin sinkron setiap kali sebuah tugas berubah (lokal atau dari perangkat lain). */
function onTaskChanged(id, remote) {
  if ($('#subPop').style.display === 'block' && $('#subPop').dataset.for === id) renderSubPop(id);
  if (S.editing === id && $('#form').open) {
    renderSubs(); renderActivity(); renderAttach();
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
    refreshPickers(); autoGrow(f.title); autoGrow(f.notes); updateTabCounts();
    const m = $('#formMeta'), prev = m.dataset.base ?? m.textContent;
    m.dataset.base = prev; m.textContent = (prev ? prev + ' · ' : '') + 'Diperbarui dari perangkat lain';
    clearTimeout(syncOpenForm.t); syncOpenForm.t = setTimeout(() => { m.textContent = m.dataset.base; delete m.dataset.base; }, 4000);
  }
}

/** Rapikan jadwal: jam mulai tanpa jam selesai → +1 jam; jam tanpa tanggal → tanggal yang dilihat. Kembalikan pesan bila tidak valid. */
function normSchedule(data) {
  if (data.start && !data.end) {
    const [h, m] = data.start.split(':').map(Number);
    data.end = String(Math.min(h + 1, 23)).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }
  if (data.start && !data.date) data.date = S.date;
  if (!data.start) data.end = '';
  return data.start && endDay(data) === data.date && data.end <= data.start ? 'Jam selesai harus setelah jam mulai.' : '';
}

/** Isi form → field yang BERBEDA dari snapshot (hanya itu yang dikirim; perubahan dari tempat lain tak tertimpa). */
function formDiff() {
  const fm = $('#form form'), snap = S.formSnap || {}, data = {};
  TASK_FIELDS.forEach(k => data[k] = fm[k].value || '');
  const err = normSchedule(data);
  const f = {};
  for (const k of TASK_FIELDS) if (data[k] !== (snap[k] || '')) f[k] = data[k];
  if (err) { delete f.date; delete f.start; delete f.end; }
  if (!data.title.trim()) delete f.title; // judul kosong tidak disimpan
  const links = readLinkRows(), urls = l => JSON.stringify(l.map(x => x.url));
  if (urls(links) !== urls(getLinks(snap))) f.links = links;
  return { f, err, data };
}

/* ---------- Simpan otomatis (panel tugas yang sudah ada) ----------
   Pilihan (status, tanggal, klien, …) tersimpan seketika; ketikan (judul, catatan, link) setelah jeda 600 ms,
   atau langsung saat panel ditutup / pindah tugas. Tiap simpan = operasi "set" berisi field yang berubah saja. */
let autoT = null;
function formEdited(e) {
  if (!S.editing || !$('#form').open) return;
  const n = e.target.name;
  if (!TASK_FIELDS.includes(n) && n !== 'lk') return;            // input subtask punya jalurnya sendiri
  if (n === 'client' && e.type === 'input') return;              // klien: simpan saat dipilih / keluar dari kolom
  clearTimeout(autoT);
  const typing = e.type === 'input';
  setSaveState(typing ? '' : 'saving');
  autoT = setTimeout(autoSave, typing ? 600 : 0);
}
function autoSave() {
  clearTimeout(autoT); autoT = null;
  const id = S.editing, snap = S.formSnap;
  if (!id || !snap || !taskById(id)) return;
  const { f, err, data } = formDiff(), fm = $('#form form');
  if (err) toast(err);
  else if (data.end !== fm.end.value || data.date !== fm.date.value) { fm.end.value = data.end; fm.date.value = data.date; refreshPickers(); }
  if (!Object.keys(f).length) return setSaveState('');
  updateTask(id, f);
  Object.assign(snap, clone(f));
  if (f.links) delete snap.link;
  if ('status' in f) $('#formMeta').textContent = [snap.createdAt && 'Dibuat ' + fmtDate(snap.createdAt),
    f.status === 'Selesai' && 'Selesai ' + fmtDate(todayStr())].filter(Boolean).join(' · ');
  setSaveState('saved');
}
function setSaveState(st) {
  const el = $('#saveState');
  el.textContent = st === 'saving' ? 'Menyimpan…' : st === 'saved' ? 'Tersimpan' : '';
  clearTimeout(setSaveState.t);
  if (st === 'saved') setSaveState.t = setTimeout(() => { el.textContent = ''; }, 1600);
}
/* ---------- Tab di panel: Subtask / Catatan / Link (tab terakhir diingat di perangkat ini) ---------- */
try { S.formTab = localStorage.getItem('formTab') || 'subs'; } catch (e) { S.formTab = 'subs'; }
function setFormTab(tab) {
  S.formTab = tab;
  try { localStorage.setItem('formTab', tab); } catch (e) {}
  document.querySelectorAll('#form .ftabs [data-tab]').forEach(b => {
    b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab);
  });
  document.querySelectorAll('#form .tabpane').forEach(p => { p.hidden = p.dataset.pane !== tab; });
  if (tab === 'notes') autoGrow($('#form form').notes); // tinggi baru bisa diukur saat tab tampil
}
/** Angka di tab: jumlah subtask & link, titik bila ada catatan. */
function updateTabCounts() {
  const n = subStats({ subtasks: formSubs() }).n, l = readLinkRows().length + formFiles().length;
  $('#tabSubN').textContent = n || '';
  $('#tabLinkN').textContent = l || '';
  $('#tabNoteDot').classList.toggle('on', !!$('#form form').notes.value.trim());
}

/* ---------- Aktivitas (riwayat perubahan, terbaru di atas) ---------- */
const ACT_SHOW = 8;
function relTime(ts, dayOnly) {
  const d = new Date(ts), now = new Date(), today = ymd(now), day = ymd(d), diff = (now - d) / 60000;
  if (dayOnly) return day === today ? 'hari ini' : day === offsetDate(-1) ? 'kemarin' : fmtDate(day);
  if (diff < 1) return 'baru saja';
  if (diff < 60) return Math.floor(diff) + ' mnt';
  if (day === today) return Math.floor(diff / 60) + ' jam';
  if (day === offsetDate(-1)) return 'kemarin';
  return fmtDate(day);
}
/** Kalimat aktivitas: kata kerja (abu-abu) + objek (tebal). */
function actText(e) {
  const b = v => `<b>${esc(v)}</b>`, cut = v => (v || '').length > 48 ? v.slice(0, 47) + '…' : v;
  switch (e.k) {
    case 'create':   return 'membuat tugas ini';
    case 'comment':  return 'berkomentar';
    case 'status':   return `mengubah status ke ${b(e.to)}`;
    case 'priority': return `mengubah prioritas ke ${b(e.to)}`;
    case 'type':     return `mengubah jenis ke ${b(e.to || '—')}`;
    case 'client':   return e.to ? `mengatur klien ke ${b(e.to)}` : 'menghapus klien';
    case 'title':    return `mengganti judul ke ${b('“' + cut(e.to) + '”')}`;
    case 'deadline': return e.to ? `mengatur deadline ke ${b(fmtDate(e.to))}` : 'menghapus deadline';
    case 'sched': {
      const [d, s, en] = e.to || [];
      return s ? `menjadwalkan ke ${b(fmtDate(d) + ', ' + s + (en ? '–' + en : ''))}` : d ? `mengatur tanggal kerja ${b(fmtDate(d))}` : 'menghapus jadwal';
    }
    case 'notes':    return 'memperbarui catatan';
    case 'links':    return e.n ? `memperbarui link (${b(String(e.n))})` : 'menghapus semua link';
    case 'file+':    return `melampirkan ${b(cut(e.v))}`;
    case 'file-':    return `menghapus lampiran ${b(cut(e.v))}`;
    case 'sub+':     return `menambah subtask ${b(cut(e.v))}`;
    case 'subDone':  return `menyelesaikan ${b(cut(e.v))}`;
    case 'subUndo':  return `membuka lagi ${b(cut(e.v))}`;
    case 'sub-':     return `menghapus subtask ${b(cut(e.v))}`;
    default:         return 'memperbarui tugas';
  }
}
/** Penanda di garis waktu: avatar untuk komentar, titik berwarna untuk perubahan. */
function actIcon(e, who) {
  if (e.k === 'comment') return avatar(who);
  const c = e.k === 'status' ? STATUS_COLOR[e.to] : e.k === 'subDone' ? 'var(--s-selesai)'
    : e.k === 'priority' && e.to === 'Tinggi' ? 'var(--danger)' : e.k === 'create' ? '' : 'var(--muted)';
  return `<i class="act-pt${e.k === 'create' ? ' hollow' : ''}"${c ? ` style="background:${c}"` : ''}></i>`;
}
/** Teks komentar: aman (di-escape), baris baru dipertahankan, URL jadi tautan. */
function cmtHTML(v) {
  return esc(v).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}
function renderActivity() {
  const sec = $('#actSec'), t = S.editing && taskById(S.editing);
  sec.hidden = !t;
  if (!t) return;
  const a = (Array.isArray(t.activity) ? t.activity : []).slice();
  // tugas lama (sebelum ada riwayat): tampilkan tanggal dibuat sebagai entri pertama
  if (!a.some(e => e.k === 'create') && t.createdAt) a.unshift({ k: 'create', at: new Date(t.createdAt + 'T00:00').getTime(), day: true });
  const list = a.sort((x, y) => y.at - x.at), show = S.actAll ? list : list.slice(0, ACT_SHOW), me = meName();
  setHTML($('#activity'), show.map(e => {
    const who = me; // akun pribadi: semua entri milik Anda → selalu pakai nama terbaru
    return `<div class="act${e.k === 'comment' ? ' cmt' : ''}" id="act-${e.id || e.k + e.at}">
      <span class="act-ic">${actIcon(e, who)}</span>
      <div class="act-body">
        <div class="act-line"><span class="act-what"><b class="act-who">${esc(who)}</b> ${actText(e)}</span>
          <span class="act-time" title="${esc(new Date(e.at).toLocaleString('id-ID'))}">${relTime(e.at, e.day)}</span></div>
        ${e.k === 'comment' ? `<div class="act-bubble"><button type="button" class="cmt-del" title="Hapus komentar" onclick="delComment('${esc(e.id)}')">${icon('i-trash')}</button>${cmtHTML(e.v)}</div>` : ''}
      </div></div>`;
  }).join('')
    + (list.length > ACT_SHOW ? `<button type="button" class="act-more" onclick="S.actAll = !S.actAll; renderActivity()">${
        S.actAll ? 'Tampilkan lebih sedikit' : 'Tampilkan semua (' + list.length + ')'}</button>` : ''));
  $('#cmtAvatar').innerHTML = avatar(me);
}

/* Komentar: Enter = kirim, Shift+Enter = baris baru */
function cmtKey(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendComment(); }
}
function cmtTyping(el) { if (el.value) autoGrow(el); else el.style.height = ''; $('#cmtSend').disabled = !el.value.trim(); }
function sendComment() {
  const el = $('#cmtInput'), text = el.value.trim(), id = S.editing;
  if (!text || !id || !taskById(id)) return;
  mutate('task', id, { t: 'cmt+', id: 'c' + newSubId(), text });
  el.value = ''; cmtTyping(el); el.focus();
}
function delComment(cid) {
  const id = S.editing; if (!id) return;
  askConfirm({ title: 'Hapus komentar?', ok: 'Hapus', danger: true, html: 'Komentar ini akan dihapus permanen.' })
    .then(yes => { if (yes) mutate('task', id, { t: 'cmt-', id: cid }); });
}

/** Textarea tumbuh mengikuti isi (judul & catatan tanpa scrollbar). */
function autoGrow(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }
/** Enter di judul: tugas baru → simpan; tugas yang ada → selesai mengetik (tanpa baris baru). */
function titleKey(e) {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if (S.editing) { autoSave(); e.target.blur(); }
  else e.target.form.requestSubmit();
}
addEventListener('pagehide', () => { if (S.editing) autoSave(); });

function submitForm(e) {
  e.preventDefault();
  if (S.editing) return autoSave(); // Enter di kolom link dsb. — panel tetap terbuka
  if (attBusy()) return toast('Tunggu sampai file selesai diunggah…');
  const data = Object.fromEntries(new FormData(e.target));
  data.links = readLinkRows();
  data.files = S.newFiles || []; S.newFiles = null; // file sudah terunggah → ikut tugas baru
  const err = normSchedule(data);
  if (err) return toast(err);
  if (!data.title.trim()) return toast('Judul belum diisi.');
  $('#form').close();
  data.subtasks = (S.newSubs || []).filter(s => s.title.trim());
  createTask(data, 'Tersimpan');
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
function removeTask(id = S.editing) {
  const t = DB.tasks.find(x => x.id === id);
  if (!t) return;
  if ($('#form').open && S.editing === id) $('#form').close();
  pendingDeletes[id] = setTimeout(() => {
    delete pendingDeletes[id];
    const last = taskById(id) || t; // versi terbaru (eventId bisa saja baru terisi)
    mutate('task', id, { t: 'del' });
    attDeleteObjects(getFiles(last).map(f => f.id)); // file lampirannya ikut dihapus dari Storage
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

