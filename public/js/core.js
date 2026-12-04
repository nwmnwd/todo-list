const STATUSES = ['To Do', 'Proses', 'Review Klien', 'Revisi', 'Selesai'];
const STATUS_COLOR = { 'To Do': 'var(--s-todo)', 'Proses': 'var(--s-proses)', 'Review Klien': 'var(--s-review)',
                       'Revisi': 'var(--s-revisi)', 'Selesai': 'var(--s-selesai)' };
const TYPES = ['Desain', 'Revisi', 'Meeting', 'Brief', 'Admin'];
const TYPE_TAG = { Desain: 'blue', Revisi: 'orange', Meeting: 'purple', Brief: 'gray', Admin: 'green' };
const PRIORITIES = ['Sedang', 'Tinggi', 'Rendah'];
const VIEWS = { board: ['Board', 'i-board'], list: ['List', 'i-list'], calendar: ['Kalender', 'i-cal'],
                today: ['Jadwal', 'i-clock'], rutin: ['Rutin', 'i-routine'], brief: ['Brief', 'i-brief'] };

const S = { month: '', view: 'board', date: ymd(new Date()), tasks: [], events: [], client: '', q: '', editing: null,
            calMode: 'week', calEvents: [], scrollCal: false };
try { S.calMode = localStorage.getItem('calMode') || 'week'; } catch (e) {}

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = id => `<svg class="i"><use href="#${id}"/></svg>`;
function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
/** Hari jam "Selesai" berlaku: deadline bila sesudah tanggal jadwal (kerja beberapa hari), selain itu tanggal jadwal. */
function endDay(t) { return t.date && t.deadline > t.date ? t.deadline : t.date; }
/** Tugas berjam yang berlangsung dari tanggal jadwal sampai deadline. */
function multiDay(t) { return !!(t.date && t.start && endDay(t) !== t.date); }
function fmtDate(s) { return new Date(s + 'T00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }); }
function opts(list) { return list.map(v => `<option>${esc(v)}</option>`).join(''); }

/** Ikon status: lingkaran yang makin penuh seiring kemajuan (To Do putus-putus → Selesai centang). */
function statusIcon(s) {
  const c = STATUS_COLOR[s] || 'var(--muted)';
  const pie = { 'Proses': 'M8 4a4 4 0 0 1 0 8z', 'Review Klien': 'M8 8V4a4 4 0 1 1-4 4z', 'Revisi': 'M8 8V4a4 4 0 0 1 4 4z' }[s];
  const body = s === 'Selesai'
    ? `<circle cx="8" cy="8" r="7" fill="${c}"/><path d="m5.2 8.2 1.9 1.9 3.8-4" stroke="#fff" stroke-width="1.7" fill="none"/>`
    : `<circle cx="8" cy="8" r="6.2" stroke="${c}" stroke-width="1.6" fill="none"${s === 'To Do' ? ' stroke-dasharray="2.4 2.2"' : ''}/>`
      + (pie ? `<path d="${pie}" fill="${c}"/>` : '');
  return `<svg class="si" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
}
/** Ikon prioritas: tiga batang seperti sinyal (Tinggi = 3 batang merah). */
function prioIcon(p) {
  const n = { Tinggi: 3, Sedang: 2, Rendah: 1 }[p] || 0;
  return `<svg class="si prio${n === 3 ? ' hi' : ''}" viewBox="0 0 16 16" aria-hidden="true">${[0, 1, 2].map(i =>
    `<rect x="${2 + i * 4.5}" y="${11 - i * 3.5}" width="3" height="${3 + i * 3.5}" rx="1" fill="currentColor"${i < n ? '' : ' opacity=".25"'}/>`).join('')}</svg>`;
}
/** Bar progres bersegmen: satu potongan per subtask, warna status tugas (hijau bila semua selesai).
    Subtask sangat banyak (>12) → dua potongan (selesai | sisa) agar tidak terlalu tipis. */
function segBar(d, n, color) {
  const all = n > 0 && d === n;
  const segs = n <= 12 ? Array.from({ length: n }, (_, i) => `<i${i < d ? ' class="on"' : ''}></i>`).join('')
    : `<i class="on" style="flex:0 0 ${Math.round(d / n * 100)}%"></i><i></i>`;
  return `<div class="seg-bar${all ? ' all' : ''}" style="--c:${all ? 'var(--s-selesai)' : color || 'var(--primary)'}"
    role="progressbar" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${d}">${segs}</div>`;
}
/** Nama tampilan: dari profil (bisa diubah di menu Akun), atau dari bagian depan email ("nama.desainer@…" → "Nama Desainer").
    fromEmail = abaikan profil (untuk placeholder). */
function meName(fromEmail) {
  const n = !fromEmail && DB.profile && (DB.profile.name || '').trim();
  if (n) return n;
  const e = ((store.get('dt:email') || '') + '').split('@')[0];
  return e ? e.split(/[._\-+]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ') : 'Anda';
}
/** Avatar bulat: inisial di atas gradasi yang warnanya tetap per nama. */
function avatar(name, size) {
  let h = 0; for (const c of name || '') h = (h * 31 + c.charCodeAt(0)) % 360;
  const sz = size ? `;width:${size}px;height:${size}px;font-size:${Math.round(size * .45)}px` : '';
  return `<span class="avatar" style="--h:${h}${sz}">${esc((name || '?').trim()[0] || '?').toUpperCase()}</span>`;
}
const cmtCount = t => (Array.isArray(t.activity) ? t.activity : []).filter(e => e.k === 'comment').length;
