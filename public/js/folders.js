/* ---------- Folder proyek ----------
   Beberapa proyek (klien) digabung dalam satu folder di sidebar. Klik folder → Board/List/Kalender/Jadwal/Rutin
   berisi gabungan tugas semua proyek di dalamnya. Tugasnya sendiri tidak diubah (klien tiap tugas tetap).
   Disimpan sebagai baris terenkripsi kind 'folder': { name, clients: [nama proyek], createdAt }.
   Satu proyek hanya ada di satu folder. Bubarkan folder → proyeknya kembali ke daftar biasa. */

import { $, A, actions, esc, expose, icon, on, S, t } from './core.js';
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
function scopeName() { const f = S.folder && folderById(S.folder); return f ? f.name : S.client || t('folders.allProjects'); }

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
/* ---------- Warna folder & proyek ----------
   Tanpa pilihan: warna otomatis dari nama (stabil di semua perangkat). Pilihan disimpan di data folder / klien (terenkripsi).
   Palet = warna tag tema (--t-*), jadi otomatis cocok di mode terang & gelap. */
const COLORS = ['blue', 'orange', 'purple', 'green', 'red', 'yellow', 'gray'];
const autoColor = name => COLORS[[...(name || '')].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % 6]; // abu-abu hanya bila dipilih
/** Data klien bernama ini; bila ganda (dibuat bersamaan di dua perangkat) pilih id terkecil → sama di semua perangkat. */
const clientRecs = name => DB.clients.filter(c => c.name === name).sort((a, b) => (a._id < b._id ? -1 : 1));
const clientRec = name => clientRecs(name)[0];
const clientColor = name => { const r = clientRecs(name).find(c => COLORS.includes(c.color)); return (r && r.color) || autoColor(name); };
const folderColor = f => (COLORS.includes(f.color) && f.color) || autoColor(f.name);
/** Ikon berwarna (svg memakai currentColor). */
const tintIcon = (id, col) => `<svg class="i" style="color:var(--t-${col})"><use href="#${id}"/></svg>`;
/** Baris pilihan warna di menu ⋯. */
const colorRow = (action, key, cur) => `<div class="menu-label">${t('folders.color')}</div><div class="color-row">${COLORS.map(c =>
  `<button type="button" class="swatch${c === cur ? ' on' : ''}" style="--sw:var(--t-${c})" title="${t('folders.colorName', { c })}" aria-label="${t('folders.colorName', { c })}"${on('click', ['closePop'], [action, key, c])}></button>`).join('')}</div>`;
function setClientColor(name, color) {
  ensureClient(name); // klien lama yang belum punya data klien sendiri (js/tasks.js)
  clientRecs(name).forEach(r => mutate('client', r._id, { t: 'set', f: { color } })); // semua catatan bernama sama ikut
}
function setFolderColor(id, color) { mutate('folder', id, { t: 'set', f: { color } }); }

function renderClientNav(clients) {
  const off = S.ws || S.wsWant;
  const n = c => S.tasks.filter(t => t.client === c && active(t)).length;
  const more = (...calls) => `<span class="nav-more" role="button" title="${t('folders.options')}"${on('click', ['stop'], ...calls)}>${icon('i-more')}</span>`;
  const proj = (c, child) => `<button class="nav-item${child ? ' nav-child' : ''} ${S.client === c && !S.folder && !off ? 'on' : ''}"
     ${on('click', ['setClient', c])} title="${esc(c)}">${tintIcon('i-folder', clientColor(c))}
      <span class="lbl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c)}</span>
      <span class="count">${n(c)}</span>${more(['clientMenu', A.el, c])}</button>`;
  const fs = folders();
  const inFolder = new Set(fs.flatMap(f => f.clients || []));
  const html = fs.map(f => {
    const list = (f.clients || []).filter(c => clients.includes(c)), open = !!openFolders[f._id];
    return `<button class="nav-item nav-folder ${S.folder === f._id && !off ? 'on' : ''}"${on('click', ['setFolder', f._id])} title="${t('folders.folderTitle', { name: esc(f.name), n: list.length })}">
        <span class="nav-chev ${open ? 'open' : ''}" role="button" title="${open ? t('folders.collapse') : t('folders.expand')}"${on('click', ['toggleFolder', A.event, f._id])}>${icon('i-chev')}</span>${tintIcon('i-folders', folderColor(f))}
        <span class="lbl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.name)}</span>
        <span class="count">${list.reduce((a, c) => a + n(c), 0)}</span>${more(['folderMenu', A.el, f._id])}</button>`
      + (open ? list.map(c => proj(c, true)).join('') : '');
  }).join('');
  setHTML($('#clientNav'),
    `<button class="nav-item ${!S.client && !S.folder && !off ? 'on' : ''}"${on('click', ['setClient', ''])} title="${t('folders.allProjects')}">${icon('i-grid')}<span class="lbl">${t('folders.allProjects')}</span></button>`
    + html + clients.filter(c => !inFolder.has(c)).map(c => proj(c, false)).join(''));
}

