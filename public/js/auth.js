/* ---------- Login / daftar / buka kunci ---------- */

import { $, actions, avatar, esc, expose, icon, meName, S, t } from './core.js';
import { UID, cacheKey, clearCachedKey, clearEncKey, decryptRow, deriveKeys, encKey, sb, setEncKey, setUID, store } from './crypto.js';
import { DB, SY, busy, olderReady, idb, load, mutate, openCache, putRow, rebuildFromRows, resetSyncState, saveT, subscribeRealtime, syncFromServer, toast, unsubscribeRealtime } from './sync.js';

let authMode = 'login';
const MAGIC = 'designer-todo-ok';

function openAuth(mode, email) {
  authMode = mode;
  const f = $('#auth form');
  $('#authEmailRow').style.display = mode === 'unlock' ? 'none' : '';
  $('#authConfirmRow').style.display = mode === 'signup' ? '' : 'none';
  $('#authToggle').style.display = mode === 'unlock' ? 'none' : '';
  $('#authWarn').style.display = 'none';
  $('#authTitle').textContent = mode === 'signup' ? t('auth.createAccount') : mode === 'unlock' ? t('auth.unlock') : t('auth.logIn');
  $('#authSubmit').textContent = mode === 'signup' ? t('auth.signUp') : mode === 'unlock' ? t('auth.unlock') : t('auth.logIn');
  $('#authToggle').textContent = mode === 'signup' ? t('auth.haveAccount') : t('auth.createAnAccount');
  $('#authHint').textContent = mode === 'signup'
    ? t('auth.hintSignup')
    : mode === 'unlock' ? t('auth.hintUnlock', { email: email || '' })
    : t('auth.hintLogin');
  f.password.value = ''; if (f.password2) f.password2.value = '';
  if (email) f.email.value = email;
  if (mode === 'unlock') S.unlockEmail = email;
  if (!$('#auth').open) $('#auth').showModal();
  setTimeout(() => (mode === 'unlock' || f.email.value ? f.password : f.email).focus(), 50);
}
function toggleAuthMode() { openAuth(authMode === 'signup' ? 'login' : 'signup', $('#auth form').email.value); }
function authWarn(msg) { const w = $('#authWarn'); w.textContent = msg; w.style.display = 'block'; }
function mapAuthError(m) {
  if (/already registered/i.test(m)) return t('auth.err.registered');
  if (/Invalid login/i.test(m)) return t('auth.err.invalidLogin');
  if (/Email not confirmed/i.test(m)) return t('auth.err.notConfirmed');
  return m;
}

async function submitAuth(e) {
  e.preventDefault();
  const f = e.target;
  const email = (authMode === 'unlock' ? S.unlockEmail : f.email.value).trim().toLowerCase();
  const pw = f.password.value;
  if (!email || !pw) return authWarn(t('auth.err.required'));
  if (authMode === 'signup') {
    if (pw.length < 8) return authWarn(t('auth.err.tooShort'));
    if (pw !== f.password2.value) return authWarn(t('auth.err.mismatch'));
  }
  $('#authSubmit').disabled = true; busy(true);
  try {
    const { authPassword, encBits } = await deriveKeys(email, pw);
    await setEncKey(encBits);
    if (authMode === 'signup') {
      const { data, error } = await sb.auth.signUp({ email, password: authPassword });
      if (error) throw new Error(mapAuthError(error.message));
      if (!data.session) throw new Error(t('auth.err.createdConfirm'));
      setUID(data.user.id);
      await putRow('meta', 'canary', { check: MAGIC });
    } else {
      let session = (await sb.auth.getSession()).data.session;
      if (!session || authMode === 'login') {
        const { data, error } = await sb.auth.signInWithPassword({ email, password: authPassword });
        if (error) throw new Error(mapAuthError(error.message));
        session = data.session;
      }
      setUID(session.user.id);
      const { data: rows } = await sb.from('items').select('cipher,iv').eq('id', 'canary').limit(1);
      if (rows && rows.length) {
        let ok = false; try { ok = (await decryptRow(rows[0])).check === MAGIC; } catch (e) {}
        if (!ok) { clearEncKey(); throw new Error(t('auth.err.wrongPassword')); }
      }
    }
    store.set('dt:email', email); store.set('dt:uid', UID); // dt:uid → pembukaan berikutnya bisa tampil dari cache sebelum sesi dicek
    cacheKey(encBits, email, f.remember && f.remember.checked); // ingat kunci agar refresh tak minta lagi
    renderAccount();
    $('#auth').close();
    await startData();
    toast(t('auth.loggedInAs', { email }));
  } catch (err) { authWarn(err.message); }
  finally { $('#authSubmit').disabled = false; busy(false); }
}

