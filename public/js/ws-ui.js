/* ---------- Ruang kerja bersama: tampilan ----------
   Sidebar "Ruang Kerja" → tabel laporan per periode (dikelompokkan per status) → panel item (simpan otomatis).
   Semua perubahan lewat wsMutate (js/ws.js). Pembaca (viewer) hanya melihat. */

S.ws = null; S.wsReport = {}; S.wsPic = ''; S.rEditing = null;
// halaman terakhir sebelum reload (disimpan saveNav di js/ui.js); ruang kerja dibuka setelah datanya termuat
try { const n = JSON.parse(localStorage.getItem('dt:nav')) || {};
  if (VIEWS[n.view]) S.view = n.view;
  if (typeof n.client === 'string') S.client = n.client;
  S.wsWant = n.ws || ''; } catch (e) { S.wsWant = ''; }
SELECT_OPTIONS.rstatus = RSTATUS;
SELECT_OPTIONS.wsPic = () => ['', ...wsPics()];
/** Semua nama PIC di laporan yang sedang dibuka (untuk filter). */
function wsPics() {
  const rep = S.ws && curReport(S.ws);
  return rep ? [...new Set(wsItems(S.ws, rep._id).flatMap(i => i.pic || []))].sort((a, b) => a.localeCompare(b)) : [];
}
try { S.wsReport = JSON.parse(localStorage.getItem('wsReport')) || {}; } catch (e) {}

const curReport = ws => {
  const reps = wsReports(ws), want = S.wsReport[ws];
  return reps.find(r => r._id === want) || reps[reps.length - 1] || null;
};
function wsPickReport(id, ws = S.ws) {
  S.wsReport[ws] = id; S.wsPic = '';
  try { localStorage.setItem('wsReport', JSON.stringify(S.wsReport)); } catch (e) {}
  if (S.ws === ws) render();
}
function openWs(ws) {
  if ($('#form').open) $('#form').close();
  if ($('#rForm').open) $('#rForm').close();
  S.ws = ws; S.wsWant = ''; S.wsPic = ''; toggleSide(false); saveNav(); render();
}
/** Dipanggil mesin sinkron setiap ada perubahan (lokal / dari anggota lain). */
function wsChanged(ws, id, remote) {
  if (id === 'info' || (id || '').startsWith('m:') || !S.ws) renderWsNav();
  if (S.ws !== ws) return;
  const cmt = (id || '').startsWith('c:'), card = (id || '').startsWith('m:');
  clearTimeout(wsChanged.t);
  wsChanged.t = setTimeout(() => {
    render();
    if (S.rEditing === id) rFormSync(remote);
    else if ((cmt || card) && $('#rForm').open) renderRActivity(); // komentar baru / nama anggota berubah
  }, remote ? 30 : 0);
}

/* --- sidebar --- */
function renderWsNav() {
  const el = $('#wsNav'); if (!el) return;
  $('#wsLabel').style.display = encKey ? '' : 'none';
  if (!encKey) return setHTML(el, '');
  if (WS.missing) return setHTML(el, `<div class="hint lbl ws-hint">Jalankan <b>supabase/workspaces.sql</b> di Supabase untuk mengaktifkan ruang kerja bersama.</div>`);
  setHTML(el, WS.ids.map(w => {
    const n = wsAll(w, 'ritem').filter(i => i.report === (curReport(w) || {})._id && i.status !== 'Complete').length;
    return `<button class="nav-item ${(S.ws || S.wsWant) === w ? 'on' : ''}" onclick="openWs('${w}')" title="${esc(wsName(w))}">${icon('i-users')}
      <span class="lbl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(wsName(w))}</span>
      <span class="count">${WS.role[w] === 'viewer' ? icon('i-eye') : n || ''}</span></button>`;
  }).join(''));
}

/* --- header & toolbar --- */
function wsHead() {
  const on = !!S.ws;
  $('.app').classList.toggle('ws-mode', on);
  if (!on) return;
  const ws = S.ws, rep = curReport(ws), edit = wsCanEdit(ws);
  $('#crumbRoot').textContent = 'Ruang Kerja';
  $('#crumb').textContent = rep ? rep.title : 'Laporan';
  $('#crumb').classList.toggle('renamable', edit && !!rep);
  $('#crumb').title = edit && rep ? 'Klik untuk ganti nama laporan' : '';
  $('#wsTitle').textContent = wsName(ws);
  $('#wsTools').querySelectorAll('[data-edit]').forEach(b => b.style.display = edit ? '' : 'none');
  $('#wsInviteBtn').style.display = WS.role[ws] === 'owner' ? '' : 'none';
  $('#wsFilterBtn').classList.toggle('on', !!S.wsPic);
  $('#wsFilterBtn').title = S.wsPic ? 'Filter PIC: ' + S.wsPic : 'Filter PIC';
  renderTeam();
}
/** Avatar tim di toolbar: yang online lebih dulu (cincin hijau), sisanya +N. */
function renderTeam() {
  const ws = S.ws; if (!ws) return;
  const online = new Set(wsOnline(ws).map(p => p.uid)); online.add(UID);
  const order = { owner: 0, editor: 1, viewer: 2 };
  const mem = (WS.members[ws] || [{ uid: UID, role: WS.role[ws] }]).slice()
    .sort((a, b) => online.has(b.uid) - online.has(a.uid) || order[a.role] - order[b.role]);
  const MAX = 4, shown = mem.slice(0, MAX), on = mem.filter(m => online.has(m.uid) && m.uid !== UID).length;
  setHTML($('#wsTeam'), shown.map(m => { const n = whoName(ws, m.uid);
    return `<span class="tm${online.has(m.uid) ? ' on' : ''}" title="${esc(n)}${m.uid === UID ? ' (Anda)' : online.has(m.uid) ? ' · online' : ''}">${avatar(n, 28)}</span>`; }).join('')
    + (mem.length > MAX ? `<span class="tm-more">+${mem.length - MAX}</span>` : ''));
  $('#wsTeam').title = mem.length + ' anggota' + (on ? ' · ' + on + ' lainnya online' : '');
}