/* --- menu --- */
function clientMenu(wrap, c) {
  const cur = folderOf(c);
  openMenu(wrap, (cur ? menuItem(icon('i-x'), t('folders.removeFrom', { name: esc(cur.name) }), ['folderRemoveClient', cur._id, c]) + '<div class="menu-sep"></div>' : '')
    + folders().filter(f => f !== cur).map(f => menuItem(icon('i-folders'), t('folders.moveTo', { name: esc(f.name) }), ['folderAddClient', f._id, c])).join('')
    + menuItem(icon('i-plus'), t('folders.groupNew'), ['folderEdit', '', c])
    + '<div class="menu-sep"></div>' + colorRow('setClientColor', c, clientColor(c)));
}
function folderMenu(wrap, id) {
  const f = folderById(id);
  openMenu(wrap, menuItem(icon('i-settings'), t('folders.edit'), ['folderEdit', id])
    + (f ? '<div class="menu-sep"></div>' + colorRow('setFolderColor', id, folderColor(f)) : '')
    + '<div class="menu-sep"></div>' + menuItem(icon('i-trash'), t('folders.ungroup'), ['folderDelete', id], 'danger'));
}

/* --- ubah isi --- */
/** Pindahkan proyek c ke folder id (dikeluarkan dulu dari folder lain). */
function folderAddClient(id, c) {
  const cur = folderOf(c);
  if (cur && cur._id !== id) mutate('folder', cur._id, { t: 'set', f: { clients: cur.clients.filter(x => x !== c) } });
  const f = folderById(id); if (!f) return;
  if (!(f.clients || []).includes(c)) mutate('folder', id, { t: 'set', f: { clients: [...(f.clients || []), c] } });
  openFolders[id] = true; try { localStorage.setItem('dt:folderOpen', JSON.stringify(openFolders)); } catch (e) {}
  toast(t('folders.movedToast', { client: c, folder: f.name }));
}
function folderRemoveClient(id, c) {
  const f = folderById(id); if (!f) return;
  mutate('folder', id, { t: 'set', f: { clients: (f.clients || []).filter(x => x !== c) } });
  toast(t('folders.removedToast', { client: c, folder: f.name }));
}

/** Dialog buat / ubah folder (#folderDlg): nama + centang proyek yang digabung. */
function folderEdit(id, preset) {
  toggleSide(false); closePop();
  const f = id ? folderById(id) : null, all = S.clients || [];
  const picked = new Set(f ? f.clients || [] : preset ? [preset] : []);
  const d = $('#folderDlg'), form = d.querySelector('form');
  form.dataset.id = f ? id : '';
  $('#fdTitle').textContent = f ? t('folders.edit') : t('folders.dlgTitleNew');
  $('#fdOk').textContent = f ? t('folders.save') : t('folders.create');
  form.fdName.value = f ? f.name : '';
  $('#fdList').innerHTML = all.length ? all.map(c => { const o = folderOf(c);
    return `<label class="fd-row"><input type="checkbox" class="check" name="fdc" value="${esc(c)}" ${picked.has(c) ? 'checked' : ''}>
      <span>${esc(c)}</span>${o && o._id !== id ? `<small>${t('folders.inFolder', { name: esc(o.name) })}</small>` : ''}</label>`; }).join('')
    : `<div class="hint" style="padding:10px 12px">${t('folders.noProjects')}</div>`;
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
    if (!name) { form.fdName.focus(); return toast(t('folders.enterName')); }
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
    toast(f ? t('folders.saved') : t('folders.created', { name, n: list.length }));
  } catch (err) {
    console.error(err);
    toast(t('folders.saveFailed', { error: err.message }));
  }
}
async function folderDelete(id) {
  const f = folderById(id); if (!f) return;
  if (!await askConfirm({ title: t('folders.ungroupTitle'), ok: t('folders.ungroupOk'), danger: true,
    html: t('folders.ungroupHtml', { name: esc(f.name) }) })) return;
  if (S.folder === id) S.folder = '';
  mutate('folder', id, { t: 'del' });
  saveNav();
  toast(t('folders.ungroupedToast', { name: f.name }));
}

/* aksi untuk atribut data-on-* (event delegation, lihat core.js) */
actions({ setClientColor, setFolderColor, clientMenu, folderAddClient, folderDelete, folderEdit, folderMenu, folderRemoveClient, folderSave, setFolder, toggleFolder });

/* --- ES module: ekspor + jembatan ke window (untuk referensi maju antar modul; event HTML memakai data-on-*, lihat core.js) --- */
export { COLORS, autoColor, clientColor, folderColor, tintIcon, setClientColor, setFolderColor, inScope, defaultClient, scopeName, setFolder, toggleFolder, renderClientNav, clientMenu, folderMenu, folderAddClient, folderRemoveClient, folderEdit, folderSave, folderDelete, folders, folderById, folderOf, openFolders };
expose({ setClientColor: () => setClientColor, setFolderColor: () => setFolderColor, clientColor: () => clientColor, folderColor: () => folderColor, tintIcon: () => tintIcon, inScope: () => inScope, defaultClient: () => defaultClient, scopeName: () => scopeName, setFolder: () => setFolder, toggleFolder: () => toggleFolder, renderClientNav: () => renderClientNav, clientMenu: () => clientMenu, folderMenu: () => folderMenu, folderAddClient: () => folderAddClient, folderRemoveClient: () => folderRemoveClient, folderEdit: () => folderEdit, folderSave: () => folderSave, folderDelete: () => folderDelete, folders: () => folders, folderById: () => folderById, folderOf: () => folderOf, openFolders: () => openFolders });
