const STATUSES = ['Brief', 'Proses', 'Review Klien', 'Revisi', 'Selesai'];
const STATUS_COLOR = { 'Brief': 'var(--s-brief)', 'Proses': 'var(--s-proses)', 'Review Klien': 'var(--s-review)',
                       'Revisi': 'var(--s-revisi)', 'Selesai': 'var(--s-selesai)' };
const TYPES = ['Desain', 'Revisi', 'Meeting', 'Brief', 'Admin'];
const TYPE_TAG = { Desain: 'blue', Revisi: 'orange', Meeting: 'purple', Brief: 'gray', Admin: 'green' };
const PRIORITIES = ['Sedang', 'Tinggi', 'Rendah'];
const VIEWS = { board: ['Board', 'i-board'], list: ['List', 'i-list'], calendar: ['Kalender', 'i-cal'],
                today: ['Jadwal', 'i-clock'], log: ['Log Harian', 'i-file'] };
const DONE_DAYS = 14; // kolom Selesai hanya menampilkan 14 hari terakhir

const S = { view: 'board', date: ymd(new Date()), tasks: [], events: [], logs: [], client: '', q: '', editing: null,
            calMode: 'week', calEvents: [], scrollCal: false };
try { S.calMode = localStorage.getItem('calMode') || 'week'; } catch (e) {}

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = id => `<svg class="i"><use href="#${id}"/></svg>`;
function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function fmtDate(s) { return new Date(s + 'T00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }); }
function opts(list) { return list.map(v => `<option>${esc(v)}</option>`).join(''); }