/* --- menu kecil (memakai popover #pop yang sama dengan picker) --- */
function openMenu(wrap, html) {
  if (P.picker === wrap) return closePop();
  closePop();
  P.picker = wrap;
  const el = $('#pop'), r = wrap.getBoundingClientRect();
  document.body.appendChild(el);
  el.classList.add('menu'); el.style.width = '';
  el.innerHTML = `<div class="opt-list">${html}</div>`;
  el.style.display = 'block';
  const w = el.offsetWidth;
  el.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  el.style.top = r.bottom + 6 + 'px';
}
const menuItem = (ic, label, fn, cls = '') => `<button type="button" class="slot-opt ${cls}" onclick="closePop(); ${fn}"><span class="opt-l">${ic}${label}</span></button>`;
function wsSwitchMenu(wrap) {
  openMenu(wrap, WS.ids.map(w => `<button type="button" class="slot-opt ${w === S.ws ? 'sel' : ''}" onclick="closePop(); openWs('${w}')">
      <span class="opt-l">${icon('i-users')}${esc(wsName(w))}</span>${w === S.ws ? icon('i-check') : ''}</button>`).join('')
    + '<div class="menu-sep"></div>'
    + menuItem(icon('i-settings'), 'Pengaturan & anggota', 'wsMembersOpen()')
    + menuItem(icon('i-plus'), 'Ruang kerja baru', 'wsNewAsk()'));
}
function wsReportMenu(wrap) {
  const rep = curReport(S.ws), n = rep ? wsItems(S.ws, rep._id).length : 0;
  openMenu(wrap, menuItem(icon('i-plus'), 'Laporan periode baru', 'wsNewPeriodAsk()')
    + (rep ? '<div class="menu-sep"></div>' + `<button type="button" class="slot-opt danger del-rep" onclick="closePop(); wsDeleteReport()">
        <span class="opt-l">${icon('i-trash')}<span class="del-rep-t">Hapus laporan<small>${esc(rep.title)} · ${n} item</small></span></span></button>` : ''));
}
async function wsInviteOpen() {
  await wsMembersOpen();
  $('#invLabel').focus();
}

