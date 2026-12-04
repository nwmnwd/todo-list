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

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { endDay, multiDay, taskMonth, dueState, inClientScope, calendarTaskParts, scheduleParts, active };
expose({ endDay: () => endDay, multiDay: () => multiDay, taskMonth: () => taskMonth, dueState: () => dueState, inClientScope: () => inClientScope, calendarTaskParts: () => calendarTaskParts, scheduleParts: () => scheduleParts, active: () => active });
