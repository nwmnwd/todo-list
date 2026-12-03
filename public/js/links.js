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

/** Isi ulang baris link di form. */
function renderLinkRows(urls) {
  $('#links').innerHTML = '';
  (urls.length ? urls : ['']).forEach(u => addLinkRow(u));
}
/** Tambah satu baris link (setelah `after` bila diberikan). Menempel beberapa URL sekaligus → dipecah per baris. */
function addLinkRow(url = '', focus = false, after = null) {
  const row = document.createElement('div');
  row.className = 'link-row';
  row.innerHTML = `<span class="lk-label"></span>
    <input name="lk" placeholder="https://figma.com/…" inputmode="url" autocomplete="off" spellcheck="false">
    <a class="btn lk-btn" target="_blank" rel="noopener" title="Buka link di tab baru">${icon('i-external')}</a>
    <button type="button" class="btn lk-btn" title="Hapus link">${icon('i-x')}</button>`;
  const inp = row.querySelector('input');
  inp.value = url;
  inp.addEventListener('input', () => updateLinkRow(row));
  inp.addEventListener('paste', e => {
    const parts = (e.clipboardData.getData('text') || '').split(/\s+/).filter(Boolean);
    if (parts.length < 2) return;
    e.preventDefault();
    inp.value = parts[0]; updateLinkRow(row);
    let prev = row;
    parts.slice(1).forEach(p => { prev = addLinkRow(p, false, prev); });
    linksEdited();
  });
  row.querySelector('button').onclick = () => {
    if ($('#links').children.length > 1) row.remove();
    else { inp.value = ''; updateLinkRow(row); inp.focus(); } // baris terakhir cukup dikosongkan
    linksEdited();
  };
  after ? after.after(row) : $('#links').appendChild(row);
  updateLinkRow(row);
  if (focus) inp.focus();
  return row;
}
/** Baris link ditambah/dihapus lewat tombol (bukan ketikan) → beri tahu simpan otomatis. */
const linksEdited = () => { updateTabCounts(); formEdited({ type: 'change', target: { name: 'lk' } }); };
function updateLinkRow(row) {
  const url = normalizeUrl(row.querySelector('input').value);
  const lb = row.querySelector('.lk-label'), label = url ? linkLabel(url) : '';
  lb.textContent = label || 'Link'; lb.title = label; lb.classList.toggle('empty', !label);
  const a = row.querySelector('a');
  a.classList.toggle('off', !url);
  url ? a.setAttribute('href', url) : a.removeAttribute('href');
  updateTabCounts();
}
/** Ambil link dari form: dinormalisasi, kosong dibuang, duplikat dihapus. */
function readLinkRows() {
  const urls = [...document.querySelectorAll('#links input')].map(i => normalizeUrl(i.value)).filter(Boolean);
  return [...new Set(urls)].map(url => ({ url }));
}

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
