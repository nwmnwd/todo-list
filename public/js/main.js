/** Kerangka abu-abu saat belum ada data sama sekali (pembukaan pertama). */
import { $, STATUSES, expose } from './core.js';
import { clearCachedKey, clearEncKey, decryptRow, readCachedKey, sb, setEncKey, setUID, store } from './crypto.js';
import { DB, ROWS, load, openCache, rebuildFromRows, resetSyncState } from './sync.js';
import { MAGIC, bootMark, openAuth, renderAccount, startData } from './auth.js';
import { render } from './render.js';

function skeleton() {
  const cardSk = '<div class="sk" style="height:96px"></div>';
  return `<div class="board">${STATUSES.slice(0, 4).map((_, i) => `<div class="col">
    <div class="sk" style="height:18px;width:60%;margin:4px 4px 14px"></div>
    <div class="stack">${cardSk.repeat(3 - (i % 2))}</div></div>`).join('')}</div>`;
}

/** Tampilkan data dari cache perangkat SEBELUM menunggu sesi Supabase (yang bisa memperbarui token lewat jaringan).
    Hanya bila kunci & akun terakhir diingat di perangkat ini dan canary di cache cocok. true bila data sudah tampil. */
async function showCacheEarly() {
  const email = store.get('dt:email'), uid = store.get('dt:uid'), bits = email && uid && readCachedKey(email);
  if (!bits) return false;
  try {
    setUID(uid); await setEncKey(bits);
    if (!(await openCache()) || !ROWS.canary || (await decryptRow(ROWS.canary)).check !== MAGIC) return false;
    await rebuildFromRows(); renderAccount(); load(); bootMark('cache shown');
    return true;
  } catch (e) { return false; }
}
/** Data cache sempat tampil tapi sesinya tidak cocok → kosongkan lagi sebelum meminta login. */
function forgetEarly() {
  resetSyncState(); setUID(null); clearEncKey();
  DB.tasks = []; DB.clients = []; DB.recurs = []; DB.briefs = []; DB.folders = []; DB.profile = null;
  load();
}

// Buka aplikasi: kalau sesi Supabase masih ada, minta master password untuk buka kunci; kalau tidak, minta login.
(async function boot() {
  render();
  $('#view').innerHTML = skeleton();
  const early = await showCacheEarly();
  try {
    const { data: { session } } = await sb.auth.getSession();
    bootMark('session');
    if (early && !(session && session.user.id === store.get('dt:uid') && session.user.email === store.get('dt:email'))) forgetEarly();
    else if (early) { await startData(true, true); return; }
    if (session) {
      const email = session.user.email, bits = readCachedKey(email);
      if (bits) { // kunci masih diingat → langsung buka tanpa minta password
        try {
          setUID(session.user.id); await setEncKey(bits);
          // Cek kunci pakai canary dari cache (tanpa menunggu jaringan); kalau belum ada cache, tanya server.
          const hasCache = await openCache();
          let rows = ROWS.canary ? [ROWS.canary] : null;
          if (!rows) rows = (await sb.from('items').select('cipher,iv').eq('id', 'canary').limit(1)).data;
          let ok = !rows || !rows.length;
          if (rows && rows.length) { try { ok = (await decryptRow(rows[0])).check === MAGIC; } catch (e) {} }
          if (ok) {
            store.set('dt:email', email); store.set('dt:uid', session.user.id);
            renderAccount();
            await startData(hasCache);
            return;
          }
        } catch (e) {}
        clearCachedKey(); // kunci cache tak cocok → minta password
      }
      openAuth('unlock', email);
    } else openAuth('login'); // pengguna lama jauh lebih sering daripada daftar baru; "Create an account" tetap ada di tombol bawah
  } catch (e) { if (early) forgetEarly(); openAuth('login'); }
  const f = $('#auth form');
  if (store.get('dt:email') && f && f.email) f.email.value = store.get('dt:email');
})();

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { skeleton };
expose({ skeleton: () => skeleton });
