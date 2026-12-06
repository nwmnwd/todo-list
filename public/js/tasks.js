/* ---------- Actions ---------- */

import { $, actions, expose, fmtDate, L, S, t, ymd } from './core.js';
import { clone, getLinks } from './ops.js';
import { active } from './domain.js';
import { DB, mutate, newId, toast, todayStr } from './sync.js';
import { syncTaskToCalendar } from './gcal.js';
import { monthName } from './ui.js';
import { renderMain } from './render.js';
import { defaultClient } from './folders.js';

function findTask(id) { return S.tasks.find(t => t.id === id); }

const taskById = id => DB.tasks.find(t => t.id === id);
const TASK_FIELDS = ['title', 'client', 'type', 'status', 'priority', 'deadline', 'notes', 'date', 'start', 'end'];

/** Klien yang diketik di tugas / template rutin disimpan sebagai data klien sendiri (sama seperti tombol + di sidebar).
    Tanpa ini klien baru hanya tampil karena ada tugas yang memakainya, lalu hilang dari sidebar saat tugas itu dihapus. */
function ensureClient(name) {
  name = (name || '').trim();
  if (!name || DB.clients.some(c => c.name === name)) return;
  mutate('client', newId(), { t: 'create', obj: { name, createdAt: todayStr() } });
}
/** Sekali setelah semua tugas termuat: klien lama yang hanya ada di tugas ikut disimpan (data sebelum perbaikan ini). */
function ensureTaskClients() { new Set(DB.tasks.map(tk => tk.client)).forEach(ensureClient); dedupeClients(); }
/** Klien bernama sama (dua perangkat membuatnya bersamaan) → simpan satu saja: id terkecil, sehingga semua perangkat
    memilih catatan yang sama dan hasilnya tidak saling bertabrakan. Warna yang pernah dipilih dipertahankan. */
function dedupeClients() {
  const by = {};
  for (const c of DB.clients) if (c.name) (by[c.name] = by[c.name] || []).push(c);
  for (const list of Object.values(by)) {
    if (list.length < 2) continue;
    list.sort((a, b) => (a._id < b._id ? -1 : 1));
    const [keep, ...extra] = list, color = keep.color || (extra.find(c => c.color) || {}).color;
    if (color && !keep.color) mutate('client', keep._id, { t: 'set', f: { color } });
    extra.forEach(c => mutate('client', c._id, { t: 'del' }));
  }
}
/** Tugas baru → operasi "create". */
function createTask(fields, msg) {
  ensureClient(fields.client);
  const id = newId(), d = todayStr();
  const obj = { ...fields, id, createdAt: d, doneAt: fields.status === 'Selesai' ? d : '' };
  if (S.month && !S.ws && !obj.period) obj.period = S.month; // ditambahkan sambil melihat bulan lain → masuk bulan itu
  delete obj.link;
  mutate('task', id, { t: 'create', obj });
  if (obj.period) toast(t('tasks.addedTo', { month: monthName(obj.period) }));
  else if (msg) toast(msg);
  syncTaskToCalendar(id);
  return taskById(id);
}
/** Ubah sebagian field tugas → operasi "set" (hanya field yang diberikan; field lain tak tersentuh). */
function updateTask(id, f, msg) {
  const t = taskById(id);
  if (!t) return;
  const before = calSig(t);
  if ('client' in f) ensureClient(f.client);
  mutate('task', id, { t: 'set', f, at: todayStr() });
  if (msg) toast(msg);
  // Sinkron ke Google Calendar hanya bila ada yang berubah di sisi kalender
  // (mis. pindah To Do → Proses tidak mengubah apa pun di kalender, jadi dilewati).
  const after = taskById(id);
  if (after && before !== calSig(after)) syncTaskToCalendar(id);
  return after;
}
/** Kompatibilitas: simpan dari objek data (buat baru bila belum ada). */
function saveTask(data, msg) {
  const { id, ...f } = data;
  return id && taskById(id) ? updateTask(id, f, msg) : createTask(f, msg);
}
/** Ringkasan field yang tampil di Google Calendar; jika sama, tak perlu sinkron. */
function calSig(t) {
  return JSON.stringify([t.title, t.client, getLinks(t).map(l => l.url), t.notes, t.date, t.start, t.end, t.deadline, t.status === 'Selesai']);
}

function setStatus(id, status) {
  const task = taskById(id);
  if (task && task.status !== status) updateTask(id, { status }, status === 'Selesai' ? t('tasks.done') : t('tasks.movedTo', { status: L(status) }));
}
function toggleDone(id) { const t = DB.tasks.find(x => x.id === id); if (t) setStatus(id, active(t) ? 'Selesai' : 'Proses'); }

