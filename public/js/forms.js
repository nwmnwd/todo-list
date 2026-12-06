/** Dipanggil mesin sinkron setiap kali sebuah tugas berubah (lokal atau dari perangkat lain). */
import { $, actions, avatar, esc, expose, fmtDate, icon, L, LOCALE, meName, on, S, STATUS_COLOR, t, ymd } from './core.js';
import { encKey } from './crypto.js';
import { clone, getLinks } from './ops.js';
import { endDay } from './domain.js';
import { DB, UNDO_MS, load, mutate, newId, pendingDeletes, toast, todayStr } from './sync.js';
import { evId, gcal } from './gcal.js';
import { setClient, toggleSide } from './ui.js';
import { setHTML } from './render.js';
import { TASK_FIELDS, createTask, taskById, updateTask } from './tasks.js';
import { attBusy, attDeleteObjects, formFiles, getFiles, readLinkRows, renderAttach, renderLinkRows } from './links.js';
import { formSubs, newSubId, renderSubPop, renderSubs, subStats } from './subtasks.js';

function onTaskChanged(id, remote) {
  if ($('#subPop').style.display === 'block' && $('#subPop').dataset.for === id) renderSubPop(id);
  if (S.editing === id && $('#form').open) {
    renderSubs(); renderActivity(); renderAttach();
    if (remote) syncOpenForm();
  }
}
/** Panel edit terbuka & tugas diubah di perangkat lain: perbarui field yang BELUM Anda sentuh. */
function syncOpenForm() {
  const id = S.editing, task = taskById(id), snap = S.formSnap, f = $('#form form');
  if (!snap) return;
  if (!task) { if (!pendingDeletes[id]) { $('#form').close(); toast(t('forms.deletedElsewhere')); } return; }
  let changed = false;
  for (const k of TASK_FIELDS) {
    const nv = task[k] || '', ov = snap[k] || '';
    if (nv !== ov && (f[k].value || '') === ov) { f[k].value = nv; snap[k] = nv; changed = true; }
  }
  const urls = l => JSON.stringify(l.map(x => x.url));
  if (urls(getLinks(task)) !== urls(getLinks(snap)) && urls(readLinkRows()) === urls(getLinks(snap))) {
    renderLinkRows(getLinks(task).map(l => l.url)); snap.links = clone(getLinks(task)); delete snap.link; changed = true;
  }
  if (changed) {
    refreshPickers(); autoGrow(f.title); autoGrow(f.notes); updateTabCounts();
    const m = $('#formMeta'), prev = m.dataset.base ?? m.textContent;
    m.dataset.base = prev; m.textContent = (prev ? prev + ' · ' : '') + t('forms.updatedElsewhere');
    clearTimeout(syncOpenForm.t); syncOpenForm.t = setTimeout(() => { m.textContent = m.dataset.base; delete m.dataset.base; }, 4000);
  }
}

/** Rapikan jadwal: jam mulai tanpa jam selesai → +1 jam; jam tanpa tanggal → tanggal yang dilihat. Kembalikan pesan bila tidak valid. */
function normSchedule(data) {
  if (data.start && !data.end) {
    const [h, m] = data.start.split(':').map(Number);
    data.end = String(Math.min(h + 1, 23)).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }
  if (data.start && !data.date) data.date = S.date;
  if (!data.start) data.end = '';
  if (data.date && data.deadline && data.deadline < data.date) data.deadline = data.date; // deadline tidak boleh sebelum jadwal
  return data.start && endDay(data) === data.date && data.end <= data.start ? t('forms.endAfterStart') : '';
}

