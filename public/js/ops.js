/* ---------- Operasi data (murni, tanpa DOM / jaringan) ----------
   Semua perubahan tugas, rutin, klien, folder, item ruang kerja = daftar operasi yang diterapkan ke objek.
   File ini dimuat di browser (script biasa) DAN di Node untuk tes (tests/ops.test.js) — jangan pakai DOM di sini. */

import { expose } from './core.js';

const clone = o => o == null ? o : structuredClone(o);
/** Daftar link tugas. Tugas lama (satu field `link`) otomatis dibaca sebagai satu link. */
function getLinks(t) {
  if (Array.isArray(t.links)) return t.links.filter(l => l && l.url);
  return t.link ? [{ url: t.link }] : [];
}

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

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { getLinks, addAct, logSet, logSetR, applyOp, clone, ACT_MAX, ACT_MERGE_MS, ACT_MERGE, actArr, applyOps };
expose({ getLinks: () => getLinks, addAct: () => addAct, logSet: () => logSet, logSetR: () => logSetR, applyOp: () => applyOp, clone: () => clone, ACT_MAX: () => ACT_MAX, ACT_MERGE_MS: () => ACT_MERGE_MS, ACT_MERGE: () => ACT_MERGE, actArr: () => actArr, applyOps: () => applyOps });
