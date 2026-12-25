/* ---------- Ruang kerja bersama: data, kunci & sinkron ----------
   Setiap ruang kerja punya kunci AES sendiri (dibuat di browser pemilik). Anggota menyimpan kunci itu
   terenkripsi dengan kunci pribadinya (ws_members.key_cipher). Isi laporan ada di tabel ws_items (terenkripsi).
   Sinkron memakai pola yang sama dengan data pribadi (js/sync.js): operasi kecil → antrean per baris →
   simpan dengan syarat versi (CAS) → bila bentrok, ambil versi terbaru & terapkan ulang operasinya.
   Undangan = link rahasia (#join=<id>.<rahasia>): rahasia tak pernah dikirim utuh ke server. */

import { $, actions, esc, expose, meName, S, STATUS_COLOR, statusIcon, t } from './core.js';
import { UID, b64, concatBytes, encKey, sb, td, te, unb64 } from './crypto.js';
import { applyOps, clone } from './ops.js';
import { RT, busy, fetchAllPages, idb, rtAuth, rtJoin, rtModeKnown, sleep, toast, todayStr } from './sync.js';
import { saveNav } from './ui.js';
import { csvUnguard } from './domain.js';
import { render } from './render.js';
import { MONTHS } from './picker.js';

const WS = { ids: [], key: {}, raw: {}, role: {}, data: {}, base: {}, queue: {}, kind: {}, running: {}, retryT: {}, fails: {},
             chan: null, legacy: null, missing: false, loaded: false, pres: {}, online: {}, members: {} };
const wsK = (ws, id) => ws + '|' + id;
const RSTATUS = ['On Going', 'Pending', 'Blocked', 'Complete'];
const RS_LOOK = { 'On Going': 'Proses', 'Pending': 'To Do', 'Blocked': 'Revisi', 'Complete': 'Selesai' }; // pinjam ikon status tugas
const rsIcon = s => statusIcon(RS_LOOK[s] || 'To Do');
const rsColor = s => STATUS_COLOR[RS_LOOK[s] || 'To Do'];
const ROLE_LABEL = { owner: t('ws.role.owner'), editor: t('ws.role.editor'), viewer: t('ws.role.viewer') };

/* --- kripto kecil --- */
const aesKey = raw => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
async function encWith(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(obj)));
  return { iv: b64(iv), cipher: b64(ct) };
}
async function decWith(key, row) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(row.iv) }, key, unb64(row.cipher));
  return JSON.parse(td.decode(pt));
}
const hexOf = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
const b64u = bytes => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => unb64(s.replace(/-/g, '+').replace(/_/g, '/'));
const sha256 = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
/** Dari rahasia link: token (bukti ke server), hash token (disimpan server), kunci (membuka paket undangan). */
async function inviteParts(secret) {
  const token = hexOf(await sha256(concatBytes(secret, te.encode('|auth'))));
  const key = await aesKey(await sha256(concatBytes(secret, te.encode('|key'))));
  return { token, key, tokenHash: hexOf(await sha256(te.encode(token))) };
}

/* --- akses data --- */
const wsActive = () => !!(S.ws && WS.key[S.ws]);
const wsCanEdit = ws => WS.role[ws] === 'owner' || WS.role[ws] === 'editor';
const wsInfo = ws => (WS.data[ws] && WS.data[ws].info) || {};
const wsName = ws => wsInfo(ws).name || t('ws.workspace');
const wsAll = (ws, kind) => Object.values(WS.data[ws] || {}).filter(o => o._kind === kind);
const wsReports = ws => wsAll(ws, 'report').sort((a, b) => (a.order || 0) - (b.order || 0));
const wsItems = (ws, rid) => wsAll(ws, 'ritem').filter(o => o.report === rid).sort((a, b) => (a.order || 0) - (b.order || 0));
const wsMemberName = (ws, uid) => ((WS.data[ws] || {})['m:' + uid] || {}).name || t('ws.member');

