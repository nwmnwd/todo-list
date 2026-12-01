/**
 * Designer Todo — todo list + log harian, tersambung ke Google Calendar.
 * Data disimpan di Google Sheets, tugas terjadwal jadi event di kalender "Design Work".
 */

const APP_NAME = 'Designer Todo';
const CAL_NAME = 'Design Work';
const TASK_HEADERS = ['id', 'title', 'client', 'type', 'status', 'priority', 'deadline', 'link', 'notes',
  'date', 'start', 'end', 'eventId', 'createdAt', 'doneAt', 'deadlineEventId'];
const LOG_HEADERS = ['date', 'done', 'blockers', 'tomorrow', 'updatedAt', 'client']; // client kosong = log umum
const CLIENT_HEADERS = ['name', 'createdAt'];
const SHEET_HEADERS = { Tasks: TASK_HEADERS, Logs: LOG_HEADERS, Clients: CLIENT_HEADERS };

/* ---------- API (dipanggil oleh tampilan di Vercel) ----------
   Tampilan ada di folder public/ (di-hosting di Vercel). Apps Script hanya melayani data lewat doPost.
   Setiap permintaan wajib membawa kode akses (API_KEY) — dibuat oleh setup(). */

function doGet() {
  return ContentService.createTextOutput('Designer Todo API aktif. Buka aplikasi lewat alamat Vercel Anda.');
}

