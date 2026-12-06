/* ---------- Render ---------- */

import { $, A, actions, cmtCount, esc, expose, fmtDate, icon, L, LOCALE, on, prioIcon, S, segBar, STATUS_COLOR, STATUSES, statusIcon, t, TYPE_TAG, VIEWS, ymd } from './core.js';
import { getLinks } from './ops.js';
import { active, calendarTaskParts, dueState, multiDay, scheduleParts, taskSorter } from './domain.js';
import { flush, load } from './sync.js';
import { gcalBanner, gevFetch } from './gcal.js';
import { monthBanner, monthName, monthTasks, renderMonthNav, viewMonth, visible, visibleNoQuery } from './ui.js';

/** Perbarui isi elemen tanpa membangun ulang semuanya: hanya node yang berubah yang disentuh
 *  (DOM diffing via morphdom), sehingga board tidak berkedip dan posisi gulir tetap. */
function setHTML(el, html) {
  if (!el) return;
  if (!window.morphdom) { el.innerHTML = html; return; }
  const next = el.cloneNode(false); next.innerHTML = html;
  morphdom(el, next, { childrenOnly: true, onBeforeElUpdated: (from, to) =>
    // jangan ganggu kolom teks yang sedang diketik (mis. subtask saat ada perubahan dari perangkat lain)
    !(from === document.activeElement && (from.tagName === 'TEXTAREA' || (from.tagName === 'INPUT' && from.type !== 'checkbox')))
    && !from.isEqualNode(to) });
}

function render() {
  $('#date').value = S.date;
  refreshPickers();
  // Klien = yang disimpan di sheet Clients + yang sudah dipakai di tugas
  const clients = S.clients = [...new Set([...(S.clientNames || []), ...S.tasks.map(tk => tk.client)].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));

  // Angka menu mengikuti klien/folder yang dipilih: Board = tugas belum selesai (sama dengan angka di daftar Klien),
  // Jadwal = jumlah baris di halaman Jadwal untuk tanggal yang dilihat.
  if (S.folder && !folderById(S.folder)) S.folder = ''; // folder dibubarkan (mis. di perangkat lain)
  const scoped = visibleNoQuery(), nBoard = scoped.filter(active).length, nToday = todayParts(scoped).slots;
  setHTML($('#nav'), Object.entries(VIEWS).map(([k, [label, ic]]) =>
    `<button class="nav-item ${S.view === k && !S.ws && !S.wsWant ? 'on' : ''}"${on('click', ['setView', k])} title="${label}">${icon(ic)}<span class="lbl">${label}</span>
      ${k === 'board' && nBoard ? `<span class="count">${nBoard}</span>` : ''}
      ${k === 'today' && nToday ? `<span class="count">${nToday}</span>` : ''}
    </button>`).join(''));

  renderClientNav(clients); // js/folders.js

  setHTML($('#seg'), Object.entries(VIEWS).map(([k, [label, ic]]) =>
    `<button class="${S.view === k ? 'on' : ''}" style="--vc:var(--t-${VIEW_COLOR[k]})"${on('click', ['setView', k])}>${icon(ic)}<span>${label}</span></button>`).join(''));
  $('#crumbRoot').textContent = t('render.tasks');
  $('#crumb').textContent = VIEWS[S.view][0];
  $('#crumb').classList.remove('renamable'); $('#crumb').title = '';
  $('#title').textContent = scopeName();
  $('#datenav').style.display = ['today', 'calendar'].includes(S.view) ? '' : 'none';
  renderMonthNav();
  $('#newBtnLabel').textContent = S.view === 'rutin' ? t('render.newRecurringTask') : t('render.newTask');
  renderWsNav(); wsHead();
  renderMain();
  if (!S.ws && ['today', 'calendar'].includes(S.view)) gevFetch(S.date); // event Google (js/gcal.js); sudah ada → tidak ambil ulang
}

/** Warna tiap tab view (ikon; tab aktif: teks + garis bawah). */
const VIEW_COLOR = { board: 'blue', list: 'purple', calendar: 'orange', today: 'green', rutin: 'red' };

function renderMain() {
  if (S.ws) return setHTML($('#view'), renderWs()); // ruang kerja bersama (js/ws-ui.js)
  if (S.wsWant) return setHTML($('#view'), skeleton()); // reload di ruang kerja: tunggu datanya, jangan kedipkan Board
  const prevScroll = $('.wk')?.scrollTop; // pertahankan posisi gulir saat data dimuat ulang
  setHTML($('#view'), (['today', 'calendar'].includes(S.view) ? gcalBanner() : '') + { board: renderBoard, list: renderList, calendar: renderCalendar, today: renderToday, rutin: renderRecur }[S.view]());
  if ($('.wk') && prevScroll && !S.scrollCal) $('.wk').scrollTop = prevScroll;
  if (S.view === 'calendar' && S.scrollCal) { // gulir ke jam 08:00 saat pertama dibuka
    S.scrollCal = false;
    const body = $('.wk-body');
    if (body) $('.wk').scrollTop = body.offsetTop + (8 - +body.dataset.h0) * CAL_PX - $('.wk-top').offsetHeight - 8;
  }
}