/* --- mesin sinkron --- */
function wsShown(k) {
  const b = WS.base[k], q = WS.queue[k] || [];
  const start = b && !b.deleted ? clone(b.obj) : null;
  return q.length ? applyOps(start, q) : start;
}
function wsLocal(ws, id) {
  const k = wsK(ws, id), o = wsShown(k), d = WS.data[ws] = WS.data[ws] || {};
  if (o) d[id] = { ...o, _id: id, _kind: WS.kind[k] }; else delete d[id];
}
/** Satu-satunya pintu untuk mengubah data ruang kerja. */
function wsMutate(ws, kind, id, op) {
  // izin (server juga menegakkan hal yang sama lewat RLS): kartu anggota & komentar sendiri boleh semua anggota;
  // pemilik boleh menghapus komentar siapa pun; selebihnya hanya pemilik & editor.
  const ok = kind === 'member' ? id === 'm:' + UID || wsCanEdit(ws)
    : kind === 'rcmt' ? id.startsWith('c:' + UID + ':') || (op.t === 'del' && WS.role[ws] === 'owner')
    : wsCanEdit(ws);
  if (!ok) { toast(t('ws.viewOnly')); return false; }
  if (kind === 'ritem' && !op.ts) { op.ts = Date.now(); op.by = UID; op.r = 1; } // → riwayat aktivitas item
  const k = wsK(ws, id);
  WS.kind[k] = kind;
  (WS.queue[k] = WS.queue[k] || []).push(op);
  wsLocal(ws, id); wsChanged(ws, id);
  wsFlush(ws, id);
  return true;
}
async function wsFlush(ws, id) {
  const k = wsK(ws, id);
  if (WS.running[k] || !WS.key[ws]) return;
  WS.running[k] = true; clearTimeout(WS.retryT[k]); busy(true);
  let conflicts = 0;
  try {
    while ((WS.queue[k] || []).length) {
      const ops = WS.queue[k].slice(), kind = WS.kind[k], b = WS.base[k];
      if (ops.some(o => o.t === 'del')) { // hapus menang
        if (b && b.obj) {
          const { error } = await sb.from('ws_items').update({ deleted: true, cipher: '', iv: '' }).eq('ws_id', ws).eq('id', id);
          if (error) throw new Error(error.message);
        }
        WS.base[k] = { kind, obj: null, version: (b && b.version) || 0, deleted: true };
        WS.queue[k] = [];
        break;
      }
      if (b && b.deleted) { WS.queue[k] = []; break; } // sudah dihapus anggota lain
      const exists = !!(b && b.obj);
      const next = applyOps(exists ? clone(b.obj) : null, ops);
      if (!next) { WS.queue[k] = []; break; }
      const enc = await encWith(WS.key[ws], next);
      const { data, error } = await (exists
        ? sb.from('ws_items').update({ cipher: enc.cipher, iv: enc.iv }).eq('ws_id', ws).eq('id', id).eq('version', b.version).select('version')
        : sb.from('ws_items').insert({ ws_id: ws, id, kind, cipher: enc.cipher, iv: enc.iv }).select('version'));
      const dup = error && (error.code === '23505' || /duplicate key/i.test(error.message || ''));
      if (error && !dup) throw new Error(error.message);
      if (dup || !(data && data.length)) { // anggota lain menyimpan duluan → ambil terbaru, terapkan ulang
        if (++conflicts > 12) throw new Error(t('ws.repeatedConflicts'));
        await wsRefetch(ws, id);
        await sleep(Math.random() * 60 * conflicts);
        continue;
      }
      conflicts = 0;
      const v = data[0].version || 0, cur = WS.base[k];
      if (!cur || !cur.obj || v > (cur.version || 0)) WS.base[k] = { kind, obj: next, version: v, deleted: false };
      WS.queue[k].splice(0, ops.length);
    }
    WS.fails[k] = 0;
  } catch (e) {
    const n = WS.fails[k] = (WS.fails[k] || 0) + 1;
    if (n === 1) toast(t('ws.saveRetrying', { msg: e.message }));
    WS.retryT[k] = setTimeout(() => wsFlush(ws, id), Math.min(30000, 1000 * 2 ** n));
  } finally {
    WS.running[k] = false; busy(false);
    wsLocal(ws, id); wsChanged(ws, id);
  }
}
async function wsRefetch(ws, id) {
  const { data, error } = await sb.from('ws_items').select('ws_id,id,kind,cipher,iv,version,deleted').eq('ws_id', ws).eq('id', id).limit(1);
  if (error) throw new Error(error.message);
  if (data && data[0]) await wsIngest(data[0], true);
}
/** Baris dari server (muat awal / Realtime / refetch). Versi lama & gema sendiri diabaikan. */
async function wsIngest(row, force) {
  const ws = row.ws_id, k = wsK(ws, row.id), b = WS.base[k], v = row.version || 0;
  if (!WS.key[ws]) return false;
  if (b && (v < (b.version || 0) || (!force && v === (b.version || 0)))) return false;
  if (row.deleted) WS.base[k] = { kind: row.kind, obj: null, version: v, deleted: true };
  else {
    let obj;
    try { obj = await decWith(WS.key[ws], row); } catch (e) { return false; }
    WS.base[k] = { kind: row.kind, obj, version: v, deleted: false };
  }
  WS.kind[k] = row.kind;
  wsLocal(ws, row.id);
  return true;
}