/* --- isi laporan --- */
function renderWs() {
  const ws = S.ws;
  $('#wsPicVal').value = S.wsPic;
  if (!wsActive()) return '<div class="empty">Memuat ruang kerja…</div>';
  const reps = wsReports(ws), rep = curReport(ws), edit = wsCanEdit(ws);
  const tabs = `<div class="rtabs">${reps.map(r => edit && S.rRename === r._id
    ? `<input class="rtab-input" id="rtabInput" value="${esc(r.title)}" size="${Math.max(8, r.title.length)}" maxlength="60" aria-label="Nama laporan"
        oninput="this.size = Math.max(8, this.value.length)" onkeydown="rRenameKey(event)" onblur="rRenameDone(this.value)">`
    : rep && r._id === rep._id // tab aktif: klik = ganti nama; tab lain: klik = buka
      ? `<button class="on${edit ? ' renamable' : ''}"${edit ? ` onclick="wsRenameReport('${r._id}')" title="Klik untuk ganti nama"` : ''}>${esc(r.title)}${edit ? icon('i-pen') : ''}</button>`
      : `<button onclick="wsPickReport('${r._id}')">${esc(r.title)}</button>`).join('')}
    ${edit ? `<button class="rtab-add" onclick="wsNewPeriodAsk()" title="Laporan periode baru">${icon('i-plus')}</button>` : ''}</div>`;
  if (!rep) return tabs + `<div class="empty">Belum ada laporan.${edit ? ' Klik + untuk membuat periode pertama.' : ''}</div>`;
  const all = wsItems(ws, rep._id);
  const q = S.q.trim().toLowerCase();
  const items = all.filter(i => (!S.wsPic || (i.pic || []).includes(S.wsPic)) &&
    (!q || [i.item, i.details, i.division, (i.pic || []).join(' '), i.remark, i.progress].join(' ').toLowerCase().includes(q)));
  const done = all.filter(i => i.status === 'Complete').length;
  const summary = `<div class="rsum">
    <div class="rsum-bar">${segBar(done, all.length, 'var(--s-proses)')}<span>${done} dari ${all.length} selesai</span></div>
    <div class="rsum-chips">${RSTATUS.map(s => `<span>${rsIcon(s)}${s} <b>${all.filter(i => i.status === s).length}</b></span>`).join('')}</div>
    ${S.wsPic ? `<button class="fchip" onclick="S.wsPic=''; renderMain(); wsHead()" title="Hapus filter">${avatar(S.wsPic, 18)}PIC: ${esc(S.wsPic)}${icon('i-x')}</button>` : ''}
  </div>`;
  if (!all.length) return tabs + summary + `<div class="empty r-empty"><span>Laporan ini masih kosong.${edit ? ' Tambah item pertama atau impor dari CSV.' : ''}</span>
    ${edit ? `<div class="r-empty-act"><button class="btn primary" onclick="rNew()">${icon('i-plus')}Item Baru</button>
      <button class="btn" onclick="wsImportAsk()">${icon('i-sheet')}Impor CSV</button>
      <button class="btn" onclick="wsGevOpen()">${icon('i-cal')}Dari Google Calendar</button></div>` : ''}</div>`;
  const editing = $('#rForm').open && S.rEditing;
  // kolom Divisi hanya tampil bila isinya berbeda-beda (kalau semuanya sama, cukup jadi nama ruang kerja)
  const divs = new Set(all.map(i => (i.division || '').trim()));
  const showDiv = divs.size > 1 || [...divs][0] !== (wsInfo(ws).division || '').trim();
  const cls = 'rtable' + (showDiv ? ' has-div' : '');
  const head = `<div class="rhead"><span>Item</span><span>Progress</span>${showDiv ? '<span>Divisi</span>' : ''}<span>PIC</span></div>`;
  return tabs + summary + `<div class="${cls}">${head}<div class="lgroups">${RSTATUS.map(st => {
    const list = items.filter(i => i.status === st), key = 'r:' + st, folded = S.listFold.includes(key);
    if (!list.length) return ''; // grup kosong tidak memakan tempat
    return `<section class="lgroup${folded ? ' folded' : ''}">
      <button class="lg-head" onclick="toggleGroup('${key}')" aria-expanded="${!folded}">
        ${icon('i-chev-down')}${rsIcon(st)}<span>${st}</span><span class="n">${list.length}</span></button>
      ${folded ? '' : list.map(i => rRow(i, edit, editing, showDiv)).join('') +
        (edit ? `<button class="lg-add" onclick="rNew('${st}')">${icon('i-plus')}Tambah item</button>` : '')}
    </section>`;
  }).join('')}</div></div>`;
}
function rRow(i, edit, editing, showDiv) {
  const pics = i.pic || [];
  return `<div class="rrow${i.status === 'Complete' ? ' done' : ''}${editing === i._id ? ' editing' : ''}" onclick="rOpen('${i._id}')">
    <span class="r-main"><span class="r-title">${esc(i.item || 'Tanpa judul')}${rBadges(i)}</span>${i.details ? `<span class="r-det">${esc(i.details)}</span>` : ''}</span>
    <span class="r-prog">${i.progress ? `<span class="r-ptext">${esc(i.progress)}</span>` : '<span class="r-none">—</span>'}${i.remark
      ? `<span class="r-remark"><b>Remark</b> ${esc(i.remark)}</span>` : ''}</span>
    ${showDiv ? `<span class="r-div">${i.division ? esc(i.division) : ''}</span>` : ''}
    <span class="r-pics" title="${esc(pics.join(', '))}">${pics.length ? `<span class="r-av">${pics.slice(0, 4).map(p => avatar(p, 24)).join('')}</span>${pics.length > 4
      ? `<span class="r-more">+${pics.length - 4}</span>` : ''}` : '<span class="r-none">—</span>'}</span>
  </div>`;
}
/** Di samping judul baris: jumlah komentar + anggota lain yang sedang membuka item ini. */
function rBadges(i) {
  const n = rComments(S.ws, i._id).length, here = wsOnline(S.ws).filter(p => p.item === i._id);
  return (n ? `<span class="r-badge" title="${n} komentar">${icon('i-msg')}${n}</span>` : '') +
    (here.length ? `<span class="r-here" title="Sedang dibuka: ${esc(here.map(p => p.name).join(', '))}">${here.slice(0, 3).map(p => avatar(p.name, 18)).join('')}</span>` : '');
}
const firstLine = s => (s || '').trim().split(/\n/)[0];
function rSet(id, f) { if (S.ws) wsMutate(S.ws, 'ritem', id, { t: 'set', f }); }

/* --- panel item --- */
const R_FIELDS = ['item', 'status', 'division', 'pic', 'progress', 'details', 'remark'];
function rNew(status) {
  const ws = S.ws, rep = curReport(ws);
  if (!rep || !wsCanEdit(ws)) return;
  const id = crypto.randomUUID();
  wsMutate(ws, 'ritem', id, { t: 'create', obj: { report: rep._id, item: '', details: '', division: wsInfo(ws).division || '',
    pic: [meName()], remark: '', progress: '', status: status || 'On Going', order: Date.now() } });
  rOpen(id, true);
}
function rOpen(id, fresh) {
  rFlush();
  const prev = S.rEditing && (WS.data[S.ws] || {})[S.rEditing];
  if (prev && S.rFresh && prev._id !== id && !prev.item.trim()) wsMutate(S.ws, 'ritem', prev._id, { t: 'del' });
  if ($('#form').open) $('#form').close();
  if ($('#recurForm').open) $('#recurForm').close();
  if ($('#briefForm').open) $('#briefForm').close();
  const i = (WS.data[S.ws] || {})[id]; if (!i) return;
  S.rEditing = id; S.rFresh = !!fresh;
  const dlg = $('#rForm'), f = dlg.querySelector('form'), ro = !wsCanEdit(S.ws);
  rFill(i, true);
  f.querySelectorAll('textarea, input, select, .trigger').forEach(el => el.disabled = ro);
  $('#rDel').style.display = ro ? 'none' : '';
  $('#rRole').textContent = ro ? 'Hanya baca' : '';
  setRSave('');
  S.rActAll = false;
  const ci = $('#rCmtInput'); ci.value = ''; ci.disabled = false; rCmtTyping(ci);
  if (!dlg.open) dlg.show();
  $('.app').classList.add('sheet-open');
  dlg.scrollTop = 0;
  renderMain();
  f.querySelectorAll('textarea[name]').forEach(autoGrow);
  renderRActivity(); rHereRender(); wsTrack(S.ws);
  if (fresh) f.item.focus();
}
function rFill(i, all) {
  const f = $('#rForm form');
  for (const k of R_FIELDS) {
    const el = f[k], v = k === 'pic' ? (i.pic || []).join(', ') : (i[k] || '');
    // perubahan anggota lain masuk, kecuali ke kolom yang sedang/barusan diubah sendiri (belum tersimpan)
    const mine = el.value !== el.dataset.v || (rFlush.p && rFlush.p.id === S.rEditing && k in rFlush.p.f);
    if (all || (!mine && el.value !== v)) { el.value = v; if (el.tagName === 'TEXTAREA') autoGrow(el); }
    if (all || !mine) el.dataset.v = v;
  }
  refreshPickers(); rPicRender();
}
/* --- PIC: hanya anggota ruang kerja berperan Pemilik / Editor (dipilih, bukan diketik) --- */
const PIC_ROLES = ['owner', 'editor'];
function wsPicMembers(ws = S.ws) {
  const names = (WS.members[ws] || []).filter(m => PIC_ROLES.includes(m.role)).map(m => wsMemberName(ws, m.uid)).filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}
