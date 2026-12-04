/* ---------- Google Calendar (per pengguna, dari browser) ----------
   Event dibuat di kalender "Design Work" milik pengguna. Server tak terlibat; eventId disimpan
   di dalam blob tugas yang terenkripsi. Opsional — aplikasi tetap jalan tanpa ini. */

import { $, actions, esc, expose, icon, on, S, ymd } from './core.js';
import { CAL_NAME, GOOGLE_CLIENT_ID, TZ, UID, addDays, store } from './crypto.js';
import { endDay, multiDay } from './domain.js';
import { DB, busy, load, mutate, pendingDeletes, toast } from './sync.js';

const gcal = {
  token: null, exp: 0, client: null, calId: null, connected: false, needAuth: false, _wait: null,

  init() {
    if (!UID) return;
    this.calId = store.get('dt:calId:' + UID) || null;
    this.connected = !!store.get('dt:gcal:' + UID);
    if (GOOGLE_CLIENT_ID && window.google && google.accounts && google.accounts.oauth2 && !this.client) {
      this.client = google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID, scope: 'https://www.googleapis.com/auth/calendar',
        callback: resp => {
          if (resp && resp.access_token) {
            this.token = resp.access_token; this.exp = Date.now() + (resp.expires_in || 3600) * 1000;
            this.saveTok(); if (this.needAuth) { this.needAuth = false; render(); }
            this.scheduleRefresh(resp.expires_in || 3600); // perbarui otomatis sebelum habis
            this._wait && this._wait.ok();
            setTimeout(() => gevFetch(S.date), 0); // token baru → ambil event kalender utama
          } else { this._wait && this._wait.fail(new Error('Google session expired / permission denied. Click Google Calendar to reconnect.')); }
        },
      });
      // Pakai token yang masih berlaku dari sesi tab ini (agar refresh tidak memunculkan popup Google).
      if (this.connected && this.loadTok()) this.scheduleRefresh((this.exp - Date.now()) / 1000);
      else if (this.connected) this.getToken(true).catch(() => gcalNeedAuth()); // ambil token diam-diam; diblokir browser → tampilkan tombol
    } else if (GOOGLE_CLIENT_ID && !this.client) {
      setTimeout(() => this.init(), 500); // tunggu library Google termuat
    }
    updateGcalUI();
  },

  /** Token akses Google (±1 jam) disimpan di sessionStorage tab ini saja; hilang saat tab ditutup. */
  saveTok() { try { sessionStorage.setItem('dt:gtok:' + UID, JSON.stringify({ t: this.token, exp: this.exp })); } catch (e) {} },
  loadTok() {
    try {
      const o = JSON.parse(sessionStorage.getItem('dt:gtok:' + UID) || 'null');
      if (o && o.t && o.exp > Date.now() + 60000) { this.token = o.t; this.exp = o.exp; return true; }
    } catch (e) {}
    return false;
  },
  clearTok() { this.token = null; try { sessionStorage.removeItem('dt:gtok:' + UID); } catch (e) {} },

  /** Jadwalkan perpanjangan token diam-diam ~5 menit sebelum kedaluwarsa, selama masih terhubung. */
  scheduleRefresh(expiresIn) {
    clearTimeout(this._refresh);
    this._refresh = setTimeout(() => { if (this.connected) this.getToken(true).catch(() => gcalNeedAuth()); }, Math.max(expiresIn - 300, 60) * 1000);
  },

  getToken(silent, quick) {
    if (this.token && Date.now() < this.exp - 60000) return Promise.resolve(this.token);
    if (!this.client) return Promise.reject(new Error('Google Calendar isn’t configured.'));
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => (this._pending = false, fail(new Error('Google token not received — click Google Calendar to reconnect.'))), silent ? 8000 : 120000);
      this._pending = true;
      this._wait = { ok: () => { clearTimeout(timer); this._pending = false; ok(this.token); }, fail: e => { clearTimeout(timer); this._pending = false; fail(e); } };
      try { this.client.requestAccessToken({ prompt: silent || quick ? '' : 'consent' }); } catch (e) { clearTimeout(timer); this._pending = false; fail(e); }
    });
  },

  async request(method, path, body) {
    const token = await this.getToken(true);
    const res = await fetch('https://www.googleapis.com/calendar/v3' + path, {
      method, headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return null;
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error((j.error && j.error.message) || ('HTTP ' + res.status)); e.status = res.status; throw e; }
    return j;
  },

  async ensureCalendar() {
    if (this.calId) return this.calId;
    const list = await this.request('GET', '/users/me/calendarList');
    const found = (list.items || []).find(c => c.summary === CAL_NAME);
    this.calId = found ? found.id : (await this.request('POST', '/calendars', { summary: CAL_NAME })).id;
    store.set('dt:calId:' + UID, this.calId);
    return this.calId;
  },

  /** Perbarui event bila sudah ada; bila belum, buat dengan ID DETERMINISTIK (dari ID tugas).
   *  Dua perangkat yang membuat event bersamaan → yang kedua dapat 409 "sudah ada" → beralih ke update. Tak ada event ganda. */
  async upsert(eventId, detId, bodyObj) {
    const cal = encodeURIComponent(await this.ensureCalendar());
    const patch = id => this.request('PATCH', `/calendars/${cal}/events/${id}`, { ...bodyObj, status: 'confirmed' });
    if (eventId) { try { return (await patch(eventId)).id; } catch (e) { if (e.status !== 404 && e.status !== 410) throw e; } }
    try { return (await this.request('POST', `/calendars/${cal}/events`, { ...bodyObj, id: detId })).id; }
    catch (e) { if (e.status !== 409) throw e; return (await patch(detId)).id; } // sudah dibuat perangkat lain / pernah dihapus
  },
  async del(eventId) {
    if (!eventId) return;
    const cal = encodeURIComponent(await this.ensureCalendar());
    try { await this.request('DELETE', `/calendars/${cal}/events/${eventId}`); } catch (e) { if (e.status !== 404 && e.status !== 410) throw e; }
  },

  /** Selaraskan event jadwal + deadline untuk satu tugas. Tidak mengubah t; mengembalikan { eventId, deadlineEventId }. */
  async syncTask(t) {
    let eventId = t.eventId || '', deadlineEventId = t.deadlineEventId || '';
    if (t.date && t.start && t.end) {
      eventId = await this.upsert(eventId, evId(t, 'ev'), {
        summary: (t.status === 'Selesai' ? '✓ ' : '') + t.title + (t.client ? ' · ' + t.client : ''),
        description: [...getLinks(t).map(l => linkLabel(l.url) + ': ' + l.url), t.notes].filter(Boolean).join('\n'),
        start: { dateTime: t.date + 'T' + t.start + ':00', timeZone: TZ }, end: { dateTime: endDay(t) + 'T' + t.end + ':00', timeZone: TZ },
      });
    } else if (eventId) { await this.del(eventId); eventId = ''; }
    if (t.deadline) {
      deadlineEventId = await this.upsert(deadlineEventId, evId(t, 'dl'), {
        summary: (t.status === 'Selesai' ? '✓ ' : '⚑ ') + 'Deadline: ' + t.title + (t.client ? ' · ' + t.client : ''),
        start: { date: t.deadline }, end: { date: addDays(t.deadline, 1) }, transparency: 'transparent',
      });
    } else if (deadlineEventId) { await this.del(deadlineEventId); deadlineEventId = ''; }
    return { eventId, deadlineEventId };
  },

  async connect() {
    if (!GOOGLE_CLIENT_ID) return toast('Google Calendar isn’t configured (OAuth Client ID is empty).');
    if (!this.client) this.init();
    busy(true);
    try {
      await this.getToken(false);
      await this.ensureCalendar();
      this.connected = true; this.needAuth = false; store.set('dt:gcal:' + UID, true); updateGcalUI(); gcalMark();
      toast('Google Calendar connected ✓ — syncing…');
      await syncAllToCalendar();
      toast('Google Calendar synced ✓');
    } catch (e) { toast('Couldn’t connect: ' + e.message); }
    finally { busy(false); }
  },
  disconnect() {
    this.connected = false; this.clearTok(); clearTimeout(this._refresh); store.set('dt:gcal:' + UID, ''); updateGcalUI();
    GEV.cache = {}; GEV.at = {}; load();
    toast('Google Calendar disconnected (existing events were not deleted).');
  },
};