/* --- muat & Realtime --- */
/** Cache ruang kerja di perangkat (baris terenkripsi apa adanya, sama seperti cache tugas) agar sidebar & laporan
    langsung tampil saat reload, tanpa menunggu jaringan. */
const wsCacheKey = () => 'ws:' + UID;
async function wsLoadCached() {
  if (!encKey || !UID || WS.loaded) return;
  const c = await idb.get(wsCacheKey());
  if (c && c.mem) await wsApply(c, false);
}
async function wsLoad() {
  if (!encKey || !UID) return;
  const uid = UID;
  const { data: mem, error } = await sb.from('ws_members').select('ws_id,role,key_cipher,key_iv').eq('user_id', UID);
  if (error) {
    if (/ws_members|does not exist|schema cache|relation/i.test(error.message || '')) { WS.missing = true; S.wsWant = ''; renderWsNav(); render(); }
    else toast(t('ws.loadWsFailed', { msg: error.message }));
    if (S.wsWant && !WS.ids.includes(S.wsWant)) { S.wsWant = ''; render(); } // jangan tertahan di kerangka
    return;
  }
  const ids = (mem || []).map(m => m.ws_id);
  let rows = [], all = [];
  if (ids.length) {
    const [r1, r2] = await Promise.all([ // dua permintaan bersamaan, bukan berurutan
      fetchAllPages(() => sb.from('ws_items').select('ws_id,id,kind,cipher,iv,version,deleted').in('ws_id', ids).order('ws_id').order('id')),
      fetchAllPages(() => sb.from('ws_members').select('ws_id,user_id,role').in('ws_id', ids).order('ws_id').order('user_id'))]);
    if (r1.error) { toast(t('ws.loadReportsFailed', { msg: r1.error.message })); rows = null; } else rows = r1.data || [];
    all = r2.data || [];
  }
  if (uid !== UID) return; // sudah logout / ganti akun selama menunggu
  if (rows) idb.put('ws:' + uid, { mem: mem || [], rows, all });
  await wsApply({ mem: mem || [], rows: rows || [], all }, true);
}
/** Terapkan daftar keanggotaan + item (dari cache atau server). final = data server (mulai presence/realtime). */
async function wsApply({ mem, rows, all }, final) {
  WS.missing = false;
  const ids = [];
  for (const m of mem) {
    try {
      if (!WS.key[m.ws_id]) {
        const { k } = await decWith(encKey, { cipher: m.key_cipher, iv: m.key_iv });
        WS.raw[m.ws_id] = unb64(k); WS.key[m.ws_id] = await aesKey(WS.raw[m.ws_id]);
      }
      WS.role[m.ws_id] = m.role; ids.push(m.ws_id);
    } catch (e) {}
  }
  WS.ids.filter(w => !ids.includes(w)).forEach(wsForget); // dikeluarkan / keluar di perangkat lain
  WS.ids = ids;
  for (const r of rows) await wsIngest(r, true);
  WS.members = {}; // semua anggota (untuk avatar tim di toolbar)
  for (const m of all) (WS.members[m.ws_id] = WS.members[m.ws_id] || []).push({ uid: m.user_id, role: m.role });
  WS.loaded = true;
  // kembali ke ruang kerja yang terakhir dibuka sebelum reload
  if (S.wsWant) { if (ids.includes(S.wsWant)) S.ws = S.wsWant; if (final || ids.includes(S.wsWant)) S.wsWant = ''; }
  if (S.ws && !ids.includes(S.ws)) { S.ws = null; saveNav(); }
  if (final) {
    ids.forEach(wsSyncMember);
    ids.forEach(wsPresence);
    wsSubscribe();
  }
  render();
  if (final) wsJoinPrompt();
}
function wsForget(w) {
  wsPresenceStop(w);
  delete WS.key[w]; delete WS.raw[w]; delete WS.role[w]; delete WS.data[w];
  for (const k of Object.keys(WS.base).concat(Object.keys(WS.queue))) if (k.startsWith(w + '|')) {
    clearTimeout(WS.retryT[k]); delete WS.base[k]; delete WS.queue[k]; delete WS.kind[k];
  }
  WS.ids = WS.ids.filter(x => x !== w);
  if (S.ws === w) { S.ws = null; if ($('#rForm').open) $('#rForm').close(); }
}
/* Realtime ruang kerja (lihat supabase/realtime.sql):
   • kanal privat 'mem:<uid>'  — sinyal saat keanggotaan SAYA berubah (diundang masuk / dikeluarkan / peran diganti);
   • kanal privat 'ws:<id>'    — per ruang kerja: sinyal item berubah {id, v, d} + anggota berubah, dan Presence.
   RLS di realtime.messages: hanya anggota yang bisa bergabung. Isi tetap diambil lewat REST (terenkripsi).
   Bila SQL belum dijalankan → kembali ke postgres_changes lama (wsLegacy). */
