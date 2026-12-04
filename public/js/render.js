/* ---------- Render ---------- */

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
  const clients = S.clients = [...new Set([...(S.clientNames || []), ...S.tasks.map(t => t.client), ...(DB.briefs || []).map(b => b.client)].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));

  setHTML($('#nav'), Object.entries(VIEWS).map(([k, [label, ic]]) =>
    `<button class="nav-item ${S.view === k && !S.ws && !S.wsWant ? 'on' : ''}" onclick="setView('${k}')" title="${label}">${icon(ic)}<span class="lbl">${label}</span>
      ${k === 'board' ? `<span class="count">${S.tasks.filter(active).length}</span>` : ''}
      ${k === 'today' ? `<span class="count">${S.events.length + S.tasks.filter(t => t.date === S.date && t.start).length}</span>` : ''}
    </button>`).join(''));

  setHTML($('#clientNav'),
    `<button class="nav-item ${!S.client && !S.ws && !S.wsWant ? 'on' : ''}" onclick="setClient('')" title="Semua Proyek">${icon('i-grid')}<span class="lbl">Semua Proyek</span></button>` +
    clients.map((c, i) => `<button class="nav-item ${S.client === c && !S.ws && !S.wsWant ? 'on' : ''}" onclick="setClient(S.clients[${i}])" title="${esc(c)}">${icon('i-folder')}
      <span class="lbl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c)}</span>
      <span class="count">${S.tasks.filter(t => t.client === c && active(t)).length}</span></button>`).join(''));

  setHTML($('#seg'), Object.entries(VIEWS).filter(([k]) => k !== 'brief').map(([k, [label, ic]]) =>
    `<button class="${S.view === k ? 'on' : ''}" onclick="setView('${k}')">${icon(ic)}<span>${label}</span></button>`).join(''));
  $('#crumbRoot').textContent = 'Tugas';
  $('#crumb').textContent = VIEWS[S.view][0];
  $('#crumb').classList.remove('renamable'); $('#crumb').title = '';
  $('#title').textContent = S.client || 'Semua Proyek';
  $('#datenav').style.display = ['today', 'calendar'].includes(S.view) ? '' : 'none';
  renderMonthNav();
  $('#newBtnLabel').textContent = S.view === 'rutin' ? 'Tugas Rutin Baru' : S.view === 'brief' ? 'Brief Baru' : 'Tugas Baru';
  renderWsNav(); wsHead();
  renderMain();
  if (!S.ws && ['today', 'calendar'].includes(S.view)) gevFetch(S.date); // event Google (js/gcal.js); sudah ada → tidak ambil ulang
}

function renderMain() {
  if (S.ws) return setHTML($('#view'), renderWs()); // ruang kerja bersama (js/ws-ui.js)
  if (S.wsWant) return setHTML($('#view'), skeleton()); // reload di ruang kerja: tunggu datanya, jangan kedipkan Board
  const prevScroll = $('.wk')?.scrollTop; // pertahankan posisi gulir saat data dimuat ulang
  setHTML($('#view'), (['today', 'calendar'].includes(S.view) ? gcalBanner() : '') + { board: renderBoard, list: renderList, calendar: renderCalendar, today: renderToday, rutin: renderRecur, brief: renderBrief }[S.view]());
  if ($('.wk') && prevScroll && !S.scrollCal) $('.wk').scrollTop = prevScroll;
  if (S.view === 'calendar' && S.scrollCal) { // gulir ke jam 08:00 saat pertama dibuka
    S.scrollCal = false;
    const body = $('.wk-body');
    if (body) $('.wk').scrollTop = body.offsetTop + (8 - +body.dataset.h0) * CAL_PX - $('.wk-top').offsetHeight - 8;
  }
}

function dueInfo(t) {
  if (!t.deadline) return '';
  const today = ymd(new Date());
  const cls = active(t) && t.deadline < today ? 'late' : active(t) && t.deadline === today ? 'soon' : '';
  const txt = cls === 'late' ? 'Telat · ' + fmtDate(t.deadline) : cls === 'soon' ? 'Hari ini' : fmtDate(t.deadline);
  return `<span class="${cls}" title="Deadline">${icon('i-flag')}${txt}</span>`;
}