function dueInfo(tk) {
  if (!tk.deadline) return '';
  const cls = dueState(tk, ymd(new Date())); // js/domain.js
  const txt = cls === 'late' ? t('render.overdue', { date: fmtDate(tk.deadline) }) : cls === 'soon' ? t('render.today') : fmtDate(tk.deadline);
  return `<span class="${cls}" title="${t('render.deadline')}">${icon('i-flag')}${txt}</span>`;
}

function tags(tk) {
  return `<div class="tags">
    ${tk.type ? `<span class="tag ${TYPE_TAG[tk.type] || 'gray'}">${esc(L(tk.type))}</span>` : ''}
    ${tk.priority === 'Tinggi' ? `<span class="tag red">${t('render.highPriority')}</span>` : ''}
    ${tk.priority === 'Rendah' ? `<span class="tag gray">${t('render.lowPriority')}</span>` : ''}
  </div>`;
}

/** Tugas rutin: 'weekly' | 'monthly' (dari tugasnya, atau dari template untuk tugas lama). */
function recurFreqOf(tk) {
  if (!tk.recur) return '';
  const r = tk.recurFreq || (recurById(tk.recur) || {}).freq;
  return r === 'weekly' || r === 'monthly' ? r : 'other';
}
const RC_PILL = { weekly: ['rc-wk'], monthly: ['rc-mo'], other: ['rc-ot'] };
const rcText = f => f === 'weekly' ? [t('render.rc.weekly'), t('render.rc.weeklyTask')]
  : f === 'monthly' ? [t('render.rc.monthly'), t('render.rc.monthlyTask')] : [t('render.rc.recurring'), t('render.rc.recurringTask')];
const recurPill = f => f ? `<span class="rc-pill ${RC_PILL[f][0]}" title="${rcText(f)[1]}">${rcText(f)[0]}</span>` : '';
function card(tk) {
  const editing = S.editing === tk.id && $('#form').open && $('#form').classList.contains('sheet');
  const live = active(tk), note = live && (tk.notes || '').trim(), { n } = subStats(tk);
  const adding = S.cardAdd === tk.id; // sedang mengetik subtask baru di kartu → kartu tak bisa diseret dulu
  const rf = recurFreqOf(tk);
  return `<div id="card-${tk.id}" class="tcard ${live ? '' : 'done'} ${editing ? 'editing' : ''}${adding ? ' adding' : ''}${rf ? ' rc-card ' + RC_PILL[rf][0] : ''}" draggable="${!adding}"${on('dragstart', ['drag', A.event, tk.id, A.el])}
     ${on('dragend', ['unclass', A.el, 'dragging'])}${on('click', ['openForm', tk.id])}>
    <div class="tc-top"><span class="tc-client">${esc(tk.client || t('render.noClient'))}</span>${recurPill(rf)}${tk.priority
      ? `<span class="tc-prio" title="${t('render.prioTitle', { prio: esc(L(tk.priority)) })}">${prioIcon(tk.priority)}</span>` : ''}</div>
    <div class="tc-title">${esc(tk.title)}</div>
    ${note ? `<div class="tc-note">${esc(note)}</div>` : ''}
    ${live && n ? cardChecklist(tk) : ''}
    ${live && (n || adding) ? cardAddSub(tk) : ''}
    ${n ? cardProgress(tk) : ''}
    <div class="tc-foot">
      ${tk.type ? `<span class="tag ${TYPE_TAG[tk.type] || 'gray'}">${esc(L(tk.type))}</span>` : ''}
      ${live && !n && !adding ? `<button type="button" class="tc-add-mini" draggable="false" title="${t('render.addSubtask')}"
       ${on('click', ['stop'], ['cardSubOpen', tk.id])}>${icon('i-plus')}${t('render.subtask')}</button>` : ''}
      <span class="tc-meta">
        ${dueInfo(tk)}
        ${tk.date && tk.start ? `<span title="${t('render.scheduledInGcal')}">${icon('i-clock')}${fmtDate(tk.date)} ${tk.start}</span>` : ''}
        ${cmtCount(tk) ? `<span title="${t('render.nComments', { n: cmtCount(tk) })}">${icon('i-msg')}${cmtCount(tk)}</span>` : ''}
        ${cardLinks(tk)}
      </span>
    </div>
  </div>`;
}

