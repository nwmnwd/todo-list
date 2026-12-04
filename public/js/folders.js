/* ---------- Folder proyek ----------
   Beberapa proyek (klien) digabung dalam satu folder di sidebar. Klik folder → Board/List/Kalender/Jadwal/Rutin
   berisi gabungan tugas semua proyek di dalamnya. Tugasnya sendiri tidak diubah (klien tiap tugas tetap).
   Disimpan sebagai baris terenkripsi kind 'folder': { name, clients: [nama proyek], createdAt }.
   Satu proyek hanya ada di satu folder. Bubarkan folder → proyeknya kembali ke daftar biasa. */

import { $, A, actions, esc, expose, icon, on, S } from './core.js';
import { active, inClientScope } from './domain.js';
import { DB, mutate, newId, toast, todayStr } from './sync.js';
import { leaveWs, saveNav, toggleSide } from './ui.js';
import { render, setHTML } from './render.js';

S.folder = '';
const folders = () => (DB.folders || []).slice().sort((a, b) => a.name.localeCompare(b.name));
const folderById = id => (DB.folders || []).find(f => f._id === id);
const folderOf = c => (DB.folders || []).find(f => (f.clients || []).includes(c));

/** Tugas / rutin dengan klien c ikut tampil di pilihan sidebar sekarang? */
function inScope(c) {
  const f = S.folder && folderById(S.folder);
  return inClientScope(c, { client: S.client, folderClients: S.folder ? (f ? f.clients || [] : []) : null }); // js/domain.js
}
/** Klien bawaan untuk tugas / rutin baru: proyek yang dipilih, atau — saat folder dipilih — proyek pertama di folder itu
    (tanpa ini tugas baru di folder tak punya klien → hanya muncul di Semua Proyek). */
function defaultClient() {
  if (S.folder) { const f = folderById(S.folder); return (f && (f.clients || [])[0]) || ''; }
  return S.client || '';
}
/** Nama yang tampil di judul halaman. */
function scopeName() { const f = S.folder && folderById(S.folder); return f ? f.name : S.client || 'All Projects'; }

function setFolder(id) { S.folder = id; S.client = ''; toggleSide(false); leaveWs(); saveNav(); render(); }

let openFolders = {};
try { openFolders = JSON.parse(localStorage.getItem('dt:folderOpen')) || {}; } catch (e) {}
function toggleFolder(e, id) {
  e.stopPropagation();
  openFolders[id] = !openFolders[id];
  try { localStorage.setItem('dt:folderOpen', JSON.stringify(openFolders)); } catch (e2) {}
  render();
}

/** Sidebar bagian Klien: Semua Proyek, folder (bisa dibuka-tutup) berisi proyeknya, lalu proyek lepas. */
function renderClientNav(clients) {
  const off = S.ws || S.wsWant;
  const n = c => S.tasks.filter(t => t.client === c && active(t)).length;
  const more = (...calls) => `<span class="nav-more" role="button" title="Options"${on('click', ['stop'], ...calls)}>${icon('i-more')}</span>`;
  const proj = (c, child) => `<button class="nav-item${child ? ' nav-child' : ''} ${S.client === c && !S.folder && !off ? 'on' : ''}"
     ${on('click', ['setClient', c])} title="${esc(c)}">${icon('i-folder')}
      <span class="lbl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c)}</span>
      <span class="count">${n(c)}</span>${more(['clientMenu', A.el, c])}</button>`;
  const fs = folders();
  const inFolder = new Set(fs.flatMap(f => f.clients || []));
  const html = fs.map(f => {
    const list = (f.clients || []).filter(c => clients.includes(c)), open = !!openFolders[f._id];
    return `<button class="nav-item nav-folder ${S.folder === f._id && !off ? 'on' : ''}"${on('click', ['setFolder', f._id])} title="${esc(f.name)} · ${list.length} projects">
        <span class="nav-chev ${open ? 'open' : ''}" role="button" title="${open ? 'Collapse' : 'Expand'}"${on('click', ['toggleFolder', A.event, f._id])}>${icon('i-chev')}</span>${icon('i-folders')}
        <span class="lbl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.name)}</span>
        <span class="count">${list.reduce((a, c) => a + n(c), 0)}</span>${more(['folderMenu', A.el, f._id])}</button>`
      + (open ? list.map(c => proj(c, true)).join('') : '');
  }).join('');
  setHTML($('#clientNav'),
    `<button class="nav-item ${!S.client && !S.folder && !off ? 'on' : ''}"${on('click', ['setClient', ''])} title="All Projects">${icon('i-grid')}<span class="lbl">All Projects</span></button>`
    + html + clients.filter(c => !inFolder.has(c)).map(c => proj(c, false)).join(''));
}

/* --- menu --- */
function clientMenu(wrap, c) {
  const cur = folderOf(c);
  openMenu(wrap, (cur ? menuItem(icon('i-x'), 'Remove from "' + esc(cur.name) + '"', ['folderRemoveClient', cur._id, c]) + '<div class="menu-sep"></div>' : '')
    + folders().filter(f => f !== cur).map(f => menuItem(icon('i-folders'), 'Move to "' + esc(f.name) + '"', ['folderAddClient', f._id, c])).join('')
    + menuItem(icon('i-plus'), 'Group into new folder…', ['folderEdit', '', c]));
}
function folderMenu(wrap, id) {
  openMenu(wrap, menuItem(icon('i-settings'), 'Edit folder', ['folderEdit', id])
    + '<div class="menu-sep"></div>' + menuItem(icon('i-trash'), 'Ungroup folder', ['folderDelete', id], 'danger'));
}