function tags(t) {
  return `<div class="tags">
    ${t.type ? `<span class="tag ${TYPE_TAG[t.type] || 'gray'}">${esc(t.type)}</span>` : ''}
    ${t.priority === 'Tinggi' ? '<span class="tag red">Prioritas tinggi</span>' : ''}
    ${t.priority === 'Rendah' ? '<span class="tag gray">Prioritas rendah</span>' : ''}
  </div>`;
}

/** Tugas rutin: 'weekly' | 'monthly' (dari tugasnya, atau dari template untuk tugas lama). */
function recurFreqOf(t) {
  if (!t.recur) return '';
  const r = t.recurFreq || (recurById(t.recur) || {}).freq;
  return r === 'weekly' || r === 'monthly' ? r : 'other';
}
const RC_PILL = { weekly: ['rc-wk', 'Mingguan'], monthly: ['rc-mo', 'Bulanan'], other: ['rc-ot', 'Rutin'] };
const recurPill = f => f ? `<span class="rc-pill ${RC_PILL[f][0]}" title="Tugas rutin ${RC_PILL[f][1].toLowerCase()}">${RC_PILL[f][1]}</span>` : '';
function card(t) {
  const editing = S.editing === t.id && $('#form').open && $('#form').classList.contains('sheet');
  const live = active(t), note = live && (t.notes || '').trim(), { n } = subStats(t);
  const adding = S.cardAdd === t.id; // sedang mengetik subtask baru di kartu → kartu tak bisa diseret dulu
  const rf = recurFreqOf(t);
  return `<div id="card-${t.id}" class="tcard ${live ? '' : 'done'} ${editing ? 'editing' : ''}${adding ? ' adding' : ''}${rf ? ' rc-card ' + RC_PILL[rf][0] : ''}" draggable="${!adding}" ondragstart="drag(event,'${t.id}')"
      ondragend="this.classList.remove('dragging')" onclick="openForm('${t.id}')">
    <div class="tc-top"><span class="tc-client">${esc(t.client || 'Tanpa klien')}</span>${recurPill(rf)}${t.priority
      ? `<span class="tc-prio" title="Prioritas ${esc(t.priority)}">${prioIcon(t.priority)}</span>` : ''}</div>
    <div class="tc-title">${esc(t.title)}</div>
    ${note ? `<div class="tc-note">${esc(note)}</div>` : ''}
    ${live && n ? cardChecklist(t) : ''}
    ${live && (n || adding) ? cardAddSub(t) : ''}
    ${n ? cardProgress(t) : ''}
    <div class="tc-foot">
      ${t.type ? `<span class="tag ${TYPE_TAG[t.type] || 'gray'}">${esc(t.type)}</span>` : ''}
      ${live && !n && !adding ? `<button type="button" class="tc-add-mini" draggable="false" title="Tambah subtask"
        onclick="event.stopPropagation(); cardSubOpen('${t.id}')">${icon('i-plus')}Subtask</button>` : ''}
      <span class="tc-meta">
        ${dueInfo(t)}
        ${t.date && t.start ? `<span title="Dijadwalkan di Google Calendar">${icon('i-clock')}${fmtDate(t.date)} ${t.start}</span>` : ''}
        ${cmtCount(t) ? `<span title="${cmtCount(t)} komentar">${icon('i-msg')}${cmtCount(t)}</span>` : ''}
        ${cardLinks(t)}
      </span>
    </div>
  </div>`;
}

