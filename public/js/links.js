/* ---------- Banyak link per tugas ---------- */

/** Daftar link tugas. Tugas lama (satu field `link`) otomatis dibaca sebagai satu link. */
function getLinks(t) {
  if (Array.isArray(t.links)) return t.links.filter(l => l && l.url);
  return t.link ? [{ url: t.link }] : [];
}

const LINK_HOSTS = [
  [/(^|\.)figma\.com$/, 'Figma'], [/^drive\.google\.com$/, 'Google Drive'], [/(^|\.)notion\.(so|site)$/, 'Notion'],
  [/(^|\.)dropbox\.com$/, 'Dropbox'], [/(^|\.)canva\.com$/, 'Canva'], [/(^|\.)behance\.net$/, 'Behance'],
  [/(^|\.)dribbble\.com$/, 'Dribbble'], [/(^|\.)miro\.com$/, 'Miro'], [/(^|\.)trello\.com$/, 'Trello'],
  [/(^|\.)github\.com$/, 'GitHub'], [/(^|\.)youtube\.com$|^youtu\.be$/, 'YouTube'], [/(^|\.)wetransfer\.com$|^we\.tl$/, 'WeTransfer'],
  [/(^|\.)loom\.com$/, 'Loom'], [/(^|\.)instagram\.com$/, 'Instagram'], [/(^|\.)pinterest\.[a-z.]+$/, 'Pinterest'],
  [/(^|\.)framer\.(com|website)$/, 'Framer'], [/(^|\.)adobe\.com$/, 'Adobe'], [/(^|\.)onedrive\.live\.com$|(^|\.)sharepoint\.com$/, 'OneDrive'],
];
const GDOCS = { document: 'Google Docs', spreadsheets: 'Google Sheets', presentation: 'Google Slides', forms: 'Google Forms' };