const wsReloadSoon = () => { clearTimeout(wsSubscribe.t); wsSubscribe.t = setTimeout(wsLoad, 400); };
function wsSubscribe() {
  if (WS.chan) return;
  const uid = UID, mark = WS.chan = { pending: true };
  rtAuth().then(() => {
    if (WS.chan !== mark || uid !== UID) return; // direset selama menunggu
    if (RT.mode === 'legacy') { WS.chan = null; return wsLegacy(); }
    const ch = sb.channel('mem:' + uid, { config: { private: true } })
      .on('broadcast', { event: 'membership' }, wsReloadSoon);
    WS.chan = ch;
    rtJoin(ch, { denied: () => rtModeKnown().then(m => {
      if (m !== 'legacy' || WS.chan !== ch) return;
      sb.removeChannel(ch); WS.chan = null; wsLegacy();
    }) });
  });
}
/** Cara lama: satu kanal postgres_changes untuk semua ruang kerja (baris terenkripsi utuh). */
function wsLegacy() {
  if (WS.legacy) return;
  WS.legacy = sb.channel('ws-' + UID)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'ws_items' }, async p => {
      const row = p.new;
      if (row && row.ws_id && WS.key[row.ws_id] && await wsIngest(row, false)) wsChanged(row.ws_id, row.id, true);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'ws_members' }, wsReloadSoon)
    .subscribe();
}
/** Sinyal item berubah → ambil barisnya bila versinya lebih baru (beberapa sinyal digabung per ruang kerja). */
const WSQ = {};
function wsSignal(ws, p) {
  if (!p || !p.id || p.h || !WS.key[ws]) return;
  const b = WS.base[wsK(ws, p.id)];
  if (b && p.v && p.v <= (b.version || 0)) return; // pantulan tulisan sendiri / sudah punya versi ini
  const q = WSQ[ws] || (WSQ[ws] = { ids: new Set(), t: 0 });
  q.ids.add(p.id);
  clearTimeout(q.t); q.t = setTimeout(() => wsSignalFetch(ws), 40);
}
async function wsSignalFetch(ws) {
  const q = WSQ[ws]; if (!q) return;
  const ids = [...q.ids], uid = UID; q.ids.clear();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await sb.from('ws_items').select('ws_id,id,kind,cipher,iv,version,deleted').eq('ws_id', ws).in('id', ids.slice(i, i + 100));
    if (uid !== UID || !WS.key[ws]) return;
    if (error) return wsReloadSoon();
    for (const row of data || []) if (await wsIngest(row, false)) wsChanged(ws, row.id, true);
  }
}
function wsReset() {
  if (WS.chan && !WS.chan.pending) sb.removeChannel(WS.chan);
  if (WS.legacy) sb.removeChannel(WS.legacy);
  WS.chan = null; WS.legacy = null;
  Object.values(WSQ).forEach(q => clearTimeout(q.t)); Object.keys(WSQ).forEach(k => delete WSQ[k]);
  Object.keys(WS.pres).forEach(wsPresenceStop);
  Object.values(WS.retryT).forEach(clearTimeout);
  Object.assign(WS, { ids: [], key: {}, raw: {}, role: {}, data: {}, base: {}, queue: {}, kind: {}, running: {}, retryT: {}, fails: {}, loaded: false, members: {} });
  S.ws = null; S.wsWant = '';
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && WS.loaded && encKey) wsLoad(); });