/** Tandai di profil terenkripsi bahwa akun ini memakai Google Calendar → perangkat lain bisa mengajak menghubungkan. */
function gcalMark() {
  if (DB.profile && DB.profile.gcal) return;
  if (!DB.profile) mutate('profile', 'profile', { t: 'create', obj: { name: '' } }); // sudah ada di server → tidak menimpa
  mutate('profile', 'profile', { t: 'set', f: { gcal: true } });
}
/** Token Google tak bisa diambil diam-diam (pop-up diblokir / sesi Google habis) → minta satu klik. */
function gcalNeedAuth() { if (!gcal.connected || gcal.needAuth) return; gcal.needAuth = true; render(); }
async function gcalReauth() {
  try { await gcal.getToken(false, true); gcal.needAuth = false; gcalStatus(''); render(); await gevFetch(S.date, true); }
  catch (e) { toast(e.message); }
}
/** Banner di Kalender & Jadwal bila event Google tak bisa dimuat di perangkat/tab ini. */
function gcalBanner() {
  if (!GOOGLE_CLIENT_ID || S.ws) return '';
  if (gcal.connected && (gcal.needAuth || !gcal.token)) return gcal.needAuth ? `<div class="mbanner warn">${icon('i-cal')}<span>Google Calendar events aren’t loaded — the browser needs permission once in this tab.</span>
    <button class="btn"${on('click', ['gcalReauth'])}>Connect</button></div>` : '';
  if (!gcal.connected && DB.profile && DB.profile.gcal) return `<div class="mbanner">${icon('i-cal')}<span>Google Calendar is connected on another device. Connect it on this device too to see your Google events.</span>
    <button class="btn"${on('click', ['gcalConnect'])}>Connect</button></div>`;
  return '';
}
function updateGcalUI() {
  const b = $('#gcalBtn'); if (!b) return;
  b.style.display = GOOGLE_CLIENT_ID ? '' : 'none';
  $('#gcalLabel').textContent = gcal.connected ? 'Google Calendar ✓' : 'Connect Calendar';
}
/** Hanya tampilkan di sidebar bila ADA masalah kalender (agar tidak mengganggu saat normal). */
function gcalStatus(msg) {
  const el = $('#gcalStatus'); if (!el) return;
  const show = msg && msg[0] === '⚠';
  el.textContent = show ? msg : ''; el.style.display = show ? '' : 'none'; el.style.color = 'var(--danger)';
}
async function gcalMenu() {
  if (!gcal.connected) return gcal.connect();
  const v = await askChoice({ title: 'Google Calendar connected', ok: 'Sync again', alt: 'Disconnect',
    html: 'Sync all tasks to the calendar again now, or disconnect Google Calendar on this device.' });
  if (v === 'ok') {
    busy(true);
    try { await gcal.getToken(false); const n = await syncAllToCalendar(); gcalStatus(''); toast('Google Calendar: ' + n + (n === 1 ? ' task' : ' tasks') + ' synced ✓'); }
    catch (e) { gcalStatus('⚠ ' + e.message); }
    finally { busy(false); }
  } else if (v === 'alt' && await askConfirm({ title: 'Disconnect Google Calendar?', ok: 'Disconnect', danger: true,
    html: 'Tasks will no longer sync to Google Calendar on this device. Events already in the calendar won’t be deleted.' })) {
    gcal.disconnect();
  }
}
/** ID event Google Calendar dari ID tugas (base32hex: 0-9 a-v) — sama di semua perangkat. */
const evId = (t, kind) => kind + String(t.id).toLowerCase().replace(/[^0-9a-v]/g, '');