/** Checklist subtask di kartu (maks. 4, bisa langsung dicentang); sisanya lewat popover. */
const CARD_SUBS = 4;
function cardChecklist(t) {
  const subs = realSubs(t), more = subs.length - CARD_SUBS;
  return `<div class="tc-checks">${subs.slice(0, CARD_SUBS).map(s => `<button type="button" class="tc-check${s.done ? ' on' : ''}"
      draggable="false" title="${s.done ? 'Tandai belum selesai' : 'Tandai selesai'}"
      onclick="event.stopPropagation(); setSubDone('${t.id}', '${s.id}', ${!s.done})"><i>${s.done ? icon('i-check') : ''}</i><span>${esc(s.title)}</span></button>`).join('')}
    ${more > 0 ? `<button type="button" class="tc-more" draggable="false" onclick="event.stopPropagation(); openSubPop(this, '${t.id}')">+${more} subtask lagi</button>` : ''}
  </div>`;
}
/** Tambah subtask dari kartu: tombol kecil → kolom ketik (Enter = tambah & lanjut, Esc/klik di luar = selesai). */
function cardAddSub(t) {
  if (S.cardAdd === t.id) return `<div class="tc-add-row" onclick="event.stopPropagation()"><i></i>
    <input class="tc-add-input" id="tcadd-${t.id}" placeholder="Subtask baru…" autocomplete="off" spellcheck="false" draggable="false"
      onkeydown="cardSubKey(event, '${t.id}')" onblur="cardSubBlur(this, '${t.id}')"></div>`;
  return `<button type="button" class="tc-add" draggable="false" onclick="event.stopPropagation(); cardSubOpen('${t.id}')">${icon('i-plus')}Tambah subtask</button>`;
}
/** Progres subtask: label + angka, lalu bar (hijau bila semua selesai). */
function cardProgress(t) {
  const { n, d } = subStats(t);
  return `<div class="tc-progress"><div class="tc-prog-head"><span>Progres</span><b>${d}/${n}</b></div>
    ${segBar(d, n, STATUS_COLOR[t.status])}</div>`;
}

/** Link di kartu: 1 link → langsung buka; >1 → ikon + jumlah, klik memunculkan daftar. */
/** Attachment di kartu: satu ikon klip + jumlah (file + link), sama seperti di Brief. Klik → panel tab Attachment. */
const attCount = t => getFiles(t).length + getLinks(t).length;
function cardLinks(t) {
  const n = attCount(t);
  if (!n) return '';
  return `<button type="button" class="tc-links" draggable="false" title="${n} attachment"
    onclick="event.stopPropagation(); openForm('${t.id}'); setFormTab('links')">${icon('i-clip')}${n}</button>`;
}

