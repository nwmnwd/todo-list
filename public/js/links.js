/* ---------- Banyak link per tugas ---------- */

import { $, A, actions, esc, expose, icon, LOCALE, on, S, t } from './core.js';
import { UID, encKey, sb } from './crypto.js';
import { getLinks } from './ops.js';
import { bg, DB, mutate, sleep, toast } from './sync.js';
import { setHTML } from './render.js';
import { findTask, normalizeUrl, taskById } from './tasks.js';

/* getLinks ada di js/ops.js (dipakai juga oleh operasi sinkron & tes). */

const LINK_HOSTS = [
  [/(^|\.)figma\.com$/, 'Figma'], [/^drive\.google\.com$/, 'Google Drive'], [/(^|\.)notion\.(so|site)$/, 'Notion'],
  [/(^|\.)dropbox\.com$/, 'Dropbox'], [/(^|\.)canva\.com$/, 'Canva'], [/(^|\.)behance\.net$/, 'Behance'],
  [/(^|\.)dribbble\.com$/, 'Dribbble'], [/(^|\.)miro\.com$/, 'Miro'], [/(^|\.)trello\.com$/, 'Trello'],
  [/(^|\.)github\.com$/, 'GitHub'], [/(^|\.)youtube\.com$|^youtu\.be$/, 'YouTube'], [/(^|\.)wetransfer\.com$|^we\.tl$/, 'WeTransfer'],
  [/(^|\.)loom\.com$/, 'Loom'], [/(^|\.)instagram\.com$/, 'Instagram'], [/(^|\.)pinterest\.[a-z.]+$/, 'Pinterest'],
  [/(^|\.)framer\.(com|website)$/, 'Framer'], [/(^|\.)adobe\.com$/, 'Adobe'], [/(^|\.)onedrive\.live\.com$|(^|\.)sharepoint\.com$/, 'OneDrive'],
];
const GDOCS = { document: 'Google Docs', spreadsheets: 'Google Sheets', presentation: 'Google Slides', forms: 'Google Forms' };