/** Isi form → field yang BERBEDA dari snapshot (hanya itu yang dikirim; perubahan dari tempat lain tak tertimpa). */
function formDiff() {
  const fm = $('#form form'), snap = S.formSnap || {}, data = {};
  TASK_FIELDS.forEach(k => data[k] = fm[k].value || '');
  const err = normSchedule(data);
  const f = {};
  for (const k of TASK_FIELDS) if (data[k] !== (snap[k] || '')) f[k] = data[k];
  if (err) { delete f.date; delete f.start; delete f.end; }
  if (!data.title.trim()) delete f.title; // judul kosong tidak disimpan
  const links = readLinkRows(), urls = l => JSON.stringify(l.map(x => x.url));
  if (urls(links) !== urls(getLinks(snap))) f.links = links;
  return { f, err, data };
}

/* ---------- Simpan otomatis (panel tugas yang sudah ada) ----------
   Pilihan (status, tanggal, klien, …) tersimpan seketika; ketikan (judul, catatan, link) setelah jeda 600 ms,
   atau langsung saat panel ditutup / pindah tugas. Tiap simpan = operasi "set" berisi field yang berubah saja. */
let autoT = null;
function formEdited(e) {
  if (!S.editing || !$('#form').open) return;
  const n = e.target.name;
  if (!TASK_FIELDS.includes(n) && n !== 'lk') return;            // input subtask punya jalurnya sendiri
  if (n === 'client' && e.type === 'input') return;              // klien: simpan saat dipilih / keluar dari kolom
  clearTimeout(autoT);
  const typing = e.type === 'input';
  setSaveState(typing ? '' : 'saving');
  autoT = setTimeout(autoSave, typing ? 600 : 0);
}
function autoSave() {
  clearTimeout(autoT); autoT = null;
  const id = S.editing, snap = S.formSnap;
  if (!id || !snap || !taskById(id)) return;
  const { f, err, data } = formDiff(), fm = $('#form form');
  if (err) toast(err);
  else if (data.end !== fm.end.value || data.date !== fm.date.value || data.deadline !== fm.deadline.value) {
    fm.end.value = data.end; fm.date.value = data.date; fm.deadline.value = data.deadline; refreshPickers();
  }
  if (!Object.keys(f).length) return setSaveState('');
  updateTask(id, f);
  Object.assign(snap, clone(f));
  if (f.links) delete snap.link;
  if ('status' in f) $('#formMeta').textContent = [snap.createdAt && t('forms.createdOn', { date: fmtDate(snap.createdAt) }),
    f.status === 'Selesai' && t('forms.completedOn', { date: fmtDate(todayStr()) })].filter(Boolean).join(' · ');
  setSaveState('saved');
}
function setSaveState(st) {
  const el = $('#saveState');
  el.textContent = st === 'saving' ? t('forms.saving') : st === 'saved' ? t('forms.saved') : '';
  clearTimeout(setSaveState.t);
  if (st === 'saved') setSaveState.t = setTimeout(() => { el.textContent = ''; }, 1600);
}
/* ---------- Tab di panel: Deskripsi / Attachment (tab terakhir diingat di perangkat ini).
   Subtask punya bagiannya sendiri di bawah tab; setFormTab('subs') menggulir ke sana. ---------- */
try { S.formTab = localStorage.getItem('formTab') || 'notes'; } catch (e) { S.formTab = 'notes'; }
if (S.formTab === 'subs') S.formTab = 'notes';
function setFormTab(tab) {
  if (tab === 'subs') { setTimeout(() => $('#subSec').scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 50); tab = S.formTab; }
  S.formTab = tab;
  try { localStorage.setItem('formTab', tab); } catch (e) {}
  document.querySelectorAll('#form .ftabs [data-tab]').forEach(b => {
    b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab);
  });
  document.querySelectorAll('#form .tabpane').forEach(p => { p.hidden = p.dataset.pane !== tab; });
  if (tab === 'notes') autoGrow($('#form form').notes); // tinggi baru bisa diukur saat tab tampil
}
/** Angka di tab: jumlah subtask & link, titik bila ada catatan. */
function updateTabCounts() {
  const n = subStats({ subtasks: formSubs() }).n, l = readLinkRows().length + formFiles().length;
  $('#tabSubN').textContent = n || '';
  $('#tabLinkN').textContent = l || '';
  $('#tabNoteDot').classList.toggle('on', !!$('#form form').notes.value.trim());
}