function rPicRender() {
  const f = $('#rForm form'), cur = splitPic(f.pic.value), ro = !wsCanEdit(S.ws), mem = wsPicMembers();
  S.rPicCur = cur;
  $('#rPicChips').innerHTML = cur.map((p, i) => `<span class="pic-chip${mem.includes(p) ? '' : ' ext'}" title="${mem.includes(p) ? esc(p) : esc(p) + ' — bukan Editor/Pemilik ruang kerja ini'}">
    ${avatar(p, 18)}<span>${esc(p)}</span>${ro ? '' : `<button type="button" onclick="rPicSet(${i}, false)" title="Hapus dari PIC" aria-label="Hapus">${icon('i-x')}</button>`}</span>`).join('')
    || (ro ? '<span class="r-none">Kosong</span>' : '');
  $('#rPicBtn').hidden = ro;
}
function rPicMenu(wrap) {
  const mem = S.rPicOpts = wsPicMembers(), cur = splitPic($('#rForm form').pic.value);
  openMenu(wrap, mem.length ? mem.map((n, i) => `<button type="button" class="slot-opt ${cur.includes(n) ? 'sel' : ''}" onclick="closePop(); rPicPick(${i})">
      <span class="opt-l">${avatar(n, 18)}${esc(n)}</span>${cur.includes(n) ? icon('i-check') : ''}</button>`).join('')
    : `<div class="menu-note">Belum ada Editor. Undang anggota dengan peran <b>Editor</b> agar bisa dipilih sebagai PIC.</div>`
      + menuItem(icon('i-users'), 'Anggota & undangan', 'wsMembersOpen()'));
}
function rPicPick(i) { const n = (S.rPicOpts || [])[i]; if (!n) return; const cur = splitPic($('#rForm form').pic.value); rPicWrite(cur.includes(n) ? cur.filter(x => x !== n) : [...cur, n]); }
function rPicSet(i) { rPicWrite((S.rPicCur || []).filter((_, j) => j !== i)); }
function rPicWrite(list) {
  const el = $('#rForm form').pic;
  el.value = list.join(', ');
  el.dispatchEvent(new Event('change', { bubbles: true })); // → rEdited: simpan langsung
  rPicRender();
}
function rFormSync() {
  const i = (WS.data[S.ws] || {})[S.rEditing];
  if (!i) { $('#rForm').close(); return toast('Item ini dihapus oleh anggota lain'); }
  if ($('#rForm').open) rFill(i, false);
}
const splitPic = s => s.split(/\s*[,;]\s*/).map(x => x.trim()).filter(Boolean);
function rEdited(e) {
  if (!S.rEditing || !wsCanEdit(S.ws)) return;
  const f = $('#rForm form'), k = e.target.name; if (!R_FIELDS.includes(k)) return;
  const v = k === 'pic' ? splitPic(f.pic.value) : f[k].value;
  const p = rFlush.p = rFlush.p && rFlush.p.id === S.rEditing ? rFlush.p : { ws: S.ws, id: S.rEditing, f: {} };
  p.f[k] = v;
  setRSave('Menyimpan…');
  clearTimeout(rFlush.t);
  rFlush.t = setTimeout(rFlush, e.type === 'change' && e.target.type === 'hidden' ? 0 : 600); // pilihan = langsung
}
function rFlush() {
  clearTimeout(rFlush.t);
  const p = rFlush.p; rFlush.p = null;
  if (!p) return;
  const cur = (WS.data[p.ws] || {})[p.id]; if (!cur) return;
  const f = {};
  for (const [k, v] of Object.entries(p.f)) if (JSON.stringify(v) !== JSON.stringify(cur[k] ?? (k === 'pic' ? [] : ''))) f[k] = v;
  if (S.rEditing === p.id) { const fm = $('#rForm form'); for (const k in p.f) fm[k].dataset.v = fm[k].value; }
  if (Object.keys(f).length) wsMutate(p.ws, 'ritem', p.id, { t: 'set', f });
  if (S.rEditing === p.id) setRSave('Tersimpan');
}
function setRSave(t) { $('#rSave').textContent = t; }
function rClose() {
  rFlush();
  const id = S.rEditing, i = id && (WS.data[S.ws] || {})[id];
  if (i && S.rFresh && !i.item.trim()) wsMutate(S.ws, 'ritem', id, { t: 'del' }); // item baru dibiarkan kosong → buang
  S.rEditing = null;
  $('.app').classList.remove('sheet-open');
  renderMain();
  if (S.ws) wsTrack(S.ws);
}
function rDelete() {
  const id = S.rEditing, i = id && (WS.data[S.ws] || {})[id];
  if (!i) return;
  const ws = S.ws;
  askConfirm({ title: 'Hapus item?', ok: 'Hapus', danger: true, html: `<b>${esc(i.item || 'Tanpa judul')}</b> akan dihapus untuk semua anggota.` })
    .then(yes => {
      if (!yes) return;
      if (S.rEditing === id) { rFlush.p = null; S.rFresh = false; }
      wsMutate(ws, 'ritem', id, { t: 'del' });
      if ($('#rForm').open && S.rEditing === id) $('#rForm').close();
      toast('Item dihapus');
    });
}
$('#rForm').addEventListener('close', rClose);