/** Logo layanan untuk kartu link (SVG sederhana di dalam kode — tidak memanggil layanan favicon luar, jadi URL Anda tidak bocor). */
const brandTile = (bg, txt, fs = 11, fg = '#fff') => `<rect width="24" height="24" rx="6" fill="${bg}"/><text x="12" y="16.2" text-anchor="middle" font-size="${fs}" font-weight="800" font-family="system-ui,sans-serif" fill="${fg}">${txt}</text>`;
const GPAGE = (c, inner) => `<path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="${c}"/><path d="M14 2v5h5z" fill="#fff" opacity=".45"/>${inner}`;
const LINK_ICONS = {
  'Figma': '<path d="M8 2h4v6.5H8a3.25 3.25 0 0 1 0-6.5z" fill="#f24e1e"/><path d="M12 2h4a3.25 3.25 0 0 1 0 6.5h-4z" fill="#ff7262"/><path d="M8 8.5h4V15H8a3.25 3.25 0 0 1 0-6.5z" fill="#a259ff"/><circle cx="16" cy="11.75" r="3.25" fill="#1abcfe"/><path d="M8 15h4v3.25A3.25 3.25 0 1 1 8 15z" fill="#0acf83"/>',
  'Google Drive': '<path d="M8.6 3h6.8l6.4 11h-6.8z" fill="#fbbc04"/><path d="M8.6 3l3.4 5.9L5.6 20 2.2 14z" fill="#0f9d58"/><path d="M5.6 20l3.4-6h12.8l-3.4 6z" fill="#4285f4"/>',
  'Google Docs': GPAGE('#4285f4', '<path d="M8 12h8M8 15h8M8 18h5" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>'),
  'Google Sheets': GPAGE('#0f9d58', '<rect x="7.5" y="11" width="9" height="7.5" rx=".5" fill="none" stroke="#fff" stroke-width="1.4"/><path d="M7.5 14.7h9M11 11v7.5" stroke="#fff" stroke-width="1.4"/>'),
  'Google Slides': GPAGE('#f4b400', '<rect x="7.5" y="11.5" width="9" height="6" rx=".6" fill="none" stroke="#fff" stroke-width="1.6"/>'),
  'Google Forms': GPAGE('#7248b9', '<circle cx="8.5" cy="12" r="1" fill="#fff"/><circle cx="8.5" cy="15.5" r="1" fill="#fff"/><path d="M11 12h5.5M11 15.5h5.5" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>'),
  'Notion': '<rect x="3" y="2.5" width="18" height="19" rx="3" fill="#fff" stroke="#111" stroke-width="1.6"/><path d="M8.5 17V7.5l7 9.5V7" fill="none" stroke="#111" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"/>',
  'Dropbox': '<path d="M7 3.5l5 3.2-5 3.2-5-3.2zM17 3.5l5 3.2-5 3.2-5-3.2zM2 13.1l5-3.2 5 3.2-5 3.2zM12 13.1l5-3.2 5 3.2-5 3.2zM7 17.4l5-3.2 5 3.2-5 3.2z" fill="#0061fe"/>',
  'Canva': '<defs><linearGradient id="lgCanva" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#00c4cc"/><stop offset="1" stop-color="#7d2ae8"/></linearGradient></defs><circle cx="12" cy="12" r="10.5" fill="url(#lgCanva)"/><text x="12" y="16.3" text-anchor="middle" font-size="12" font-style="italic" font-weight="700" font-family="Georgia,serif" fill="#fff">C</text>',
  'Behance': brandTile('#1769ff', 'Bē', 10.5),
  'Dribbble': '<circle cx="12" cy="12" r="10" fill="#ea4c89"/><path d="M5 6.5c4 3 9.5 4 15.5 3.4M8.5 3c3.5 4.5 6 10.5 7 18M2.5 14c5-2.5 11-2.3 16.6 1.4" fill="none" stroke="#fff" stroke-width="1.3" opacity=".9"/>',
  'Miro': '<rect width="24" height="24" rx="6" fill="#ffd02f"/><path d="M15.5 5h2.6l-1 4.6zM13 5h2.6l-2.4 14h-2.6zM10.4 5H13L9.6 19H7z M7.8 5h2.6L6.4 19H4" fill="#050038" opacity=".9"/>',
  'Trello': '<rect width="24" height="24" rx="5" fill="#0c66e4"/><rect x="5" y="5" width="6" height="12.5" rx="1.3" fill="#fff"/><rect x="13" y="5" width="6" height="8" rx="1.3" fill="#fff"/>',
  'GitHub': '<circle cx="12" cy="12" r="10.5" fill="#1f2328"/><path d="M9.6 20v-2.6c-2.6.5-3.2-1.2-3.2-1.2-.4-1-1-1.3-1-1.3-.8-.6.1-.6.1-.6.9.1 1.4 1 1.4 1 .8 1.4 2.2 1 2.7.8.1-.6.3-1 .6-1.2-2.1-.2-4.3-1-4.3-4.7 0-1 .4-1.9 1-2.6-.1-.2-.4-1.2.1-2.5 0 0 .8-.3 2.6 1a9 9 0 0 1 4.8 0c1.8-1.3 2.6-1 2.6-1 .5 1.3.2 2.3.1 2.5.6.7 1 1.5 1 2.6 0 3.7-2.2 4.5-4.3 4.7.3.3.6.8.6 1.6V20" fill="#fff"/>',
  'YouTube': '<rect x="1.5" y="5" width="21" height="14" rx="4" fill="#ff0000"/><path d="M10 9v6l5.2-3z" fill="#fff"/>',
  'WeTransfer': brandTile('#141414', 'we', 11),
  'Loom': '<circle cx="12" cy="12" r="10.5" fill="#625df5"/><g stroke="#fff" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v4M12 15v4M5 12h4M15 12h4M7 7l2.8 2.8M14.2 14.2L17 17M17 7l-2.8 2.8M9.8 14.2L7 17"/></g><circle cx="12" cy="12" r="2.4" fill="#625df5"/>',
  'Instagram': '<defs><linearGradient id="lgIg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#feda75"/><stop offset=".35" stop-color="#fa7e1e"/><stop offset=".65" stop-color="#d62976"/><stop offset="1" stop-color="#4f5bd5"/></linearGradient></defs><rect x="2" y="2" width="20" height="20" rx="6" fill="url(#lgIg)"/><rect x="6" y="6" width="12" height="12" rx="3.6" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="12" cy="12" r="2.9" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="16.3" cy="7.7" r="1" fill="#fff"/>',
  'Pinterest': '<circle cx="12" cy="12" r="10.5" fill="#e60023"/><text x="12.3" y="17.3" text-anchor="middle" font-size="15" font-weight="800" font-family="Georgia,serif" fill="#fff">p</text>',
  'Framer': '<rect width="24" height="24" rx="6" fill="#111"/><path d="M7 4h10v5h-5zM7 9h5l5 5H12v5l-5-5z" fill="#fff"/>',
  'Adobe': '<rect width="24" height="24" rx="5" fill="#fa0f00"/><path d="M10 5H5v14zM14 5h5v14zM12 10l3.3 8.5h-2.4l-1-2.6H9.8z" fill="#fff"/>',
  'OneDrive': '<path d="M9.5 8.5a5.5 5.5 0 0 1 9.8 2.3A4 4 0 0 1 19 18.8H6.2A4.2 4.2 0 0 1 5.3 10.5a5.4 5.4 0 0 1 4.2-2z" fill="#0364b8"/>',
};
/** Nama layanan dari URL (tanpa nama file), untuk memilih logo. */
function linkBrand(url) {
  let u; try { u = new URL(normalizeUrl(url)); } catch (e) { return ''; }
  const h = u.hostname.replace(/^www\./, '');
  if (h === 'docs.google.com') return GDOCS[u.pathname.split('/')[1]] || 'Google Docs';
  return (LINK_HOSTS.find(([re]) => re.test(h)) || [])[1] || '';
}
function linkIcon(url) {
  const svg = LINK_ICONS[linkBrand(url)];
  return svg ? `<span class="att-ic att-brand"><svg viewBox="0 0 24 24" aria-hidden="true">${svg}</svg></span>` : `<span class="att-ic att-link-ic">${icon('i-link')}</span>`;
}

