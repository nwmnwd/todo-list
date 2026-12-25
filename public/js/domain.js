/* ---------- Aturan bisnis tugas (murni: tanpa DOM, tanpa state global) ----------
   Satu sumber kebenaran untuk aturan yang dipakai banyak tampilan (Board, List, Kalender, Jadwal, sidebar).
   Semua fungsi menerima data + tanggal hari ini sebagai parameter → mudah dites (tests/domain.test.js).
   Dimuat di browser sebagai script biasa dan di Node lewat module.exports. Tanggal = string 'YYYY-MM-DD'. */

import { expose } from './core.js';

/** Tugas belum selesai. */
const active = t => t.status !== 'Selesai';

/** Hari jam "Selesai" berlaku: deadline bila sesudah tanggal jadwal (kerja beberapa hari), selain itu tanggal jadwal. */
function endDay(t) { return t.date && t.deadline > t.date ? t.deadline : t.date; }
/** Tugas berjam yang berlangsung dari tanggal jadwal sampai deadline. */
function multiDay(t) { return !!(t.date && t.start && endDay(t) !== t.date); }

/** Bulan (YYYY-MM) tempat tugas tampil di Board/List: Selesai → bulan diselesaikan; selain itu bulan rencana/dibuat. */
function taskMonth(t, today) {
  return ((t.status === 'Selesai' && t.doneAt) || t.period || t.recurDate || t.createdAt || t.deadline || today).slice(0, 7);
}

/** Keadaan deadline: 'late' (lewat & belum selesai) | 'soon' (hari ini) | '' (lainnya / tanpa deadline). */
function dueState(t, today) {
  if (!t.deadline || !active(t)) return '';
  return t.deadline < today ? 'late' : t.deadline === today ? 'soon' : '';
}

/** Klien c termasuk pilihan sidebar? scope = { client: nama | '', folderClients: [nama] | null (bukan folder) }. */
function inClientScope(c, scope) {
  if (scope.folderClients) return scope.folderClients.includes(c);
  return !scope.client || c === scope.client;
}

/** Tugas di Kalender pada tanggal ds:
    timed    = blok berjam di hari yang sama,
    span     = hari mulai & hari di antara jadwal→deadline (dan hari jadwal tanpa jam) → chip "sedang dikerjakan",
    deadline = chip deadline di hari ds. */
function calendarTaskParts(tasks, ds) {
  return {
    timed: tasks.filter(t => t.date === ds && t.start && !multiDay(t)),
    span: tasks.filter(t => t.date && t.date <= ds && (t.date === ds ? !t.start || multiDay(t) : t.deadline && ds < t.deadline)),
    deadline: tasks.filter(t => t.deadline === ds),
  };
}

/** Halaman Jadwal pada tanggal ds:
    timed   = tugas berjam yang mulai hari ini,
    run     = tugas beberapa hari yang sedang berlangsung (di antara jadwal dan deadline),
    due     = deadline hari ini tanpa jam kerja di hari yang sama,
    backlog = sisa tugas belum selesai (kolom "No work time yet"). */
function scheduleParts(tasks, ds) {
  const ongoing = t => active(t) && multiDay(t) && t.date < ds && ds < t.deadline;
  const startsToday = t => t.date === ds && t.start;
  return {
    timed: tasks.filter(startsToday),
    run: tasks.filter(ongoing),
    due: tasks.filter(t => active(t) && t.deadline === ds && !startsToday(t)),
    backlog: tasks.filter(t => active(t) && !startsToday(t) && t.deadline !== ds && !ongoing(t)),
  };
}

/* ---------- Filter & urutan (toolbar Board / List / Kalender / Jadwal) ----------
   filter = { prio: ['Tinggi', …], type: ['Desain', …], due: '' | 'overdue' | 'today' | 'week' | 'none' } — kosong = semua.
   Nilai yang dipakai = nilai TERSIMPAN (bahasa Indonesia), sama seperti di data tugas. */
