/* ---------- State lokal (sudah terdekripsi) ---------- */

const DB = { tasks: [], clients: [], recurs: [], briefs: [] };
const newId = () => crypto.randomUUID();

let pending = 0;
function busy(on) {
  pending += on ? 1 : -1;
  $('#busy').style.display = pending > 0 ? 'block' : 'none';
  $('#syncState').textContent = pending > 0 ? 'Sinkron…' : '';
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
  saveT = setTimeout(() => idb.put(uid, { rows: ROWS, lastSync }), 300);
}
/** Baca cache pengguna ini ke ROWS/lastSync (belum didekripsi). true bila ada cache. */
async function openCache() {
  const c = await idb.get(UID);
  // Gabung: isi cache sebagai dasar, ditimpa tulisan sesi ini yang mungkin belum sempat masuk cache (mis. canary saat daftar)
  ROWS = { ...((c && c.rows) || {}), ...ROWS }; lastSync = (c && c.lastSync) || 0;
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
const clone = o => o == null ? o : structuredClone(o);
const todayStr = () => ymd(new Date());
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Terapkan satu operasi ke objek (hasil baru; null = baris tidak ada / dihapus). Semua operasi idempoten. */
/* Riwayat aktivitas tugas: dicatat saat operasi diterapkan (op.ts diisi mutate), jadi ikut terenkripsi,
   tercatat dari mana pun perubahan datang, dan aman saat operasi diterapkan ulang (rebase). */
const ACT_MAX = 60, ACT_MERGE_MS = 10 * 60 * 1000;
const ACT_MERGE = ['title', 'notes', 'links', 'sched', 'deadline',   // ketikan beruntun → satu entri
  'r:item', 'r:division', 'r:pic', 'r:progress', 'r:details', 'r:remark']; // (item laporan ruang kerja)
const actArr = obj => (obj.activity = Array.isArray(obj.activity) ? obj.activity : []);
function addAct(obj, e, op) {
  const a = actArr(obj), ts = op.ts;
  const last = a[a.length - 1];
  e.at = ts;
  if (op.by) e.by = op.by;
  if (last && last.k === e.k && last.by === e.by && ACT_MERGE.includes(e.k) && ts >= last.at && ts - last.at < ACT_MERGE_MS)
  {
    Object.assign(last, e, 'from' in last ? { from: last.from } : {});
    if ('from' in last && last.from === last.to) a.pop();   // diubah lalu dikembalikan → tak ada yang perlu dicatat
  } else a.push(e);
  // batasi riwayat otomatis; komentar tidak pernah ikut terpangkas
  while (a.filter(x => x.k !== 'comment').length > ACT_MAX) a.splice(a.findIndex(x => x.k !== 'comment'), 1);
}
function logSet(obj, f, op) {
  if (op.r) return logSetR(obj, f, op);
  const ch = k => k in f && (f[k] || '') !== (obj[k] || '');
  for (const k of ['status', 'priority', 'type', 'client', 'title', 'deadline'])
    if (ch(k)) addAct(obj, { k, from: obj[k] || '', to: f[k] || '' }, op);
  if (['date', 'start', 'end'].some(ch)) addAct(obj, { k: 'sched', to: ['date', 'start', 'end'].map(k => (k in f ? f[k] : obj[k]) || '') }, op);
  if (ch('notes')) addAct(obj, { k: 'notes' }, op);
  const urls = l => JSON.stringify((l || []).map(x => x.url));
  if ('links' in f && urls(f.links) !== urls(getLinks(obj))) addAct(obj, { k: 'links', n: (f.links || []).length }, op);
}

/** Riwayat item laporan ruang kerja (op.r): pelaku = user id, nama diambil dari kartu anggota saat ditampilkan. */
function logSetR(obj, f, op) {
  const same = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
  const ch = k => k in f && !same(f[k], obj[k] ?? (k === 'pic' ? [] : ''));
  for (const k of ['status', 'item', 'division']) if (ch(k)) addAct(obj, { k: 'r:' + k, from: obj[k] || '', to: f[k] || '' }, op);
  if (ch('pic')) addAct(obj, { k: 'r:pic', to: f.pic || [] }, op);
  if (ch('progress')) addAct(obj, { k: 'r:progress', to: f.progress || '' }, op);
  for (const k of ['details', 'remark']) if (ch(k)) addAct(obj, { k: 'r:' + k }, op);
}

function applyOp(obj, op) {
  if (op.t === 'create') {
    if (obj) return obj;                                // sudah ada (mis. kirim ulang) → biarkan
    const o = clone(op.obj);
    if (op.ts) addAct(o, { k: 'create' }, op);
    return o;
  }
  if (op.t === 'del') return null;
  if (!obj) return null;                                // baris sudah tak ada → operasi diabaikan
  if (op.t === 'set') {
    if (op.ts) logSet(obj, op.f, op);
    Object.assign(obj, clone(op.f));
    if ('links' in op.f) delete obj.link;               // format lama (satu link) diganti daftar `links`
    if ('status' in op.f) obj.doneAt = obj.status === 'Selesai' ? (obj.doneAt || op.at) : '';
    return obj;
  }
  if (op.t === 'cmt+') {                                // komentar (id unik → aman dikirim ulang)
    if (!actArr(obj).some(e => e.id === op.id)) actArr(obj).push({ k: 'comment', id: op.id, v: op.text, at: op.ts, by: op.by });
    return obj;
  }
  if (op.t === 'cmt-') { obj.activity = actArr(obj).filter(e => e.id !== op.id); return obj; }
  if (op.t === 'file+' || op.t === 'file-') {          // lampiran (id unik → aman dikirim ulang / bersamaan)
    const fs = obj.files = Array.isArray(obj.files) ? obj.files : [];
    const j = fs.findIndex(x => x.id === (op.t === 'file+' ? op.f.id : op.id));
    if (op.t === 'file+' && j < 0) { fs.push(clone(op.f)); if (op.ts) addAct(obj, { k: 'file+', v: op.f.name }, op); }
    if (op.t === 'file-' && j >= 0) { if (op.ts) addAct(obj, { k: 'file-', v: fs[j].name }, op); fs.splice(j, 1); }
    return obj;
  }
  const subs = obj.subtasks = Array.isArray(obj.subtasks) ? obj.subtasks : [];
  if (op.t === 'sub+') {
    if (!subs.some(s => s.id === op.s.id)) {
      const j = op.after ? subs.findIndex(s => s.id === op.after) : -1;
      j >= 0 ? subs.splice(j + 1, 0, clone(op.s)) : subs.push(clone(op.s));
      if (op.ts && (op.s.title || '').trim()) addAct(obj, { k: 'sub+', v: op.s.title }, op);
    }
    return obj;
  }
  const i = subs.findIndex(s => s.id === op.id);
  if (i < 0) return obj;                                // subtask sudah dihapus di tempat lain
  const title = subs[i].title || '';
  if (op.t === 'subDone') {
    if (op.ts && !!subs[i].done !== !!op.done && title.trim()) addAct(obj, { k: op.done ? 'subDone' : 'subUndo', v: title }, op);
    subs[i].done = op.done; subs[i].doneAt = op.done ? op.at : '';
  } else if (op.t === 'subTitle') {
    // subtask dari panel dibuat kosong lalu diketik → catat "ditambahkan" saat judul pertama kali terisi
    if (op.ts && !title.trim() && (op.title || '').trim()) addAct(obj, { k: 'sub+', v: op.title }, op);
    subs[i].title = op.title;
  } else if (op.t === 'sub-') {
    if (op.ts && title.trim()) addAct(obj, { k: 'sub-', v: title }, op);
    subs.splice(i, 1);
  }
  return obj;
}
const applyOps = (obj, ops) => ops.reduce((o, op) => applyOp(o, op), obj);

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
  else if (kind === 'client') { const o = { ...obj, _id: id }, i = DB.clients.findIndex(c => c._id === id); i >= 0 ? DB.clients[i] = o : DB.clients.push(o); }
}
function removeLocal(id) {
  if (id === 'profile') { DB.profile = null; renderAccount(); }
  DB.tasks = DB.tasks.filter(t => t.id !== id);
  DB.recurs = DB.recurs.filter(r => r._id !== id);
  DB.briefs = DB.briefs.filter(b => b._id !== id);
  DB.clients = DB.clients.filter(c => c._id !== id);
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
        if (kind === 'task') toast('Tugas ini sudah dihapus di perangkat lain');
        break;
      }
      const exists = !!(b && b.obj);
      const next = applyOps(exists ? clone(b.obj) : null, ops);
      if (!next) { SY.queue[id] = []; break; } // tak ada yang bisa disimpan
      const enc = await encryptObj(next);
      const res = await writeRow(kind, id, enc, exists ? b.version : 0, exists);
      if (res.conflict) { // perangkat lain menyimpan duluan → ambil terbaru, terapkan ulang operasi
        if (++conflicts > 12) throw new Error('konflik berulang');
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
    if (n === 1) toast('Gagal menyimpan (' + e.message + ') — dicoba lagi otomatis');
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
      if (SY.kind[id] === 'task') toast('Tugas ini sudah dihapus di perangkat lain');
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
  DB.tasks = []; DB.clients = []; DB.recurs = []; DB.briefs = [];
  for (const id of ids) { const o = displayed(id); if (o) applyObj(SY.kind[id], id, o); }
}