/* ---------- Aktivitas (riwayat perubahan, terbaru di atas) ---------- */
const ACT_SHOW = 8;
function relTime(ts, dayOnly) {
  const d = new Date(ts), now = new Date(), today = ymd(now), day = ymd(d), diff = (now - d) / 60000;
  if (dayOnly) return day === today ? t('forms.time.today') : day === offsetDate(-1) ? t('forms.time.yesterday') : fmtDate(day);
  if (diff < 1) return t('forms.time.justNow');
  if (diff < 60) return t('forms.time.minutes', { n: Math.floor(diff) });
  if (day === today) return t('forms.time.hours', { n: Math.floor(diff / 60) });
  if (day === offsetDate(-1)) return t('forms.time.yesterday');
  return fmtDate(day);
}
/** Kalimat aktivitas: kata kerja (abu-abu) + objek (tebal). */
function actText(e) {
  const b = v => `<b>${esc(v)}</b>`, cut = v => (v || '').length > 48 ? v.slice(0, 47) + '…' : v;
  switch (e.k) {
    case 'create':   return t('forms.act.create');
    case 'comment':  return t('forms.act.comment');
    case 'status':   return t('forms.act.status', { v: b(L(e.to)) });
    case 'priority': return t('forms.act.priority', { v: b(L(e.to)) });
    case 'type':     return t('forms.act.type', { v: b(L(e.to) || '—') });
    case 'client':   return e.to ? t('forms.act.client', { v: b(e.to) }) : t('forms.act.clientRemoved');
    case 'title':    return t('forms.act.title', { v: esc(cut(e.to)) });
    case 'deadline': return e.to ? t('forms.act.deadline', { v: b(fmtDate(e.to)) }) : t('forms.act.deadlineRemoved');
    case 'sched': {
      const [d, s, en] = e.to || [];
      return s ? t('forms.act.sched', { v: b(fmtDate(d) + ', ' + s + (en ? '–' + en : '')) }) : d ? t('forms.act.workDate', { v: b(fmtDate(d)) }) : t('forms.act.schedRemoved');
    }
    case 'notes':    return t('forms.act.notes');
    case 'links':    return e.n ? t('forms.act.links', { n: b(String(e.n)) }) : t('forms.act.linksRemoved');
    case 'file+':    return t('forms.act.fileAdd', { v: b(cut(e.v)) });
    case 'file-':    return t('forms.act.fileDel', { v: b(cut(e.v)) });
    case 'sub+':     return t('forms.act.subAdd', { v: b(cut(e.v)) });
    case 'subDone':  return t('forms.act.subDone', { v: b(cut(e.v)) });
    case 'subUndo':  return t('forms.act.subUndo', { v: b(cut(e.v)) });
    case 'sub-':     return t('forms.act.subDel', { v: b(cut(e.v)) });
    default:         return t('forms.act.other');
  }
}
/** Penanda di garis waktu: avatar untuk komentar, titik berwarna untuk perubahan. */
function actIcon(e, who) {
  if (e.k === 'comment') return avatar(who);
  const c = e.k === 'status' ? STATUS_COLOR[e.to] : e.k === 'subDone' ? 'var(--s-selesai)'
    : e.k === 'priority' && e.to === 'Tinggi' ? 'var(--danger)' : e.k === 'create' ? '' : 'var(--muted)';
  return `<i class="act-pt${e.k === 'create' ? ' hollow' : ''}"${c ? ` style="background:${c}"` : ''}></i>`;
}
/** Teks komentar: aman (di-escape), baris baru dipertahankan, URL jadi tautan. */
function cmtHTML(v) {
  return esc(v).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}