/* --- ruang kerja baru / periode / impor --- */
function wsNewAsk() {
  if (!encKey) return openAuth('login');
  if (WS.missing) return sqlMissingMsg();
  const f = $('#wsNewDlg form'); f.reset(); $('#wsNewDlg').showModal();
}
async function wsNewSubmit(e) {
  e.preventDefault();
  const f = e.target, name = f.wsTitle.value.trim(), division = f.wsDivision.value.trim();
  if (!name) return;
  $('#wsNewDlg').close(); busy(true);
  try { const ws = await wsCreate(name, division); if (ws) { openWs(ws); toast('Ruang kerja dibuat — undang anggota lewat tombol Anggota'); } }
  catch (err) { toast('Gagal membuat ruang kerja: ' + err.message); }
  finally { busy(false); }
}
function nextPeriodTitle(t) {
  const m = MONTHS.map((x, i) => ({ x, i })).filter(o => (t || '').includes(o.x));
  const y = +((t || '').match(/\b(20\d\d)\b/) || [])[1];
  if (!m.length || !y) return periodLabel(new Date());
  const last = m[m.length - 1].i;
  return periodLabel(new Date(y, last, 1));
}
function wsNewPeriodAsk() {
  const ws = S.ws, rep = curReport(ws);
  const f = $('#periodDlg form');
  f.pTitle.value = rep ? nextPeriodTitle(rep.title) : periodLabel(new Date());
  const left = rep ? wsItems(ws, rep._id).filter(i => i.status !== 'Complete').length : 0;
  f.carry.checked = left > 0; f.carry.disabled = !left;
  $('#carryN').textContent = left ? `Bawa ${left} item yang belum Complete dari "${rep.title}"` : 'Tidak ada item yang perlu dibawa';
  $('#periodDlg').showModal();
}
function wsNewPeriodSubmit(e) {
  e.preventDefault();
  const f = e.target, title = f.pTitle.value.trim(), ws = S.ws, rep = curReport(ws);
  if (!title) return;
  $('#periodDlg').close();
  if (f.carry.checked && rep) { const n = wsCarryOver(ws, rep._id, title); toast(`Laporan "${title}" dibuat · ${n} item dibawa`); }
  else { wsNewReport(ws, title); toast(`Laporan "${title}" dibuat`); }
}
/** Ganti nama laporan langsung di tab-nya (klik dua kali tab, atau menu ⋯ → Ganti nama laporan). */
function wsRenameReport(id) {
  const ws = S.ws, rep = id ? wsReports(ws).find(r => r._id === id) : curReport(ws);
  if (!rep || !wsCanEdit(ws)) return;
  if (S.wsReport[ws] !== rep._id) wsPickReport(rep._id);
  S.rRename = rep._id; renderMain();
  const el = $('#rtabInput'); if (el) { el.focus(); el.select(); }
}
function rRenameKey(e) {
  e.stopPropagation(); // Esc tidak ikut menutup panel/popup lain
  if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
  else if (e.key === 'Escape') { e.preventDefault(); S.rRename = null; renderMain(); }
}
function rRenameDone(v) {
  const id = S.rRename; if (!id) return;
  S.rRename = null;
  const rep = wsReports(S.ws).find(r => r._id === id), t = v.trim();
  if (rep && t && t !== rep.title) { wsMutate(S.ws, 'report', id, { t: 'set', f: { title: t } }); toast('Nama laporan diganti'); }
  else renderMain();
}
function wsDeleteReport() {
  const ws = S.ws, rep = curReport(ws);
  if (!rep || !wsCanEdit(ws)) return;
  const items = wsItems(ws, rep._id);
  askConfirm({ title: 'Hapus laporan?', ok: 'Hapus laporan', danger: true,
    html: `Laporan <b>${esc(rep.title)}</b> beserta <b>${items.length} item</b> di dalamnya akan dihapus untuk semua anggota. Laporan periode lain tidak terpengaruh.` })
  .then(yes => {
    if (!yes) return;
    items.forEach(i => wsMutate(ws, 'ritem', i._id, { t: 'del' }));
    wsMutate(ws, 'report', rep._id, { t: 'del' });
    toast(`Laporan "${rep.title}" dihapus`);
  });
}
/** Dialog konfirmasi bergaya aplikasi (pengganti confirm() bawaan browser). */
function askConfirm(o) { return askChoice(o).then(v => v === 'ok'); }
/** Seperti askConfirm, tapi bisa punya tombol ketiga (alt) dan kolom ketik-untuk-konfirmasi (match).
    Hasil: 'ok' | 'alt' | '' (batal). */
function askChoice({ title, html, ok = 'OK', danger, alt, match, placeholder }) {
  const d = $('#confirmDlg'), b = $('#cfOk'), a = $('#cfAlt'), inp = $('#cfInput');
  $('#cfTitle').textContent = title; $('#cfText').innerHTML = html;
  b.textContent = ok; b.className = 'btn ' + (danger ? 'danger-solid' : 'primary');
  a.hidden = !alt; a.textContent = alt || '';
  inp.hidden = !match; inp.value = ''; inp.placeholder = placeholder || match || '';
  b.disabled = !!match;
  inp.oninput = () => { b.disabled = inp.value.trim() !== match; };
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); if (!b.disabled) d.close('ok'); } };
  d.returnValue = '';
  d.showModal(); (match ? inp : b).focus();
  return new Promise(res => d.addEventListener('close', () => res(d.returnValue), { once: true }));
}
function wsImportAsk() { const i = $('#csvFile'); i.value = ''; i.click(); }
async function wsImportFile(input) {
  const file = input.files[0], ws = S.ws, rep = curReport(ws);
  if (!file || !rep) return;
  try {
    const n = wsImportCSV(ws, rep._id, await file.text());
    toast(n ? `${n} item diimpor ke "${rep.title}"` : 'Tidak ada baris yang bisa diimpor');
  } catch (e) { toast('Gagal impor: ' + e.message); }
}