/** Kartu anggota: nama tampilan saya di ruang kerja ini (terenkripsi), agar anggota lain bisa melihatnya. */
function wsSyncMember(ws) {
  const id = 'm:' + UID, cur = (WS.data[ws] || {})[id], name = meName();
  if (!cur) wsMutate(ws, 'member', id, { t: 'create', obj: { name } });
  else if (cur.name !== name) wsMutate(ws, 'member', id, { t: 'set', f: { name } });
}

/* --- kehadiran live (Supabase Realtime Presence) ---
   Tiap anggota yang membuka aplikasi "hadir" di kanal ruang kerja. Isinya (nama & item yang sedang dibuka)
   dienkripsi dengan kunci ruang kerja, jadi server/orang luar hanya melihat user id. */
function wsPresence(ws) {
  if (WS.pres[ws] || !WS.key[ws]) return;
  const uid = UID, mark = WS.pres[ws] = { pending: true };
  rtAuth().then(() => {
    if (WS.pres[ws] !== mark || uid !== UID) return; // dihentikan selama menunggu
    const legacy = RT.mode === 'legacy';
    const ch = sb.channel(legacy ? 'wsp:' + ws : 'ws:' + ws, { config: { presence: { key: uid }, ...(legacy ? {} : { private: true }) } });
    WS.pres[ws] = ch;
    ch.on('presence', { event: 'sync' }, () => wsPresenceSync(ws));
    if (legacy) wsLegacy();
    else ch.on('broadcast', { event: 'change' }, m => wsSignal(ws, m.payload))
      .on('broadcast', { event: 'members' }, wsReloadSoon);
    rtJoin(ch, {
      ok: () => { ch.ready = true; ch.sig = null; wsTrack(ws); },
      // ditolak: SQL belum dijalankan → cara lama; selain itu berarti saya bukan anggota lagi → muat ulang daftar
      denied: () => rtModeKnown().then(m => {
        if (WS.pres[ws] !== ch) return;
        if (m === 'legacy') { wsPresenceStop(ws); wsPresence(ws); } else wsReloadSoon();
      }),
    });
  });
}
function wsPresenceStop(ws) {
  const ch = WS.pres[ws];
  if (ch && !ch.pending) { try { sb.removeChannel(ch); } catch (e) {} }
  delete WS.pres[ws]; delete WS.online[ws];
  if (WSQ[ws]) { clearTimeout(WSQ[ws].t); delete WSQ[ws]; }
}
/** Kirim status saya: nama + item yang sedang dibuka (hanya di ruang kerja yang sedang dilihat). */
async function wsTrack(ws) {
  const ch = WS.pres[ws];
  if (!ch || !ch.ready || !WS.key[ws]) return;
  const item = S.ws === ws && $('#rForm').open ? S.rEditing : null;
  const sig = meName() + '|' + item;
  if (ch.sig === sig) return;
  ch.sig = sig;
  try { await ch.track(await encWith(WS.key[ws], { name: meName(), item })); } catch (e) {}
}
const wsTrackAll = () => Object.keys(WS.pres).forEach(wsTrack);
async function wsPresenceSync(ws) {
  const ch = WS.pres[ws]; if (!ch) return;
  const st = ch.presenceState(), out = {};
  for (const [uid, metas] of Object.entries(st)) {
    if (uid === UID) continue;
    const m = metas[metas.length - 1];
    try { out[uid] = await decWith(WS.key[ws], m); } catch (e) {}
  }
  if (WS.pres[ws] !== ch) return;
  WS.online[ws] = out;
  if (S.ws === ws) wsPresenceRender();
}
/** Anggota lain yang online di ruang kerja ini: [{uid, name, item}] */
const wsOnline = ws => Object.entries(WS.online[ws] || {}).map(([uid, p]) => ({ uid, name: wsMemberName(ws, uid) !== t('ws.member') ? wsMemberName(ws, uid) : p.name, item: p.item }));