/** Checklist subtask di kartu (maks. 4, bisa langsung dicentang); sisanya lewat popover. */
const CARD_SUBS = 4;
function cardChecklist(tk) {
  const subs = realSubs(tk), more = subs.length - CARD_SUBS;
  return `<div class="tc-checks">${subs.slice(0, CARD_SUBS).map(s => `<button type="button" class="tc-check${s.done ? ' on' : ''}"
      draggable="false" title="${s.done ? t('render.markNotDone') : t('render.markDone')}"
     ${on('click', ['stop'], ['setSubDone', tk.id, s.id, !s.done])}><i>${s.done ? icon('i-check') : ''}</i><span>${esc(s.title)}</span></button>`).join('')}
    ${more > 0 ? `<button type="button" class="tc-more" draggable="false"${on('click', ['stop'], ['openSubPop', A.el, tk.id])}>${t('render.moreSubtasks', { n: more })}</button>` : ''}
  </div>`;
}
/** Tambah subtask dari kartu: tombol kecil → kolom ketik (Enter = tambah & lanjut, Esc/klik di luar = selesai). */
function cardAddSub(tk) {
  if (S.cardAdd === tk.id) return `<div class="tc-add-row"${on('click', ['stop'])}><i></i>
    <input class="tc-add-input" id="tcadd-${tk.id}" placeholder="${t('render.newSubtask')}" autocomplete="off" spellcheck="false" draggable="false"
     ${on('keydown', ['cardSubKey', A.event, tk.id])}${on('blur', ['cardSubBlur', A.el, tk.id])}></div>`;
  return `<button type="button" class="tc-add" draggable="false"${on('click', ['stop'], ['cardSubOpen', tk.id])}>${icon('i-plus')}${t('render.addSubtask')}</button>`;
}
/** Progres subtask: label + angka, lalu bar (hijau bila semua selesai). */
function cardProgress(tk) {
  const { n, d } = subStats(tk);
  return `<div class="tc-progress"><div class="tc-prog-head"><span>${t('render.progress')}</span><b>${d}/${n}</b></div>
    ${segBar(d, n, STATUS_COLOR[tk.status])}</div>`;
}

/** Link di kartu: 1 link → langsung buka; >1 → ikon + jumlah, klik memunculkan daftar. */
/** Attachment di kartu: satu ikon klip + jumlah (file + link). Klik → panel tab Attachment. */
const attCount = tk => getFiles(tk).length + getLinks(tk).length;
function cardLinks(tk) {
  const n = attCount(tk);
  if (!n) return '';
  return `<button type="button" class="tc-links" draggable="false" title="${t('render.nAttachments', { n })}"
   ${on('click', ['stop'], ['openForm', tk.id], ['setFormTab', 'links'])}>${icon('i-clip')}${n}</button>`;
}

