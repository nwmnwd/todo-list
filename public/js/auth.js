/* ---------- Login / daftar / buka kunci ---------- */

import { $, actions, avatar, esc, expose, icon, meName, S } from './core.js';
import { UID, cacheKey, clearCachedKey, clearEncKey, decryptRow, deriveKeys, encKey, sb, setEncKey, setUID, store } from './crypto.js';
import { DB, SY, busy, idb, load, mutate, openCache, putRow, rebuildFromRows, resetSyncState, saveT, subscribeRealtime, syncFromServer, toast, unsubscribeRealtime } from './sync.js';

let authMode = 'login';
const MAGIC = 'designer-todo-ok';

function openAuth(mode, email) {
  authMode = mode;
  const f = $('#auth form');
  $('#authEmailRow').style.display = mode === 'unlock' ? 'none' : '';
  $('#authConfirmRow').style.display = mode === 'signup' ? '' : 'none';
  $('#authToggle').style.display = mode === 'unlock' ? 'none' : '';
  $('#authWarn').style.display = 'none';
  $('#authTitle').textContent = mode === 'signup' ? 'Create account' : mode === 'unlock' ? 'Unlock' : 'Log in';
  $('#authSubmit').textContent = mode === 'signup' ? 'Sign up' : mode === 'unlock' ? 'Unlock' : 'Log in';
  $('#authToggle').textContent = mode === 'signup' ? 'Have an account? Log in' : 'Create an account';
  $('#authHint').textContent = mode === 'signup'
    ? 'Your master password locks your data. It can’t be recovered if you forget it — keep it safe.'
    : mode === 'unlock' ? 'Enter your master password to unlock ' + (email || '') + '.'
    : 'Log in with your email and master password.';
  f.password.value = ''; if (f.password2) f.password2.value = '';
  if (email) f.email.value = email;
  if (mode === 'unlock') S.unlockEmail = email;
  if (!$('#auth').open) $('#auth').showModal();
  setTimeout(() => (mode === 'unlock' || f.email.value ? f.password : f.email).focus(), 50);
}
function toggleAuthMode() { openAuth(authMode === 'signup' ? 'login' : 'signup', $('#auth form').email.value); }
function authWarn(msg) { const w = $('#authWarn'); w.textContent = msg; w.style.display = 'block'; }
function mapAuthError(m) {
  if (/already registered/i.test(m)) return 'Email is already registered. Choose "Log in".';
  if (/Invalid login/i.test(m)) return 'Wrong email or master password.';
  if (/Email not confirmed/i.test(m)) return 'Email not confirmed yet. Turn off "Confirm email" in Supabase.';
  return m;
}

async function submitAuth(e) {
  e.preventDefault();
  const f = e.target;
  const email = (authMode === 'unlock' ? S.unlockEmail : f.email.value).trim().toLowerCase();
  const pw = f.password.value;
  if (!email || !pw) return authWarn('Email and master password are required.');
  if (authMode === 'signup') {
    if (pw.length < 8) return authWarn('Master password must be at least 8 characters.');
    if (pw !== f.password2.value) return authWarn('Master passwords don’t match.');
  }
  $('#authSubmit').disabled = true; busy(true);
  try {
    const { authPassword, encBits } = await deriveKeys(email, pw);
    await setEncKey(encBits);
    if (authMode === 'signup') {
      const { data, error } = await sb.auth.signUp({ email, password: authPassword });
      if (error) throw new Error(mapAuthError(error.message));
      if (!data.session) throw new Error('Account created. Turn off "Confirm email" in Supabase, then choose Log in.');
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
        if (!ok) { clearEncKey(); throw new Error('Wrong master password.'); }
      }
    }
    store.set('dt:email', email);
    cacheKey(encBits, email, f.remember && f.remember.checked); // ingat kunci agar refresh tak minta lagi
    renderAccount();
    $('#auth').close();
    await startData();
    toast('Logged in as ' + email);
  } catch (err) { authWarn(err.message); }
  finally { $('#authSubmit').disabled = false; busy(false); }
}

/** Setelah kunci siap: tampilkan dari cache (seketika), dengarkan Realtime, lalu sinkron delta di belakang. */
async function startData(cacheReady) {
  if (cacheReady || await openCache()) { await rebuildFromRows(); load(); }
  await wsLoadCached(); // ruang kerja dari cache perangkat → sidebar tidak berkedip saat reload
  subscribeRealtime(); // sebelum delta, agar perubahan di sela-selanya tak terlewat
  gcal.init();
  await syncFromServer();
  gcalMigrate(); // event Google lama untuk tugas beberapa hari → diperbarui sekali
  wsLoad(); // ruang kerja bersama (js/ws.js)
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
  clearEncKey(); setUID(null);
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
  toast(name ? 'Name changed to ' + name : 'Name reset to default');
}
function logoutAsk() {
  askConfirm({ title: 'Log out?', ok: 'Log out', danger: true,
    html: `You’ll be logged out of <b>${esc(store.get('dt:email') || '')}</b> on this device. Your data stays safe; log back in with your email &amp; master password.` })
    .then(yes => { if (yes) logout(); });
}
/** Tombol akun di sidebar: avatar + nama + email. */
function renderAccount() {
  const email = store.get('dt:email') || '', on = !!encKey && !!email;
  $('#accountAvatar').innerHTML = on ? avatar(meName(), 24) : icon('i-link');
  $('#accountLabel').textContent = on ? meName() : 'Account';
  $('#accountEmail').textContent = on ? email : '';
  if (S.editing && $('#form').open) renderActivity(); // nama di aktivitas ikut berubah
  if (on && WS.loaded) { WS.ids.forEach(wsSyncMember); wsTrackAll(); } // nama di ruang kerja bersama ikut berubah
}
$('#auth').addEventListener('cancel', e => { if (!encKey) e.preventDefault(); }); // tak bisa ditutup sebelum login

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({ profAvatarPreview: v => { $('#profAvatar').innerHTML = avatar(v.trim() || meName(true), 44); } });
actions({ accountMenu, logoutAsk, saveProfile, submitAuth, toggleAuthMode });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { openAuth, toggleAuthMode, authWarn, mapAuthError, submitAuth, startData, logout, accountMenu, saveProfile, logoutAsk, renderAccount, authMode, MAGIC };
expose({ openAuth: () => openAuth, toggleAuthMode: () => toggleAuthMode, authWarn: () => authWarn, mapAuthError: () => mapAuthError, submitAuth: () => submitAuth, startData: () => startData, logout: () => logout, accountMenu: () => accountMenu, saveProfile: () => saveProfile, logoutAsk: () => logoutAsk, renderAccount: () => renderAccount, authMode: () => authMode, MAGIC: () => MAGIC });
