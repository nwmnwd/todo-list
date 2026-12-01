/**
 * Designer Todo — API (Vercel Serverless Function, Node.js, tanpa dependensi).
 * Menggantikan Apps Script: membaca/menulis Google Sheets & Google Calendar langsung lewat Google API
 * memakai service account. Protokol sama: POST { key, fn, args } → { ok, data | error }.
 *
 * Banyak pengguna: setiap kode akses terhubung ke spreadsheet & kalender milik orang itu sendiri.
 *
 * Environment Variables (Vercel → Settings → Environment Variables):
 *   GOOGLE_CLIENT_EMAIL   email service account
 *   GOOGLE_PRIVATE_KEY    private key service account (isi "private_key" dari file JSON)
 *   API_KEY, SHEET_ID, CAL_ID, MEETING_CAL_ID   pengguna utama (pemilik): kode akses, spreadsheet, kalender
 *   USERS                 (opsional) pengguna lain, JSON:
 *                         {"<kode akses>": {"name": "Budi", "sheetId": "…", "calId": "…", "meetingCalId": "…"}}
 *   TIMEZONE              (opsional) default Asia/Makassar
 */
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');

const TZ = process.env.TIMEZONE || 'Asia/Makassar';
const { GOOGLE_CLIENT_EMAIL } = process.env;
const PRIVATE_KEY = (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n');

/** Daftar pengguna: kode akses → { name, sheetId, calId, meetingCalId }. */
function users() {
  const map = {};
  const { API_KEY, SHEET_ID, CAL_ID, MEETING_CAL_ID, USERS } = process.env;
  if (API_KEY) map[API_KEY] = { name: 'Pemilik', sheetId: SHEET_ID, calId: CAL_ID, meetingCalId: MEETING_CAL_ID };
  if (USERS) {
    try { Object.assign(map, JSON.parse(USERS)); }
    catch (e) { throw new Error('Format USERS di Vercel tidak valid (harus JSON).'); }
  }
  return map;
}

// Pengguna yang sedang dilayani — aman walau beberapa permintaan berjalan bersamaan.
const als = new AsyncLocalStorage();
const me = () => als.getStore();

const HEADERS = {
  Tasks: ['id', 'title', 'client', 'type', 'status', 'priority', 'deadline', 'link', 'notes',
    'date', 'start', 'end', 'eventId', 'createdAt', 'doneAt', 'deadlineEventId'],
  Logs: ['date', 'done', 'blockers', 'tomorrow', 'updatedAt', 'client'], // client kosong = log umum
  Clients: ['name', 'createdAt'],
};

/* ---------- Waktu (zona waktu aplikasi) ---------- */

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()); // yyyy-mm-dd
const nowHM = () => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
const addDays = (ds, n) => { const d = new Date(ds + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Offset zona waktu, mis. "+08:00" (untuk timeMin/timeMax Calendar API). */
function tzOffset(ds) {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' })
    .formatToParts(new Date(ds + 'T12:00:00Z')).find(p => p.type === 'timeZoneName').value; // "GMT+08:00"
  return part === 'GMT' ? '+00:00' : part.replace('GMT', '');
}

/* ---------- Login service account (JWT → access token, disimpan selama instance hidup) ---------- */

let token = null, tokenExp = 0, tokenPending = null;
function accessToken() {
  if (token && Date.now() < tokenExp - 60000) return Promise.resolve(token);
  // panggilan yang bersamaan memakai satu permintaan token yang sama
  return tokenPending || (tokenPending = fetchToken().finally(() => { tokenPending = null; }));
}
async function fetchToken() {
  const now = Math.floor(Date.now() / 1000);
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({
    iss: GOOGLE_CLIENT_EMAIL, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
    scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/calendar',
  });
  const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(PRIVATE_KEY, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + signature }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error('Login service account gagal: ' + (j.error_description || j.error));
  token = j.access_token; tokenExp = Date.now() + j.expires_in * 1000;
  return token;
}

async function google(method, url, body) {
  const r = await fetch(url, {
    method,
    headers: { Authorization: 'Bearer ' + await accessToken(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error((j.error && j.error.message) || 'Google API HTTP ' + r.status);
    e.status = r.status;
    throw e;
  }
  return j;
}

/* ---------- Google Sheets ---------- */

const SHEETS = () => 'https://sheets.googleapis.com/v4/spreadsheets/' + me().sheetId;
const col = n => String.fromCharCode(64 + n);
const enc = encodeURIComponent;

/**
 * Pastikan spreadsheet pengguna punya sheet Tasks, Logs, Clients (+ judul kolom).
 * Spreadsheet kosong milik pengguna baru otomatis disiapkan. Dicek sekali per spreadsheet per instance.
 */
const sheetTabs = new Map(); // sheetId spreadsheet → { namaSheet: sheetId numerik }
async function ensureSheets() {
  const id = me().sheetId;
  if (sheetTabs.has(id)) return sheetTabs.get(id);
  const j = await google('GET', SHEETS() + '?fields=sheets.properties(sheetId,title)');
  const tabs = Object.fromEntries(j.sheets.map(s => [s.properties.title, s.properties.sheetId]));
  const missing = Object.keys(HEADERS).filter(n => !(n in tabs));
  if (missing.length) {
    const r = await google('POST', SHEETS() + ':batchUpdate', { requests: missing.map(title => ({ addSheet: { properties: { title } } })) });
    r.replies.forEach((rep, i) => (tabs[missing[i]] = rep.addSheet.properties.sheetId));
    await google('POST', SHEETS() + '/values:batchUpdate', {
      valueInputOption: 'RAW', data: missing.map(n => ({ range: n + '!A1', values: [HEADERS[n]] })),
    });
  }
  sheetTabs.set(id, tabs);
  return tabs;
}

/** Baca beberapa sheet sekaligus (1 panggilan). Mengembalikan { Tasks: [...], Logs: [...] }. */
async function readSheets(names) {
  await ensureSheets();
  const q = names.map(n => 'ranges=' + enc(n + '!A:' + col(HEADERS[n].length))).join('&');
  const j = await google('GET', SHEETS() + '/values:batchGet?' + q);
  const out = {};
  names.forEach((n, i) => {
    const values = j.valueRanges[i].values || [];
    if ((values[0] || []).join('|') !== HEADERS[n].join('|')) fixHeader(n); // sheet lama: lengkapi judul kolom
    out[n] = values.slice(1).map((row, k) => {
      const o = { _row: k + 2 };
      HEADERS[n].forEach((h, c) => (o[h] = row[c] == null ? '' : String(row[c])));
      return o;
    }).filter(o => o[HEADERS[n][0]]);
  });
  return out;
}
function fixHeader(name) {
  google('PUT', `${SHEETS()}/values/${enc(name + '!A1')}?valueInputOption=RAW`, { values: [HEADERS[name]] }).catch(() => {});
}
async function writeRow(name, obj, row) {
  const values = [HEADERS[name].map(h => (obj[h] == null ? '' : String(obj[h])))];
  if (row) return google('PUT', `${SHEETS()}/values/${enc(name + '!A' + row)}?valueInputOption=RAW`, { values });
  return google('POST', `${SHEETS()}/values/${enc(name + '!A1')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { values });
}
async function deleteRow(name, row) {
  const tabs = await ensureSheets();
  await google('POST', SHEETS() + ':batchUpdate', { requests: [{ deleteDimension: {
    range: { sheetId: tabs[name], dimension: 'ROWS', startIndex: row - 1, endIndex: row } } }] });
}
const strip = rows => rows.map(({ _row, ...r }) => r);

/* ---------- Google Calendar ---------- */

const EVENTS = id => 'https://www.googleapis.com/calendar/v3/calendars/' + enc(id) + '/events';
const evId = id => String(id || '').replace(/@google\.com$/, ''); // ID lama dari Apps Script (CalendarApp)
const gone = e => e.status === 404 || e.status === 410;

async function upsertEvent(eventId, body) {
  body.status = 'confirmed';
  const id = evId(eventId);
  if (id) {
    try { return (await google('PATCH', EVENTS(me().calId) + '/' + id, body)).id; }
    catch (e) { if (!gone(e)) throw e; } // event dihapus → buat baru
  }
  return (await google('POST', EVENTS(me().calId), body)).id;
}
async function deleteEvent(eventId) {
  const id = evId(eventId);
  if (!id) return;
  try { await google('DELETE', EVENTS(me().calId) + '/' + id); } catch (e) { if (!gone(e)) throw e; }
}

/** Jadwal kerja → event berjam. */
async function syncEvent(t) {
  if (!(t.date && t.start && t.end)) { await deleteEvent(t.eventId); return ''; }
  return upsertEvent(t.eventId, {
    summary: (t.status === 'Selesai' ? '✓ ' : '') + t.title + (t.client ? ' · ' + t.client : ''),
    description: [t.link, t.notes].filter(Boolean).join('\n'),
    start: { dateTime: t.date + 'T' + t.start + ':00', timeZone: TZ },
    end: { dateTime: t.date + 'T' + t.end + ':00', timeZone: TZ },
  });
}
/** Deadline → event seharian. */
async function syncDeadline(t) {
  if (!t.deadline) { await deleteEvent(t.deadlineEventId); return ''; }
  return upsertEvent(t.deadlineEventId, {
    summary: (t.status === 'Selesai' ? '✓ ' : '⚑ ') + 'Deadline: ' + t.title + (t.client ? ' · ' + t.client : ''),
    start: { date: t.deadline }, end: { date: addDays(t.deadline, 1) },
    transparency: 'transparent',
  });
}

/** Meeting dari kalender utama (cache 2 menit per instance). */
const evCache = new Map();
async function getEvents(from, to) {
  const meetCal = me().meetingCalId;
  if (!meetCal) return [];
  const key = meetCal + ':' + from + ':' + to, hit = evCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.data;
  const q = new URLSearchParams({
    timeMin: from + 'T00:00:00' + tzOffset(from), timeMax: addDays(to, 1) + 'T00:00:00' + tzOffset(to),
    singleEvents: 'true', orderBy: 'startTime', maxResults: '250', timeZone: TZ,
  });
  const j = await google('GET', EVENTS(meetCal) + '?' + q);
  const data = (j.items || []).filter(e => e.status !== 'cancelled').map(e => {
    const allDay = !!e.start.date;
    return {
      title: e.summary || '(tanpa judul)', allDay,
      date: allDay ? e.start.date : e.start.dateTime.slice(0, 10),
      start: allDay ? '' : e.start.dateTime.slice(11, 16),
      end: allDay ? '' : e.end.dateTime.slice(11, 16),
    };
  });
  evCache.set(key, { data, exp: Date.now() + 120000 });
  return data;
}

/* ---------- Fungsi yang dipanggil tampilan ---------- */

async function load(dateStr, from, to) {
  const [sheets, events, calEvents] = await Promise.all([
    readSheets(['Tasks', 'Logs', 'Clients']),
    getEvents(dateStr, dateStr),
    from && to ? getEvents(from, to) : null,
  ]);
  const data = {
    tasks: strip(sheets.Tasks),
    events,
    logs: strip(sheets.Logs.filter(l => l.date === dateStr)),
    clientNames: sheets.Clients.map(c => c.name),
  };
  if (calEvents) data.calEvents = calEvents;
  return data;
}

async function saveTask(input) {
  ['eventId', 'deadlineEventId', '_row', 'createdAt', 'doneAt'].forEach(k => delete input[k]);
  const { Tasks } = await readSheets(['Tasks']);
  const existing = input.id ? Tasks.find(r => r.id === input.id) : null;
  const t = Object.assign({}, existing || {}, input);
  if (!t.id || t.id.startsWith('tmp-')) t.id = crypto.randomUUID();
  if (!existing) t.createdAt = today();
  if (!t.status) t.status = 'Brief';
  t.doneAt = t.status === 'Selesai' ? (t.doneAt || today()) : '';

  // Calendar hanya disentuh bila isi event berubah; jadwal & deadline diproses bersamaan.
  const calKey = x => [x.title, x.client, x.date, x.start, x.end, x.link, x.notes, x.status === 'Selesai'].join('|');
  const dlKey = x => [x.title, x.client, x.deadline, x.status === 'Selesai'].join('|');
  const scheduled = t.date && t.start && t.end;
  const evSame = existing && calKey(existing) === calKey(t) && (existing.eventId || !scheduled);
  const dlSame = existing && dlKey(existing) === dlKey(t) && (existing.deadlineEventId || !t.deadline);
  [t.eventId, t.deadlineEventId] = await Promise.all([
    evSame ? existing.eventId : syncEvent(t),
    dlSame ? existing.deadlineEventId : syncDeadline(t),
  ]);

  await writeRow('Tasks', t, existing && existing._row);
  const tasks = existing ? Tasks.map(r => (r.id === t.id ? t : r)) : [...Tasks, t];
  return { tasks: strip(tasks) };
}

async function deleteTask(id) {
  const { Tasks } = await readSheets(['Tasks']);
  const t = Tasks.find(r => r.id === id);
  if (t) {
    await Promise.all([deleteEvent(t.eventId), deleteEvent(t.deadlineEventId)]);
    await deleteRow('Tasks', t._row);
  }
  return { tasks: strip(Tasks.filter(r => r.id !== id)) };
}

async function saveLog(input, dateStr) {
  input.client = input.client || '';
  const { Logs } = await readSheets(['Logs']);
  const existing = Logs.find(l => l.date === input.date && l.client === input.client);
  const log = Object.assign({}, existing || {}, input, { updatedAt: today() + ' ' + nowHM() });
  await writeRow('Logs', log, existing && existing._row);
  const logs = existing ? Logs.map(l => (l === existing ? log : l)) : [...Logs, log];
  return { logs: strip(logs.filter(l => l.date === dateStr)) };
}

async function saveClient(name) {
  name = String(name || '').trim();
  if (!name) throw new Error('Nama klien wajib diisi.');
  const { Clients } = await readSheets(['Clients']);
  const names = Clients.map(c => c.name);
  if (!names.some(n => n.toLowerCase() === name.toLowerCase())) {
    await writeRow('Clients', { name, createdAt: today() });
    names.push(name);
  }
  return { clientNames: names };
}

async function act(fn, arg, dateStr) {
  const actions = { saveTask, deleteTask, saveLog: a => saveLog(a, dateStr), saveClient };
  if (!actions[fn]) throw new Error('Aksi tidak dikenal: ' + fn);
  return actions[fn](arg);
}

/* ---------- Handler ---------- */

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(200).send('Designer Todo API aktif.');
  let out;
  try {
    const missing = ['GOOGLE_CLIENT_EMAIL', 'GOOGLE_PRIVATE_KEY'].filter(k => !process.env[k]);
    if (missing.length) throw new Error('Konfigurasi server belum lengkap: ' + missing.join(', '));
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const user = body.key && Object.prototype.hasOwnProperty.call(users(), body.key) ? users()[body.key] : null;
    if (!user) throw new Error('Kode akses salah.');
    if (!user.sheetId || !user.calId) throw new Error('Pengguna "' + user.name + '" belum punya sheetId / calId.');
    const fns = { load, act };
    if (!fns[body.fn]) throw new Error('Fungsi tidak dikenal: ' + body.fn);
    out = { ok: true, data: await als.run(user, () => fns[body.fn](...(body.args || []))) };
  } catch (e) {
    out = { ok: false, error: e.message || String(e) };
  }
  res.status(200).json(out);
};