function newItem() { S.view === 'rutin' ? openRecurForm() : openForm(); }
const cutText = (s, n) => { s = String(s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

function renderBoard() {
  const tasks = monthTasks();
  return `${monthBanner()}<div class="board">${STATUSES.map(s => {
    let list = tasks.filter(tk => tk.status === s);
    // urutan dari toolbar (js/ui.js); bawaan: kolom Selesai = baru diselesaikan dulu, lainnya = deadline terdekat
    if (s === 'Selesai' && S.sort === 'deadline') list.sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || ''));
    else list.sort(taskSorter(S.sort));
    const gh = s === 'To Do' ? recurMonthGhosts(viewMonth()) : [];
    return `<div class="col tinted" style="--pc:${STATUS_COLOR[s]}"${on('dragover', ['dragOver', A.event, A.el])}${on('dragleave', ['unclass', A.el, 'over'])}${on('drop', ['drop', A.event, A.el, s])}>
      <div class="col-head">${statusIcon(s)}${L(s)}<span class="n">${list.length}</span>
        <button${on('click', ['openForm', null, s])} title="${t('render.addTo', { status: L(s) })}">${icon('i-plus')}</button></div>
      <div class="col-cards">${list.map(card).join('')}${gh.map(recurGhostCard).join('')}</div>
      ${s === 'Selesai' ? `<div class="col-note">${S.q.trim() ? t('render.allMonths') : t('render.completedIn', { month: monthName(viewMonth()) })}</div>` :
        `<button class="add-new"${on('click', ['openForm', null, s])}>${icon('i-plus')}${t('render.add')}</button>`}
    </div>`;
  }).join('')}</div>`;
}

/* List: dikelompokkan per status, tiap grup bisa dilipat (tersimpan di perangkat ini). */
try { S.listFold = JSON.parse(localStorage.getItem('listFold')) || []; } catch (e) { S.listFold = []; }
function toggleGroup(status) {
  S.listFold = S.listFold.includes(status) ? S.listFold.filter(s => s !== status) : [...S.listFold, status];
  try { localStorage.setItem('listFold', JSON.stringify(S.listFold)); } catch (e) {}
  renderMain();
}
function renderList() {
  const list = monthTasks().sort(taskSorter(S.sort)); // urutan dari toolbar (js/ui.js)
  const gh = recurMonthGhosts(viewMonth());
  if (!list.length && !gh.length) return monthBanner() + `<div class="empty">${S.q.trim() ? t('render.noMatching') : t('render.noTasksIn', { month: monthName(viewMonth()) })}</div>`;
  const editing = $('#form').open && S.editing;
  const head = `<div class="lhead"><span>${t('render.task')}</span><span class="l-client">${t('render.client')}</span><span class="l-type">${t('render.type')}</span>
    <span class="l-due">${t('render.deadline')}</span><span class="l-meta">${t('render.progress')}</span><span class="l-prio">${t('render.priority')}</span><span></span></div>`;
  return `${monthBanner()}<div class="lgroups tlist">${head}${STATUSES.map(st => {
    const items = list.filter(tk => tk.status === st), folded = S.listFold.includes(st);
    if (!items.length && st === 'Selesai') return '';
    return `<section class="lgroup tinted${folded ? ' folded' : ''}" style="--pc:${STATUS_COLOR[st]}">
      <div class="lg-bar"><button class="lg-head"${on('click', ['toggleGroup', st])} aria-expanded="${!folded}">
        ${icon('i-chev-down')}${statusIcon(st)}<span>${esc(L(st))}</span><span class="n">${t('render.nTasks', { n: items.length })}</span></button>
        <button class="lg-plus"${on('click', ['openForm', null, st])} title="${t('render.addTaskTo', { status: esc(L(st)) })}">${icon('i-plus')}</button></div>
      ${folded ? '' : `<div class="lg-rows">${items.map(tk => listRow(tk, editing)).join('')}${st === 'To Do' ? gh.map(recurGhostRow).join('') : ''}
        <button class="lg-add"${on('click', ['openForm', null, st])}>${icon('i-plus')}${t('render.addTask')}</button></div>`}
    </section>`;
  }).join('')}</div>`;
}
const PRIO_PILL = { Tinggi: 'red', Sedang: 'yellow', Rendah: 'gray' };
function listRow(tk, editing) {
  const { n, d } = subStats(tk), sub = cutText((tk.notes || '').split('\n').find(x => x.trim()) || '', 90);
  return `<div class="lrow${active(tk) ? '' : ' done'}${editing === tk.id ? ' editing' : ''}" id="lr-${tk.id}"${on('click', ['openForm', tk.id])}>
    <span class="l-main">
      <span class="l-text"><span class="l-line"><span class="l-title">${esc(tk.title)}</span>${recurPill(recurFreqOf(tk))}</span>
        ${sub ? `<span class="l-sub">${esc(sub)}</span>` : ''}</span></span>
    <span class="l-client">${tk.client ? icon('i-folder') + `<span>${esc(tk.client)}</span>` : ''}</span>
    <span class="l-type">${tk.type ? `<span class="tag ${TYPE_TAG[tk.type] || 'gray'}">${esc(L(tk.type))}</span>` : ''}</span>
    <span class="l-due tc-foot">${dueInfo(tk)}</span>
    <span class="l-meta">${n ? `<span class="${d === n ? 'all' : ''}" title="${t('render.subtask')}">${icon('i-checks')}${d}/${n}</span>` : ''}${cmtCount(tk)
      ? `<span title="${t('render.comments')}">${icon('i-msg')}${cmtCount(tk)}</span>` : ''}${attCount(tk)
      ? `<span title="${t('render.nAttachments', { n: attCount(tk) })}">${icon('i-clip')}${attCount(tk)}</span>` : ''}</span>
    <span class="l-prio">${tk.priority ? `<span class="tag ${PRIO_PILL[tk.priority] || 'gray'}" title="${t('render.priority')}">${esc(L(tk.priority))}</span>` : ''}</span>
    <span class="menu-wrap l-more"${on('click', ['stop'])}><button type="button" class="btn icon" title="${t('render.options')}" aria-label="${t('render.taskOptions')}"
     ${on('click', ['listMenu', A.parent, tk.id])}>${icon('i-more')}</button></span>
  </div>`;
}
function listMenu(wrap, id) {
  const tk = taskById(id); if (!tk) return;
  openMenu(wrap, menuItem(icon('i-file'), t('render.menu.openDetails'), ['openForm', id])
    + menuItem(icon('i-checks'), t('render.addSubtask'), [['openForm', id], ['setFormTab', 'subs']])
    + menuItem(icon('i-check'), active(tk) ? t('render.markDone') : t('render.menu.reopen'), ['setStatus', id, active(tk) ? 'Selesai' : 'To Do'])
    + '<div class="menu-sep"></div>' + STATUSES.filter(st => st !== tk.status).map(st => menuItem(statusIcon(st), t('render.menu.moveTo', { status: L(st) }), ['setStatus', id, st])).join('')
    + '<div class="menu-sep"></div>' + menuItem(icon('i-trash'), t('render.menu.delete'), ['removeTask', id], 'danger'));
}

/* ---------- Kalender (Minggu / Bulan) ---------- */

const CAL_PX = 48; // tinggi 1 jam di view Minggu

/** Rentang tanggal yang tampil: Senin–Minggu (minggu) atau 6 baris penuh (bulan). */
function calRange() {
  const d = new Date(S.date + 'T00:00');
  const s = S.calMode === 'week' ? new Date(d) : new Date(d.getFullYear(), d.getMonth(), 1);
  s.setDate(s.getDate() - (s.getDay() + 6) % 7);
  const e = new Date(s); e.setDate(s.getDate() + (S.calMode === 'week' ? 6 : 41));
  return [s, e];
}
function daysFrom(s, n) { return Array.from({ length: n }, (_, i) => { const x = new Date(s); x.setDate(s.getDate() + i); return x; }); }

/** Semua item satu hari: blok berjam (tugas terjadwal + meeting) dan item seharian (deadline + event seharian). */
function dayItems(ds) {
  const P = calendarTaskParts(visible(), ds); // js/domain.js
  const fixEnd = (s, e) => (e && e > s ? e : hm(Math.min(toMin(s) + 60, 24 * 60 - 1)));
  return {
    timed: [
      ...P.timed.map(tk => ({ kind: 'task', t: tk, title: tk.title, start: tk.start, end: fixEnd(tk.start, tk.end) })),
      ...S.calEvents.filter(e => e.date === ds && !e.allDay).map(e => ({ kind: 'event', id: e.id, title: e.title, start: e.start, end: fixEnd(e.start, e.end) })),
      ...recurGhosts(ds).filter(r => r.start).map(r => ({ kind: 'ghost', r, title: r.title, start: r.start, end: fixEnd(r.start, r.end) })),
    ],
    allDay: [
      ...S.calEvents.filter(e => e.date === ds && e.allDay).map(e => ({ kind: 'event', id: e.id, title: e.title })),
      ...P.span.map(tk => ({ kind: 'span', t: tk, title: tk.title, ds })),
      ...P.deadline.map(tk => ({ kind: 'deadline', t: tk, title: tk.title })),
      ...recurGhosts(ds).filter(r => !r.start).map(r => ({ kind: 'ghost', r, title: r.title })),
    ],
  };
}

/** Atur blok yang bertabrakan jadi berdampingan (lane). */
function layoutLanes(items) {
  items.sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
  let cluster = [], lanes = [], maxEnd = '';
  const flush = () => { cluster.forEach(i => (i.n = lanes.length)); cluster = []; lanes = []; maxEnd = ''; };
  for (const it of items) {
    if (cluster.length && it.start >= maxEnd) flush();
    let l = lanes.findIndex(end => end <= it.start);
    if (l < 0) { l = lanes.length; lanes.push(it.end); } else lanes[l] = it.end;
    it.lane = l; cluster.push(it);
    if (it.end > maxEnd) maxEnd = it.end;
  }
  flush();
  return items;
}

function chip(it) {
  if (it.kind === 'ghost') return `<div class="chip-c ghost"${on('click', ['stop'], ['openRecurForm', it.r._id])}
    title="${t('render.ghostTitle', { label: esc(recurLabel(it.r)) })}"><span class="cc-t">${it.start ? it.start + ' ' : ''}${esc(it.title)}</span></div>`;
  if (it.kind === 'event') return `<div class="chip-c ev" title="${t('render.eventTitle', { title: esc(it.title) })}"${on('click', ['stop'], ['gevMenu', A.el, it.id])}><span class="cc-t">${it.start ? it.start + ' ' : ''}${esc(it.title)}</span></div>`;
  const tk = it.t;
  if (it.kind === 'deadline') {
    const late = active(tk) && tk.deadline < ymd(new Date());
    return `<div class="chip-c dl ${late ? 'late' : ''} ${active(tk) ? '' : 'done'}"${late ? '' : ` style="--c:${STATUS_COLOR[tk.status]}"`}${on('click', ['stop'], ['openForm', tk.id])}
      title="${t('render.deadlineTitle', { end: multiDay(tk) && tk.end ? tk.end : '', title: esc(tk.title), status: esc(L(tk.status)) })}">${icon('i-flag')}<span class="cc-t">${multiDay(tk) && tk.end ? t('render.untilTime', { time: tk.end }) + ' ' : ''}${esc(tk.title)}</span></div>`;
  }
  if (it.kind === 'span') return `<div class="chip-c span ${active(tk) ? '' : 'done'}" style="--c:${STATUS_COLOR[tk.status]}"${on('click', ['stop'], ['openForm', tk.id])}
      title="${t('render.spanTitle', { date: fmtDate(tk.date) + (tk.start ? ' ' + tk.start : ''), deadline: tk.deadline ? fmtDate(tk.deadline) + (multiDay(tk) && tk.end ? ' ' + tk.end : '') : '', title: esc(tk.title), status: esc(L(tk.status)) })}"><span class="cc-t">${it.ds === tk.date && tk.start ? tk.start + ' ' : ''}${esc(tk.title)}</span></div>`;
  return `<div class="chip-c ${active(tk) ? '' : 'done'}" style="--c:${STATUS_COLOR[tk.status]}"${on('click', ['stop'], ['openForm', tk.id])}>
    <span class="dot"></span><span class="cc-t">${it.start} ${esc(tk.title)}</span></div>`;
}

function renderCalendar() {
  const [s, e] = calRange();
  const cur = new Date(S.date + 'T00:00');
  const fmt = (d, o) => d.toLocaleDateString(LOCALE, o);
  const title = S.calMode === 'month' ? MONTHS[cur.getMonth()] + ' ' + cur.getFullYear()
    : s.getMonth() === e.getMonth() ? `${s.getDate()} – ${fmt(e, { day: 'numeric', month: 'long', year: 'numeric' })}`
    : `${fmt(s, { day: 'numeric', month: 'short' })} – ${fmt(e, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  return `<div class="cal-bar">
      <div class="seg">${[['week', t('render.week')], ['month', t('render.month')]].map(([k, l]) =>
        `<button class="${S.calMode === k ? 'on' : ''}"${on('click', ['setCalMode', k])}>${l}</button>`).join('')}</div>
      <div class="cal-title">${title}</div>
      <div class="cal-legend">
        <span><i style="background:var(--s-proses)"></i>${t('render.legendWork')}</span>
        <span><i class="lg-span"></i>${t('render.legendSpan')}</span>
        <span><i style="background:var(--t-blue)"></i>${t('render.gcal')}</span>
        <span>${icon('i-flag')}${t('render.deadline')}</span>
      </div>
    </div>
    ${S.calMode === 'week' ? weekView(s) : monthView(s, cur.getMonth())}`;
}

function weekView(s) {
  const days = daysFrom(s, 7), today = ymd(new Date());
  const data = days.map(d => dayItems(ymd(d)));
  let h0 = 7, h1 = 22; // perluas bila ada blok di luar jam ini
  data.forEach(x => x.timed.forEach(i => { h0 = Math.min(h0, Math.floor(toMin(i.start) / 60)); h1 = Math.max(h1, Math.ceil(toMin(i.end) / 60)); }));
  const now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes();
  const px = m => (m - h0 * 60) / 60 * CAL_PX;

  const head = days.map(d => `<div class="wk-day ${ymd(d) === today ? 'today' : ''}">
    <span class="num">${String(d.getDate()).padStart(2, '0')}</span><span class="wd">${DOW[(d.getDay() + 6) % 7]}</span></div>`).join('');
  const allDay = data.map(x => `<div class="wk-cell">${x.allDay.map(chip).join('')}</div>`).join('');
  const hours = Array.from({ length: h1 - h0 }, (_, i) => `<div style="top:${i * CAL_PX}px">${hm((h0 + i) * 60)}</div>`).join('');
  const cols = days.map((d, di) => {
    const ds = ymd(d);
    const blocks = layoutLanes(data[di].timed).map(it => {
      const top = px(toMin(it.start)), h = Math.max(px(toMin(it.end)) - top, 20);
      const pos = `top:${top + 2}px;height:${h - 4}px;left:calc(${it.lane} * (100% - 12px) / ${it.n} + 6px);width:calc((100% - 12px) / ${it.n} - ${it.n > 1 ? 4 : 0}px)`;
      if (it.kind === 'ghost') return `<div class="blk ghost" style="${pos}"${on('click', ['stop'], ['openRecurForm', it.r._id])}
        title="${t('render.ghostTitle', { label: esc(recurLabel(it.r)) })}"><b>${esc(it.title)}</b><span>${it.start}–${it.end}</span></div>`;
      if (it.kind === 'event') return `<div class="blk event" style="${pos}"${on('click', ['stop'], ['gevMenu', A.el, it.id])} title="${t('render.eventTitle', { title: esc(it.title) })}">
        <b>${esc(it.title)}</b><span>${it.start}–${it.end}</span></div>`;
      const tk = it.t;
      return `<div class="blk ${active(tk) ? '' : 'done'}" style="${pos};--c:${STATUS_COLOR[tk.status]}"${on('click', ['stop'], ['openForm', tk.id])}
        title="${esc(tk.title)} · ${esc(L(tk.status))}"><b>${esc(tk.title)}</b><span>${it.start}–${it.end}${tk.client ? ' · ' + esc(tk.client) : ''}</span></div>`;
    }).join('');
    const nowLine = ds === today && nowMin >= h0 * 60 && nowMin <= h1 * 60 ? `<div class="now" style="top:${px(nowMin)}px"></div>` : '';
    const wkend = d.getDay() === 0 || d.getDay() === 6;
    return `<div class="wk-col ${ds === today ? 'today' : ''}${wkend ? ' wkend' : ''}" data-date="${ds}"${on('click', ['slotClick', A.event, A.el])}>${blocks}${nowLine}</div>`;
  }).join('');

  return `<div class="wk"><div class="wk-in">
    <div class="wk-top"><div class="wk-row wk-head"><div></div>${head}</div>
    <div class="wk-row wk-allday"><div class="wk-gutter">${t('render.allDay')}</div>${allDay}</div></div>
    <div class="wk-row wk-body" data-h0="${h0}" style="height:${(h1 - h0) * CAL_PX}px; --px:${CAL_PX}px">
      <div class="wk-hours">${hours}</div>${cols}
    </div>
  </div></div>`;
}

function monthView(s, month) {
  const today = ymd(new Date());
  const cells = daysFrom(s, 42).map(d => {
    const ds = ymd(d), x = dayItems(ds);
    const items = [...x.allDay, ...x.timed.sort((a, b) => a.start.localeCompare(b.start))];
    const max = 3, more = items.length - max;
    return `<div class="mo-cell ${d.getMonth() !== month ? 'out' : ''} ${ds === today ? 'today' : ''}" ${on('click', ['openForm', null, null, { deadline: ds }])}
        title="${t('render.newTaskDue', { date: fmtDate(ds) })}">
      <button type="button" class="mo-num"${on('click', ['stop'], ['goWeek', ds])} title="${t('render.viewWeek')}">${d.getDate()}</button>
      ${items.slice(0, max).map(chip).join('')}
      ${more > 0 ? `<button type="button" class="more"${on('click', ['stop'], ['goWeek', ds])}>${t('render.more', { n: more })}</button>` : ''}
    </div>`;
  }).join('');
  return `<div class="mo"><div class="mo-in"><div class="mo-head">${DOW.map(d => `<div>${d}</div>`).join('')}</div>
    <div class="mo-grid">${cells}</div></div></div>`;
}

/** Klik slot kosong di view Minggu → tugas baru di jam itu (dibulatkan ke 30 menit). */
function slotClick(e, col) {
  const h0 = +$('.wk-body').dataset.h0;
  const y = e.clientY - col.getBoundingClientRect().top;
  const m = Math.min(h0 * 60 + Math.floor(y / CAL_PX * 2) * 30, 23 * 60);
  openForm(null, null, { date: col.dataset.date, start: hm(m), end: hm(Math.min(m + 60, 23 * 60 + 59)) });
}
function setCalMode(k) {
  S.calMode = k; S.scrollCal = true;
  try { localStorage.setItem('calMode', k); } catch (e) {}
  load();
}
function goWeek(ds) { S.date = ds; setCalMode('week'); }

/** Isi halaman Jadwal untuk S.date (dipakai renderToday & angka di sidebar agar selalu sama). */
function todayParts(tasks) {
  const { timed, run, due, backlog } = scheduleParts(tasks, S.date); // js/domain.js
  const ghosts = recurGhosts(S.date).filter(r => r.start);
  return { timed, run, due, ghosts, backlog, slots: S.events.length + timed.length + run.length + due.length + ghosts.length };
}
function renderToday() {
  const { timed, run, due, ghosts, backlog: rest } = todayParts(visible());
  const slots = [
    ...S.events.map(e => ({ sort: e.allDay ? '' : e.start, time: e.allDay ? t('render.allDay') : e.start + ' – ' + e.end,
      html: `<div class="ev"><div class="ev-main"><div class="tc-title">${esc(e.title)}</div><small>${t('render.gcal')}${e.location ? ' · ' + esc(e.location) : ''}</small></div>
        <button type="button" class="btn ev-add"${on('click', ['gevToTask', e.id])}>${icon('i-plus')}${t('render.makeTask')}</button></div>` })),
    ...timed.map(tk => ({ sort: tk.start, time: multiDay(tk) ? `${tk.start} → ${fmtDate(tk.deadline)}${tk.end ? ' ' + tk.end : ''}` : tk.start + ' – ' + tk.end, html: card(tk) })),
    // tugas beberapa hari yang sedang berlangsung (di antara tanggal jadwal dan deadline)
    ...run.map(tk => ({ sort: ' ', time: t('render.ongoing', { until: fmtDate(tk.deadline) + (tk.end ? ' ' + tk.end : '') }), html: card(tk) })),
    ...ghosts.map(r => ({ sort: r.start, time: r.start + (r.end ? ' – ' + r.end : ''),
      html: `<div class="tcard ghost-card rc-card ${RC_PILL[r.freq] ? RC_PILL[r.freq][0] : 'rc-ot'}"${on('click', ['openRecurForm', r._id])} title="${t('render.appearsOnBoard')}">
        <div class="tc-top"><span class="tc-client">${esc(r.client || t('render.noClient'))}</span>${recurPill(RC_PILL[r.freq] ? r.freq : 'other')}</div>
        <div class="tc-title">${esc(r.title)}</div><div class="tc-note">${esc(recurLabel(r))}</div></div>` })),
    // deadline di tanggal ini (tanpa jam kerja di hari yang sama) → tampil paling atas di jadwal, bukan di daftar samping
    ...due.map(tk => ({ sort: multiDay(tk) && tk.end ? tk.end : ' ', time: `<span class="slot-due">${icon('i-flag')}${t('render.deadline')}${multiDay(tk) && tk.end ? ' ' + tk.end : ''}</span>`, html: card(tk) })),
  ].sort((a, b) => a.sort.localeCompare(b.sort));
  const backlog = rest.sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
  return `<div class="two">
    <section>
      <div class="section-title">${S.date === ymd(new Date()) ? t('render.todaySchedule') : t('render.scheduleFor', { date: fmtDate(S.date) })}</div>
      ${slots.length ? slots.map(s => `<div class="slot"><div class="time">${s.time}</div><div>${s.html}</div></div>`).join('')
        : `<div class="empty">${t('render.nothingScheduled')}</div>`}
    </section>
    <section>
      <div class="section-title" title="${t('render.backlogTitle')}">${t('render.noWorkTime', { n: backlog.length })}</div>
      ${backlog.length ? `<div class="section-hint">${t('render.backlogHint')}</div>` : ''}
      <div class="stack">${backlog.length ? backlog.map(card).join('') : `<div class="empty">${t('render.allDone')}</div>`}</div>
    </section>
  </div>`;
}


/* ---------- Drag & drop ---------- */

// Cegah browser menavigasi/me-reload halaman saat kartu dilepas di luar kolom.
// (dragenter juga wajib di Safari; fase capture agar selalu kena lebih dulu)
['dragenter', 'dragover', 'drop'].forEach(ev =>
  window.addEventListener(ev, e => e.preventDefault(), true));

let dragId = null; // id tugas yang sedang diseret (pakai variabel, bukan dataTransfer teks, agar browser tak menganggapnya URL)
function drag(e, id, el) {
  dragId = id;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('application/x-task', id); // tipe khusus, bukan text/plain atau uri-list
  el.classList.add('dragging'); // el lewat A.el: dengan event delegation e.currentTarget adalah document
}
function dragOver(e, col) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; col.classList.add('over'); }
function drop(e, col, status) {
  e.preventDefault(); col.classList.remove('over');
  const tk = findTask(dragId); dragId = null;
  if (tk && tk.status !== status) setStatus(tk.id, status);
}

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
// kolom cari di sidebar (#q) & di toolbar (#tq) selalu sama isinya
actions({ setQuery: v => { S.q = v; for (const el of [$('#q'), $('#tq')]) if (el && el !== document.activeElement) el.value = v; renderMain(); } });
actions({ drag, dragOver, drop, goWeek, listMenu, newItem, setCalMode, slotClick, toggleGroup });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { setHTML, render, renderMain, dueInfo, tags, recurFreqOf, card, cardChecklist, cardAddSub, cardProgress, cardLinks, newItem, renderBoard, toggleGroup, renderList, listRow, listMenu, calRange, daysFrom, dayItems, layoutLanes, chip, renderCalendar, weekView, monthView, slotClick, setCalMode, goWeek, todayParts, renderToday, drag, dragOver, drop, RC_PILL, recurPill, CARD_SUBS, attCount, cutText, PRIO_PILL, CAL_PX, dragId };
expose({ setHTML: () => setHTML, render: () => render, renderMain: () => renderMain, dueInfo: () => dueInfo, tags: () => tags, recurFreqOf: () => recurFreqOf, card: () => card, cardChecklist: () => cardChecklist, cardAddSub: () => cardAddSub, cardProgress: () => cardProgress, cardLinks: () => cardLinks, newItem: () => newItem, renderBoard: () => renderBoard, toggleGroup: () => toggleGroup, renderList: () => renderList, listRow: () => listRow, listMenu: () => listMenu, calRange: () => calRange, daysFrom: () => daysFrom, dayItems: () => dayItems, layoutLanes: () => layoutLanes, chip: () => chip, renderCalendar: () => renderCalendar, weekView: () => weekView, monthView: () => monthView, slotClick: () => slotClick, setCalMode: () => setCalMode, goWeek: () => goWeek, todayParts: () => todayParts, renderToday: () => renderToday, drag: () => drag, dragOver: () => dragOver, drop: () => drop, RC_PILL: () => RC_PILL, recurPill: () => recurPill, CARD_SUBS: () => CARD_SUBS, attCount: () => attCount, cutText: () => cutText, PRIO_PILL: () => PRIO_PILL, CAL_PX: () => CAL_PX, dragId: () => dragId });
