/* ---------- Teks UI (i18n) ----------
   Semua teks ada di js/i18n/en.js. Bahasa lain nanti: tambah i18n/<kode>.js dengan kunci yang sama lalu pilih di sini. */
import en from './i18n/en.js';
const DICT = en;
const MISSING = new Set();
/** Teks UI untuk kunci bertitik, mis. t('task.save') atau t('ws.members', { n: 3 }). {nama} diisi dari vars apa adanya
    (esc() data pengguna dulu). Kunci tak dikenal → kuncinya sendiri tampil + peringatan sekali di console. */
function t(key, vars) {
  const v = key.split('.').reduce((o, k) => (o == null ? o : o[k]), DICT);
  if (typeof v === 'function') return v(vars || {});
  if (typeof v !== 'string') { if (!MISSING.has(key)) { MISSING.add(key); console.warn('i18n: missing key ' + key); } return key; }
  return vars ? v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : v;
}
/** Teks statis di index.html: data-i18n="kunci" (teks langsung elemen), data-i18n-html="kunci" (isi HTML),
    data-i18n-attr="title:kunci;placeholder:kunci". Teks bahasa Inggris tetap tertulis di HTML (tampil sebelum JS jalan);
    tests/i18n.test.js memastikan isinya sama dengan en.js. */
function applyI18n(root) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    const nodes = [...el.childNodes].filter(n => n.nodeType === 3 && n.nodeValue.trim());
    const val = t(el.dataset.i18n);
    if (!nodes.length) { el.append(val); continue; }
    const n = nodes[0], m = n.nodeValue.match(/^(\s*)[\s\S]*?(\s*)$/);
    n.nodeValue = m[1] + val + m[2];
    nodes.slice(1).forEach(x => x.remove());
  }
  for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of root.querySelectorAll('[data-i18n-attr]'))
    for (const pair of el.dataset.i18nAttr.split(';')) { const [a, k] = pair.split(':'); if (a && k) el.setAttribute(a.trim(), t(k.trim())); }
}
if (typeof document !== 'undefined' && document.querySelectorAll) applyI18n(document);

const STATUSES = ['To Do', 'Proses', 'Review Klien', 'Revisi', 'Selesai'];
const STATUS_COLOR = { 'To Do': 'var(--s-todo)', 'Proses': 'var(--s-proses)', 'Review Klien': 'var(--s-review)',
                       'Revisi': 'var(--s-revisi)', 'Selesai': 'var(--s-selesai)' };
const TYPES = ['Desain', 'Revisi', 'Meeting', 'Brief', 'Admin'];
const TYPE_TAG = { Desain: 'blue', Revisi: 'orange', Meeting: 'purple', Brief: 'gray', Admin: 'green' };
const PRIORITIES = ['Sedang', 'Tinggi', 'Rendah'];
/** Nilai yang TERSIMPAN di data (status, jenis, prioritas) tetap bahasa Indonesia agar data lama tetap cocok;
    yang tampil di layar memakai label bahasa Inggris lewat L(v). Bandingkan / simpan selalu nilai aslinya. */
const LABEL = DICT.labels;
const L = v => LABEL[v] || v;
const LOCALE = DICT.locale;
const VIEWS = { board: [t('views.board'), 'i-board'], list: [t('views.list'), 'i-list'], calendar: [t('views.calendar'), 'i-cal'],
                today: [t('views.today'), 'i-clock'], rutin: [t('views.rutin'), 'i-repeat'] };

const S = { month: '', view: 'board', date: ymd(new Date()), tasks: [], events: [], client: '', q: '', editing: null,
            calMode: 'week', calEvents: [], scrollCal: false };
try { S.calMode = localStorage.getItem('calMode') || 'week'; } catch (e) {}

/** Daftarkan nama modul ke window sebagai getter baca-saja (nilai selalu terbaru) — dipakai
    oleh modul yang dimuat lebih awal untuk memanggil fungsi dari modul sesudahnya saat aplikasi berjalan. */
function expose(getters) {
  if (typeof window === 'undefined') return; // Node (tes)
  for (const [k, get] of Object.entries(getters)) Object.defineProperty(window, k, { get, configurable: true });
}
const $ = s => document.querySelector(s);

/* ---------- Event delegation ----------
   Elemen memakai data-on-<event>='[["namaAksi", arg1, …], …]' (JSON, dibuat lewat on()), bukan onclick="kode".
   Nilai masuk sebagai DATA (di-escape sekali) → tidak pernah menjadi kode. Satu pendengar per jenis event di document
   memanggil aksi yang didaftarkan lewat actions({ … }). Penanda khusus di argumen diisi saat event terjadi:
   A.value / A.checked / A.files (dari elemen), A.el (elemen), A.parent (induknya), A.event (event-nya).
   Aksi bawaan: ['stop'] = stopPropagation, ['prevent'] = preventDefault.
   Seperti handler inline: berjalan dari elemen terdalam ke atas; berhenti bila ada yang menghentikan propagasi
   (lalu stopImmediatePropagation agar pendengar document lain — mis. Esc menutup panel — tidak ikut jalan). */