/** Sinkronkan satu tugas (versi terbaru) ke kalender; eventId disimpan lewat operasi, tak menimpa perubahan lain. */
async function calSyncOne(id) {
  const t = DB.tasks.find(x => x.id === id);
  if (!t || t.gEvent) return false; // tugas dari event Google: event aslinya sudah ada di kalender utama → jangan dibuat dobel
  const ids = await gcal.syncTask(t);
  if (ids.eventId !== (t.eventId || '') || ids.deadlineEventId !== (t.deadlineEventId || ''))
    mutate('task', id, { t: 'set', f: ids });
  return true;
}
/** Setelah menyimpan tugas: perbarui event di Google Calendar. Berurutan per tugas; perubahan selama sinkron → ulang sekali lagi. */
const calRun = {};
async function syncTaskToCalendar(id) {
  if (!gcal.connected) return;
  if (calRun[id]) { calRun[id] = 'again'; return; }
  calRun[id] = 'run'; busy(true);
  try {
    do { calRun[id] = 'run'; await calSyncOne(id); } while (calRun[id] === 'again');
    gcalStatus('✓ synced');
  } catch (e) { gcalStatus('⚠ ' + e.message); toast('Google Calendar: ' + e.message); }
  finally { delete calRun[id]; busy(false); }
}
/** Sekali per perangkat: perbarui event tugas beberapa hari (jadwal → jam selesai di deadline) yang dibuat
    sebelum aturan itu ada — tanpa ini event lama (mis. 12:00–13:00 satu hari) baru berubah saat tugasnya diedit. */
