/* ---------- Mengambil baris dari Supabase per halaman (murni: query disuntikkan → mudah dites) ----------
   Supabase mengembalikan paling banyak 1000 baris per permintaan. */
import { expose } from './core.js';

const PAGE = 1000;
/** Ambil semua halaman dengan offset (.range). makeQuery() membuat query baru tiap halaman, wajib diurutkan.
    Cocok bila himpunan barisnya tidak berubah selama diambil. Hasil: { data, error } seperti Supabase. */
async function fetchAllPages(makeQuery, page = PAGE) {
  const all = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await makeQuery().range(from, from + page - 1);
    if (error) return { data: null, error };
    all.push(...(data || []));
    if (!data || data.length < page) return { data: all, error: null };
  }
}
/** Ambil semua halaman dengan kunci (id > id terakhir), bukan offset: bila ada baris yang keluar dari saringan
    selama diambil (mis. diedit di perangkat lain sehingga updated_at-nya berubah), baris lain tidak ikut tergeser
    dan terlewat. onPage(rows) dipanggil per halaman (mis. untuk menyimpan kemajuan). */
async function fetchKeyset(makeQuery, onPage, page = PAGE) {
  const all = [];
  for (let after = ''; ;) {
    let q = makeQuery();
    if (after) q = q.gt('id', after);
    const { data, error } = await q.order('id').limit(page);
    if (error) return { data: null, error };
    const rows = data || [];
    all.push(...rows);
    if (onPage && rows.length) await onPage(rows);
    if (rows.length < page) return { data: all, error: null };
    after = rows[rows.length - 1].id;
  }
}

/* ---------- Jendela muat awal ("terbaru dulu") ----------
   Perangkat baru (belum ada cache) mengambil dulu semua yang bukan tugas + tugas yang berubah dalam ±2 bulan terakhir,
   lalu tugas yang lebih lama menyusul di belakang. Saringan memakai updated_at yang memang sudah terlihat server —
   tidak ada data baru yang dibuka ke server (isi, bulan, dan status tugas tetap terenkripsi). */
const RECENT_DAYS = 62;
/** Batas "terbaru" (ISO) dihitung dari waktu sekarang. */
const recentCutoff = (now = Date.now(), days = RECENT_DAYS) => new Date(now - days * 864e5).toISOString();
/** Saringan PostgREST untuk muat awal: bukan tugas, ATAU tugas yang berubah sejak batas. */
const recentFilter = cut => `kind.neq.task,updated_at.gte."${cut}"`;
export { PAGE, fetchAllPages, fetchKeyset, RECENT_DAYS, recentCutoff, recentFilter };
expose({ fetchAllPages: () => fetchAllPages, fetchKeyset: () => fetchKeyset, recentCutoff: () => recentCutoff });