/* --- anggota & undangan --- */
async function wsMembersOpen() {
  const ws = S.ws; if (!ws) return;
  const owner = WS.role[ws] === 'owner';
  $('#wsDlgName').value = wsName(ws);
  $('#wsDlgName').disabled = !owner;
  $('#wsDlgDiv').value = wsInfo(ws).division || '';
  $('#wsDlgDiv').disabled = !owner;
  $('#inviteBox').style.display = owner ? '' : 'none';
  $('#inviteOut').style.display = 'none';
  $('#wsDanger').innerHTML = owner
    ? `<button type="button" class="btn danger" onclick="wsDestroyAsk()">Hapus ruang kerja</button>`
    : `<button type="button" class="btn danger" onclick="wsLeaveAsk()">Keluar dari ruang kerja</button>`;
  $('#memberList').innerHTML = '<div class="hint">Memuat…</div>';
  $('#wsDlg').showModal();
  await wsMembersRender();
}
async function wsMembersRender() {
  const ws = S.ws, owner = WS.role[ws] === 'owner';
  try {
    const mem = await wsMembers(ws);
    setHTML($('#memberList'), mem.map(m => `<div class="mrow">${avatar(m.name, 28)}
      <span class="m-name">${esc(m.name)}${m.user_id === UID ? ' <span class="hint">(Anda)</span>' : ''}</span>
      ${owner && m.role !== 'owner' ? `<select onchange="wsRoleChange('${m.user_id}', this.value)">${['editor', 'viewer'].map(r =>
        `<option value="${r}" ${m.role === r ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select>
        <button type="button" class="icon-btn" onclick="wsKick('${m.user_id}')" title="Keluarkan">${icon('i-x')}</button>`
      : `<span class="m-role">${ROLE_LABEL[m.role]}</span>`}</div>`).join(''));
    if (owner) {
      const inv = await wsInvites(ws);
      setHTML($('#inviteList'), inv.length ? `<div class="side-label" style="padding:12px 0 4px"><span>Undangan belum dipakai</span></div>` + inv.map(i =>
        `<div class="mrow"><span class="m-name">${esc(i.label || 'Link undangan')}<span class="hint"> · ${ROLE_LABEL[i.role]}${i.expired ? ' · kedaluwarsa' : ' · s/d ' + fmtDate(ymd(new Date(i.expires_at)))}</span></span>
          <button type="button" class="icon-btn" onclick="wsRevoke('${i.id}')" title="Batalkan undangan">${icon('i-x')}</button></div>`).join('') : '');
    } else setHTML($('#inviteList'), '');
  } catch (e) { $('#memberList').innerHTML = `<div class="hint">Gagal memuat anggota: ${esc(e.message)}</div>`; }
}
function wsInfoEdited() {
  const ws = S.ws; if (WS.role[ws] !== 'owner') return;
  const name = $('#wsDlgName').value.trim(), division = $('#wsDlgDiv').value.trim(), i = wsInfo(ws);
  if (name && (name !== i.name || division !== (i.division || ''))) wsMutate(ws, 'ws', 'info', { t: 'set', f: { name, division } });
}
async function wsRoleChange(uid, role) {
  try { await wsSetRole(S.ws, uid, role); toast('Peran diubah ke ' + ROLE_LABEL[role]); }
  catch (e) { toast('Gagal mengubah peran: ' + e.message); }
  wsMembersRender();
}
async function wsKick(uid) {
  if (!await askConfirm({ title: 'Keluarkan anggota?', ok: 'Keluarkan', danger: true,
    html: `<b>${esc(wsMemberName(S.ws, uid))}</b> tidak bisa lagi membuka ruang kerja ini.` })) return;
  try { await wsRemoveMember(S.ws, uid); toast('Anggota dikeluarkan'); } catch (e) { toast('Gagal: ' + e.message); }
  wsMembersRender();
}
async function wsInviteMake() {
  const role = $('#invRole').value, label = $('#invLabel').value.trim();
  busy(true);
  try {
    const link = await wsInvite(S.ws, role, label);
    $('#invLink').value = link;
    $('#inviteOut').style.display = '';
    $('#invLabel').value = '';
    $('#invLink').select();
    wsMembersRender();
  } catch (e) { toast('Gagal membuat undangan: ' + e.message); }
  finally { busy(false); }
}
async function wsInviteCopy() {
  const v = $('#invLink').value;
  try { await navigator.clipboard.writeText(v); toast('Link disalin — kirim ke orang yang diundang'); }
  catch (e) { $('#invLink').select(); document.execCommand('copy'); toast('Link disalin'); }
}
async function wsRevoke(id) {
  try { await wsRevokeInvite(id); } catch (e) { toast('Gagal: ' + e.message); }
  wsMembersRender();
}
async function wsLeaveAsk() {
  if (!await askConfirm({ title: 'Keluar dari ruang kerja?', ok: 'Keluar', danger: true,
    html: `Anda akan keluar dari <b>${esc(wsName(S.ws))}</b>. Perlu undangan baru untuk bergabung lagi.` })) return;
  $('#wsDlg').close();
  try { await wsLeave(S.ws); toast('Anda keluar dari ruang kerja'); } catch (e) { toast('Gagal: ' + e.message); }
}
async function wsDestroyAsk() {
  const name = wsName(S.ws);
  if (await askChoice({ title: 'Hapus ruang kerja?', ok: 'Hapus permanen', danger: true, match: name,
    html: `<b>${esc(name)}</b> beserta semua laporannya akan dihapus untuk <b>semua anggota</b>. Ketik nama ruang kerja untuk konfirmasi.` }) !== 'ok') return;
  $('#wsDlg').close();
  try { await wsDestroy(S.ws); toast('Ruang kerja dihapus'); } catch (e) { toast('Gagal: ' + e.message); }
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#rForm').open && !document.querySelector('dialog:modal')) $('#rForm').close();
});

/* --- kehadiran live --- */
function wsPresenceRender() {
  if (!S.ws) return;
  renderMain(); rHereRender();
  renderTeam();
}
/** Di kepala panel item: siapa lagi yang sedang membuka item ini. */
function rHereRender() {
  const el = $('#rHere'); if (!el) return;
  const here = S.ws && S.rEditing ? wsOnline(S.ws).filter(p => p.item === S.rEditing) : [];
  setHTML(el, here.length ? `<span class="r-av">${here.slice(0, 3).map(p => avatar(p.name, 20)).join('')}</span>
    <span>${esc(here.length === 1 ? here[0].name : here.length + ' anggota')} juga membuka item ini</span>` : '');
}

/* --- aktivitas & komentar item ---
   Riwayat perubahan ada di dalam data item (dicatat mesin sinkron); komentar = baris tersendiri (kind 'rcmt',
   id 'c:<user id>:…') sehingga pembaca pun bisa berkomentar dan server menjamin penulisnya asli. */
const rComments = (ws, itemId) => wsAll(ws, 'rcmt').filter(c => c.item === itemId);
const cmtAuthor = id => id.split(':')[1];
const whoName = (ws, uid) => uid === UID ? meName() : wsMemberName(ws, uid);
function rActText(e) {
  const b = v => `<b>${esc(v)}</b>`, cut = v => (v || '').length > 60 ? v.slice(0, 59) + '…' : v;
  switch (e.k) {
    case 'create':      return 'membuat item ini';
    case 'comment':     return 'berkomentar';
    case 'r:status':    return `mengubah status ke ${b(e.to)}`;
    case 'r:item':      return `mengganti judul ke ${b('“' + cut(e.to) + '”')}`;
    case 'r:division':  return e.to ? `mengatur divisi ke ${b(e.to)}` : 'menghapus divisi';
    case 'r:pic':       return e.to.length ? `mengatur PIC ke ${b(e.to.join(', '))}` : 'mengosongkan PIC';
    case 'r:progress':  return e.to ? `memperbarui progress: ${b('“' + cut(e.to) + '”')}` : 'mengosongkan progress';
    case 'r:details':   return 'memperbarui details';
    case 'r:remark':    return 'memperbarui remark';
    default:            return 'memperbarui item';
  }
}
function renderRActivity() {
  const ws = S.ws, i = ws && S.rEditing && (WS.data[ws] || {})[S.rEditing];
  if (!i) return;
  const list = (Array.isArray(i.activity) ? i.activity : []).filter(e => e.k !== 'comment')
    .concat(rComments(ws, i._id).map(c => ({ k: 'comment', id: c._id, v: c.text, at: c.at, by: cmtAuthor(c._id) })))
    .sort((x, y) => y.at - x.at);
  const show = S.rActAll ? list : list.slice(0, ACT_SHOW), owner = WS.role[ws] === 'owner';
  setHTML($('#rActivity'), show.map(e => {
    const who = e.by ? whoName(ws, e.by) : 'Anggota', mine = e.by === UID;
    const c = e.k === 'r:status' ? rsColor(e.to) : e.k === 'create' ? '' : 'var(--muted)';
    return `<div class="act${e.k === 'comment' ? ' cmt' : ''}" id="ract-${esc(e.id || e.k + e.at)}">
      <span class="act-ic">${e.k === 'comment' ? avatar(who) : `<i class="act-pt${e.k === 'create' ? ' hollow' : ''}"${c ? ` style="background:${c}"` : ''}></i>`}</span>
      <div class="act-body">
        <div class="act-line"><span class="act-what"><b class="act-who">${esc(who)}</b> ${rActText(e)}</span>
          <span class="act-time" title="${esc(new Date(e.at).toLocaleString('id-ID'))}">${relTime(e.at)}</span></div>
        ${e.k === 'comment' ? `<div class="act-bubble">${mine || owner ? `<button type="button" class="cmt-del" title="Hapus komentar" onclick="rDelComment('${esc(e.id)}')">${icon('i-trash')}</button>` : ''}${cmtHTML(e.v)}</div>` : ''}
      </div></div>`;
  }).join('') + (list.length > ACT_SHOW ? `<button type="button" class="act-more" onclick="S.rActAll = !S.rActAll; renderRActivity()">${
      S.rActAll ? 'Tampilkan lebih sedikit' : 'Tampilkan semua (' + list.length + ')'}</button>` : ''));
  $('#rCmtAvatar').innerHTML = avatar(meName());
}
function rCmtKey(e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); rSendComment(); } }
function rCmtTyping(el) { if (el.value) autoGrow(el); else el.style.height = ''; $('#rCmtSend').disabled = !el.value.trim(); }
function rSendComment() {
  const el = $('#rCmtInput'), text = el.value.trim(), ws = S.ws, item = S.rEditing;
  if (!text || !ws || !item) return;
  if (S.rFresh) S.rFresh = false; // item yang sudah dikomentari tidak dibuang walau judulnya masih kosong
  wsMutate(ws, 'rcmt', 'c:' + UID + ':' + newSubId(), { t: 'create', obj: { item, text, at: Date.now() } });
  el.value = ''; rCmtTyping(el); el.focus();
  renderRActivity();
}
function rDelComment(id) {
  const ws = S.ws; if (!ws) return;
  askConfirm({ title: 'Hapus komentar?', ok: 'Hapus', danger: true, html: 'Komentar ini akan dihapus permanen.' })
    .then(yes => { if (yes) { wsMutate(ws, 'rcmt', id, { t: 'del' }); renderRActivity(); } });
}

/* --- Tambah item laporan dari event Google Calendar (kalender utama) — pilih sendiri per bulan --- */
S.gp = { month: '', sel: new Set() };
function wsGevOpen() {
  if (!S.ws || !wsCanEdit(S.ws) || !curReport(S.ws)) return;
  S.gp = { month: viewMonth(), sel: new Set() };
  $('#gpList').innerHTML = '<div class="gp-empty"><span>Memuat event…</span></div>';
  $('#gevDlg').showModal();
  wsGevLoad();
}
function wsGevShift(n) { const [y, m] = S.gp.month.split('-').map(Number); S.gp.month = ymd(new Date(y, m - 1 + n, 1)).slice(0, 7); S.gp.sel.clear(); wsGevLoad(); }
async function wsGevLoad() {
  const box = $('#gpList'), k = S.gp.month;
  $('#gpMonth').textContent = monthName(k); wsGevCount();
  if (!gcal.connected) return box.innerHTML = `<div class="gp-empty">${icon('i-cal')}<b>Google Calendar belum terhubung</b>
    <span>Hubungkan dulu agar event kalender utama Anda bisa dipilih.</span>
    <button type="button" class="btn primary" onclick="$('#gevDlg').close(); gcal.connect()">Hubungkan Google Calendar</button></div>`;
  if (!GEV.at[k]) box.innerHTML = '<div class="gp-empty"><span>Memuat event…</span></div>';
  try { await gcal.getToken(true); } catch (e) { return box.innerHTML = `<div class="gp-empty">${icon('i-cal')}<b>Sesi Google Calendar perlu disambungkan</b>
    <span>Browser memblokir izin otomatis di tab ini. Klik sekali untuk melanjutkan.</span>
    <button type="button" class="btn primary" onclick="gcalReauth().then(wsGevLoad)">Sambungkan</button></div>`; }
  const okd = await gevFetch(k + '-15');
  if (S.gp.month !== k || !$('#gevDlg').open) return; // sudah ganti bulan / ditutup
  if (!okd && !GEV.at[k]) return box.innerHTML = '<div class="gp-empty"><span>Gagal mengambil event. Coba lagi sebentar.</span></div>';
  wsGevRender();
}
function wsGevList(k = S.gp.month) {
  const seen = new Set();
  return (GEV.cache[k] || []).filter(e => e.date.startsWith(k) && !seen.has(e.id) && seen.add(e.id))
    .sort((a, b) => (a.date + (a.allDay ? '' : a.start)).localeCompare(b.date + (b.allDay ? '' : b.start)));
}
function wsGevRender() {
  const list = wsGevList(), rep = curReport(S.ws);
  const added = new Set(rep ? wsItems(S.ws, rep._id).map(i => i.gEvent).filter(Boolean) : []);
  if (!list.length) { $('#gpList').innerHTML = `<div class="gp-empty"><span>Tidak ada event di ${esc(monthName(S.gp.month))}.</span></div>`; return wsGevCount(); }
  const byDay = {}; list.forEach(e => (byDay[e.date] ||= []).push(e));
  $('#gpList').innerHTML = Object.entries(byDay).map(([d, es]) => `<div class="gp-day">${esc(longDate(d))}</div>` + es.map(e => {
    const has = added.has(e.id);
    return `<label class="gp-row${has ? ' added' : ''}"><input type="checkbox" class="check" ${has ? 'disabled checked' : S.gp.sel.has(e.id) ? 'checked' : ''}
        onchange="wsGevToggle('${esc(e.id)}', this.checked)">
      <span class="gp-time">${e.allDay ? 'Seharian' : e.start + '–' + e.end}</span>
      <span class="gp-main"><b>${esc(e.title)}</b>${e.location ? `<small>${esc(e.location)}</small>` : ''}</span>
      ${has ? '<span class="gp-tag">Sudah di laporan</span>' : ''}</label>`;
  }).join('')).join('');
  wsGevCount();
}
function wsGevToggle(id, on) { on ? S.gp.sel.add(id) : S.gp.sel.delete(id); wsGevCount(); }
function wsGevCount() { const n = S.gp.sel.size, b = $('#gpAdd'); b.disabled = !n; b.textContent = n ? `Tambahkan ${n} item` : 'Tambahkan'; }
function wsGevAdd() {
  const ws = S.ws, rep = curReport(ws); if (!rep || !wsCanEdit(ws)) return;
  const list = wsGevList().filter(e => S.gp.sel.has(e.id)); if (!list.length) return;
  const now = new Date(), nowS = ymd(now) + 'T' + hhmm(now), me = wsMemberName(ws, UID);
  const pic = [me !== 'Anggota' ? me : meName()], base = Date.now();
  list.forEach((e, i) => {
    const ended = e.allDay ? e.date < ymd(now) : e.date + 'T' + e.end <= nowS;
    const when = longDate(e.date) + (e.allDay ? ' · Seharian' : ' · ' + e.start + '–' + e.end);
    wsMutate(ws, 'ritem', crypto.randomUUID(), { t: 'create', obj: { report: rep._id, item: e.title,
      details: [when, e.location, e.desc].filter(Boolean).join('\n'), division: wsInfo(ws).division || '', pic,
      remark: '', progress: '', status: ended ? 'Complete' : 'On Going', order: base + i, gEvent: e.id } });
  });
  $('#gevDlg').close();
  toast(list.length + ' event ditambahkan ke "' + rep.title + '"');
}