/** Setelah kunci siap: tampilkan dari cache (seketika), dengarkan Realtime, lalu sinkron delta di belakang. */
/** shown = data dari cache sudah tampil (boot cepat di js/main.js) → tidak perlu disusun ulang. */
async function startData(cacheReady, shown) {
  if (!shown && (cacheReady || await openCache())) { await rebuildFromRows(); load(); bootMark('cache shown'); }
  await wsLoadCached(); // ruang kerja dari cache perangkat → sidebar tidak berkedip saat reload
  subscribeRealtime(); // sebelum delta, agar perubahan di sela-selanya tak terlewat
  gcal.init();
  // tugas & ruang kerja diambil BERSAMAAN (dulu ruang kerja menunggu sinkron tugas selesai)
  const ws = wsLoad().then(() => bootMark('workspaces')); // ruang kerja bersama (js/ws.js)
  await syncFromServer(); bootMark('tasks synced');
  olderReady().then(() => { // butuh semua tugas sudah ada di perangkat
    gcalMigrate(); // event Google lama untuk tugas beberapa hari → diperbarui sekali
    ensureTaskClients(); // klien lama yang hanya tercatat di tugas → disimpan sebagai klien (tetap di sidebar walau tugasnya dihapus)
  });
  await ws; bootReport();
}
/* Catatan waktu pembukaan (lihat Console): membantu mencari langkah yang lambat. */
const BOOT = [];
const bootMark = label => BOOT.push([label, Math.round(performance.now())]);
let bootDone = false;
function bootReport() {
  if (bootDone) return; bootDone = true;
  console.info('[boot] ' + BOOT.map(([l, ms]) => `${l} ${ms}ms`).join(' · '));
}

async function logout() {
  unsubscribeRealtime(); wsReset();
  if ($('#rForm').open) $('#rForm').close();
  gcal.clearTok(); // hapus token Google tab ini (perlu UID, jadi sebelum UID dikosongkan)
  clearTimeout(saveT); await idb.del(UID); idb.del('ws:' + UID); // hapus cache (terenkripsi) perangkat ini
  resetSyncState();
  Object.values(SY.retryT).forEach(clearTimeout);
  SY.base = {}; SY.queue = {}; SY.kind = {}; SY.running = {}; SY.retryT = {}; SY.fails = {};
  await sb.auth.signOut();
  clearCachedKey();
  clearEncKey(); setUID(null); store.set('dt:uid', null);
  DB.tasks = []; DB.clients = []; DB.recurs = []; DB.briefs = []; DB.folders = []; DB.profile = null;
  renderAccount();
  gcal.token = null; gcal.connected = false; gcal.calId = null; gcal.client = null; clearTimeout(gcal._refresh);
  render();
  openAuth('login');
}
function accountMenu() {
  if (!encKey) return openAuth('login');
  const f = $('#profileDlg form'), name = meName();
  f.displayName.value = (DB.profile && DB.profile.name) || '';
  f.displayName.placeholder = meName(true);
  $('#profAvatar').innerHTML = avatar(name, 44);
  $('#profName').textContent = name;
  $('#profEmail').textContent = store.get('dt:email') || '';
  $('#profileDlg').showModal();
}
/** Simpan nama tampilan (baris "profile" terenkripsi; create lalu set → aman bila dua perangkat menyimpan bersamaan). */
function saveProfile(e) {
  e.preventDefault();
  const name = e.target.displayName.value.trim().slice(0, 40);
  $('#profileDlg').close();
  if (name === ((DB.profile && DB.profile.name) || '')) return;
  if (!DB.profile) mutate('profile', 'profile', { t: 'create', obj: { name } });
  mutate('profile', 'profile', { t: 'set', f: { name } });
  toast(name ? t('auth.nameChanged', { name }) : t('auth.nameReset'));
}
function logoutAsk() {
  askConfirm({ title: t('auth.logoutTitle'), ok: t('auth.logout'), danger: true,
    html: t('auth.logoutHtml', { email: esc(store.get('dt:email') || '') }) })
    .then(yes => { if (yes) logout(); });
}
/** Tombol akun di sidebar: avatar + nama + email. */
function renderAccount() {
  const email = store.get('dt:email') || '', on = !!encKey && !!email;
  $('#accountAvatar').innerHTML = on ? avatar(meName(), 24) : icon('i-link');
  $('#accountLabel').textContent = on ? meName() : t('auth.account');
  $('#accountEmail').textContent = on ? email : '';
  if (S.editing && $('#form').open) renderActivity(); // nama di aktivitas ikut berubah
  if (on && WS.loaded) { WS.ids.forEach(wsSyncMember); wsTrackAll(); } // nama di ruang kerja bersama ikut berubah
}
$('#auth').addEventListener('cancel', e => { if (!encKey) e.preventDefault(); }); // tak bisa ditutup sebelum login

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({ profAvatarPreview: v => { $('#profAvatar').innerHTML = avatar(v.trim() || meName(true), 44); } });
actions({ accountMenu, logoutAsk, saveProfile, submitAuth, toggleAuthMode });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { bootMark, openAuth, toggleAuthMode, authWarn, mapAuthError, submitAuth, startData, logout, accountMenu, saveProfile, logoutAsk, renderAccount, authMode, MAGIC };
expose({ openAuth: () => openAuth, toggleAuthMode: () => toggleAuthMode, authWarn: () => authWarn, mapAuthError: () => mapAuthError, submitAuth: () => submitAuth, startData: () => startData, logout: () => logout, accountMenu: () => accountMenu, saveProfile: () => saveProfile, logoutAsk: () => logoutAsk, renderAccount: () => renderAccount, authMode: () => authMode, MAGIC: () => MAGIC });