/* --- ruang kerja --- */
function sqlMissingMsg() { toast(t('ws.sqlMissing')); }
async function wsCreate(name, division) {
  const ws = crypto.randomUUID(), raw = crypto.getRandomValues(new Uint8Array(32));
  let { error } = await sb.from('workspaces').insert({ id: ws });
  if (error) { if (/workspaces|does not exist|schema cache|relation/i.test(error.message)) return sqlMissingMsg(); throw new Error(error.message); }
  const mine = await encWith(encKey, { k: b64(raw) });
  ({ error } = await sb.from('ws_members').insert({ ws_id: ws, user_id: UID, role: 'owner', key_cipher: mine.cipher, key_iv: mine.iv }));
  if (error) throw new Error(error.message);
  WS.raw[ws] = raw; WS.key[ws] = await aesKey(raw); WS.role[ws] = 'owner'; WS.ids.push(ws);
  wsMutate(ws, 'ws', 'info', { t: 'create', obj: { name, division } });
  wsSyncMember(ws);
  wsSubscribe(); wsPresence(ws);
  S.ws = ws;
  wsNewReport(ws, periodLabel(new Date()));
  return ws;
}
async function wsMembers(ws) {
  const { data, error } = await sb.from('ws_members').select('user_id,role,joined_at').eq('ws_id', ws);
  if (error) throw new Error(error.message);
  const order = { owner: 0, editor: 1, viewer: 2 };
  return (data || []).map(m => ({ ...m, name: m.user_id === UID ? meName() : wsMemberName(ws, m.user_id) }))
    .sort((a, b) => order[a.role] - order[b.role] || a.name.localeCompare(b.name));
}
async function wsSetRole(ws, uid, role) {
  const { data, error } = await sb.from('ws_members').update({ role }).eq('ws_id', ws).eq('user_id', uid).select('role');
  if (error || !(data && data.length)) throw new Error(error ? error.message : t('ws.notAllowed'));
}
async function wsRemoveMember(ws, uid) {
  const { error } = await sb.from('ws_members').delete().eq('ws_id', ws).eq('user_id', uid);
  if (error) throw new Error(error.message);
}
async function wsLeave(ws) {
  await wsRemoveMember(ws, UID);
  wsForget(ws); render();
}
async function wsDestroy(ws) {
  const { error } = await sb.from('workspaces').delete().eq('id', ws);
  if (error) throw new Error(error.message);
  wsForget(ws); render();
}