function renderActivity() {
  const sec = $('#actSec'), task = S.editing && taskById(S.editing);
  sec.hidden = !task;
  if (!task) return;
  const a = (Array.isArray(task.activity) ? task.activity : []).slice();
  // tugas lama (sebelum ada riwayat): tampilkan tanggal dibuat sebagai entri pertama
  if (!a.some(e => e.k === 'create') && task.createdAt) a.unshift({ k: 'create', at: new Date(task.createdAt + 'T00:00').getTime(), day: true });
  const list = a.sort((x, y) => y.at - x.at), show = S.actAll ? list : list.slice(0, ACT_SHOW), me = meName();
  setHTML($('#activity'), show.map(e => {
    const who = me; // akun pribadi: semua entri milik Anda → selalu pakai nama terbaru
    return `<div class="act${e.k === 'comment' ? ' cmt' : ''}" id="act-${e.id || e.k + e.at}">
      <span class="act-ic">${actIcon(e, who)}</span>
      <div class="act-body">
        <div class="act-line"><span class="act-what"><b class="act-who">${esc(who)}</b> ${actText(e)}</span>
          <span class="act-time" title="${esc(new Date(e.at).toLocaleString(LOCALE))}">${relTime(e.at, e.day)}</span></div>
        ${e.k === 'comment' ? `<div class="act-bubble"><button type="button" class="cmt-del" title="${t('forms.deleteComment')}"${on('click', ['delComment', e.id])}>${icon('i-trash')}</button>${cmtHTML(e.v)}</div>` : ''}
      </div></div>`;
  }).join('')
    + (list.length > ACT_SHOW ? `<button type="button" class="act-more" ${on('click', ['toggleActAll'])}>${
        S.actAll ? t('forms.showLess') : t('forms.showAll', { n: list.length })}</button>` : ''));
  $('#cmtAvatar').innerHTML = avatar(me);
}

/* Komentar: Enter = kirim, Shift+Enter = baris baru */
function cmtKey(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendComment(); }
}
function cmtTyping(el) { if (el.value) autoGrow(el); else el.style.height = ''; $('#cmtSend').disabled = !el.value.trim(); }
function sendComment() {
  const el = $('#cmtInput'), text = el.value.trim(), id = S.editing;
  if (!text || !id || !taskById(id)) return;
  mutate('task', id, { t: 'cmt+', id: 'c' + newSubId(), text });
  el.value = ''; cmtTyping(el); el.focus();
}
function delComment(cid) {
  const id = S.editing; if (!id) return;
  askConfirm({ title: t('forms.deleteCommentTitle'), ok: t('forms.delete'), danger: true, html: t('forms.deleteCommentHtml') })
    .then(yes => { if (yes) mutate('task', id, { t: 'cmt-', id: cid }); });
}

/** Textarea tumbuh mengikuti isi (judul & catatan tanpa scrollbar). */
function autoGrow(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }
/** Enter di judul: tugas baru → simpan; tugas yang ada → selesai mengetik (tanpa baris baru). */
function titleKey(e) {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if (S.editing) { autoSave(); e.target.blur(); }
  else e.target.form.requestSubmit();
}
addEventListener('pagehide', () => { if (S.editing) autoSave(); });

function submitForm(e) {
  e.preventDefault();
  if (S.editing) return autoSave(); // Enter di kolom link dsb. — panel tetap terbuka
  if (attBusy()) return toast(t('forms.waitUpload'));
  const data = Object.fromEntries(new FormData(e.target));
  data.links = readLinkRows();
  data.files = S.newFiles || []; S.newFiles = null; // file sudah terunggah → ikut tugas baru
  const err = normSchedule(data);
  if (err) return toast(err);
  if (!data.title.trim()) return toast(t('forms.enterTitle'));
  $('#form').close();
  data.subtasks = (S.newSubs || []).filter(s => s.title.trim());
  createTask(data, t('forms.saved'));
}