const ACTIONS = Object.create(null);
function actions(map) { Object.assign(ACTIONS, map); }
const A = { value: { $: 'value' }, checked: { $: 'checked' }, files: { $: 'files' }, el: { $: 'el' }, parent: { $: 'parent' }, event: { $: 'event' } };
/** Atribut event: on('click', ['openForm', id]) atau on('click', ['stop'], ['openForm', id], ['setFormTab', 'links']). */
function on(type, ...calls) { return ` data-on-${type}="${esc(JSON.stringify(calls))}"`; }
const DELEGATED = { click: 'click', dblclick: 'dblclick', input: 'input', change: 'change', submit: 'submit', keydown: 'keydown',
  blur: 'focusout', paste: 'paste', mousedown: 'mousedown', pointerdown: 'pointerdown',
  dragstart: 'dragstart', dragend: 'dragend', dragover: 'dragover', dragleave: 'dragleave', drop: 'drop' };
function runCalls(el, e, json) {
  let calls; try { calls = JSON.parse(json); } catch (err) { console.error('bad data-on', json); return; }
  const fill = a => a && typeof a === 'object' && !Array.isArray(a) && typeof a.$ === 'string' && Object.keys(a).length === 1
    ? { value: el.value, checked: el.checked, files: el.files, el, parent: el.parentNode, event: e }[a.$] : a;
  for (const [name, ...args] of calls) {
    if (name === 'stop') { e.stopPropagation(); continue; }
    if (name === 'prevent') { e.preventDefault(); continue; }
    const fn = ACTIONS[name];
    if (!fn) { console.error('Unknown action: ' + name); continue; }
    fn(...args.map(fill));
  }
}
function dispatch(type, e) {
  const attr = 'data-on-' + type;
  if (!e.target || typeof e.target.closest !== 'function') return; // mis. event pada document / teks
  // blur tidak menggelembung: hanya elemen yang kehilangan fokus itu sendiri
  // jalur dihitung di awal (seperti browser): handler yang me-render ulang tidak memutus handler induknya
  const path = [];
  if (type === 'blur') { if (e.target.hasAttribute(attr)) path.push(e.target); }
  else for (let el = e.target.closest('[' + attr + ']'); el; el = el.parentElement && el.parentElement.closest('[' + attr + ']')) path.push(el);
  for (const el of path) {
    runCalls(el, e, el.getAttribute(attr));
    if (e.cancelBubble) break;
  }
  if (e.cancelBubble) e.stopImmediatePropagation();
}
if (typeof document !== 'undefined' && document.addEventListener)
  for (const [type, domType] of Object.entries(DELEGATED)) document.addEventListener(domType, e => dispatch(type, e));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = id => `<svg class="i"><use href="#${id}"/></svg>`;
function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function fmtDate(s) { return new Date(s + 'T00:00').toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }); }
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
  return `<svg class="si prio${n === 3 ? ' hi' : n === 2 ? ' mid' : ''}" viewBox="0 0 16 16" aria-hidden="true">${[0, 1, 2].map(i =>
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
  return e ? e.split(/[._\-+]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ') : t('core.you');
}
/** Avatar bulat: inisial di atas gradasi yang warnanya tetap per nama. */
function avatar(name, size) {
  let h = 0; for (const c of name || '') h = (h * 31 + c.charCodeAt(0)) % 360;
  const sz = size ? `;width:${size}px;height:${size}px;font-size:${Math.round(size * .45)}px` : '';
  return `<span class="avatar" style="--h:${h}${sz}">${esc((name || '?').trim()[0] || '?').toUpperCase()}</span>`;
}
const cmtCount = t => (Array.isArray(t.activity) ? t.activity : []).filter(e => e.k === 'comment').length;

/* aksi kecil umum untuk atribut data-on-* */
actions({
  close: sel => $(sel).close(),
  unclass: (el, c) => el.classList.remove(c),
  select: el => el.select(),
  enterBlur: (e, el) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } },
  autoSize: el => { el.size = Math.max(8, el.value.length); },
});

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { t, applyI18n, DICT, on, actions, A, ACTIONS, dispatch, ymd, fmtDate, opts, statusIcon, prioIcon, segBar, meName, avatar, STATUSES, STATUS_COLOR, TYPES, TYPE_TAG, PRIORITIES, LABEL, L, LOCALE, VIEWS, S, $, esc, icon, cmtCount, expose };
expose({ t: () => t, ymd: () => ymd, fmtDate: () => fmtDate, opts: () => opts, statusIcon: () => statusIcon, prioIcon: () => prioIcon, segBar: () => segBar, meName: () => meName, avatar: () => avatar, STATUSES: () => STATUSES, STATUS_COLOR: () => STATUS_COLOR, TYPES: () => TYPES, TYPE_TAG: () => TYPE_TAG, PRIORITIES: () => PRIORITIES, LABEL: () => LABEL, L: () => L, LOCALE: () => LOCALE, VIEWS: () => VIEWS, S: () => S, $: () => $, esc: () => esc, icon: () => icon, cmtCount: () => cmtCount, expose: () => expose });