/* --- undangan --- */
async function wsInvite(ws, role, label) {
  const secret = crypto.getRandomValues(new Uint8Array(32)), { key, tokenHash } = await inviteParts(secret);
  const id = crypto.randomUUID();
  const pack = await encWith(key, { k: b64(WS.raw[ws]), ws: wsName(ws), by: meName() }); // hanya bisa dibuka pemegang link
  const meta = await encWith(WS.key[ws], { label, by: meName() });                      // label untuk daftar undangan
  const { error } = await sb.from('ws_invites').insert({ id, ws_id: ws, role, token_hash: tokenHash,
    key_cipher: pack.cipher, key_iv: pack.iv, meta_cipher: meta.cipher, meta_iv: meta.iv });
  if (error) throw new Error(error.message);
  return location.origin + location.pathname + '#join=' + id + '.' + b64u(secret);
}
async function wsInvites(ws) {
  const { data, error } = await sb.from('ws_invites').select('id,role,meta_cipher,meta_iv,expires_at').eq('ws_id', ws);
  if (error) throw new Error(error.message);
  const out = [];
  for (const i of data || []) {
    let meta = {};
    try { if (i.meta_cipher) meta = await decWith(WS.key[ws], { cipher: i.meta_cipher, iv: i.meta_iv }); } catch (e) {}
    out.push({ ...i, label: meta.label || '', expired: new Date(i.expires_at) < new Date() });
  }
  return out;
}
async function wsRevokeInvite(id) {
  const { error } = await sb.from('ws_invites').delete().eq('id', id);
  if (error) throw new Error(error.message);
}
/** Link undangan dibuka: simpan rahasianya di sesi tab ini & hapus dari address bar. */
function captureJoin() {
  const m = location.hash.match(/^#join=([\w-]+\.[\w-]+)$/);
  if (!m) return false;
  try { sessionStorage.setItem('dt:join', m[1]); } catch (e) {}
  history.replaceState(null, '', location.pathname + location.search);
  return true;
}
captureJoin();
addEventListener('hashchange', () => { if (captureJoin() && encKey && WS.loaded) wsJoinPrompt(); });
setTimeout(() => {
  let j = null; try { j = sessionStorage.getItem('dt:join'); } catch (e) {}
  if (j && !encKey) toast(t('ws.signInToJoin'));
}, 1500);

async function wsJoinPrompt() {
  let v = null; try { v = sessionStorage.getItem('dt:join'); } catch (e) {}
  if (!v || !encKey) return;
  const done = msg => { try { sessionStorage.removeItem('dt:join'); } catch (e) {} if (msg) toast(msg); };
  const [id, s] = v.split('.');
  let parts;
  try { parts = await inviteParts(unb64u(s)); } catch (e) { return done(t('ws.invalidInvite')); }
  const { data, error } = await sb.rpc('get_invite', { inv: id, token: parts.token });
  if (error) return done(/get_invite|does not exist|schema cache/i.test(error.message) ? t('ws.notEnabledServer') : t('ws.openInviteFailed', { msg: error.message }));
  const inv = data && data[0];
  if (!inv) return done(t('ws.inviteUsed'));
  if (inv.expired) return done(t('ws.inviteExpired'));
  if (WS.ids.includes(inv.ws_id)) { done(t('ws.alreadyMember')); return openWs(inv.ws_id); }
  let pack;
  try { pack = await decWith(parts.key, { cipher: inv.key_cipher, iv: inv.key_iv }); } catch (e) { return done(t('ws.invalidInvite')); }
  S.joinCtx = { id, token: parts.token, pack, role: inv.role, ws: inv.ws_id };
  $('#joinText').innerHTML = t('ws.joinText', { by: esc(pack.by || t('ws.someone')), ws: esc(pack.ws || ''), role: ROLE_LABEL[inv.role] });
  $('#joinDlg').showModal();
}
async function wsJoinAccept() {
  const c = S.joinCtx; if (!c) return;
  $('#joinDlg').close();
  try { sessionStorage.removeItem('dt:join'); } catch (e) {}
  const mine = await encWith(encKey, { k: c.pack.k });
  const { error } = await sb.rpc('accept_invite', { inv: c.id, token: c.token, my_key_cipher: mine.cipher, my_key_iv: mine.iv });
  S.joinCtx = null;
  if (error) return toast(t('ws.joinFailed', { msg: /invalid_invite/.test(error.message) ? t('ws.linkUsedOrExpired') : error.message }));
  await wsLoad();
  openWs(c.ws);
  toast(t('ws.joined', { name: c.pack.ws || t('ws.workspaceLower') }));
}
function wsJoinDecline() {
  $('#joinDlg').close(); S.joinCtx = null;
  try { sessionStorage.removeItem('dt:join'); } catch (e) {}
}

/* --- laporan & item --- */
function periodLabel(d) {
  const a = new Date(d.getFullYear(), d.getMonth(), 1), b = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  return t('ws.period', { m1: MONTHS[a.getMonth()], y1: a.getFullYear(), m2: MONTHS[b.getMonth()], y2: b.getFullYear() });
}
function wsNewReport(ws, title) {
  const id = crypto.randomUUID();
  if (!wsMutate(ws, 'report', id, { t: 'create', obj: { title, createdAt: todayStr(), order: Date.now() } })) return null;
  wsPickReport(id, ws);
  return id;
}
/** Bawa item yang belum Complete ke laporan periode berikutnya (isi disalin; laporan lama tetap utuh). */
function wsCarryOver(ws, fromId, title) {
  const rid = wsNewReport(ws, title);
  if (!rid) return 0;
  const left = wsItems(ws, fromId).filter(i => i.status !== 'Complete');
  left.forEach((i, n) => {
    const { _id, _kind, report, order, activity, ...rest } = i; // riwayat & komentar tetap di laporan lama
    wsMutate(ws, 'ritem', crypto.randomUUID(), { t: 'create', obj: { ...clone(rest), report: rid, order: Date.now() + n } });
  });
  return left.length;
}
function normStatus(s) {
  const v = (s || '').trim().toLowerCase();
  if (/^(complete|completed|done|selesai|finish)/.test(v)) return 'Complete';
  if (/^(pending|tertunda|menunggu)/.test(v)) return 'Pending';
  if (/^(blocked|block|hold|on hold|terhambat)/.test(v)) return 'Blocked';
  return 'On Going';
}
/** CSV (mendukung tanda kutip, koma & baris baru di dalam sel). */
function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); rows.push(row); row = []; f = '';
    } else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