function openClientForm() {
  toggleSide(false);
  const f = $('#clientForm form');
  f.reset();
  $('#clientForm').showModal();
}

function submitClient(e) {
  e.preventDefault();
  const name = e.target.clientName.value.trim();
  if (!name) return;
  $('#clientForm').close();
  const existing = DB.clients.find(c => c.name.toLowerCase() === name.toLowerCase());
  if (existing) { setClient(existing.name); return toast(t('forms.clientExists', { name: existing.name })); }
  S.client = name;
  mutate('client', newId(), { t: 'create', obj: { name, createdAt: todayStr() } });
  toast(t('forms.clientAdded', { name }));
}

/** Hapus: tugas langsung hilang + toast "Urungkan". Baru dihapus di Supabase setelah 5 detik. */
function removeTask(id = S.editing) {
  const task = DB.tasks.find(x => x.id === id);
  if (!task) return;
  if ($('#form').open && S.editing === id) $('#form').close();
  pendingDeletes[id] = setTimeout(() => {
    delete pendingDeletes[id];
    const last = taskById(id) || task; // versi terbaru (eventId bisa saja baru terisi)
    mutate('task', id, { t: 'del' });
    attDeleteObjects(getFiles(last).map(f => f.id)); // file lampirannya ikut dihapus dari Storage
    if (gcal.connected) {
      if (last.eventId || (last.date && last.start)) gcal.del(last.eventId || evId(last, 'ev')).catch(() => {});
      if (last.deadlineEventId || last.deadline) gcal.del(last.deadlineEventId || evId(last, 'dl')).catch(() => {});
    }
  }, UNDO_MS);
  load(); // tersembunyi oleh filter pendingDeletes
  toast(t('forms.taskDeleted', { title: task.title }), { label: t('forms.undo'), fn: () => {
    clearTimeout(pendingDeletes[id]); delete pendingDeletes[id];
    load();
    toast(t('forms.deletionUndone'));
  } });
}
// Halaman ditutup sebelum 5 detik → kirim penghapusan yang tertunda (best-effort)
addEventListener('pagehide', () => {
  Object.keys(pendingDeletes).forEach(id => {
    clearTimeout(pendingDeletes[id]); delete pendingDeletes[id];
    if (encKey) mutate('task', id, { t: 'del' });
  });
});

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({ toggleActAll: () => { S.actAll = !S.actAll; renderActivity(); } });
actions({ autoGrow, cmtKey, cmtTyping, delComment, formEdited, openClientForm, removeTask, sendComment, setFormTab, submitClient, submitForm, titleKey, updateTabCounts });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { onTaskChanged, syncOpenForm, normSchedule, formDiff, formEdited, autoSave, setSaveState, setFormTab, updateTabCounts, relTime, actText, actIcon, cmtHTML, renderActivity, cmtKey, cmtTyping, sendComment, delComment, autoGrow, titleKey, submitForm, openClientForm, submitClient, removeTask, autoT, ACT_SHOW };
expose({ onTaskChanged: () => onTaskChanged, syncOpenForm: () => syncOpenForm, normSchedule: () => normSchedule, formDiff: () => formDiff, formEdited: () => formEdited, autoSave: () => autoSave, setSaveState: () => setSaveState, setFormTab: () => setFormTab, updateTabCounts: () => updateTabCounts, relTime: () => relTime, actText: () => actText, actIcon: () => actIcon, cmtHTML: () => cmtHTML, renderActivity: () => renderActivity, cmtKey: () => cmtKey, cmtTyping: () => cmtTyping, sendComment: () => sendComment, delComment: () => delComment, autoGrow: () => autoGrow, titleKey: () => titleKey, submitForm: () => submitForm, openClientForm: () => openClientForm, submitClient: () => submitClient, removeTask: () => removeTask, autoT: () => autoT, ACT_SHOW: () => ACT_SHOW });
