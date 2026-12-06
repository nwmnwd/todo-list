/* ---------- State lokal (sudah terdekripsi) ---------- */

import { $, S, esc, expose, meName, t, ymd } from './core.js';
import { UID, decryptRow, encKey, encryptObj, sb } from './crypto.js';
import { applyOps, clone } from './ops.js';
import { PAGE, fetchAllPages, fetchKeyset, recentCutoff, recentFilter } from './paging.js';

const DB = { tasks: [], clients: [], recurs: [], briefs: [], folders: [] };
const newId = () => crypto.randomUUID();

let pending = 0;
function busy(on) {
  pending += on ? 1 : -1;
  $('#busy').style.display = pending > 0 ? 'block' : 'none';
  $('#syncState').textContent = pending > 0 ? t('sync.syncing') : '';
}
/** Toast. action = { label, fn } menambahkan tombol (mis. "Urungkan"). */
function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button type="button">${esc(action.label)}</button>` : '');
  if (action) t.querySelector('button').onclick = () => { hideToast(); action.fn(); };
  t.style.display = 'flex';
  clearTimeout(toast.t);
  toast.t = setTimeout(hideToast, action ? UNDO_MS : 3000);
}
function hideToast() { $('#toast').style.display = 'none'; }
const UNDO_MS = 5000;
const pendingDeletes = {};

/** Susun ulang S dari DB lalu render (dipakai shiftDate, setView, ganti tanggal). Tanpa jaringan. */
function load() {
  S.tasks = DB.tasks.filter(t => !pendingDeletes[t.id]);
  S.clientNames = DB.clients.map(c => c.name);
  S.calEvents = typeof gevVisible === 'function' ? gevVisible() : []; // event kalender utama Google (js/gcal.js)
  S.events = S.calEvents.filter(e => e.date === S.date);
  render();
}

/* ---------- Cache lokal (IndexedDB) + sinkron delta ----------
 * ROWS = salinan baris server yang MASIH TERENKRIPSI (id → {id,kind,cipher,iv,updated_at,version}).
 * Disimpan di IndexedDB per pengguna bersama lastSync, sehingga aplikasi bisa tampil seketika saat dibuka,
 * lalu hanya mengambil baris yang berubah sejak lastSync (termasuk tanda hapus / "tombstone").
 * Cache tetap terenkripsi — tanpa master password isinya hanya teks acak, sama seperti di server. */
let ROWS = {}, lastSync = 0, lastSyncAt = 0, syncing = false;
/** Muat awal "terbaru dulu" (js/paging.js): batas waktu tugas lama yang BELUM selesai diambil; '' = semua sudah ada.
    Disimpan di cache agar bila tab ditutup di tengah jalan, pengambilan dilanjutkan saat dibuka lagi. */
let olderCut = '', olderBusy = false, olderWait = [];
/** Kosongkan cache sinkron di memori (logout). */
function resetSyncState() { ROWS = {}; lastSync = 0; olderCut = ''; S.olderLoading = false; }
let SOFT = true; // false bila kolom `deleted` belum ada (migrasi SQL belum dijalankan) → sinkron penuh seperti dulu
let VERS = true; // false bila kolom `version` belum ada → simpan "yang terakhir menang" seperti dulu (tanpa deteksi konflik)
const COLS = () => 'id,kind,cipher,iv,updated_at' + (SOFT ? ',deleted' : '') + (VERS ? ',version' : '');
const colMissing = (e, c) => !!e && new RegExp(c).test(e.message || '') && /column|schema/i.test(e.message || '');

const idb = {
  _db: null,
  open() {
    return this._db || (this._db = new Promise((ok, no) => {
      const r = indexedDB.open('designer-todo', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('state');
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    }));
  },
  async run(mode, fn) {
    try {
      const db = await this.open();
      return await new Promise(ok => {
        const req = fn(db.transaction('state', mode).objectStore('state'));
        req.onsuccess = () => ok(req.result); req.onerror = () => ok(null);
      });
    } catch (e) { return null; } // IndexedDB tak tersedia (mis. mode privat) → jalan tanpa cache
  },
  get(k) { return this.run('readonly', s => s.get(k)); },
  put(k, v) { return this.run('readwrite', s => s.put(v, k)); },
  del(k) { return this.run('readwrite', s => s.delete(k)); },
};
let saveT;
function saveCache() {
  if (!UID) return;
  const uid = UID; clearTimeout(saveT);
  saveT = setTimeout(() => idb.put(uid, { rows: ROWS, lastSync, olderCut }), 300);
}
/** Baca cache pengguna ini ke ROWS/lastSync (belum didekripsi). true bila ada cache. */
async function openCache() {
  const c = await idb.get(UID);
  // Gabung: isi cache sebagai dasar, ditimpa tulisan sesi ini yang mungkin belum sempat masuk cache (mis. canary saat daftar)
  ROWS = { ...((c && c.rows) || {}), ...ROWS }; lastSync = (c && c.lastSync) || 0; olderCut = (c && c.olderCut) || ''; S.olderLoading = !!olderCut;
  return !!c;
}
const pickRow = r => ({ id: r.id, kind: r.kind, cipher: r.cipher, iv: r.iv, updated_at: r.updated_at || '', version: r.version || 0 });

/* ---------- Mesin sinkron: operasi + antrean per baris + compare-and-swap ----------
 * Setiap perubahan dinyatakan sebagai OPERASI kecil ("status = Proses", "subtask X selesai"), bukan menimpa seluruh objek.
 * Per baris:
 *   SY.base[id]  = state terakhir yang DIKONFIRMASI server { kind, obj, version, deleted }
 *   SY.queue[id] = operasi lokal yang belum terkonfirmasi
 *   tampilan     = base + operasi di atasnya  → perubahan kita tak pernah "lompat balik"
 * Penulisan per baris berurutan (satu request per baris dalam satu waktu) dan bersyarat versi:
 *   update … where version = N   → gagal bila perangkat lain menyimpan duluan
 *   → ambil versi terbaru, terapkan ULANG operasi di atasnya, coba lagi (rebase).
 * Data masuk (Realtime / delta) hanya dipakai bila versinya lebih baru → pantulan sendiri,
 * pesan terlambat, terbalik, atau ganda otomatis terabaikan. Hapus selalu menang. */
const SY = { base: {}, queue: {}, kind: {}, running: {}, retryT: {}, fails: {} };
const todayStr = () => ymd(new Date());
const sleep = ms => new Promise(r => setTimeout(r, ms));


/** Objek yang ditampilkan = base terkonfirmasi + operasi yang belum terkonfirmasi. */
function displayed(id) {
  const b = SY.base[id], q = SY.queue[id] || [];
  const start = b && !b.deleted ? clone(b.obj) : null;
  return q.length ? applyOps(start, q) : start;
}
/** Status lama "Brief" sekarang bernama "To Do" (data lama tidak perlu diubah di server). */
const OLD_ST = s => s === 'Brief' ? 'To Do' : s;
function normTask(t) {
  if (t.status !== 'Brief' && !(Array.isArray(t.activity) && t.activity.some(e => e.k === 'status' && (e.from === 'Brief' || e.to === 'Brief')))) return t;
  return { ...t, status: OLD_ST(t.status), activity: Array.isArray(t.activity)
    ? t.activity.map(e => e.k === 'status' ? { ...e, from: OLD_ST(e.from), to: OLD_ST(e.to) } : e) : t.activity };
}
function applyObj(kind, id, obj) {
  if (kind === 'task') { obj = normTask(obj); const i = DB.tasks.findIndex(t => t.id === id); i >= 0 ? DB.tasks[i] = obj : DB.tasks.push(obj); }
  else if (kind === 'recur') { const o = { ...obj, _id: id }, i = DB.recurs.findIndex(r => r._id === id); i >= 0 ? DB.recurs[i] = o : DB.recurs.push(o); }
  else if (kind === 'brief') { const o = { ...obj, _id: id }, i = DB.briefs.findIndex(b => b._id === id); i >= 0 ? DB.briefs[i] = o : DB.briefs.push(o); }
  else if (kind === 'profile') { DB.profile = obj; renderAccount(); }
  else if (kind === 'folder') { const o = { ...obj, _id: id }, i = DB.folders.findIndex(f => f._id === id); i >= 0 ? DB.folders[i] = o : DB.folders.push(o); }
  else if (kind === 'client') { const o = { ...obj, _id: id }, i = DB.clients.findIndex(c => c._id === id); i >= 0 ? DB.clients[i] = o : DB.clients.push(o); }
}
function removeLocal(id) {
  if (id === 'profile') { DB.profile = null; renderAccount(); }
  DB.tasks = DB.tasks.filter(t => t.id !== id);
  DB.recurs = DB.recurs.filter(r => r._id !== id);
  DB.briefs = DB.briefs.filter(b => b._id !== id);
  DB.clients = DB.clients.filter(c => c._id !== id);
  DB.folders = DB.folders.filter(f => f._id !== id);
}
/** Perbarui DB lokal untuk satu baris. remote = perubahan datang dari perangkat lain. */
function refreshLocal(id, remote) {
  const kind = SY.kind[id] || (SY.base[id] && SY.base[id].kind);
  const o = displayed(id);
  if (!o) removeLocal(id); else applyObj(kind, id, o);
  if (kind === 'task') onTaskChanged(id, remote); // panel edit / popover yang terbuka ikut diperbarui
}

/** Satu-satunya pintu untuk mengubah data: catat operasi, tampilkan langsung, kirim di belakang. */
function mutate(kind, id, op) {
  if (kind === 'task' && !op.ts) { op.ts = Date.now(); op.by = meName(); } // waktu & pelaku → riwayat aktivitas
  SY.kind[id] = kind;
  (SY.queue[id] = SY.queue[id] || []).push(op);
  refreshLocal(id); load();
  flush(id);
}

/** Kirim antrean satu baris ke server — berurutan, bersyarat versi, dengan rebase saat konflik. */
async function flush(id) {
  if (SY.running[id] || !encKey || !UID) return;
  SY.running[id] = true; clearTimeout(SY.retryT[id]); busy(true);
  let conflicts = 0;
  try {
    while ((SY.queue[id] || []).length) {
      const ops = SY.queue[id].slice(), kind = SY.kind[id], b = SY.base[id];
      if (ops.some(o => o.t === 'del')) { // hapus menang: operasi lain pada baris ini dibatalkan
        await writeTombstone(id);
        SY.base[id] = { kind, obj: null, version: (b && b.version) || 0, deleted: true };
        SY.queue[id] = []; delete ROWS[id]; saveCache();
        break;
      }
      if (b && b.deleted) { // sudah dihapus di perangkat lain → jangan hidupkan kembali
        SY.queue[id] = [];
        if (kind === 'task') toast(t('sync.deletedElsewhere'));
        break;
      }
      const exists = !!(b && b.obj);
      const next = applyOps(exists ? clone(b.obj) : null, ops);
      if (!next) { SY.queue[id] = []; break; } // tak ada yang bisa disimpan
      const enc = await encryptObj(next);
      const res = await writeRow(kind, id, enc, exists ? b.version : 0, exists);
      if (res.conflict) { // perangkat lain menyimpan duluan → ambil terbaru, terapkan ulang operasi
        if (++conflicts > 12) throw new Error(t('sync.repeatedConflicts'));
        await refetch(id);
        await sleep(Math.random() * 60 * conflicts);
        continue;
      }
      conflicts = 0;
      const cur = SY.base[id];
      if (!VERS || !cur || !cur.obj || !cur.version || res.version > cur.version) {
        SY.base[id] = { kind, obj: next, version: res.version || 0, deleted: false };
        ROWS[id] = { id, kind, cipher: enc.cipher, iv: enc.iv, updated_at: res.updated_at || '', version: res.version || 0 };
        saveCache();
      } // (bila sudah ada versi lebih baru dari Realtime, versi itu sudah memuat perubahan kita)
      SY.queue[id].splice(0, ops.length);
    }
    SY.fails[id] = 0;
  } catch (e) {
    // Gagal jaringan/server: operasi tetap di antrean (tampilan tak berubah), dicoba lagi dengan jeda makin panjang
    const n = SY.fails[id] = (SY.fails[id] || 0) + 1;
    if (n === 1) toast(t('sync.saveRetrying', { msg: e.message }));
    SY.retryT[id] = setTimeout(() => flush(id), Math.min(30000, 1000 * 2 ** n));
  } finally {
    SY.running[id] = false; busy(false);
    refreshLocal(id); load();
  }
}
/** Kirim ulang semua antrean yang tertunda (mis. setelah kembali online). */
function flushAll() { for (const id of Object.keys(SY.queue)) if (SY.queue[id].length) flush(id); }
addEventListener('online', flushAll);

/** Tulis baris: insert bila baru, update bersyarat versi bila sudah ada. {conflict:true} bila kalah balapan. */
async function writeRow(kind, id, enc, version, exists) {
  if (VERS) {
    const q = exists
      ? sb.from('items').update({ cipher: enc.cipher, iv: enc.iv }).eq('id', id).eq('version', version).select('version,updated_at')
      : sb.from('items').insert({ user_id: UID, id, kind, cipher: enc.cipher, iv: enc.iv }).select('version,updated_at');
    const { data, error } = await q;
    if (!error) return data && data.length ? { version: data[0].version, updated_at: data[0].updated_at } : { conflict: true };
    if (error.code === '23505' || /duplicate key/i.test(error.message || '')) return { conflict: true };
    if (colMissing(error, 'version') || colMissing(error, 'deleted')) { VERS = false; return writeRow(kind, id, enc, version, exists); }
    throw new Error(error.message);
  }
  // Tanpa kolom version (migrasi belum dijalankan): simpan apa adanya, yang terakhir menang.
  const row = { user_id: UID, id, kind, cipher: enc.cipher, iv: enc.iv, updated_at: new Date().toISOString() };
  let { error } = await sb.from('items').upsert(SOFT ? { ...row, deleted: false } : row);
  if (error && SOFT && colMissing(error, 'deleted')) { SOFT = false; ({ error } = await sb.from('items').upsert(row)); }
  if (error) throw new Error(error.message);
  return { version: 0, updated_at: '' };
}
/** Hapus = tandai `deleted` (tombstone) agar perangkat lain tahu lewat sinkron delta. */
async function writeTombstone(id) {
  if (SOFT) {
    const { error } = await sb.from('items').update({ deleted: true, cipher: '', iv: '', updated_at: new Date().toISOString() }).eq('id', id);
    if (!error) return;
    if (!colMissing(error, 'deleted')) throw new Error(error.message);
    SOFT = false; VERS = false; // kolom belum ada → hapus permanen seperti dulu
  }
  const { error } = await sb.from('items').delete().eq('id', id);
  if (error) throw new Error(error.message);
}
/** Ambil versi terbaru satu baris dari server (dipakai saat konflik). */
async function refetch(id) {
  const { data, error } = await sb.from('items').select(COLS()).eq('id', id).limit(1);
  if (error) {
    if (VERS && colMissing(error, 'version')) { VERS = false; return; }
    throw new Error(error.message);
  }
  if (data && data[0]) await ingestRow(data[0], false);
  else if (SY.base[id] && SY.base[id].obj) { SY.base[id] = { ...SY.base[id], obj: null, deleted: true }; refreshLocal(id, true); }
}

/** Masukkan satu baris dari server (Realtime / delta / refetch). true bila tampilan perlu diperbarui. */
async function ingestRow(row, hard) {
  const id = row.id, v = row.version || 0;
  const stale = () => {
    const b = SY.base[id];
    if (VERS) return !!(b && b.version && v && v <= b.version);                     // lebih tua / pantulan sendiri
    if ((SY.queue[id] || []).length || SY.running[id]) return true;                  // tanpa versi: jangan ganggu tulisan berjalan
    return !!(ROWS[id] && ROWS[id].updated_at && row.updated_at && Date.parse(ROWS[id].updated_at) > Date.parse(row.updated_at));
  };
  if (stale()) return false;
  if (hard || row.deleted) {
    const b = SY.base[id], had = !!((b && b.obj) || ROWS[id] || (SY.queue[id] || []).length);
    SY.base[id] = { kind: (b && b.kind) || SY.kind[id] || row.kind, obj: null, version: v, deleted: true };
    delete ROWS[id]; saveCache();
    if ((SY.queue[id] || []).length && !SY.running[id]) { // operasi tertunda pada baris yang dihapus → batalkan
      SY.queue[id] = [];
      if (SY.kind[id] === 'task') toast(t('sync.deletedElsewhere'));
    }
    refreshLocal(id, true);
    return had;
  }
  if (!row.cipher) return false;
  if (row.kind === 'meta') { ROWS[id] = pickRow(row); saveCache(); return false; }
  let obj; try { obj = await decryptRow(row); } catch (e) { return false; } // tak terbaca → lewati
  if (stale()) return false; // cek ulang: selama dekripsi bisa masuk versi yang lebih baru
  SY.base[id] = { kind: row.kind, obj, version: v, deleted: false };
  SY.kind[id] = row.kind;
  ROWS[id] = pickRow(row); saveCache();
  refreshLocal(id, true);
  return true;
}

/** Dekripsi seluruh ROWS → base terkonfirmasi, lalu susun DB (base + operasi tertunda). Urutan dipertahankan. */
async function rebuildFromRows() {
  const rows = Object.values(ROWS).filter(r => r.kind !== 'meta');
  const objs = await Promise.all(rows.map(r => decryptRow(r).catch(() => null))); // lewati yang tak terbaca
  const base = {};
  rows.forEach((r, i) => {
    if (!objs[i]) return;
    base[r.id] = { kind: r.kind, obj: objs[i], version: r.version || 0, deleted: false };
    SY.kind[r.id] = r.kind;
  });
  SY.base = base;
  const ids = [...rows.map(r => r.id), ...Object.keys(SY.queue).filter(id => SY.queue[id].length && !base[id])];
  DB.tasks = []; DB.clients = []; DB.recurs = []; DB.briefs = []; DB.folders = [];
  for (const id of ids) { const o = displayed(id); if (o) applyObj(SY.kind[id], id, o); }
}

/** Sinkron dengan server: penuh bila belum pernah (atau migrasi belum ada), selain itu hanya delta. */
async function syncFromServer() {
  if (syncing || !encKey) return;
  syncing = true; busy(true);
  const full = !lastSync || !SOFT;
  const cut = recentCutoff();
  let retry = false;
  try {
    const { data, error } = await fetchAllPages(() => {
      let q = sb.from('items').select(COLS());
      if (!full) q = q.gt('updated_at', new Date(lastSync - 120000).toISOString()); // tumpang-tindih 2 menit: aman dari selisih jam / transaksi lambat
      else if (SOFT) q = q.eq('deleted', false).or(recentFilter(cut)); // perangkat baru: yang terbaru dulu, tugas lama menyusul
      return q.order('id');
    });
    if (error) {
      if (VERS && colMissing(error, 'version')) { VERS = false; retry = true; throw error; }        // migrasi versi belum ada
      if (SOFT && colMissing(error, 'deleted')) { SOFT = false; VERS = false; retry = true; throw error; } // migrasi delta belum ada
      throw new Error(error.message);
    }
    let max = lastSync;
    for (const r of data || []) { const t = Date.parse(r.updated_at); if (t > max) max = t; }
    if (full) {
      const fresh = {};
      for (const r of data || []) fresh[r.id] = pickRow(r);
      // Baris yang di memori sudah lebih baru (mis. masuk lewat Realtime selama query berjalan) dipertahankan
      if (VERS) for (const id in fresh) if (ROWS[id] && (ROWS[id].version || 0) > (fresh[id].version || 0)) fresh[id] = ROWS[id];
      ROWS = fresh;
      if (SOFT) olderCut = cut; // tugas yang terakhir berubah sebelum batas ini belum diambil
      await rebuildFromRows();
    } else {
      for (const r of data || []) await ingestRow(r, false);
    }
    lastSync = max; lastSyncAt = Date.now();
    saveCache();
    load();
    if (olderCut) loadOlder(); // di belakang; tampilan tidak menunggu
    else ensureRecurring(); // tugas rutin yang jadwalnya sudah tiba (js/recur.js) — hanya bila semua tugas sudah ada
  } catch (e) { if (full && !retry) toast(t('sync.loadFailed', { msg: e.message })); } // delta gagal (mis. offline) → diam, coba lagi nanti
  finally { syncing = false; busy(false); }
  if (retry) return syncFromServer();
}
/** Ambil tugas lama (berubah sebelum olderCut) per halaman, di belakang. Tiap baris lewat ingestRow, jadi versi yang
    lebih baru (Realtime / delta selama pengambilan) tidak tertimpa. Gagal (mis. offline) → dicoba lagi di sinkron berikutnya. */
async function loadOlder() {
  if (olderBusy || !olderCut || !encKey || !SOFT) return;
  olderBusy = true; S.olderLoading = true; load();
  const cut = olderCut, uid = UID;
  try {
    const { error } = await fetchKeyset(
      () => sb.from('items').select(COLS()).eq('kind', 'task').eq('deleted', false).lt('updated_at', cut),
      async rows => {
        if (UID !== uid) throw new Error('signed out'); // logout di tengah jalan → berhenti
        for (const r of rows) await ingestRow(r, false);
        load();
      });
    if (error) throw new Error(error.message);
    if (olderCut === cut) olderCut = '';
    saveCache();
    ensureRecurring(); // baru sekarang: semua tugas sudah ada, jadi tidak ada yang dibuat ganda
  } catch (e) { console.warn('older tasks: ' + e.message); }
  finally {
    olderBusy = false; S.olderLoading = !!olderCut; load();
    if (!olderCut) olderWait.splice(0).forEach(f => f());
  }
}
/** Selesai bila semua tugas (termasuk yang lama) sudah ada di perangkat — untuk pekerjaan yang butuh data lengkap. */
const olderReady = () => (olderCut ? new Promise(ok => olderWait.push(ok)) : Promise.resolve());

// Kembali ke tab setelah lama → ambil yang terlewat (murah: hanya delta) + kirim antrean yang tertunda
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !encKey || !UID) return;
  flushAll();
  if (SOFT && lastSync && Date.now() - lastSyncAt > 30000) syncFromServer();
});

/* ---------- Realtime: perubahan dari perangkat/tab lain langsung masuk ----------
   Trigger database (supabase/realtime.sql) mengirim SINYAL kecil lewat Broadcast ke kanal PRIVAT 'items:<uid>':
   { id, v: versi, d: dihapus, h: hapus permanen } — tanpa isi terenkripsi. RLS di realtime.messages memastikan hanya
   pemiliknya yang bisa bergabung ke kanal itu. Perangkat lalu mengambil baris yang versinya lebih baru dari miliknya
   (cache invalidation; beberapa sinyal beruntun digabung jadi satu permintaan).
   Bila SQL itu belum dijalankan, kanal privat ditolak → otomatis kembali ke postgres_changes lama. */
let rtChannel = null, rtGen = 0;
const RT = { mode: '', wait: [] };      // mode: '' = belum tahu, 'private' (broadcast) | 'legacy' (postgres_changes)
const RTQ = { ids: new Set(), t: 0 };   // id yang menunggu diambil
function rtSetMode(m) { RT.mode = m; RT.wait.splice(0).forEach(f => f(m)); }
/** Selesai saat sudah diketahui apakah kanal privat diizinkan (ditentukan oleh kanal pribadi 'items:<uid>'). */
const rtModeKnown = () => (RT.mode ? Promise.resolve(RT.mode) : new Promise(ok => RT.wait.push(ok)));
/** Kanal privat butuh token login pengguna di koneksi Realtime. */
async function rtAuth() {
  try { const { data } = await sb.auth.getSession(); if (data && data.session) sb.realtime.setAuth(data.session.access_token); } catch (e) {}
}
const rtDenied = err => /unauthori|permission|denied|not allowed/i.test(String((err && err.message) || err || ''));
/** Gabung ke kanal; ok() saat tersambung, denied() sekali bila server menolak karena izin. */
function rtJoin(ch, { ok, denied } = {}) {
  return ch.subscribe((st, err) => {
    if (st === 'SUBSCRIBED') ok && ok();
    else if (st === 'CHANNEL_ERROR' && denied && !ch._denied && rtDenied(err)) { ch._denied = true; denied(); }
  });
}

async function subscribeRealtime() {
  unsubscribeRealtime();
  const gen = ++rtGen, uid = UID;
  await rtAuth();
  if (gen !== rtGen || !uid || uid !== UID) return; // sudah logout / dipanggil ulang selama menunggu
  if (RT.mode === 'legacy') { rtChannel = legacyRealtime(); return; }
  const ch = sb.channel('items:' + uid, { config: { private: true } })
    .on('broadcast', { event: 'change' }, m => onSignal(m.payload));
  rtChannel = ch;
  rtJoin(ch, {
    ok: () => rtSetMode('private'),
    denied: () => { if (rtChannel !== ch) return; sb.removeChannel(ch); rtSetMode('legacy'); rtChannel = legacyRealtime(); },
  });
}
/** Cara lama (sebelum supabase/realtime.sql dijalankan): postgres_changes membawa baris terenkripsi utuh. */
function legacyRealtime() {
  return sb.channel('items-' + UID)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'items', filter: 'user_id=eq.' + UID }, onRealtime)
    .subscribe();
}
function unsubscribeRealtime() {
  rtGen++; clearTimeout(RTQ.t); RTQ.ids.clear();
  if (rtChannel) { sb.removeChannel(rtChannel); rtChannel = null; }
}

async function onRealtime(payload) {
  if (!encKey) return;
  const hard = payload.eventType === 'DELETE';
  const row = hard ? payload.old : payload.new;
  if (!row || !row.id) return;
  if (await ingestRow(row, hard)) load(); // versi lama / pantulan sendiri otomatis diabaikan
}

/** Sinyal broadcast: dihapus → terapkan langsung; berubah → ambil barisnya bila versinya lebih baru dari milik kita. */
function onSignal(p) {
  if (!encKey || !p || !p.id) return;
  if (p.d || p.h) { // tombstone / hapus permanen: tak perlu isi baris
    ingestRow({ id: p.id, version: p.h ? 0 : p.v || 0, deleted: true }, !!p.h).then(ch => { if (ch) load(); });
    return;
  }
  const b = SY.base[p.id];
  if (VERS && b && b.version && p.v && p.v <= b.version) return; // pantulan tulisan sendiri / versi ini sudah ada
  RTQ.ids.add(p.id);
  clearTimeout(RTQ.t); RTQ.t = setTimeout(rtFetch, 40);
}
async function rtFetch() {
  const ids = [...RTQ.ids], uid = UID; RTQ.ids.clear();
  if (!ids.length || !uid) return;
  let changed = false;
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await sb.from('items').select(COLS()).eq('user_id', uid).in('id', ids.slice(i, i + 100));
    if (uid !== UID || !encKey) return;
    if (error) { syncFromServer(); return; } // gagal → sinkron delta biasa
    for (const row of data || []) if (await ingestRow(row, false)) changed = true;
  }
  if (changed) load();
}

/** Tulis baris meta (canary) langsung — tanpa antrean, hanya dipakai saat daftar akun. */
async function putRow(kind, id, obj) {
  const enc = await encryptObj(obj);
  ROWS[id] = { id, kind, ...enc, updated_at: '', version: 0 }; saveCache();
  const row = { user_id: UID, id, kind, ...enc };
  let { error } = await sb.from('items').upsert(row);
  if (error) throw new Error(error.message);
}
/** Jalankan operasi tulis di latar belakang dengan indikator + pesan gagal. */
async function bg(promise, failMsg) {
  busy(true);
  try { await promise; return true; }
  catch (e) { toast(t('sync.bgFailed', { what: failMsg || t('sync.couldntSave'), msg: e.message })); return false; }
  finally { busy(false); }
}

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { olderReady, loadOlder, busy, toast, hideToast, load, resetSyncState, saveCache, openCache, displayed, normTask, applyObj, removeLocal, refreshLocal, mutate, flush, flushAll, writeRow, writeTombstone, refetch, ingestRow, rebuildFromRows, fetchAllPages, syncFromServer, subscribeRealtime, unsubscribeRealtime, onRealtime, onSignal, rtAuth, rtJoin, rtModeKnown, RT, putRow, bg, DB, newId, pending, UNDO_MS, pendingDeletes, ROWS, lastSync, lastSyncAt, syncing, SOFT, VERS, COLS, colMissing, idb, saveT, pickRow, SY, todayStr, sleep, OLD_ST, PAGE, rtChannel };
expose({ olderReady: () => olderReady, loadOlder: () => loadOlder, busy: () => busy, toast: () => toast, hideToast: () => hideToast, load: () => load, resetSyncState: () => resetSyncState, saveCache: () => saveCache, openCache: () => openCache, displayed: () => displayed, normTask: () => normTask, applyObj: () => applyObj, removeLocal: () => removeLocal, refreshLocal: () => refreshLocal, mutate: () => mutate, flush: () => flush, flushAll: () => flushAll, writeRow: () => writeRow, writeTombstone: () => writeTombstone, refetch: () => refetch, ingestRow: () => ingestRow, rebuildFromRows: () => rebuildFromRows, fetchAllPages: () => fetchAllPages, syncFromServer: () => syncFromServer, subscribeRealtime: () => subscribeRealtime, unsubscribeRealtime: () => unsubscribeRealtime, onRealtime: () => onRealtime, onSignal: () => onSignal, rtAuth: () => rtAuth, rtJoin: () => rtJoin, rtModeKnown: () => rtModeKnown, RT: () => RT, putRow: () => putRow, bg: () => bg, DB: () => DB, newId: () => newId, pending: () => pending, UNDO_MS: () => UNDO_MS, pendingDeletes: () => pendingDeletes, ROWS: () => ROWS, lastSync: () => lastSync, lastSyncAt: () => lastSyncAt, syncing: () => syncing, SOFT: () => SOFT, VERS: () => VERS, COLS: () => COLS, colMissing: () => colMissing, idb: () => idb, saveT: () => saveT, pickRow: () => pickRow, SY: () => SY, todayStr: () => todayStr, sleep: () => sleep, OLD_ST: () => OLD_ST, PAGE: () => PAGE, rtChannel: () => rtChannel });