/** Label otomatis dari URL: nama layanan (Figma, Google Docs, …), untuk Figma ditambah nama file; selain itu domainnya. */
function linkLabel(url) {
  let u; try { u = new URL(normalizeUrl(url)); } catch (e) { return url; }
  const h = u.hostname.replace(/^www\./, '');
  if (h === 'docs.google.com') return GDOCS[u.pathname.split('/')[1]] || 'Google Docs';
  const name = (LINK_HOSTS.find(([re]) => re.test(h)) || [])[1];
  if (name === 'Figma') {
    const m = u.pathname.match(/^\/(?:file|design|proto|board|slides|deck|make)\/[^/]+\/([^/?#]+)/);
    if (m) { let f = m[1]; try { f = decodeURIComponent(f); } catch (e) {} f = f.replace(/[-_]+/g, ' ').trim(); if (f) return t('links.figmaFile', { name: f }); }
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
const fmtSize = n => n < 1024 ? t('links.sizeB', { n }) : n < 1048576 ? t('links.sizeKB', { n: Math.round(n / 1024) })
  : t('links.sizeMB', { n: (n / 1048576).toLocaleString(LOCALE, { maximumFractionDigits: n < 10485760 ? 1 : 0 }) });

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
  return `<span class="att-ic att-${k[2]}">${icon('i-doc-blank')}<b>${esc(k[1] || ext.slice(0, 4).toUpperCase() || t('links.fileBadge'))}</b></span>`;
}

/* --- konteks: panel tugas ('task'). Elemen ber-id <p>Grid, <p>All, <p>Hint, <p>LinkRow, <p>LinkInput, <p>File --- */
const ATT = {
  task: { p: 'att', key: () => S.editing || 'new', files: () => formFiles(),
    links: () => S.formLinks, setLinks: a => { S.formLinks = a; }, linksChanged: () => linksEdited(), refresh: () => updateTabCounts(),
    attach(key, meta) { if (key !== 'new') { mutate('task', key, { t: 'file+', f: meta }); return true; } if (S.newFiles) { S.newFiles.push(meta); return true; } },
    detach(id) { if (S.editing) mutate('task', S.editing, { t: 'file-', id }); else S.newFiles = (S.newFiles || []).filter(x => x.id !== id); } },
  /* template tugas rutin (js/recur.js): file & link ikut ke setiap tugas yang dibuat darinya. File tidak disalin di Storage —
     tugas-tugasnya memakai file yang sama (lihat attDeleteObjects: file baru dihapus bila tak dipakai lagi di mana pun). */
  recur: { p: 'rcAtt', key: () => S.recurEditing || 'rnew',
    files: () => S.recurEditing ? getFiles(recurById(S.recurEditing)) : (S.rcNewFiles || []),
    links: () => S.rcLinks, setLinks: a => { S.rcLinks = a; }, linksChanged: () => recurChanged(true), refresh: () => recurRefresh(),
    attach(key, meta) {
      if (key !== 'rnew') { mutate('recur', key, { t: 'file+', f: meta }); recurInstancesFiles(key, { t: 'file+', f: meta }); return true; }
      if (S.rcNewFiles) { S.rcNewFiles.push(meta); return true; }
    },
    detach(id) {
      if (S.recurEditing) { mutate('recur', S.recurEditing, { t: 'file-', id }); recurInstancesFiles(S.recurEditing, { t: 'file-', id }); }
      else S.rcNewFiles = (S.rcNewFiles || []).filter(x => x.id !== id);
    } },
};
const attEl = (c, suf) => document.getElementById(ATT[c].p + suf);
const isUrlish = s => /^https?:\/\//i.test(s) || /^[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(s);
/** Link / referensi konteks ini (konteks ber-text: true boleh berisi catatan teks, bukan URL). */
function attLinks(c) {
  const raw = ATT[c].links().map(x => (x || '').trim()).filter(Boolean);
  return [...new Set(raw.map(x => ATT[c].text && !isUrlish(x) ? x : normalizeUrl(x)))];
}

/* --- tampilan --- */
function renderAttach(c = 'task') {
  const C = ATT[c], grid = attEl(c, 'Grid'); if (!grid) return;
  const files = C.files(), key = C.key(), ups = S.uploads.filter(u => u.task === key), links = attLinks(c);
  setHTML(grid, files.map(f => `<div class="att-card" id="att-${f.id}" title="${esc(f.name)}"${on('click', ['attDownload', f.id, c])}>
      ${fileBadge(f.name)}<span class="att-body"><b class="att-name">${esc(f.name)}</b>
      <small>${fmtSize(f.size || 0)} · <span class="att-act">${S.dl === f.id ? t('links.downloading') : t('links.download')}</span></small></span>
      <button type="button" class="att-x" title="${t('links.deleteFile')}"${on('click', ['stop'], ['attRemoveFile', f.id, c])}>${icon('i-x')}</button></div>`).join('')
    + ups.map(u => `<div class="att-card uploading" title="${esc(u.name)}">${fileBadge(u.name)}<span class="att-body"><b class="att-name">${esc(u.name)}</b>
      <small>${fmtSize(u.size)} · ${t('links.uploading')}</small></span><i class="att-spin"></i></div>`).join('')
    + links.map((url, i) => {
      const x = `<button type="button" class="att-x" title="${t('links.remove')}"${on('click', ['prevent'], ['stop'], ['attRemoveLink', i, c])}>${icon('i-x')}</button>`;
      if (!/^https?:\/\//i.test(url)) return `<div class="att-card att-note" title="${esc(url)}"><span class="att-ic att-link-ic att-note-ic">${icon('i-pen')}</span>
        <span class="att-body"><b class="att-name">${esc(url)}</b><small>${t('links.note')}</small></span>${x}</div>`;
      let host = ''; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) {}
      return `<a class="att-card att-link" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(url)}">
      ${linkIcon(url)}<span class="att-body"><b class="att-name">${esc(linkLabel(url))}</b>
      <small>${esc(host)} · <span class="att-act">${t('links.open')}</span></small></span>${x}</a>`; }).join('')
    + `<span class="menu-wrap att-add-wrap"><button type="button" class="att-add" title="${t('links.addFileOrLink')}"${on('click', ['attAddMenu', A.parent, c])}>${icon('i-plus')}</button></span>`);
  attEl(c, 'All').hidden = files.length < 2;
  attEl(c, 'Hint').hidden = !!(files.length || links.length || ups.length);
  C.refresh();
}
function attAddMenu(wrap, c = 'task') {
  openMenu(wrap, menuItem(icon('i-upload'), t('links.uploadFile'), ['attPickFile', c])
    + menuItem(icon('i-link'), ATT[c].text ? t('links.addLinkNote') : t('links.addLink'), ['attLinkOpen', c]));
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
  if (key === 'rnew' && !S.rcNewFiles) S.rcNewFiles = [];
  for (const file of files) {
    if (file.size > ATT_MAX) { toast(t('links.tooLarge', { name: file.name })); continue; }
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
        ? t('links.notEnabled')
        : t('links.uploadFailed', { name: file.name, error: m }));
    }
    S.uploads = S.uploads.filter(u => u !== up);
    renderAttach(c);
  }
}
const attBusy = (c = 'task') => S.uploads.some(u => u.task === ATT[c].key());
/** Hapus file dari Storage — kecuali yang masih dipakai tugas / template rutin lain (file template rutin dipakai bersama
    oleh tugas-tugas yang dibuat darinya). Selama tugas lama masih dimuat (perangkat baru) tidak ada yang dihapus,
    karena belum bisa dipastikan tak dipakai lagi: lebih baik file tertinggal daripada lampiran hilang. */
function attDeleteObjects(ids) {
  if (!ids.length || !UID || S.olderLoading) return;
  const used = new Set([...DB.tasks, ...(DB.recurs || [])].flatMap(o => getFiles(o).map(f => f.id)));
  const gone = ids.filter(id => !used.has(id));
  if (gone.length) attStore().remove(gone.map(attPath)).catch(() => {});
}

/* --- file: unduh & hapus --- */
async function attDownload(id, c = 'task') {
  const f = ATT[c].files().find(x => x.id === id);
  if (!f || S.dl) return;
  S.dl = id; renderAttach(c);
  try { await attSave(f); }
  catch (e) { toast(t('links.downloadFailedErr', { name: f.name, error: (e && e.message) || e })); }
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
  for (const f of files) { S.dl = f.id; renderAttach(c); try { await attSave(f); } catch (e) { toast(t('links.downloadFailed', { name: f.name })); } await sleep(400); }
  S.dl = null; renderAttach(c);
}
function attRemoveFile(id, c = 'task') {
  const f = ATT[c].files().find(x => x.id === id); if (!f) return;
  askConfirm({ title: t('links.deleteFileTitle'), ok: t('links.delete'), danger: true, html: t('links.deleteFileHtml', { name: esc(f.name) }) }).then(yes => {
    if (!yes) return;
    ATT[c].detach(id); attDeleteObjects([id]); renderAttach(c);
  });
}
/* seret file ke panel → unggah */
/* (el = elemen panel: dengan event delegation e.currentTarget adalah document, jadi elemennya dikirim lewat A.el) */
function attDrop(e, el, c = 'task') { e.preventDefault(); el.classList.remove('drop'); attUpload(e.dataTransfer.files, c); }
function attDragOver(e, el) { if ([...(e.dataTransfer.types || [])].includes('Files')) { e.preventDefault(); el.classList.add('drop'); } }

/** Popover daftar link dari kartu Board (untuk tugas dengan lebih dari satu link). */
function openLinkPop(btn, id) {
  const pop = $('#linkPop'), t = findTask(id);
  if (!t) return;
  if (pop.style.display === 'block' && pop.dataset.for === id) return closeLinkPop();
  closeSubPop();
  pop.dataset.for = id;
  pop.innerHTML = getLinks(t).map(l => {
    let host = ''; try { host = new URL(l.url).hostname.replace(/^www\./, ''); } catch (e) {}
    const label = linkLabel(l.url);
    return `<a href="${esc(l.url)}" target="_blank" rel="noopener"${on('click', ['closeLinkPop'])} title="${esc(l.url)}">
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

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({
  attLinkBlur: (v, c = 'task') => { if (v.trim()) attLinkAdd(v, c); else attLinkClose(c); },
  attLinkSubmit: (c = 'task') => attLinkAdd(attEl(c, 'LinkInput').value, c),
  attUploadInput: (el, c = 'task') => { attUpload(el.files, c); el.value = ''; },
  attPickFile: c => attEl(c, 'File').click(),
});
actions({ attAddMenu, attDownload, attDownloadAll, attDragOver, attDrop, attLinkClose, attLinkKey, attLinkOpen, attRemoveFile, attRemoveLink, closeLinkPop });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { linkBrand, linkIcon, linkLabel, attStore, fileBadge, attLinks, renderAttach, attAddMenu, renderLinkRows, readLinkRows, attLinkOpen, attLinkClose, attLinkKey, attLinkAdd, attRemoveLink, attUpload, attDeleteObjects, attDownload, attSave, attDownloadAll, attRemoveFile, attDrop, attDragOver, openLinkPop, closeLinkPop, LINK_HOSTS, GDOCS, brandTile, GPAGE, LINK_ICONS, ATT_BUCKET, ATT_MAX, getFiles, attPath, formFiles, fmtSize, FILE_KINDS, ATT, attEl, isUrlish, linksEdited, attBusy };
expose({ linkBrand: () => linkBrand, linkIcon: () => linkIcon, linkLabel: () => linkLabel, attStore: () => attStore, fileBadge: () => fileBadge, attLinks: () => attLinks, renderAttach: () => renderAttach, attAddMenu: () => attAddMenu, renderLinkRows: () => renderLinkRows, readLinkRows: () => readLinkRows, attLinkOpen: () => attLinkOpen, attLinkClose: () => attLinkClose, attLinkKey: () => attLinkKey, attLinkAdd: () => attLinkAdd, attRemoveLink: () => attRemoveLink, attUpload: () => attUpload, attDeleteObjects: () => attDeleteObjects, attDownload: () => attDownload, attSave: () => attSave, attDownloadAll: () => attDownloadAll, attRemoveFile: () => attRemoveFile, attDrop: () => attDrop, attDragOver: () => attDragOver, openLinkPop: () => openLinkPop, closeLinkPop: () => closeLinkPop, LINK_HOSTS: () => LINK_HOSTS, GDOCS: () => GDOCS, brandTile: () => brandTile, GPAGE: () => GPAGE, LINK_ICONS: () => LINK_ICONS, ATT_BUCKET: () => ATT_BUCKET, ATT_MAX: () => ATT_MAX, getFiles: () => getFiles, attPath: () => attPath, formFiles: () => formFiles, fmtSize: () => fmtSize, FILE_KINDS: () => FILE_KINDS, ATT: () => ATT, attEl: () => attEl, isUrlish: () => isUrlish, linksEdited: () => linksEdited, attBusy: () => attBusy });