function doPost(e) {
  let out;
  try {
    const req = JSON.parse(e.postData.contents);
    const key = PropertiesService.getScriptProperties().getProperty('API_KEY');
    if (!key || req.key !== key) throw new Error('Kode akses salah.');
    const api = { load: load, act: act };
    if (!api[req.fn]) throw new Error('Fungsi tidak dikenal: ' + req.fn);
    out = { ok: true, data: api[req.fn].apply(null, req.args || []) };
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** Jalankan dari editor: membuat spreadsheet data, kalender "Design Work", dan kode akses. Aman dijalankan ulang. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  let ssId = props.getProperty('SS_ID');
  if (!ssId) {
    const ss = SpreadsheetApp.create(APP_NAME + ' — Data');
    initSheet_(ss.getSheets()[0].setName('Tasks'), TASK_HEADERS);
    initSheet_(ss.insertSheet('Logs'), LOG_HEADERS);
    initSheet_(ss.insertSheet('Clients'), CLIENT_HEADERS);
    ssId = ss.getId();
    props.setProperty('SS_ID', ssId);
  }
  getWorkCalendar_();
  if (!props.getProperty('API_KEY')) props.setProperty('API_KEY', Utilities.getUuid().replace(/-/g, ''));
  Logger.log('Siap! Spreadsheet data: ' + SpreadsheetApp.openById(ssId).getUrl());
  Logger.log('Kode akses (masukkan di aplikasi): ' + props.getProperty('API_KEY'));
}

/* ---------- API untuk halaman ---------- */

/**
 * Semua data untuk satu tanggal. Bila fromStr/toStr diisi (view Kalender),
 * event untuk rentang itu ikut dikirim sebagai calEvents — cukup satu panggilan.
 */
function load(dateStr, fromStr, toStr) {
  const data = {
    tasks: readRows_('Tasks', TASK_HEADERS),
    events: getEvents(dateStr, dateStr),
    logs: readRows_('Logs', LOG_HEADERS).filter(l => l.date === dateStr),
    clientNames: readRows_('Clients', CLIENT_HEADERS).map(c => c.name),
  };
  if (fromStr && toStr) data.calEvents = getEvents(fromStr, toStr);
  return data;
}

/**
 * Simpan/hapus sesuatu lalu kembalikan HANYA data yang berubah (lebih cepat daripada memuat ulang semuanya).
 * Halaman menggabungkan hasilnya ke data yang sudah ada.
 */
function act(fn, arg, dateStr) {
  const tasks = () => ({ tasks: readRows_('Tasks', TASK_HEADERS) });
  const actions = {
    saveTask: [saveTask, tasks],
    deleteTask: [deleteTask, tasks],
    saveLog: [saveLog, () => ({ logs: readRows_('Logs', LOG_HEADERS).filter(l => l.date === dateStr) })],
    saveClient: [saveClient, () => ({ clientNames: readRows_('Clients', CLIENT_HEADERS).map(c => c.name) })],
  };
  if (!actions[fn]) throw new Error('Aksi tidak dikenal: ' + fn);
  actions[fn][0](arg);
  return actions[fn][1]();
}

/**
 * Event Google Calendar (kalender utama) dalam rentang tanggal.
 * Disimpan di cache 2 menit karena membaca Calendar cukup lambat; event baru dari luar aplikasi
 * akan muncul paling lambat 2 menit kemudian.
 */
function getEvents(fromStr, toStr) {
  const cache = CacheService.getScriptCache(), key = 'ev:' + fromStr + ':' + toStr;
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const tz = Session.getScriptTimeZone();
  const fmt = (d, p) => Utilities.formatDate(d, tz, p);
  const end = toDate_(toStr, '00:00');
  end.setDate(end.getDate() + 1);
  const events = CalendarApp.getDefaultCalendar().getEvents(toDate_(fromStr, '00:00'), end).map(e => ({
    title: e.getTitle(),
    allDay: e.isAllDayEvent(),
    date: fmt(e.getStartTime(), 'yyyy-MM-dd'),
    start: e.isAllDayEvent() ? '' : fmt(e.getStartTime(), 'HH:mm'),
    end: e.isAllDayEvent() ? '' : fmt(e.getEndTime(), 'HH:mm'),
  }));
  try { cache.put(key, JSON.stringify(events), 120); } catch (e) { /* data terlalu besar untuk cache: abaikan */ }
  return events;
}

/** Menambah klien baru (tanpa harus membuat tugas dulu). Nama ganda diabaikan. */
function saveClient(name) {
  name = String(name || '').trim();
  if (!name) throw new Error('Nama klien wajib diisi.');
  return withLock_(() => {
    const exists = readRows_('Clients', CLIENT_HEADERS).some(c => c.name.toLowerCase() === name.toLowerCase());
    if (!exists) writeRow_('Clients', CLIENT_HEADERS, { name: name, createdAt: today_() });
    return name;
  });
}

function saveTask(input) {
  return withLock_(() => {
    ['eventId', 'deadlineEventId', '_row', 'createdAt', 'doneAt'].forEach(k => delete input[k]);
    const existing = input.id ? readRows_('Tasks', TASK_HEADERS).find(r => r.id === input.id) : null;
    const t = Object.assign({}, existing || {}, input);
    if (!t.id) t.id = Utilities.getUuid();
    if (!existing) t.createdAt = today_();
    if (!t.status) t.status = 'Brief';
    t.doneAt = t.status === 'Selesai' ? (t.doneAt || today_()) : '';
    // Google Calendar lambat: hanya disentuh bila hal yang tampil di event berubah
    // (mis. memindah kartu Brief → Proses tidak perlu memanggil Calendar sama sekali).
    const calKey = x => [x.title, x.client, x.date, x.start, x.end, x.link, x.notes, x.status === 'Selesai'].join('|');
    const scheduled = t.date && t.start && t.end;
    const unchanged = existing && calKey(existing) === calKey(t) && (existing.eventId || !scheduled); // terjadwal tapi belum punya event → tetap buat
    t.eventId = unchanged ? existing.eventId : syncEvent_(t);
    // Deadline → event seharian di kalender yang sama
    const dlKey = x => [x.title, x.client, x.deadline, x.status === 'Selesai'].join('|');
    const dlUnchanged = existing && dlKey(existing) === dlKey(t) && (existing.deadlineEventId || !t.deadline);
    t.deadlineEventId = dlUnchanged ? existing.deadlineEventId : syncDeadline_(t);
    writeRow_('Tasks', TASK_HEADERS, t, existing && existing._row);
    return t.id;
  });
}

function deleteTask(id) {
  return withLock_(() => {
    const t = readRows_('Tasks', TASK_HEADERS).find(r => r.id === id);
    if (!t) return;
    deleteEvent_(t.eventId);
    deleteEvent_(t.deadlineEventId);
    sheet_('Tasks').deleteRow(t._row);
  });
}

function saveLog(input) {
  return withLock_(() => {
    input.client = input.client || '';
    const existing = readRows_('Logs', LOG_HEADERS).find(l => l.date === input.date && l.client === input.client);
    const log = Object.assign({}, existing || {}, input, {
      updatedAt: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'),
    });
    writeRow_('Logs', LOG_HEADERS, log, existing && existing._row);
  });
}

/* ---------- Google Calendar ---------- */

function getWorkCalendar_() {
  const props = PropertiesService.getScriptProperties();
  if (OPEN_.cal) return OPEN_.cal;
  const id = props.getProperty('CAL_ID');
  let cal = id ? CalendarApp.getCalendarById(id) : null;
  if (!cal) {
    cal = CalendarApp.createCalendar(CAL_NAME, { color: CalendarApp.Color.PURPLE, selected: true, hidden: false });
    props.setProperty('CAL_ID', cal.getId());
  }
  return (OPEN_.cal = cal);
}

/** ID kalender "Design Work" (dibuat bila belum ada). */
function calId_() {
  return PropertiesService.getScriptProperties().getProperty('CAL_ID') || getWorkCalendar_().getId();
}

/*
 * Event dibuat/diubah/dihapus lewat Google Calendar API (layanan lanjutan "Calendar", aktif via appsscript.json):
 * 1 panggilan per operasi — jauh lebih cepat daripada CalendarApp yang harus membuka kalender & mencari event dulu.
 * ID lama dari CalendarApp berakhiran "@google.com"; bagian depannya adalah ID untuk Calendar API.
 */
const evId_ = id => String(id || '').replace(/@google\.com$/, '');

/** Buat atau perbarui event. Event yang sempat dihapus manual akan dipulihkan / dibuat baru. */
function upsertEvent_(eventId, body) {
  const calId = calId_(), id = evId_(eventId);
  body.status = 'confirmed';
  if (id) {
    try { return Calendar.Events.patch(body, calId, id).id; } catch (e) { /* tidak ditemukan → buat baru */ }
  }
  return Calendar.Events.insert(body, calId).id;
}

function deleteEvent_(eventId) {
  const id = evId_(eventId);
  if (!id) return;
  try { Calendar.Events.remove(calId_(), id); } catch (e) { /* sudah terhapus */ }
}

/** Jadwal kerja tugas → event berjam. Mengembalikan eventId ('' bila tidak terjadwal). */
function syncEvent_(t) {
  if (!(t.date && t.start && t.end)) { deleteEvent_(t.eventId); return ''; }
  const tz = Session.getScriptTimeZone();
  return upsertEvent_(t.eventId, {
    summary: (t.status === 'Selesai' ? '✓ ' : '') + t.title + (t.client ? ' · ' + t.client : ''),
    description: [t.link, t.notes].filter(Boolean).join('\n'),
    start: { dateTime: t.date + 'T' + t.start + ':00', timeZone: tz },
    end: { dateTime: t.date + 'T' + t.end + ':00', timeZone: tz },
  });
}

/** Deadline tugas → event seharian "⚑ Deadline: …". Mengembalikan eventId ('' bila tanpa deadline). */
function syncDeadline_(t) {
  if (!t.deadline) { deleteEvent_(t.deadlineEventId); return ''; }
  const next = toDate_(t.deadline, '00:00'); next.setDate(next.getDate() + 1);
  return upsertEvent_(t.deadlineEventId, {
    summary: (t.status === 'Selesai' ? '✓ ' : '⚑ ') + 'Deadline: ' + t.title + (t.client ? ' · ' + t.client : ''),
    start: { date: t.deadline },
    end: { date: Utilities.formatDate(next, Session.getScriptTimeZone(), 'yyyy-MM-dd') },
    transparency: 'transparent', // tidak menandai Anda "sibuk" seharian
  });
}

/**
 * Jalankan dari editor bila event tidak muncul di Google Calendar:
 * - memastikan kalender "Design Work" tampil (dicentang) di Google Calendar
 * - membuat/memperbarui event untuk semua tugas terjadwal dan semua deadline
 * Hasilnya dicatat di Log eksekusi.
 */
function sinkronKalender() {
  const cal = getWorkCalendar_();
  cal.setHidden(false);
  cal.setSelected(true);
  Logger.log('Kalender: "' + cal.getName() + '" (zona waktu ' + cal.getTimeZone() + ') — sekarang ditampilkan.');
  let jadwal = 0, deadline = 0, skip = 0;
  withLock_(() => {
    readRows_('Tasks', TASK_HEADERS).forEach(t => {
      const scheduled = t.date && t.start && t.end;
      if (!scheduled && !t.deadline) {
        skip++;
        Logger.log('– DILEWATI (tanpa jam & tanpa deadline): ' + t.title);
        return;
      }
      t.eventId = syncEvent_(t);
      t.deadlineEventId = syncDeadline_(t);
      writeRow_('Tasks', TASK_HEADERS, t, t._row);
      if (t.eventId) jadwal++;
      if (t.deadlineEventId) deadline++;
      Logger.log('✓ ' + t.title + ' — ' +
        [scheduled && 'jadwal ' + t.date + ' ' + t.start + '–' + t.end, t.deadline && 'deadline ' + t.deadline].filter(Boolean).join(', '));
    });
  });
  Logger.log('Selesai: ' + jadwal + ' jadwal kerja, ' + deadline + ' deadline di Google Calendar; ' +
             skip + ' tugas dilewati (isi jam atau deadline agar ikut masuk).');
}

/* ---------- Spreadsheet helpers ---------- */

// Spreadsheet, sheet & kalender cukup dibuka sekali per panggilan server (membukanya lambat).
const OPEN_ = { sheets: {} };

function sheet_(name) {
  if (OPEN_.sheets[name]) return OPEN_.sheets[name];
  if (!OPEN_.ss) {
    const id = PropertiesService.getScriptProperties().getProperty('SS_ID');
    if (!id) throw new Error('Belum di-setup. Jalankan fungsi setup() dari editor Apps Script.');
    OPEN_.ss = SpreadsheetApp.openById(id);
  }
  let sheet = OPEN_.ss.getSheetByName(name);
  if (!sheet) { // spreadsheet lama belum punya sheet ini (mis. "Clients") — buat otomatis
    sheet = OPEN_.ss.insertSheet(name);
    initSheet_(sheet, SHEET_HEADERS[name]);
  } else { // spreadsheet lama mungkin belum punya kolom baru (mis. "deadlineEventId") — lengkapi judulnya
    const headers = SHEET_HEADERS[name], head = sheet.getRange(1, 1, 1, headers.length);
    if (head.getValues()[0].join('|') !== headers.join('|')) head.setValues([headers]).setFontWeight('bold');
  }
  return (OPEN_.sheets[name] = sheet);
}

function initSheet_(sheet, headers) {
  sheet.getRange(1, 1, sheet.getMaxRows(), headers.length).setNumberFormat('@'); // simpan sebagai teks
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sheet.setFrozenRows(1);
}

function readRows_(name, headers) {
  const tz = Session.getScriptTimeZone();
  return sheet_(name).getDataRange().getValues().slice(1)
    .map((row, i) => {
      const obj = { _row: i + 2 };
      headers.forEach((h, j) => {
        let v = row[j];
        if (v instanceof Date) v = Utilities.formatDate(v, tz, h === 'start' || h === 'end' ? 'HH:mm' : 'yyyy-MM-dd');
        obj[h] = v == null ? '' : String(v);
      });
      return obj;
    })
    .filter(r => r[headers[0]]);
}

function writeRow_(name, headers, obj, rowNum) {
  const values = headers.map(h => (obj[h] == null ? '' : String(obj[h])));
  const sheet = sheet_(name);
  if (rowNum) sheet.getRange(rowNum, 1, 1, headers.length).setValues([values]);
  else sheet.appendRow(values);
}

/* ---------- Utils ---------- */

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function today_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function toDate_(dateStr, timeStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm);
}
