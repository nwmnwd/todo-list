/* Creative brief: objek mandiri per klien (tidak terhubung ke tugas).
   Isi: judul, klien, deadline, deliverables (per baris), tone & gaya, referensi (per baris; URL bisa dibuka).
   Disimpan sebagai baris terenkripsi kind 'brief' lewat mutate() — sama seperti tugas rutin.
   Yang sudah ada dibuka di panel kanan dan tersimpan otomatis; yang baru di popup dengan tombol Simpan. */
const briefs = () => (DB.briefs || []).slice();
const briefById = id => (DB.briefs || []).find(b => b._id === id);

function newItem() { S.view === 'rutin' ? openRecurForm() : S.view === 'brief' ? openBriefForm() : openForm(); }

/* ---------- Daftar ---------- */
function renderBrief() {
  const list = briefs().filter(b => !S.client || b.client === S.client), q = S.q.trim().toLowerCase();
  const shown = list.filter(b => !q || [b.title, b.client, b.tone, ...(b.deliverables || []), ...(b.refs || [])].join(' ').toLowerCase().includes(q));
  const head = `<div class="rc-intro">Creative brief dari klien: apa yang harus dibuat, tone &amp; gaya, dan referensinya — tersimpan rapi di satu tempat.</div>`;
  if (!list.length) return head + `<div class="empty rc-empty">${icon('i-brief')}<b>Belum ada creative brief</b>
    <span>Catat brief setiap proyek: deliverables, tone &amp; gaya, dan link referensi.</span>
    <button class="btn primary" onclick="openBriefForm()">${icon('i-plus')}Brief Baru</button></div>`;
  if (!shown.length) return head + `<div class="empty">Tidak ada brief yang cocok dengan "${esc(S.q)}".</div>`;
  const today = todayStr();
  // yang ada deadline-nya dulu (terdekat di atas), lalu yang tanpa deadline (terbaru di atas)
  const byDue = (a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999') || (b.createdAt || '').localeCompare(a.createdAt || '');
  const open = shown.filter(b => !b.deadline || b.deadline >= today).sort(byDue);
  const past = shown.filter(b => b.deadline && b.deadline < today).sort((a, b) => b.deadline.localeCompare(a.deadline));
  const group = (rows, label) => rows.length ? `<section class="lgroup"><div class="lg-head static">${icon('i-brief')}<span>${label}</span><span class="n">${rows.length}</span></div>
    ${rows.map(b => briefRow(b, today)).join('')}</section>` : '';
  return head + `<div class="lgroups">${group(open, 'Aktif')}${group(past, 'Lewat deadline')}</div>`;
}
function briefRow(b, today) {
  const n = (b.deliverables || []).filter(Boolean).length, r = (b.refs || []).filter(Boolean).length;
  const det = [n ? n + ' deliverable' : '', r ? r + ' referensi' : '', b.tone ? cutText(b.tone, 60) : ''].filter(Boolean).join(' · ');
  const left = b.deadline ? Math.round((new Date(b.deadline + 'T00:00') - new Date(today + 'T00:00')) / 864e5) : null;
  const due = left === null ? '' : left < 0 ? 'Lewat ' + fmtDate(b.deadline) : left === 0 ? 'Hari ini' : left === 1 ? 'Besok' : fmtDate(b.deadline);
  return `<div class="lrow rcrow bfrow" id="bf-${b._id}" onclick="openBriefForm('${b._id}')">
    <span class="rc-ic">${icon('i-brief')}</span>
    <span class="r-main"><span class="r-title">${esc(b.title)}</span>${det ? `<span class="r-det">${esc(det)}</span>` : ''}</span>
    <span class="l-client">${esc(b.client || '')}</span>
    <span class="bf-due${left !== null && left < 0 ? ' late' : left !== null && left <= 2 ? ' soon' : ''}">${due}</span>
  </div>`;
}
const cutText = (s, n) => { s = String(s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

/* ---------- Panel ---------- */
try { S.briefTab = localStorage.getItem('briefTab') || 'deliv'; } catch (e) { S.briefTab = 'deliv'; }
LINES.bfd = { list: () => S.bfDeliv, el: '#bfDeliv', ph: 'mis. Feed IG 1080×1350 — 9 post', changed: () => briefChanged(), refresh: () => briefRefresh() };
LINES.bfr = { list: () => S.bfRefs, el: '#bfRefs', ph: 'Tempel link atau tulis referensi…', link: true, changed: () => briefChanged(), refresh: () => briefRefresh() };

function openBriefForm(id) {
  const b = id ? briefById(id) : null, f = $('#briefForm form'), dlg = $('#briefForm');
  briefFlush();
  for (const d of ['#form', '#rForm', '#recurForm']) if ($(d).open) $(d).close();
  S.briefEditing = id || null;
  f.title.value = b ? b.title : '';
  f.client.value = b ? b.client || '' : S.client || '';
  f.bdeadline.value = b ? b.deadline || '' : '';
  f.tone.value = b ? b.tone || '' : '';
  S.bfDeliv = b ? (b.deliverables || []).slice() : [];
  S.bfRefs = b ? (b.refs || []).slice() : [];
  $('#bfTitle').textContent = b ? '' : 'Creative brief baru';
  $('#bfDel').style.display = b ? '' : 'none';
  $('#bfActions').style.display = b ? 'none' : '';
  $('#bfClients').innerHTML = (S.clients || []).map(c => `<option value="${esc(c)}">`).join('');
  $('#bfSave').textContent = '';
  if (dlg.open && dlg.classList.contains('sheet') !== !!b) dlg.close();
  dlg.classList.toggle('sheet', !!b);
  if (b) { if (!dlg.open) dlg.show(); $('.app').classList.add('sheet-open'); dlg.scrollTop = 0; if (dlg.contains(document.activeElement)) document.activeElement.blur(); }
  else dlg.showModal();
  lnRender('bfd'); lnRender('bfr'); setBriefTab(S.briefTab);
  autoGrow(f.title);
  if (!b) f.title.focus();
}
function briefRefresh() {
  const f = $('#briefForm form'), b = S.briefEditing && briefById(S.briefEditing);
  refreshPickers();
  $('#bfMeta').textContent = b && b.createdAt ? 'Dibuat ' + fmtDate(b.createdAt) : '';
  $('#bfDelivN').textContent = (S.bfDeliv || []).filter(x => x.trim()).length || '';
  $('#bfRefsN').textContent = (S.bfRefs || []).filter(x => x.trim()).length || '';
  $('#bfToneDot').classList.toggle('on', !!f.tone.value.trim());
}
function setBriefTab(tab) {
  S.briefTab = tab;
  try { localStorage.setItem('briefTab', tab); } catch (e) {}
  document.querySelectorAll('#briefForm .ftabs [data-tab]').forEach(t => { t.classList.toggle('on', t.dataset.tab === tab); t.setAttribute('aria-selected', t.dataset.tab === tab); });
  document.querySelectorAll('#briefForm .tabpane').forEach(p => { p.hidden = p.dataset.pane !== tab; });
  if (tab === 'tone') autoGrow($('#briefForm form').tone);
}
function briefData() {
  const f = $('#briefForm form');
  return { title: f.title.value.trim(), client: f.client.value.trim(), deadline: f.bdeadline.value, tone: f.tone.value.trim(),
    deliverables: S.bfDeliv.map(cleanItem).filter(Boolean), refs: S.bfRefs.map(x => x.trim()).filter(Boolean) };
}
function briefEdited(e) {
  if (e && e.target && e.target.closest && e.target.closest('#bfDeliv, #bfRefs')) return; // ditangani lnSet
  briefChanged(e && e.type === 'change' && e.target.type === 'hidden');
}
/** Brief baru menunggu Simpan; yang sudah ada disimpan otomatis (pilihan langsung, ketikan setelah jeda). */
function briefChanged(now) {
  briefRefresh();
  if (!S.briefEditing) return;
  $('#bfSave').textContent = 'Menyimpan…';
  clearTimeout(briefFlush.t);
  briefFlush.t = setTimeout(briefFlush, now ? 0 : 600);
}
function briefFlush() {
  clearTimeout(briefFlush.t); briefFlush.t = null;
  const id = S.briefEditing, b = id && briefById(id);
  if (!b) return;
  const d = briefData();
  if (!d.title) { $('#bfSave').textContent = 'Judul wajib diisi'; return; }
  const f = {};
  for (const k in d) if (JSON.stringify(d[k]) !== JSON.stringify(b[k] ?? (Array.isArray(d[k]) ? [] : ''))) f[k] = d[k];
  if (Object.keys(f).length) mutate('brief', id, { t: 'set', f });
  $('#bfSave').textContent = 'Tersimpan';
}
function submitBrief(e) {
  e.preventDefault();
  if (S.briefEditing) return briefFlush();
  const d = briefData();
  if (!d.title) return e.target.title.focus();
  $('#briefForm').close();
  mutate('brief', newId(), { t: 'create', obj: { ...d, createdAt: todayStr() } });
  toast('Brief dibuat');
}
$('#briefForm').addEventListener('close', () => {
  briefFlush();
  S.briefEditing = null;
  $('.app').classList.remove('sheet-open');
  renderMain();
});
document.addEventListener('keydown', e => {
  const d = $('#briefForm');
  if (e.key === 'Escape' && d.open && d.classList.contains('sheet') && !document.querySelector('dialog:modal')) { if (P.picker) closePop(); else d.close(); }
});
function deleteBrief() {
  const b = briefById(S.briefEditing); if (!b) return;
  askConfirm({ title: 'Hapus brief?', ok: 'Hapus', danger: true, html: `<b>${esc(b.title)}</b> akan dihapus permanen.` })
    .then(yes => { if (yes) { $('#briefForm').close(); mutate('brief', b._id, { t: 'del' }); toast('Brief dihapus'); } });
}