/** Impor baris CSV ke laporan: kolom dicocokkan dari judulnya (Item, Details, Division, PIC, Remark, Progress, Update Progress). */
function wsImportCSV(ws, rid, text) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw new Error(t('ws.csvEmpty'));
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = (...names) => head.findIndex(h => names.includes(h));
  const ci = { item: col('item', 'title', 'judul', 'task', 'tugas'), details: col('details', 'detail', 'description', 'deskripsi'),
    division: col('division', 'divisi'), pic: col('pic', 'penanggung jawab'), remark: col('remark', 'remarks', 'note', 'notes', 'catatan'),
    progress: col('progress', 'progres'), status: col('update progress', 'status') };
  if (ci.item < 0) throw new Error(t('ws.csvNoItem'));
  const base = Date.now(); let n = 0;
  rows.slice(1).forEach((r, i) => {
    const g = k => ci[k] >= 0 ? csvUnguard((r[ci[k]] || '').trim()) : ''; // ' pelindung rumus dari ekspor → dibuang
    if (!g('item')) return;
    const pic = g('pic').split(/\s*[,;&/]\s*|\s+(?:dan|and)\s+/i).map(x => x.trim()).filter(Boolean);
    wsMutate(ws, 'ritem', crypto.randomUUID(), { t: 'create', obj: { report: rid, item: g('item'), details: g('details'),
      division: g('division') || wsInfo(ws).division || '', pic, remark: g('remark'), progress: g('progress'),
      status: normStatus(g('status')), order: base + i } });
    n++;
  });
  return n;
}

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({ wsJoinAccept, wsJoinDecline });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { encWith, decWith, inviteParts, wsShown, wsLocal, wsMutate, wsFlush, wsRefetch, wsIngest, wsLoadCached, wsLoad, wsApply, wsForget, wsSubscribe, wsLegacy, wsSignal, wsReset, wsSyncMember, wsPresence, wsPresenceStop, wsTrack, wsPresenceSync, sqlMissingMsg, wsCreate, wsMembers, wsSetRole, wsRemoveMember, wsLeave, wsDestroy, wsInvite, wsInvites, wsRevokeInvite, captureJoin, wsJoinPrompt, wsJoinAccept, wsJoinDecline, periodLabel, wsNewReport, wsCarryOver, normStatus, parseCSV, wsImportCSV, WS, wsK, RSTATUS, RS_LOOK, rsIcon, rsColor, ROLE_LABEL, aesKey, hexOf, b64u, unb64u, sha256, wsActive, wsCanEdit, wsInfo, wsName, wsAll, wsReports, wsItems, wsMemberName, wsCacheKey, wsTrackAll, wsOnline };
expose({ encWith: () => encWith, decWith: () => decWith, inviteParts: () => inviteParts, wsShown: () => wsShown, wsLocal: () => wsLocal, wsMutate: () => wsMutate, wsFlush: () => wsFlush, wsRefetch: () => wsRefetch, wsIngest: () => wsIngest, wsLoadCached: () => wsLoadCached, wsLoad: () => wsLoad, wsApply: () => wsApply, wsForget: () => wsForget, wsSubscribe: () => wsSubscribe, wsLegacy: () => wsLegacy, wsSignal: () => wsSignal, wsReset: () => wsReset, wsSyncMember: () => wsSyncMember, wsPresence: () => wsPresence, wsPresenceStop: () => wsPresenceStop, wsTrack: () => wsTrack, wsPresenceSync: () => wsPresenceSync, sqlMissingMsg: () => sqlMissingMsg, wsCreate: () => wsCreate, wsMembers: () => wsMembers, wsSetRole: () => wsSetRole, wsRemoveMember: () => wsRemoveMember, wsLeave: () => wsLeave, wsDestroy: () => wsDestroy, wsInvite: () => wsInvite, wsInvites: () => wsInvites, wsRevokeInvite: () => wsRevokeInvite, captureJoin: () => captureJoin, wsJoinPrompt: () => wsJoinPrompt, wsJoinAccept: () => wsJoinAccept, wsJoinDecline: () => wsJoinDecline, periodLabel: () => periodLabel, wsNewReport: () => wsNewReport, wsCarryOver: () => wsCarryOver, normStatus: () => normStatus, parseCSV: () => parseCSV, wsImportCSV: () => wsImportCSV, WS: () => WS, wsK: () => wsK, RSTATUS: () => RSTATUS, RS_LOOK: () => RS_LOOK, rsIcon: () => rsIcon, rsColor: () => rsColor, ROLE_LABEL: () => ROLE_LABEL, aesKey: () => aesKey, hexOf: () => hexOf, b64u: () => b64u, unb64u: () => unb64u, sha256: () => sha256, wsActive: () => wsActive, wsCanEdit: () => wsCanEdit, wsInfo: () => wsInfo, wsName: () => wsName, wsAll: () => wsAll, wsReports: () => wsReports, wsItems: () => wsItems, wsMemberName: () => wsMemberName, wsCacheKey: () => wsCacheKey, wsTrackAll: () => wsTrackAll, wsOnline: () => wsOnline });