async function gcalMigrate(tries = 0) {
  const k = 'dt:gcalV:' + UID;
  if (!gcal.connected || gcal.needAuth || +store.get(k) >= 2) return;
  if (!(gcal.token && Date.now() < gcal.exp - 60000)) { // token belum siap (diambil diam-diam saat init) → tunggu sebentar
    if (tries < 6) setTimeout(() => gcalMigrate(tries + 1), 5000);
    return;
  }
  try {
    for (const t of DB.tasks.filter(t => multiDay(t) && t.end && !t.gEvent)) await calSyncOne(t.id);
    store.set(k, 2);
  } catch (e) { gcalStatus('⚠ ' + e.message); } // dicoba lagi saat aplikasi dibuka berikutnya
}
/** Sinkronkan semua tugas berjadwal/berdeadline. Tiap tugas terpisah agar satu gagal tak menghentikan sisanya. */
async function syncAllToCalendar() {
  let done = 0; const errs = [];
  for (const t of [...DB.tasks]) {
    if (!(t.date && t.start && t.end) && !t.deadline) continue;
    try { if (await calSyncOne(t.id)) done++; }
    catch (e) { errs.push((t.title || 'task') + ': ' + e.message); }
  }
  if (errs.length) throw new Error(errs.length + ' failed. ' + errs[0]);
  return done;
}

/* ---------- Event dari kalender UTAMA Google (baca saja) ----------
   Tampil biru di Kalender & Jadwal. Tiap event bisa dijadikan tugas (jenis Meeting) lewat menu — tugas itu menyimpan
   gEvent = id event, tidak dikirim balik ke Google (tidak dobel), dan event-nya disembunyikan selama tugasnya ada.
   Diambil per bulan (±1–2 minggu) dan disimpan di memori tab ini saja; tidak pernah disimpan ke server. */