function renderBoard() {
  const tasks = monthTasks();
  return `${monthBanner()}<div class="board">${boardBriefCol()}${STATUSES.map(s => {
    let list = tasks.filter(t => t.status === s);
    if (s === 'Selesai') list.sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || ''));
    else list.sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
    const gh = s === 'To Do' ? recurMonthGhosts(viewMonth()) : [];
    return `<div class="col" ondragover="dragOver(event,this)" ondragleave="this.classList.remove('over')" ondrop="drop(event,this,'${s}')">
      <div class="col-head">${statusIcon(s)}${s}<span class="n">${list.length}</span>
        <button onclick="openForm(null,'${s}')" title="Tambah di ${s}">${icon('i-plus')}</button></div>
      <div class="col-cards">${list.map(card).join('')}${gh.map(recurGhostCard).join('')}</div>
      ${s === 'Selesai' ? `<div class="col-note">${S.q.trim() ? 'Semua bulan' : 'Diselesaikan ' + monthName(viewMonth())}</div>` :
        `<button class="add-new" onclick="openForm(null,'${s}')">${icon('i-plus')}Tambah</button>`}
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
  const list = monthTasks().sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
  const gh = recurMonthGhosts(viewMonth());
  if (!list.length && !gh.length) return monthBanner() + `<div class="empty">${S.q.trim() ? 'Tidak ada tugas yang cocok.' : 'Belum ada tugas di ' + monthName(viewMonth()) + '.'}</div>`;
  const editing = $('#form').open && S.editing;
  return `${monthBanner()}<div class="lgroups tlist">${STATUSES.map(st => {
    const items = list.filter(t => t.status === st), folded = S.listFold.includes(st);
    if (!items.length && st === 'Selesai') return '';
    return `<section class="lgroup${folded ? ' folded' : ''}">
      <div class="lg-bar"><button class="lg-head" onclick="toggleGroup('${esc(st)}')" aria-expanded="${!folded}">
        ${icon('i-chev-down')}${statusIcon(st)}<span>${esc(st)}</span><span class="n">${items.length} tugas</span></button>
        <button class="lg-plus" onclick="openForm(null, '${esc(st)}')" title="Tambah tugas di ${esc(st)}">${icon('i-plus')}</button></div>
      ${folded ? '' : `<div class="lg-rows">${items.map(t => listRow(t, editing)).join('')}${st === 'To Do' ? gh.map(recurGhostRow).join('') : ''}
        <button class="lg-add" onclick="openForm(null, '${esc(st)}')">${icon('i-plus')}Tambah tugas</button></div>`}
    </section>`;
  }).join('')}</div>`;
}
const PRIO_PILL = { Tinggi: 'red', Sedang: 'yellow', Rendah: 'gray' };
function listRow(t, editing) {
  const { n, d } = subStats(t), sub = cutText((t.notes || '').split('\n').find(x => x.trim()) || '', 90);
  return `<div class="lrow${active(t) ? '' : ' done'}${editing === t.id ? ' editing' : ''}" id="lr-${t.id}" onclick="openForm('${t.id}')">
    <span class="l-main">
      <span class="l-text"><span class="l-line"><span class="l-title">${esc(t.title)}</span>${recurPill(recurFreqOf(t))}</span>
        ${sub ? `<span class="l-sub">${esc(sub)}</span>` : ''}</span></span>
    <span class="l-client">${t.client ? icon('i-folder') + `<span>${esc(t.client)}</span>` : ''}</span>
    <span class="l-type">${t.type ? `<span class="tag ${TYPE_TAG[t.type] || 'gray'}">${esc(t.type)}</span>` : ''}</span>
    <span class="l-due tc-foot">${dueInfo(t)}</span>
    <span class="l-meta">${n ? `<span class="${d === n ? 'all' : ''}" title="Subtask">${icon('i-checks')}${d}/${n}</span>` : ''}${cmtCount(t)
      ? `<span title="Komentar">${icon('i-msg')}${cmtCount(t)}</span>` : ''}${attCount(t)
      ? `<span title="${attCount(t)} attachment">${icon('i-clip')}${attCount(t)}</span>` : ''}</span>
    <span class="l-prio">${t.priority ? `<span class="tag ${PRIO_PILL[t.priority] || 'gray'}" title="Prioritas">${esc(t.priority)}</span>` : ''}</span>
    <span class="menu-wrap l-more" onclick="event.stopPropagation()"><button type="button" class="btn icon" title="Opsi" aria-label="Opsi tugas"
      onclick="listMenu(this.parentNode, '${t.id}')">${icon('i-more')}</button></span>
  </div>`;
}
function listMenu(wrap, id) {
  const t = taskById(id); if (!t) return;
  openMenu(wrap, menuItem(icon('i-file'), 'Buka detail', `openForm('${id}')`)
    + menuItem(icon('i-checks'), 'Tambah subtask', `openForm('${id}'); setFormTab('subs')`)
    + menuItem(icon('i-check'), active(t) ? 'Tandai selesai' : 'Buka lagi (To Do)', `setStatus('${id}', '${active(t) ? 'Selesai' : 'To Do'}')`)
    + '<div class="menu-sep"></div>' + STATUSES.filter(st => st !== t.status).map(st => menuItem(statusIcon(st), 'Pindah ke ' + st, `setStatus('${id}', '${st}')`)).join('')
    + '<div class="menu-sep"></div>' + menuItem(icon('i-trash'), 'Hapus', `removeTask('${id}')`, 'danger'));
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
  const tasks = visible();
  const fixEnd = (s, e) => (e && e > s ? e : hm(Math.min(toMin(s) + 60, 24 * 60 - 1)));
  return {
    timed: [
      ...tasks.filter(t => t.date === ds && t.start && !multiDay(t)).map(t => ({ kind: 'task', t, title: t.title, start: t.start, end: fixEnd(t.start, t.end) })),
      ...S.calEvents.filter(e => e.date === ds && !e.allDay).map(e => ({ kind: 'event', id: e.id, title: e.title, start: e.start, end: fixEnd(e.start, e.end) })),
      ...recurGhosts(ds).filter(r => r.start).map(r => ({ kind: 'ghost', r, title: r.title, start: r.start, end: fixEnd(r.start, r.end) })),
    ],
    allDay: [
      ...S.calEvents.filter(e => e.date === ds && e.allDay).map(e => ({ kind: 'event', id: e.id, title: e.title })),
      // rentang kerja: jadwal (tanggal + jam mulai) → deadline (tanggal + jam selesai). Hari mulai & hari di antaranya
      // (juga hari jadwal tanpa jam) tampil sebagai "sedang dikerjakan"; hari deadline memakai chip deadline.
      ...tasks.filter(t => t.date && t.date <= ds && (t.date === ds ? !t.start || multiDay(t) : t.deadline && ds < t.deadline))
        .map(t => ({ kind: 'span', t, title: t.title, ds })),
      ...tasks.filter(t => t.deadline === ds).map(t => ({ kind: 'deadline', t, title: t.title })),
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
  if (it.kind === 'ghost') return `<div class="chip-c ghost" onclick="event.stopPropagation(); openRecurForm('${it.r._id}')"
    title="Tugas rutin (akan muncul otomatis) · ${esc(recurLabel(it.r))}"><span class="cc-t">${it.start ? it.start + ' ' : ''}${esc(it.title)}</span></div>`;
  if (it.kind === 'event') return `<div class="chip-c ev" title="${esc(it.title)} · Google Calendar — klik untuk jadikan tugas" onclick="event.stopPropagation(); gevMenu(this, '${esc(it.id)}')"><span class="cc-t">${it.start ? it.start + ' ' : ''}${esc(it.title)}</span></div>`;
  const t = it.t;
  if (it.kind === 'deadline') {
    const late = active(t) && t.deadline < ymd(new Date());
    return `<div class="chip-c dl ${late ? 'late' : ''} ${active(t) ? '' : 'done'}"${late ? '' : ` style="--c:${STATUS_COLOR[t.status]}"`} onclick="event.stopPropagation(); openForm('${t.id}')"
      title="Deadline${multiDay(t) && t.end ? ' ' + t.end : ''} · ${esc(t.title)} · ${esc(t.status)}">${icon('i-flag')}<span class="cc-t">${multiDay(t) && t.end ? 's.d. ' + t.end + ' ' : ''}${esc(t.title)}</span></div>`;
  }
  if (it.kind === 'span') return `<div class="chip-c span ${active(t) ? '' : 'done'}" style="--c:${STATUS_COLOR[t.status]}" onclick="event.stopPropagation(); openForm('${t.id}')"
      title="Dikerjakan ${fmtDate(t.date)}${t.start ? ' ' + t.start : ''}${t.deadline ? ' – deadline ' + fmtDate(t.deadline) + (multiDay(t) && t.end ? ' ' + t.end : '') : ''} · ${esc(t.title)} · ${esc(t.status)}"><span class="cc-t">${it.ds === t.date && t.start ? t.start + ' ' : ''}${esc(t.title)}</span></div>`;
  return `<div class="chip-c ${active(t) ? '' : 'done'}" style="--c:${STATUS_COLOR[t.status]}" onclick="event.stopPropagation(); openForm('${t.id}')">
    <span class="dot"></span><span class="cc-t">${it.start} ${esc(t.title)}</span></div>`;
}

function renderCalendar() {
  const [s, e] = calRange();
  const cur = new Date(S.date + 'T00:00');
  const fmt = (d, o) => d.toLocaleDateString('id-ID', o);
  const title = S.calMode === 'month' ? MONTHS[cur.getMonth()] + ' ' + cur.getFullYear()
    : s.getMonth() === e.getMonth() ? `${s.getDate()} – ${fmt(e, { day: 'numeric', month: 'long', year: 'numeric' })}`
    : `${fmt(s, { day: 'numeric', month: 'short' })} – ${fmt(e, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  return `<div class="cal-bar">
      <div class="seg">${[['week', 'Minggu'], ['month', 'Bulan']].map(([k, l]) =>
        `<button class="${S.calMode === k ? 'on' : ''}" onclick="setCalMode('${k}')">${l}</button>`).join('')}</div>
      <div class="cal-title">${title}</div>
      <div class="cal-legend">
        <span><i style="background:var(--s-proses)"></i>Jadwal kerja</span>
        <span><i class="lg-span"></i>Dikerjakan s.d. deadline</span>
        <span><i style="background:var(--t-blue)"></i>Google Calendar</span>
        <span>${icon('i-flag')}Deadline</span>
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
      if (it.kind === 'ghost') return `<div class="blk ghost" style="${pos}" onclick="event.stopPropagation(); openRecurForm('${it.r._id}')"
        title="Tugas rutin (akan muncul otomatis) · ${esc(recurLabel(it.r))}"><b>${esc(it.title)}</b><span>${it.start}–${it.end}</span></div>`;
      if (it.kind === 'event') return `<div class="blk event" style="${pos}" onclick="event.stopPropagation(); gevMenu(this, '${esc(it.id)}')" title="${esc(it.title)} · Google Calendar — klik untuk jadikan tugas">
        <b>${esc(it.title)}</b><span>${it.start}–${it.end}</span></div>`;
      const t = it.t;
      return `<div class="blk ${active(t) ? '' : 'done'}" style="${pos};--c:${STATUS_COLOR[t.status]}" onclick="event.stopPropagation(); openForm('${t.id}')"
        title="${esc(t.title)} · ${esc(t.status)}"><b>${esc(t.title)}</b><span>${it.start}–${it.end}${t.client ? ' · ' + esc(t.client) : ''}</span></div>`;
    }).join('');
    const nowLine = ds === today && nowMin >= h0 * 60 && nowMin <= h1 * 60 ? `<div class="now" style="top:${px(nowMin)}px"></div>` : '';
    const wkend = d.getDay() === 0 || d.getDay() === 6;
    return `<div class="wk-col ${ds === today ? 'today' : ''}${wkend ? ' wkend' : ''}" data-date="${ds}" onclick="slotClick(event, this)">${blocks}${nowLine}</div>`;
  }).join('');

  return `<div class="wk"><div class="wk-in">
    <div class="wk-top"><div class="wk-row wk-head"><div></div>${head}</div>
    <div class="wk-row wk-allday"><div class="wk-gutter">Seharian</div>${allDay}</div></div>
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
    return `<div class="mo-cell ${d.getMonth() !== month ? 'out' : ''} ${ds === today ? 'today' : ''}" onclick="openForm(null, null, { deadline: '${ds}' })"
        title="Klik untuk tugas baru dengan deadline ${fmtDate(ds)}">
      <button type="button" class="mo-num" onclick="event.stopPropagation(); goWeek('${ds}')" title="Lihat minggu ini">${d.getDate()}</button>
      ${items.slice(0, max).map(chip).join('')}
      ${more > 0 ? `<button type="button" class="more" onclick="event.stopPropagation(); goWeek('${ds}')">+${more} lagi</button>` : ''}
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