/** Label otomatis dari URL: nama layanan (Figma, Google Docs, …), untuk Figma ditambah nama file; selain itu domainnya. */
function linkLabel(url) {
  let u; try { u = new URL(normalizeUrl(url)); } catch (e) { return url; }
  const h = u.hostname.replace(/^www\./, '');
  if (h === 'docs.google.com') return GDOCS[u.pathname.split('/')[1]] || 'Google Docs';
  const name = (LINK_HOSTS.find(([re]) => re.test(h)) || [])[1];
  if (name === 'Figma') {
    const m = u.pathname.match(/^\/(?:file|design|proto|board|slides|deck|make)\/[^/]+\/([^/?#]+)/);
    if (m) { let f = m[1]; try { f = decodeURIComponent(f); } catch (e) {} f = f.replace(/[-_]+/g, ' ').trim(); if (f) return 'Figma · ' + f; }
  }
  return name || h;
}

/* ---------- Attachment di panel tugas: file (terenkripsi di Supabase Storage) + link, ditampilkan sebagai kartu ----------
   File: dibaca di browser → AES-GCM dengan kunci Anda → diunggah ke attachments/<user id>/<id file>. Metadata (nama, ukuran,
   jenis) disimpan di tugas (ikut terenkripsi) lewat operasi file+ / file- (aman bila dua perangkat menambah bersamaan).
   Link: tetap daftar `links` di tugas, disimpan lewat simpan otomatis panel seperti sebelumnya. */
const ATT_BUCKET = 'attachments', ATT_MAX = 50 * 1024 * 1024;
S.formLinks = []; S.newFiles = null; S.uploads = [];
const getFiles = t => (t && Array.isArray(t.files) ? t.files : []);
const attPath = id => UID + '/' + id;
function attStore() { return sb.storage.from(ATT_BUCKET); }
/** File yang tampil di panel: tugas yang dibuka, atau file tugas baru yang belum disimpan. */
const formFiles = () => S.editing ? getFiles(taskById(S.editing)) : (S.newFiles || []);
const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB'
  : (n / 1048576).toLocaleString('id-ID', { maximumFractionDigits: n < 10485760 ? 1 : 0 }) + ' MB';

/** Ikon file: lembar dengan label jenis berwarna (PDF merah, Ai oranye, Ps biru, …). */
const FILE_KINDS = [
  [/^pdf$/, 'PDF', 'red'], [/^ai$|^eps$/, 'Ai', 'orange'], [/^psd$|^psb$/, 'Ps', 'blue'], [/^indd$|^idml$/, 'Id', 'pink'],
  [/^xd$/, 'Xd', 'pink'], [/^fig$|^sketch$/, 'Fig', 'purple'], [/^(png|jpe?g|gif|webp|svg|heic|tiff?|bmp)$/, null, 'green'],
  [/^(mp4|mov|avi|mkv|webm)$/, null, 'purple'], [/^(mp3|wav|m4a|aac)$/, null, 'purple'], [/^(zip|rar|7z)$/, null, 'gray'],
  [/^docx?$/, 'W', 'blue'], [/^(xlsx?|csv)$/, 'X', 'green'], [/^pptx?$/, 'P', 'orange'], [/^(ttf|otf|woff2?)$/, 'Aa', 'gray'],
];
function fileBadge(name) {
  const ext = ((name.match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase();
  const k = FILE_KINDS.find(([re]) => re.test(ext)) || [null, null, 'gray'];
  return `<span class="att-ic att-${k[2]}">${icon('i-doc-blank')}<b>${esc(k[1] || ext.slice(0, 4).toUpperCase() || 'FILE')}</b></span>`;
}

/* --- konteks: panel tugas ('task') atau panel brief ('brief'). Elemen ber-id <p>Grid, <p>All, <p>Hint, <p>LinkRow, <p>LinkInput, <p>File --- */
const ATT = {
  task: { p: 'att', key: () => S.editing || 'new', files: () => formFiles(),
    links: () => S.formLinks, setLinks: a => { S.formLinks = a; }, linksChanged: () => linksEdited(), refresh: () => updateTabCounts(),
    attach(key, meta) { if (key !== 'new') { mutate('task', key, { t: 'file+', f: meta }); return true; } if (S.newFiles) { S.newFiles.push(meta); return true; } },
    detach(id) { if (S.editing) mutate('task', S.editing, { t: 'file-', id }); else S.newFiles = (S.newFiles || []).filter(x => x.id !== id); } },
  brief: { p: 'bfAtt', text: true, key: () => S.briefEditing ? 'b:' + S.briefEditing : 'bnew',
    files: () => S.briefEditing ? getFiles(briefById(S.briefEditing)) : (S.bfNewFiles || []),
    links: () => S.bfRefs, setLinks: a => { S.bfRefs = a; }, linksChanged: () => briefChanged(), refresh: () => briefRefresh(),
    attach(key, meta) { if (key !== 'bnew') { mutate('brief', key.slice(2), { t: 'file+', f: meta }); return true; } if (S.bfNewFiles) { S.bfNewFiles.push(meta); return true; } },
    detach(id) { if (S.briefEditing) mutate('brief', S.briefEditing, { t: 'file-', id }); else S.bfNewFiles = (S.bfNewFiles || []).filter(x => x.id !== id); } },
};
const attEl = (c, suf) => document.getElementById(ATT[c].p + suf);
const isUrlish = s => /^https?:\/\//i.test(s) || /^[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(s);
/** Link / referensi konteks ini. Brief boleh berisi catatan teks (bukan URL). */
function attLinks(c) {
  const raw = ATT[c].links().map(x => (x || '').trim()).filter(Boolean);
  return [...new Set(raw.map(x => ATT[c].text && !isUrlish(x) ? x : normalizeUrl(x)))];
}

/* --- tampilan --- */
function renderAttach(c = 'task') {
  const C = ATT[c], grid = attEl(c, 'Grid'); if (!grid) return;
  const files = C.files(), key = C.key(), ups = S.uploads.filter(u => u.task === key), links = attLinks(c);
  setHTML(grid, files.map(f => `<div class="att-card" id="att-${f.id}" title="${esc(f.name)}" onclick="attDownload('${f.id}', '${c}')">
      ${fileBadge(f.name)}<span class="att-body"><b class="att-name">${esc(f.name)}</b>
      <small>${fmtSize(f.size || 0)} · <span class="att-act">${S.dl === f.id ? 'Mengunduh…' : 'Download'}</span></small></span>
      <button type="button" class="att-x" title="Hapus file" onclick="event.stopPropagation(); attRemoveFile('${f.id}', '${c}')">${icon('i-x')}</button></div>`).join('')
    + ups.map(u => `<div class="att-card uploading" title="${esc(u.name)}">${fileBadge(u.name)}<span class="att-body"><b class="att-name">${esc(u.name)}</b>
      <small>${fmtSize(u.size)} · Mengunggah…</small></span><i class="att-spin"></i></div>`).join('')
    + links.map((url, i) => {
      const x = `<button type="button" class="att-x" title="Hapus" onclick="event.preventDefault(); event.stopPropagation(); attRemoveLink(${i}, '${c}')">${icon('i-x')}</button>`;
      if (!/^https?:\/\//i.test(url)) return `<div class="att-card att-note" title="${esc(url)}"><span class="att-ic att-link-ic att-note-ic">${icon('i-pen')}</span>
        <span class="att-body"><b class="att-name">${esc(url)}</b><small>Catatan</small></span>${x}</div>`;
      let host = ''; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) {}
      return `<a class="att-card att-link" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(url)}">
      <span class="att-ic att-link-ic">${icon('i-link')}</span><span class="att-body"><b class="att-name">${esc(linkLabel(url))}</b>
      <small>${esc(host)} · <span class="att-act">Buka</span></small></span>${x}</a>`; }).join('')
    + `<span class="menu-wrap att-add-wrap"><button type="button" class="att-add" title="Tambah file atau link" onclick="attAddMenu(this.parentNode, '${c}')">${icon('i-plus')}</button></span>`);
  attEl(c, 'All').hidden = files.length < 2;
  attEl(c, 'Hint').hidden = !!(files.length || links.length || ups.length);
  C.refresh();
}
function attAddMenu(wrap, c = 'task') {
  openMenu(wrap, menuItem(icon('i-upload'), 'Upload file', `attEl('${c}', 'File').click()`)
    + menuItem(icon('i-link'), ATT[c].text ? 'Tambah link / catatan' : 'Tambah link', `attLinkOpen('${c}')`));
}

/* --- link --- */
function renderLinkRows(urls) { S.formLinks = urls.slice(); attLinkClose('task'); renderAttach('task'); }
/** Link panel tugas: dinormalisasi, kosong dibuang, duplikat dihapus. */
function readLinkRows() { return attLinks('task').map(url => ({ url })); }
function attLinkOpen(c = 'task') { attEl(c, 'LinkRow').hidden = false; const i = attEl(c, 'LinkInput'); i.value = ''; i.focus(); }
function attLinkClose(c = 'task') { const r = attEl(c, 'LinkRow'); if (r) { r.hidden = true; attEl(c, 'LinkInput').value = ''; } }
function attLinkKey(e, c = 'task') {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); attLinkClose(c); return; }
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault(); e.stopPropagation(); attLinkAdd(e.target.value, c);
}
/** Tambah satu / beberapa link sekaligus (URL dipisah spasi / baris). Di brief: teks biasa = satu catatan per baris. */
function attLinkAdd(text, c = 'task') {
  const C = ATT[c], lines = (text || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const parts = lines.flatMap(l => !C.text || l.split(/\s+/).every(isUrlish) ? l.split(/\s+/).map(normalizeUrl) : [l]).filter(Boolean);
  attLinkClose(c);
  if (!parts.length) return;
  C.setLinks([...attLinks(c), ...parts]); renderAttach(c); C.linksChanged();
}
function attRemoveLink(i, c = 'task') { const l = attLinks(c); l.splice(i, 1); ATT[c].setLinks(l); renderAttach(c); ATT[c].linksChanged(); }
/** Link berubah lewat tombol → beri tahu simpan otomatis (tugas yang ada). */
const linksEdited = () => { updateTabCounts(); formEdited({ type: 'change', target: { name: 'lk' } }); };

/* --- file: unggah --- */
async function attUpload(list, c = 'task') {
  const files = [...(list || [])], C = ATT[c];
  if (!files.length || !encKey || !UID) return;
  const key = C.key();
  if (key === 'new' && !S.newFiles) S.newFiles = [];
  if (key === 'bnew' && !S.bfNewFiles) S.bfNewFiles = [];
  for (const file of files) {
    if (file.size > ATT_MAX) { toast(`"${file.name}" lebih dari 50 MB — tidak diunggah`); continue; }
    const id = crypto.randomUUID(), up = { id, task: key, name: file.name, size: file.size };
    S.uploads.push(up); renderAttach(c);
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, encKey, await file.arrayBuffer());
      const { error } = await attStore().upload(attPath(id), new Blob([iv, ct], { type: 'application/octet-stream' }),
        { contentType: 'application/octet-stream', upsert: false });
      if (error) throw error;
      const meta = { id, name: file.name, size: file.size, type: file.type || '', at: Date.now() };
      if (!C.attach(key, meta)) attDeleteObjects([id]); // popup baru sudah ditutup tanpa disimpan
    } catch (e) {
      const m = String((e && (e.message || e.error)) || e);
      toast(/bucket|not found|policy|row-level|Unauthorized|403|404/i.test(m)
        ? 'Lampiran belum aktif: jalankan supabase/attachments.sql di Supabase (sekali saja).'
        : `Gagal mengunggah "${file.name}": ${m}`);
    }
    S.uploads = S.uploads.filter(u => u !== up);
    renderAttach(c);
  }
}
const attBusy = (c = 'task') => S.uploads.some(u => u.task === ATT[c].key());
function attDeleteObjects(ids) { if (ids.length && UID) attStore().remove(ids.map(attPath)).catch(() => {}); }

/* --- file: unduh & hapus --- */
async function attDownload(id, c = 'task') {
  const f = ATT[c].files().find(x => x.id === id);
  if (!f || S.dl) return;
  S.dl = id; renderAttach(c);
  try { await attSave(f); }
  catch (e) { toast(`Gagal mengunduh "${f.name}": ${(e && e.message) || e}`); }
  S.dl = null; renderAttach(c);
}
/** Unduh → dekripsi di browser → simpan dengan nama aslinya. */
async function attSave(f) {
  const { data, error } = await attStore().download(attPath(f.id));
  if (error) throw error;
  const buf = new Uint8Array(await data.arrayBuffer());
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, encKey, buf.slice(12));
  const url = URL.createObjectURL(new Blob([pt], { type: f.type || 'application/octet-stream' }));
  const a = document.createElement('a'); a.href = url; a.download = f.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function attDownloadAll(c = 'task') {
  const files = ATT[c].files().slice();
  for (const f of files) { S.dl = f.id; renderAttach(c); try { await attSave(f); } catch (e) { toast(`Gagal mengunduh "${f.name}"`); } await sleep(400); }
  S.dl = null; renderAttach(c);
}
function attRemoveFile(id, c = 'task') {
  const f = ATT[c].files().find(x => x.id === id); if (!f) return;
  askConfirm({ title: 'Hapus file?', ok: 'Hapus', danger: true, html: `<b>${esc(f.name)}</b> akan dihapus.` }).then(yes => {
    if (!yes) return;
    ATT[c].detach(id); attDeleteObjects([id]); renderAttach(c);
  });
}
/* seret file ke panel → unggah */
function attDrop(e, c = 'task') { e.preventDefault(); e.currentTarget.classList.remove('drop'); attUpload(e.dataTransfer.files, c); }
function attDragOver(e) { if ([...(e.dataTransfer.types || [])].includes('Files')) { e.preventDefault(); e.currentTarget.classList.add('drop'); } }

/** Popover daftar link dari kartu Board (untuk tugas dengan lebih dari satu link). */
function openLinkPop(btn, id) {
  const pop = $('#linkPop'), t = find(id);
  if (!t) return;
  if (pop.style.display === 'block' && pop.dataset.for === id) return closeLinkPop();
  closeSubPop();
  pop.dataset.for = id;
  pop.innerHTML = getLinks(t).map(l => {
    let host = ''; try { host = new URL(l.url).hostname.replace(/^www\./, ''); } catch (e) {}
    const label = linkLabel(l.url);
    return `<a href="${esc(l.url)}" target="_blank" rel="noopener" onclick="closeLinkPop()" title="${esc(l.url)}">
      ${icon('i-link')}<span class="l">${esc(label)}</span>${label !== host ? `<small>${esc(host)}</small>` : ''}${icon('i-external')}</a>`;
  }).join('');
  pop.style.display = 'block';
  const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  const left = Math.max(8, Math.min(r.left, innerWidth - w - 8));
  const top = r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6;
  pop.style.left = left + 'px'; pop.style.top = top + 'px';
}
function closeLinkPop() { const p = $('#linkPop'); p.style.display = 'none'; p.dataset.for = ''; }
document.addEventListener('mousedown', e => { if (!e.target.closest('#linkPop, .tc-links')) closeLinkPop(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLinkPop(); });
addEventListener('resize', closeLinkPop);
document.addEventListener('scroll', closeLinkPop, true);