/** Sinkron dengan server: penuh bila belum pernah (atau migrasi belum ada), selain itu hanya delta. */
async function syncFromServer() {
  if (syncing || !encKey) return;
  syncing = true; busy(true);
  const full = !lastSync || !SOFT;
  let retry = false;
  try {
    let q = sb.from('items').select(COLS());
    if (!full) q = q.gt('updated_at', new Date(lastSync - 120000).toISOString()); // tumpang-tindih 2 menit: aman dari selisih jam / transaksi lambat
    else if (SOFT) q = q.eq('deleted', false);
    const { data, error } = await q;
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
      await rebuildFromRows();
    } else {
      for (const r of data || []) await ingestRow(r, false);
    }
    lastSync = max; lastSyncAt = Date.now();
    saveCache();
    load();
    ensureRecurring(); // tugas rutin yang jadwalnya sudah tiba (js/recur.js)
  } catch (e) { if (full && !retry) toast('Gagal memuat: ' + e.message); } // delta gagal (mis. offline) → diam, coba lagi nanti
  finally { syncing = false; busy(false); }
  if (retry) return syncFromServer();
}
// Kembali ke tab setelah lama → ambil yang terlewat (murah: hanya delta) + kirim antrean yang tertunda
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !encKey || !UID) return;
  flushAll();
  if (SOFT && lastSync && Date.now() - lastSyncAt > 30000) syncFromServer();
});

/* ---------- Realtime: perubahan dari perangkat/tab lain langsung masuk ---------- */
let rtChannel = null;
function subscribeRealtime() {
  if (rtChannel) { sb.removeChannel(rtChannel); rtChannel = null; }
  rtChannel = sb.channel('items-' + UID)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'items', filter: 'user_id=eq.' + UID }, onRealtime)
    .subscribe();
}
function unsubscribeRealtime() { if (rtChannel) { sb.removeChannel(rtChannel); rtChannel = null; } }

async function onRealtime(payload) {
  if (!encKey) return;
  const hard = payload.eventType === 'DELETE';
  const row = hard ? payload.old : payload.new;
  if (!row || !row.id) return;
  if (await ingestRow(row, hard)) load(); // versi lama / pantulan sendiri otomatis diabaikan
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
  catch (e) { toast((failMsg || 'Gagal menyimpan') + ': ' + e.message); return false; }
  finally { busy(false); }
}