function renderToday() {
  const tasks = visible();
  const slots = [
    ...S.events.map(e => ({ sort: e.allDay ? '' : e.start, time: e.allDay ? 'Seharian' : e.start + ' – ' + e.end,
      html: `<div class="ev"><div class="ev-main"><div class="tc-title">${esc(e.title)}</div><small>Google Calendar${e.location ? ' · ' + esc(e.location) : ''}</small></div>
        <button type="button" class="btn ev-add" onclick="gevToTask('${esc(e.id)}')">${icon('i-plus')}Jadikan tugas</button></div>` })),
    ...tasks.filter(t => t.date === S.date && t.start)
      .map(t => ({ sort: t.start, time: multiDay(t) ? `${t.start} → ${fmtDate(t.deadline)}${t.end ? ' ' + t.end : ''}` : t.start + ' – ' + t.end, html: card(t) })),
    // tugas beberapa hari yang sedang berlangsung (di antara tanggal jadwal dan deadline)
    ...tasks.filter(t => active(t) && multiDay(t) && t.date < S.date && S.date < t.deadline)
      .map(t => ({ sort: ' ', time: `Berlangsung<br><small>s.d. ${fmtDate(t.deadline)}${t.end ? ' ' + t.end : ''}</small>`, html: card(t) })),
    ...recurGhosts(S.date).filter(r => r.start).map(r => ({ sort: r.start, time: r.start + (r.end ? ' – ' + r.end : ''),
      html: `<div class="tcard ghost-card rc-card ${RC_PILL[r.freq] ? RC_PILL[r.freq][0] : 'rc-ot'}" onclick="openRecurForm('${r._id}')" title="Muncul otomatis di Board saat jadwalnya tiba">
        <div class="tc-top"><span class="tc-client">${esc(r.client || 'Tanpa klien')}</span>${recurPill(RC_PILL[r.freq] ? r.freq : 'other')}</div>
        <div class="tc-title">${esc(r.title)}</div><div class="tc-note">${esc(recurLabel(r))}</div></div>` })),
    // deadline di tanggal ini (tanpa jam kerja di hari yang sama) → tampil paling atas di jadwal, bukan di daftar samping
    ...tasks.filter(t => active(t) && t.deadline === S.date && !(t.date === S.date && t.start))
      .map(t => ({ sort: multiDay(t) && t.end ? t.end : ' ', time: `<span class="slot-due">${icon('i-flag')}Deadline${multiDay(t) && t.end ? ' ' + t.end : ''}</span>`, html: card(t) })),
  ].sort((a, b) => a.sort.localeCompare(b.sort));
  const backlog = tasks.filter(t => active(t) && !(t.date === S.date && t.start) && t.deadline !== S.date
      && !(multiDay(t) && t.date < S.date && S.date < t.deadline))
    .sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
  return `<div class="two">
    <section>
      <div class="section-title">Jadwal ${S.date === ymd(new Date()) ? 'hari ini' : fmtDate(S.date)}</div>
      ${slots.length ? slots.map(s => `<div class="slot"><div class="time">${s.time}</div><div>${s.html}</div></div>`).join('')
        : '<div class="empty">Belum ada jadwal. Klik tugas di samping lalu isi jam kerjanya.</div>'}
    </section>
    <section>
      <div class="section-title" title="Tugas yang belum diberi tanggal & jam kerja. Deadline = kapan harus selesai; jadwal = kapan Anda mengerjakannya.">Belum ada jam kerja (${backlog.length})</div>
      ${backlog.length ? '<div class="section-hint">Buka tugas lalu isi <b>Jadwal</b> (tanggal + jam) agar masuk ke jadwal di samping.</div>' : ''}
      <div class="stack">${backlog.length ? backlog.map(card).join('') : '<div class="empty">Semua tugas sudah beres 🎉</div>'}</div>
    </section>
  </div>`;
}


/* ---------- Drag & drop ---------- */

// Cegah browser menavigasi/me-reload halaman saat kartu dilepas di luar kolom.
// (dragenter juga wajib di Safari; fase capture agar selalu kena lebih dulu)
['dragenter', 'dragover', 'drop'].forEach(ev =>
  window.addEventListener(ev, e => e.preventDefault(), true));

let dragId = null; // id tugas yang sedang diseret (pakai variabel, bukan dataTransfer teks, agar browser tak menganggapnya URL)
function drag(e, id) {
  dragId = id;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('application/x-task', id); // tipe khusus, bukan text/plain atau uri-list
  e.currentTarget.classList.add('dragging');
}
function dragOver(e, col) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; col.classList.add('over'); }
function drop(e, col, status) {
  e.preventDefault(); col.classList.remove('over');
  const t = find(dragId); dragId = null;
  if (t && t.status !== status) setStatus(t.id, status);
}