function openForm(id, status, preset) {
  if (id && id.startsWith('tmp-')) return toast(t('tasks.stillSaving'));
  if (S.editing && $('#form').open) autoSave(); // pindah ke tugas lain: simpan dulu ketikan yang tertunda
  if ($('#recurForm').open) $('#recurForm').close();
  const f = $('#form form');
  const task = id ? findTask(id) : { status: status || 'To Do', type: 'Desain', priority: 'Sedang', client: defaultClient(),
                              ...defaultSchedule(preset), ...preset };
  S.editing = id || null;
  S.formSnap = id ? clone(task) : null; // pembanding: saat Simpan hanya field yang berubah yang dikirim
  S.newSubs = id ? null : [];        // subtask tugas baru disimpan bersama saat dibuat
  S.newFiles = id ? null : [];       // file yang diunggah di popup tugas baru
  TASK_FIELDS.forEach(k => f[k].value = task[k] || '');
  renderLinkRows(getLinks(task).map(l => l.url));
  renderSubs();
  $('#formTitle').textContent = id ? '' : t('tasks.newTask');
  $('#delBtn').style.display = id ? '' : 'none';
  $('#formActions').style.display = id ? 'none' : ''; // tugas yang ada tersimpan otomatis
  setSaveState('');
  $('#formMeta').textContent = id ? [task.createdAt && t('tasks.created', { date: fmtDate(task.createdAt) }), task.doneAt && t('tasks.doneOn', { date: fmtDate(task.doneAt) })]
    .filter(Boolean).join(' · ') : '';
  refreshPickers();
  closePop();

  // Tugas yang sudah ada: panel samping kanan (non-modal) — halaman tetap terlihat & bisa diklik,
  // klik kartu lain langsung mengganti isi panel. Tugas baru: popup di tengah (modal).
  const dlg = $('#form');
  if (dlg.open && dlg.classList.contains('sheet') !== !!id) dlg.close();
  dlg.classList.toggle('sheet', !!id);
  if (id) {
    if (!dlg.open) dlg.show();
    $('.app').classList.add('sheet-open');
    dlg.scrollTop = 0;
    renderMain(); // sorot kartu yang sedang diedit
  } else dlg.showModal();
  S.actAll = false; // daftar aktivitas kembali ringkas tiap panel dibuka
  $('#cmtInput').value = ''; cmtTyping($('#cmtInput'));
  setFormTab(S.formTab); updateTabCounts(); renderActivity();
  autoGrow(f.title); autoGrow(f.notes); // ukur setelah panel tampil
}

/**
 * Jadwal bawaan tugas baru: tanggal hari ini (atau tanggal yang sedang dilihat / diklik),
 * jam mulai = setengah jam berikutnya dari sekarang (09:00 untuk hari lain), durasi 1 jam.
 */
function defaultSchedule(preset = {}) {
  const today = ymd(new Date());
  const date = preset.date || preset.deadline || (['today', 'calendar'].includes(S.view) ? S.date : today);
  const now = new Date(), next = Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / 30) * 30;
  const start = date === today ? Math.min(next, 23 * 60) : 9 * 60;
  return { date, start: hm(start), end: hm(Math.min(start + 60, 23 * 60 + 59)) };
}

function closeForm() {
  autoSave(); // ketikan terakhir (judul/catatan/link) langsung disimpan saat panel ditutup
  // popup tugas baru ditutup tanpa Simpan → file yang sudah terunggah dibuang dari Storage
  if (!S.editing && S.newFiles && S.newFiles.length) attDeleteObjects(S.newFiles.map(f => f.id));
  if (!S.editing) S.newFiles = null;
  closePop();
  $('.app').classList.remove('sheet-open');
  renderMain();
}

/** Tambahkan https:// bila link ditulis tanpa protokol (mis. "figma.com/file/…"). */
function normalizeUrl(s) {
  s = (s || '').trim();
  return !s || /^https?:\/\//i.test(s) ? s : 'https://' + s;
}

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({ openForm, setStatus });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { ensureClient, ensureTaskClients, dedupeClients, findTask, createTask, updateTask, saveTask, calSig, setStatus, toggleDone, openForm, defaultSchedule, closeForm, normalizeUrl, taskById, TASK_FIELDS };
expose({ ensureClient: () => ensureClient, dedupeClients: () => dedupeClients, ensureTaskClients: () => ensureTaskClients, findTask: () => findTask, createTask: () => createTask, updateTask: () => updateTask, saveTask: () => saveTask, calSig: () => calSig, setStatus: () => setStatus, toggleDone: () => toggleDone, openForm: () => openForm, defaultSchedule: () => defaultSchedule, closeForm: () => closeForm, normalizeUrl: () => normalizeUrl, taskById: () => taskById, TASK_FIELDS: () => TASK_FIELDS });
