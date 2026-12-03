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
    $('#accountLabel').textContent = email.length > 22 ? email.slice(0, 20) + '…' : email;
    $('#auth').close();
    await startData();
    toast('Masuk sebagai ' + email);
  } catch (err) { authWarn(err.message); }
  finally { $('#authSubmit').disabled = false; busy(false); }
}

/** Setelah kunci siap: tampilkan dari cache (seketika), dengarkan Realtime, lalu sinkron delta di belakang. */
async function startData(cacheReady) {
  if (cacheReady || await openCache()) { await rebuildFromRows(); load(); }
  subscribeRealtime(); // sebelum delta, agar perubahan di sela-selanya tak terlewat
  gcal.init();
  await syncFromServer();
}

async function logout() {
  unsubscribeRealtime();
  gcal.clearTok(); // hapus token Google tab ini (perlu UID, jadi sebelum UID dikosongkan)
  clearTimeout(saveT); await idb.del(UID); // hapus cache (terenkripsi) perangkat ini
  ROWS = {}; lastSync = 0;
  Object.values(SY.retryT).forEach(clearTimeout);
  SY.base = {}; SY.queue = {}; SY.kind = {}; SY.running = {}; SY.retryT = {}; SY.fails = {};
  await sb.auth.signOut();
  clearCachedKey();
  encKey = null; UID = null;
  DB.tasks = []; DB.logs = []; DB.clients = [];
  gcal.token = null; gcal.connected = false; gcal.calId = null; gcal.client = null; clearTimeout(gcal._refresh);
  render();
  openAuth('login');
}
function accountMenu() {
  if (!encKey) return openAuth('login');
  if (confirm('Masuk sebagai ' + (store.get('dt:email') || '') + '.\n\nKeluar dari akun ini di perangkat ini?')) logout();
}
$('#auth').addEventListener('cancel', e => { if (!encKey) e.preventDefault(); }); // tak bisa ditutup sebelum login