const GEV = { cache: {}, at: {}, busy: {} };
const gevPlain = s => String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
function gevWindow(ds) {
  const d = new Date(ds + 'T00:00'), a = new Date(d.getFullYear(), d.getMonth(), 1 - 7), b = new Date(d.getFullYear(), d.getMonth() + 1, 14);
  return [a, b, ds.slice(0, 7)];
}
const hhmm = d => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
function gevMap(it) {
  if (it.status === 'cancelled' || it.eventType === 'workingLocation') return [];
  if ((it.attendees || []).some(p => p.self && p.responseStatus === 'declined')) return [];
  const base = { id: it.id, title: it.summary || '(Untitled)', link: it.htmlLink || '', location: it.location || '', desc: gevPlain(it.description).slice(0, 600) };
  if (it.start && it.start.date) { // seharian, bisa beberapa hari
    const out = []; for (let d = it.start.date, i = 0; d < (it.end && it.end.date || addDays(d, 1)) && i < 31; d = addDays(d, 1), i++) out.push({ ...base, date: d, allDay: true });
    return out;
  }
  const s = new Date(it.start.dateTime), e = new Date(it.end.dateTime);
  return [{ ...base, date: ymd(s), start: hhmm(s), end: ymd(e) === ymd(s) ? hhmm(e) : '23:59', allDay: false }];
}
/** Ambil event satu bulan (± 1–2 minggu). Hasil: true bila data tersedia. Permintaan yang sama sedang jalan → ditunggu. */
function gevFetch(ds, force) {
  if (!gcal.connected) return Promise.resolve(false);
  if (!gcal.token || Date.now() > gcal.exp - 60000) { if (gcal.client && !gcal._pending && !gcal.needAuth) gcal.getToken(true).catch(() => gcalNeedAuth()); return Promise.resolve(false); }
  const [a, b, k] = gevWindow(ds);
  if (GEV.busy[k]) return GEV.busy[k];
  if (!force && GEV.at[k] && Date.now() - GEV.at[k] < 5 * 60e3) return Promise.resolve(true);
  return GEV.busy[k] = (async () => {
    try {
      const q = new URLSearchParams({ timeMin: a.toISOString(), timeMax: b.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
      const j = await gcal.request('GET', '/calendars/primary/events?' + q);
      GEV.cache[k] = (j.items || []).flatMap(gevMap); GEV.at[k] = Date.now();
      gcalMark();
      load();
      return true;
    } catch (e) { if (e.status === 401 || /Google token|Google session/.test(e.message)) gcalNeedAuth(); return false; } // kalender tetap jalan tanpa event Google
    finally { delete GEV.busy[k]; }
  })();
}
/** Event yang tampil: dari semua bulan yang sudah diambil, tanpa yang sudah dijadikan tugas. */
function gevVisible() {
  const used = new Set(DB.tasks.filter(t => t.gEvent && !pendingDeletes[t.id]).map(t => t.gEvent)), seen = new Set(), out = [];
  for (const list of Object.values(GEV.cache)) for (const e of list) {
    const key = e.id + '|' + e.date; if (seen.has(key) || used.has(e.id)) continue;
    seen.add(key); out.push(e);
  }
  return out;
}
const gevById = id => gevVisible().find(e => e.id === id);
function gevMenu(el, id) {
  const e = gevById(id); if (!e) return;
  const wrap = el.closest('.menu-wrap') || el;
  openMenu(wrap, `<div class="menu-note"><b>${esc(e.title)}</b><br>${esc(longDate(e.date))}${e.allDay ? ' · All day' : ' · ' + e.start + '–' + e.end}</div>`
    + menuItem(icon('i-plus'), 'Make task', ['gevToTask', id])
    + (e.link ? `<a class="slot-opt" href="${esc(e.link)}" target="_blank" rel="noopener"${on('click', ['closePop'])}><span class="opt-l">${icon('i-cal')}Open in Google Calendar</span></a>` : ''));
}
function gevToTask(id) {
  const e = gevById(id); if (!e) return;
  const t = createTask({ title: e.title, client: defaultClient(), type: 'Meeting', status: 'To Do', priority: 'Sedang', notes: [e.location, e.desc].filter(Boolean).join('\n'),
    deadline: e.allDay ? e.date : '', date: e.allDay ? '' : e.date, start: e.allDay ? '' : e.start, end: e.allDay ? '' : e.end,
    gEvent: e.id, period: e.date.slice(0, 7) });
  load();
  toast('"' + e.title + '" added as a task in ' + monthName(e.date.slice(0, 7)), t ? { label: 'Open', fn: () => openForm(t.id) } : null);
}

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({ gcalConnect: () => gcal.connect() });
actions({ gcalMenu, gcalReauth, gevMenu, gevToTask });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { gcalMark, gcalNeedAuth, gcalReauth, gcalBanner, updateGcalUI, gcalStatus, gcalMenu, calSyncOne, syncTaskToCalendar, gcalMigrate, syncAllToCalendar, gevWindow, gevMap, gevFetch, gevVisible, gevMenu, gevToTask, gcal, evId, calRun, GEV, gevPlain, hhmm, gevById };
expose({ gcalMark: () => gcalMark, gcalNeedAuth: () => gcalNeedAuth, gcalReauth: () => gcalReauth, gcalBanner: () => gcalBanner, updateGcalUI: () => updateGcalUI, gcalStatus: () => gcalStatus, gcalMenu: () => gcalMenu, calSyncOne: () => calSyncOne, syncTaskToCalendar: () => syncTaskToCalendar, gcalMigrate: () => gcalMigrate, syncAllToCalendar: () => syncAllToCalendar, gevWindow: () => gevWindow, gevMap: () => gevMap, gevFetch: () => gevFetch, gevVisible: () => gevVisible, gevMenu: () => gevMenu, gevToTask: () => gevToTask, gcal: () => gcal, evId: () => evId, calRun: () => calRun, GEV: () => GEV, gevPlain: () => gevPlain, hhmm: () => hhmm, gevById: () => gevById });
