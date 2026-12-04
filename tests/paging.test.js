// Tes pengambilan per halaman (public/js/paging.js) dengan tabel tiruan yang meniru query builder Supabase.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/js/paging.js');

/** Tabel tiruan: mendukung .eq/.lt/.gt/.order('id')/.limit/.range seperti supabase-js (cukup untuk tes ini). */
function fakeTable(rows, log = []) {
  return () => {
    const f = [];
    let lim = Infinity, from = 0;
    const q = {
      eq(k, v) { f.push(r => r[k] === v); return q; },
      lt(k, v) { f.push(r => r[k] < v); return q; },
      gt(k, v) { f.push(r => r[k] > v); return q; },
      order() { return q; },
      limit(n) { lim = n; return q; },
      range(a, b) { from = a; lim = b - a + 1; return q; },
      then(ok) {
        log.push('query');
        const data = rows.filter(r => f.every(fn => fn(r))).sort((a, b) => a.id.localeCompare(b.id)).slice(from, from + lim);
        return Promise.resolve({ data, error: null }).then(ok);
      },
    };
    return q;
  };
}
const ids = list => list.map(r => r.id);
const mk = n => Array.from({ length: n }, (_, i) => ({ id: 'r' + String(i).padStart(3, '0'), kind: 'task', updated_at: '2026-01-01' }));

test('fetchKeyset returns every row across pages and reports each page', async () => {
  const rows = mk(25), pages = [];
  const { data, error } = await P.fetchKeyset(fakeTable(rows), async page => pages.push(page.length), 10);
  assert.equal(error, null);
  assert.deepEqual(ids(data), ids(rows));
  assert.deepEqual(pages, [10, 10, 5]);
});

test('fetchKeyset does not skip rows when a row leaves the filter mid-download (offset paging would)', async () => {
  const run = async fetcher => {
    const rows = mk(25), make = fakeTable(rows);
    const q = () => make().lt('updated_at', '2026-06-01'); // "tugas lama"
    let first = true;
    const { data } = await fetcher(q, async () => {
      if (first) { first = false; rows[2].updated_at = '2026-12-04'; } // r002 diedit di perangkat lain → keluar dari saringan
    });
    return data;
  };
  const keyset = await run((q, onPage) => P.fetchKeyset(q, onPage, 10));
  assert.deepEqual(ids(keyset).filter(id => id !== 'r002'), ids(mk(25)).filter(id => id !== 'r002'), 'nothing else missing');
  // offset paging for comparison: the shift makes it miss r010
  const off = await run(async (q, onPage) => {
    const all = [];
    for (let from = 0; ; from += 10) {
      const { data } = await q().range(from, from + 9);
      all.push(...data); await onPage(data);
      if (data.length < 10) return { data: all };
    }
  });
  assert.ok(!ids(off).includes('r010'), 'offset paging skips a row (why keyset is used)');
});

test('fetchAllPages pages with range until a short page', async () => {
  const log = [];
  const { data } = await P.fetchAllPages(() => fakeTable(mk(20), log)().order('id'), 10);
  assert.equal(data.length, 20);
  assert.equal(log.length, 3); // 10 + 10 + 0
});

test('errors are returned, not thrown', async () => {
  const bad = () => { const q = { gt: () => q, order: () => q, limit: () => q, range: () => q, then: ok => Promise.resolve({ data: null, error: { message: 'boom' } }).then(ok) }; return q; };
  assert.equal((await P.fetchKeyset(bad)).error.message, 'boom');
  assert.equal((await P.fetchAllPages(bad)).error.message, 'boom');
});

test('recent window: cutoff is ~2 months back and the filter keeps all non-task rows', () => {
  const now = Date.parse('2026-12-04T10:00:00Z');
  const cut = P.recentCutoff(now);
  assert.equal(cut, '2026-10-03T10:00:00.000Z');
  // PostgREST: values with reserved characters (: .) must be quoted inside or()
  assert.equal(P.recentFilter(cut), 'kind.neq.task,updated_at.gte."2026-10-03T10:00:00.000Z"');
});