/* --- ubah isi --- */
/** Pindahkan proyek c ke folder id (dikeluarkan dulu dari folder lain). */
function folderAddClient(id, c) {
  const cur = folderOf(c);
  if (cur && cur._id !== id) mutate('folder', cur._id, { t: 'set', f: { clients: cur.clients.filter(x => x !== c) } });
  const f = folderById(id); if (!f) return;
  if (!(f.clients || []).includes(c)) mutate('folder', id, { t: 'set', f: { clients: [...(f.clients || []), c] } });
  openFolders[id] = true; try { localStorage.setItem('dt:folderOpen', JSON.stringify(openFolders)); } catch (e) {}
  toast(`"${c}" moved to folder "${f.name}"`);
}
function folderRemoveClient(id, c) {
  const f = folderById(id); if (!f) return;
  mutate('folder', id, { t: 'set', f: { clients: (f.clients || []).filter(x => x !== c) } });
  toast(`"${c}" removed from "${f.name}"`);
}

/** Dialog buat / ubah folder (#folderDlg): nama + centang proyek yang digabung. */
function folderEdit(id, preset) {
  toggleSide(false); closePop();
  const f = id ? folderById(id) : null, all = S.clients || [];
  const picked = new Set(f ? f.clients || [] : preset ? [preset] : []);
  const d = $('#folderDlg'), form = d.querySelector('form');
  form.dataset.id = f ? id : '';
  $('#fdTitle').textContent = f ? 'Edit folder' : 'Group projects into a folder';
  $('#fdOk').textContent = f ? 'Save' : 'Create folder';
  form.fdName.value = f ? f.name : '';
  $('#fdList').innerHTML = all.length ? all.map(c => { const o = folderOf(c);
    return `<label class="fd-row"><input type="checkbox" class="check" name="fdc" value="${esc(c)}" ${picked.has(c) ? 'checked' : ''}>
      <span>${esc(c)}</span>${o && o._id !== id ? `<small>in "${esc(o.name)}"</small>` : ''}</label>`; }).join('')
    : '<div class="hint" style="padding:10px 12px">No projects yet.</div>';
  d.showModal(); form.fdName.focus();
}
function folderSave(e) {
  e.preventDefault();
  const form = e.target, d = $('#folderDlg');
  try {
    let id = form.dataset.id || '';
    const f = id ? folderById(id) : null;
    const name = form.fdName.value.trim();
    const list = [...form.querySelectorAll('input[name=fdc]:checked')].map(x => x.value);
    if (!name) { form.fdName.focus(); return toast('Please enter a folder name'); }
    d.close();
    // proyek yang dipilih dikeluarkan dari folder lain (satu proyek = satu folder)
    for (const o of (DB.folders || []).slice()) {
      if (o._id === id) continue;
      const keep = (o.clients || []).filter(c => !list.includes(c));
      if (keep.length !== (o.clients || []).length) mutate('folder', o._id, { t: 'set', f: { clients: keep } });
    }
    if (f) mutate('folder', id, { t: 'set', f: { name, clients: list } });
    else {
      id = newId();
      mutate('folder', id, { t: 'create', obj: { name, clients: list, createdAt: todayStr() } });
      openFolders[id] = true; try { localStorage.setItem('dt:folderOpen', JSON.stringify(openFolders)); } catch (e2) {}
      setFolder(id);
    }
    toast(f ? 'Folder saved' : `Folder "${name}" created · ${list.length} ${list.length === 1 ? 'project' : 'projects'}`);
  } catch (err) {
    console.error(err);
    toast('Failed to save folder: ' + err.message);
  }
}
async function folderDelete(id) {
  const f = folderById(id); if (!f) return;
  if (!await askConfirm({ title: 'Ungroup folder?', ok: 'Ungroup', danger: true,
    html: `Folder <b>${esc(f.name)}</b> will be removed. Its projects & tasks are <b>not</b> deleted — they go back to the Clients list.` })) return;
  if (S.folder === id) S.folder = '';
  mutate('folder', id, { t: 'del' });
  saveNav();
  toast(`Folder "${f.name}" ungrouped`);
}

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({ clientMenu, folderAddClient, folderDelete, folderEdit, folderMenu, folderRemoveClient, folderSave, setFolder, toggleFolder });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { inScope, defaultClient, scopeName, setFolder, toggleFolder, renderClientNav, clientMenu, folderMenu, folderAddClient, folderRemoveClient, folderEdit, folderSave, folderDelete, folders, folderById, folderOf, openFolders };
expose({ inScope: () => inScope, defaultClient: () => defaultClient, scopeName: () => scopeName, setFolder: () => setFolder, toggleFolder: () => toggleFolder, renderClientNav: () => renderClientNav, clientMenu: () => clientMenu, folderMenu: () => folderMenu, folderAddClient: () => folderAddClient, folderRemoveClient: () => folderRemoveClient, folderEdit: () => folderEdit, folderSave: () => folderSave, folderDelete: () => folderDelete, folders: () => folders, folderById: () => folderById, folderOf: () => folderOf, openFolders: () => openFolders });
