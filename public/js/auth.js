/* ---------- Login / daftar / buka kunci ---------- */

let authMode = 'login';
const MAGIC = 'designer-todo-ok';

function openAuth(mode, email) {
  authMode = mode;
  const f = $('#auth form');
  $('#authEmailRow').style.display = mode === 'unlock' ? 'none' : '';
  $('#authConfirmRow').style.display = mode === 'signup' ? '' : 'none';
  $('#authToggle').style.display = mode === 'unlock' ? 'none' : '';
  $('#authWarn').style.display = 'none';
  $('#authTitle').textContent = mode === 'signup' ? 'Daftar akun' : mode === 'unlock' ? 'Buka kunci' : 'Masuk';
  $('#authSubmit').textContent = mode === 'signup' ? 'Daftar' : mode === 'unlock' ? 'Buka' : 'Masuk';
  $('#authToggle').textContent = mode === 'signup' ? 'Sudah punya akun? Masuk' : 'Daftar akun baru';
  $('#authHint').textContent = mode === 'signup'
    ? 'Master password mengunci datamu. Tidak ada yang bisa memulihkannya bila lupa — simpan baik-baik.'
    : mode === 'unlock' ? 'Masukkan master password untuk membuka data ' + (email || '') + '.'
    : 'Masuk dengan email dan master password-mu.';
  f.password.value = ''; if (f.password2) f.password2.value = '';
  if (email) f.email.value = email;
  if (mode === 'unlock') S.unlockEmail = email;
  if (!$('#auth').open) $('#auth').showModal();
  setTimeout(() => (mode === 'unlock' || f.email.value ? f.password : f.email).focus(), 50);
}
function toggleAuthMode() { openAuth(authMode === 'signup' ? 'login' : 'signup', $('#auth form').email.value); }
function authWarn(msg) { const w = $('#authWarn'); w.textContent = msg; w.style.display = 'block'; }
function mapAuthError(m) {
  if (/already registered/i.test(m)) return 'Email sudah terdaftar. Pilih "Masuk".';
  if (/Invalid login/i.test(m)) return 'Email atau master password salah.';
  if (/Email not confirmed/i.test(m)) return 'Email belum dikonfirmasi. Matikan "Confirm email" di Supabase.';
  return m;
}

async function submitAuth(e) {
  e.preventDefault();
  const f = e.target;
  const email = (authMode === 'unlock' ? S.unlockEmail : f.email.value).trim().toLowerCase();
  const pw = f.password.value;
  if (!email || !pw) return authWarn('Email dan master password wajib diisi.');
  if (authMode === 'signup') {
    if (pw.length < 8) return authWarn('Master password minimal 8 karakter.');
    if (pw !== f.password2.value) return authWarn('Ulangan master password tidak sama.');
  }
  $('#authSubmit').disabled = true; busy(true);
  try {
    const { authPassword, encBits } = await deriveKeys(email, pw);
    await setEncKey(encBits);
    if (authMode === 'signup') {
      const { data, error } = await sb.auth.signUp({ email, password: authPassword });
      if (error) throw new Error(mapAuthError(error.message));
      if (!data.session) throw new Error('Akun dibuat. Matikan "Confirm email" di Supabase, lalu pilih Masuk.');
      UID = data.user.id;
      await putRow('meta', 'canary', { check: MAGIC });
    } else {
      let session = (await sb.auth.getSession()).data.session;
      if (!session || authMode === 'login') {
        const { data, error } = await sb.auth.signInWithPassword({ email, password: authPassword });
        if (error) throw new Error(mapAuthError(error.message));
        session = data.session;
      }
      UID = session.user.id;
      const { data: rows } = await sb.from('items').select('cipher,iv').eq('id', 'canary').limit(1);
      if (rows && rows.length) {
        let ok = false; try { ok = (await decryptRow(rows[0])).check === MAGIC; } catch (e) {}
        if (!ok) { encKey = null; throw new Error('Master password salah.'); }
      }
    }
    store.set('dt:email', email);
    cacheKey(encBits, email, f.remember && f.remember.checked); // ingat kunci agar refresh tak minta lagi
    renderAccount();
    $('#auth').close();
    await startData();
    toast('Masuk sebagai ' + email);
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
  ROWS = {}; lastSync = 0;
  Object.values(SY.retryT).forEach(clearTimeout);
  SY.base = {}; SY.queue = {}; SY.kind = {}; SY.running = {}; SY.retryT = {}; SY.fails = {};
  await sb.auth.signOut();
  clearCachedKey();
  encKey = null; UID = null;
  DB.tasks = []; DB.clients = []; DB.recurs = []; DB.briefs = []; DB.profile = null;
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
  toast(name ? 'Nama diganti ke ' + name : 'Nama dikembalikan ke bawaan');
}
function logoutAsk() {
  askConfirm({ title: 'Keluar dari akun?', ok: 'Keluar', danger: true,
    html: `Anda akan keluar dari <b>${esc(store.get('dt:email') || '')}</b> di perangkat ini. Data tetap aman tersimpan; masuk lagi dengan email &amp; master password.` })
    .then(yes => { if (yes) logout(); });
}
/** Tombol akun di sidebar: avatar + nama + email. */
function renderAccount() {
  const email = store.get('dt:email') || '', on = !!encKey && !!email;
  $('#accountAvatar').innerHTML = on ? avatar(meName(), 24) : icon('i-link');
  $('#accountLabel').textContent = on ? meName() : 'Akun';
  $('#accountEmail').textContent = on ? email : '';
  if (S.editing && $('#form').open) renderActivity(); // nama di aktivitas ikut berubah
  if (on && WS.loaded) { WS.ids.forEach(wsSyncMember); wsTrackAll(); } // nama di ruang kerja bersama ikut berubah
}
$('#auth').addEventListener('cancel', e => { if (!encKey) e.preventDefault(); }); // tak bisa ditutup sebelum login