const EMPTY_FILTER = { prio: [], type: [], due: '' };
const filterCount = f => (f.prio || []).length + (f.type || []).length + (f.due ? 1 : 0);
function addDaysYmd(day, n) { const d = new Date(day + 'T00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function matchFilter(t, f, today) {
  if (f.prio && f.prio.length && !f.prio.includes(t.priority || 'Sedang')) return false;
  if (f.type && f.type.length && !f.type.includes(t.type || 'Desain')) return false;
  switch (f.due) {
    case 'overdue': return !!t.deadline && active(t) && t.deadline < today;
    case 'today': return t.deadline === today;
    case 'week': return !!t.deadline && t.deadline >= today && t.deadline <= addDaysYmd(today, 6); // 7 hari ke depan
    case 'none': return !t.deadline;
    default: return true;
  }
}
/** Urutan kartu: 'deadline' (paling dekat dulu; tanpa deadline di akhir), 'priority', 'newest', 'title', 'client'.
    Seri → deadline, lalu judul, agar urutan selalu stabil. */
const PRIO_RANK = { Tinggi: 0, Sedang: 1, Rendah: 2 };
const SORTS = ['deadline', 'priority', 'newest', 'title', 'client'];
function taskSorter(key) {
  const dl = (a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999');
  const tt = (a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
  const by = {
    deadline: dl,
    priority: (a, b) => (PRIO_RANK[a.priority] ?? 1) - (PRIO_RANK[b.priority] ?? 1),
    newest: (a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''),
    title: tt,
    client: (a, b) => (a.client || '\uffff').localeCompare(b.client || '\uffff', undefined, { sensitivity: 'base' }),
  }[key] || dl;
  return (a, b) => by(a, b) || dl(a, b) || tt(a, b);
}

/* ---------- Ekspor CSV laporan ruang kerja ----------
   Kolom sama dengan format impor (js/ws.js wsImportCSV) → file hasil ekspor bisa diimpor lagi.
   Sel yang diawali = + - @ diberi ' di depan agar Excel / Google Sheets tidak menjalankannya sebagai rumus
   (CSV injection); saat diimpor, tanda itu dibuang lagi (csvUnguard). */
const REPORT_CSV_HEAD = ['Item', 'Details', 'Division', 'PIC', 'Remark', 'Progress', 'Update Progress'];
const csvGuard = v => (/^[=+\-@\t\r]/.test(v) ? "'" + v : v);
const csvUnguard = v => (/^'[=+\-@]/.test(v) ? v.slice(1) : v);
const csvCell = v => { const s = csvGuard(String(v ?? '')); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
/** Baris → teks CSV (CRLF, diawali BOM agar Excel membaca UTF-8 dengan benar). */
const toCSV = rows => '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
/** Item laporan → CSV, urut per status (urutan statuses) lalu urutan item — sama seperti tampilan laporan. */
function reportCSV(items, statuses) {
  const rank = s => { const i = statuses.indexOf(s); return i < 0 ? statuses.length : i; };
  const sorted = items.slice().sort((a, b) => rank(a.status) - rank(b.status) || (a.order || 0) - (b.order || 0));
  return toCSV([REPORT_CSV_HEAD, ...sorted.map(i => [i.item, i.details, i.division, (i.pic || []).join(', '), i.remark, i.progress, i.status])]);
}

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { REPORT_CSV_HEAD, csvGuard, csvUnguard, csvCell, toCSV, reportCSV, EMPTY_FILTER, filterCount, matchFilter, taskSorter, SORTS, PRIO_RANK, endDay, multiDay, taskMonth, dueState, inClientScope, calendarTaskParts, scheduleParts, active };
expose({ reportCSV: () => reportCSV, toCSV: () => toCSV, csvUnguard: () => csvUnguard, matchFilter: () => matchFilter, taskSorter: () => taskSorter, filterCount: () => filterCount, endDay: () => endDay, multiDay: () => multiDay, taskMonth: () => taskMonth, dueState: () => dueState, inClientScope: () => inClientScope, calendarTaskParts: () => calendarTaskParts, scheduleParts: () => scheduleParts, active: () => active });
