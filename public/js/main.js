/** Kerangka abu-abu saat belum ada data sama sekali (pembukaan pertama). */
import { $, STATUSES, expose } from './core.js';
import { clearCachedKey, decryptRow, readCachedKey, sb, setEncKey, setUID, store } from './crypto.js';
import { ROWS, openCache } from './sync.js';
import { MAGIC, openAuth, renderAccount, startData } from './auth.js';
import { render } from './render.js';

function skeleton() {
  const cardSk = '<div class="sk" style="height:96px"></div>';
  return `<div class="board">${STATUSES.slice(0, 4).map((_, i) => `<div class="col">
    <div class="sk" style="height:18px;width:60%;margin:4px 4px 14px"></div>
    <div class="stack">${cardSk.repeat(3 - (i % 2))}</div></div>`).join('')}</div>`;
}

// Buka aplikasi: kalau sesi Supabase masih ada, minta master password untuk buka kunci; kalau tidak, minta login.
(async function boot() {
  render();
  $('#view').innerHTML = skeleton();
  try {
    const { data: { session } } = await sb.auth.getSession();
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
            store.set('dt:email', email);
            renderAccount();
            await startData(hasCache);
            return;
          }
        } catch (e) {}
        clearCachedKey(); // kunci cache tak cocok → minta password
      }
      openAuth('unlock', email);
    } else openAuth(store.get('dt:email') ? 'login' : 'signup');
  } catch (e) { openAuth('login'); }
  const f = $('#auth form');
  if (store.get('dt:email') && f && f.email) f.email.value = store.get('dt:email');
})();

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { skeleton };
expose({ skeleton: () => skeleton });
