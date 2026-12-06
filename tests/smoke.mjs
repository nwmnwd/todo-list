// Smoke test: load every ES module in public/js against a fake DOM, then render every view with sample data.
// Catches broken imports, load-order (TDZ) errors and crashes in rendering — no browser needed.
// Run: npm run smoke   (uses node:vm modules → needs --experimental-vm-modules)
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js');

// "Anything": every property, call and construction returns another Anything → stands in for DOM nodes, Supabase, etc.
function anything(label = 'any') {
  const fn = function () {};
  return new Proxy(fn, {
    get(_, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === Symbol.iterator) return function* () {};
      if (k === 'then') return undefined;               // not a promise
      if (k === 'length') return 0;
      if (k === 'toString' || k === 'valueOf') return () => '';
      return anything(label + '.' + String(k));
    },
    set() { return true; },
    apply() { return anything(label + '()'); },
    construct() { return anything('new ' + label); },
    has() { return true; },
    ownKeys() { return ['prototype']; },
    getOwnPropertyDescriptor(t, k) { return k === 'prototype' ? Object.getOwnPropertyDescriptor(t, k) : undefined; },
  });
}

const store = new Map();

/* Fake Supabase: from(table) is an in-memory query builder (eq/or/lt/gt/order/limit/range, awaitable);
   everything else (auth, channel, …) is "anything". TABLES[name] holds rows; GATE can hold a query open. */
const TABLES = {}, QUERIES = [];
let GATE = null;
function parseOr(str) { // "kind.neq.task,updated_at.gte.\"2026-…\""
  return str.match(/(?:[^,"]|"[^"]*")+/g).map(part => {
    const [, col, op, raw] = part.match(/^(\w+)\.(\w+)\.(.*)$/), v = raw.replace(/^"|"$/g, '');
    return r => (op === 'neq' ? r[col] !== v : op === 'eq' ? r[col] === v : op === 'gte' ? r[col] >= v : op === 'lt' ? r[col] < v : false);
  });
}
function fakeFrom(table) {
  const f = [], desc = [];
  let lim = Infinity, from = 0;
  const q = {
    select() { return q; }, order() { return q; },
    eq(k, v) { desc.push(`${k}=${v}`); f.push(r => r[k] === v); return q; },
    lt(k, v) { desc.push(`${k}<`); f.push(r => r[k] < v); return q; },
    gt(k, v) { desc.push(`${k}>`); f.push(r => r[k] > v); return q; },
    or(str) { desc.push('or'); const ps = parseOr(str); f.push(r => ps.some(p => p(r))); return q; },
    limit(n) { lim = n; return q; },
    range(a, b) { from = a; lim = b - a + 1; return q; },
    upsert() { return q; }, update() { return q; }, insert() { return q; }, delete() { return q; },
    async then(ok, no) {
      try {
        QUERIES.push(table + ' ' + desc.join(' '));
        if (GATE && desc.includes('updated_at<')) await GATE;
        const data = (TABLES[table] || []).filter(r => f.every(fn => fn(r))).sort((a, b) => a.id.localeCompare(b.id)).slice(from, from + lim);
        return ok({ data, error: null });
      } catch (e) { return no ? no(e) : Promise.reject(e); }
    },
  };
  return q;
}
const REMOVED = []; // paths removed from Storage
const fakeStorage = { from: () => ({ remove: paths => { REMOVED.push(...paths); return Promise.resolve({ error: null }); },
  upload: () => Promise.resolve({ error: null }), download: () => Promise.resolve({ error: { message: 'n/a' } }) }) };
const fakeSb = new Proxy({}, { get: (_, k) => (k === 'from' ? fakeFrom : k === 'storage' ? fakeStorage : k === 'then' ? undefined : anything('sb.' + String(k))) });
const ctx = {
  console, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, structuredClone, URL, Blob, TextEncoder, TextDecoder,
  crypto: globalThis.crypto, atob, btoa, Intl, Date, Math, JSON, Promise, Map, Set, Array, Object, String, Number, Symbol, RegExp, Error,
  document: anything('document'),
  localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  indexedDB: anything('indexedDB'), navigator: anything('navigator'), location: anything('location'), history: anything('history'),
  requestAnimationFrame: f => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, fetch: anything('fetch'), alert() {}, scrollTo() {},
  Event: class { constructor(t) { this.type = t; } }, CustomEvent: class { constructor(t) { this.type = t; } }, FormData: class { entries() { return [][Symbol.iterator](); } },
  Uint8Array, ArrayBuffer, parseInt, parseFloat, isNaN, encodeURIComponent, decodeURIComponent,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener() {}, removeEventListener() {}, innerWidth: 1440, innerHeight: 900,
  MutationObserver: class { observe() {} disconnect() {} },
  getComputedStyle: () => anything('style'),
  supabase: { createClient: () => fakeSb }, morphdom: (a, b) => a, google: undefined,
};
ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
vm.createContext(ctx);

const errors = [];
const cache = new Map();
const resolve = (from, spec) => path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
/** Buat semua modul dulu (rekursif), lalu link sekali dari akar — modul yang saling impor tidak bentrok. */
function create(file) {
  if (cache.has(file)) return cache.get(file);
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const mod = new vm.SourceTextModule(src, { context: ctx, identifier: file });
  cache.set(file, mod);
  for (const spec of (mod.moduleRequests || []).map(r => r.specifier ?? r) .concat(mod.dependencySpecifiers || [])) create(resolve(file, spec));
  return mod;
}
async function load(file) {
  const mod = create(file);
  if (mod.status === 'unlinked') await mod.link((spec, ref) => cache.get(resolve(ref.identifier, spec)));
  return mod;
}
const app = await load('app.js');
try { await app.evaluate(); } catch (e) { errors.push('load: ' + (e.stack || e)); }
await new Promise(r => setTimeout(r, 50)); // let async boot run

// Sample data → render every view, for "All projects", one project and a folder
const W = ctx;
if (!errors.length) {
  const today = W.ymd(new Date()), plus = n => { const d = new Date(); d.setDate(d.getDate() + n); return W.ymd(d); };
  W.DB.tasks = [
    { id: 't1', title: 'Email owner', client: 'BSH', status: 'To Do', type: 'Desain', priority: 'Sedang', createdAt: today,
      date: today, start: '12:00', end: '13:00', deadline: plus(6), subtasks: [{ id: 's1', title: 'Draft', done: true }], links: [{ url: 'https://figma.com/x' }] },
    { id: 't2', title: 'Map pins', client: 'Google Map', status: 'Proses', type: 'Revisi', priority: 'Tinggi', createdAt: today, deadline: plus(-1) },
    { id: 't3', title: 'Newsletter', client: 'BSH', status: 'Selesai', type: 'Desain', priority: 'Rendah', createdAt: today, doneAt: today },
  ];
  W.DB.clients = [{ _id: 'c1', name: 'BSH' }, { _id: 'c2', name: 'Google Map' }];
  W.DB.folders = [{ _id: 'f1', name: 'Bali SuperHost', clients: ['Google Map', 'BSH'] }];
  W.DB.recurs = [{ _id: 'r1', title: 'Weekly report', client: 'BSH', freq: 'weekly', day: '5', start: '09:00', end: '10:00', from: plus(-30) }];
  const scopes = [() => { W.S.client = ''; W.S.folder = ''; }, () => { W.S.client = 'BSH'; W.S.folder = ''; }, () => { W.S.client = ''; W.S.folder = 'f1'; }];
  for (const scope of scopes) for (const view of Object.keys(W.VIEWS)) for (const mode of ['week', 'month']) {
    try { scope(); W.S.view = view; W.S.calMode = mode; W.load(); }
    catch (e) { errors.push(`render ${view}/${mode} client=${W.S.client} folder=${W.S.folder}: ${e.stack || e}`); }
  }
  // pure HTML builders used by views
  for (const [name, fn] of [['card', () => W.card(W.DB.tasks[0])], ['listRow', () => W.listRow(W.DB.tasks[0])], ['renderToday', () => W.renderToday()],
    ['scheduleCount', () => W.todayParts(W.visible()).slots]]) {
    try { fn(); } catch (e) { errors.push(`${name}: ${e.stack || e}`); }
  }
  // event delegation: every data-on-* action must be registered (an unknown name would silently do nothing on click)
  const coreNs = (await load('core.js')).namespace, ACTIONS = coreNs.ACTIONS, builtin = new Set(['stop', 'prevent']);
  const unesc = h => h.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const checkHTML = (where, html) => {
    for (const m of html.matchAll(/data-on-([a-z]+)=(?:"([^"]*)"|'([^']*)')/g)) {
      let calls; try { calls = JSON.parse(unesc(m[2] ?? m[3])); } catch (e) { errors.push(`${where}: bad data-on-${m[1]}: ${m[2] ?? m[3]}`); continue; }
      for (const [name] of calls) if (!builtin.has(name) && typeof ACTIONS[name] !== 'function') errors.push(`${where}: unregistered action "${name}"`);
    }
  };
  checkHTML('index.html', fs.readFileSync(path.join(ROOT, '../index.html'), 'utf8'));
  for (const [name, html] of [['card', W.card(W.DB.tasks[0])], ['listRow', W.listRow(W.DB.tasks[0])]]) checkHTML(name, html);
  // static scan of on(...) / menuItem(...) / more(...) call sites in the modules
  for (const f of fs.readdirSync(ROOT).filter(f => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const line of src.split('\n').filter(l => /\b(on|menuItem|more)\(/.test(l) && !/^\s*(\/\/|\/\*|\*)/.test(l)))
      for (const m of line.matchAll(/(?<!\$\{)\[\s*'([A-Za-z_]\w*)'/g))
        if (!builtin.has(m[1]) && typeof ACTIONS[m[1]] !== 'function') errors.push(`${f}: unregistered action "${m[1]}" in: ${line.trim().slice(0, 120)}`);
  }
  if (Object.keys(ACTIONS).length < 100) errors.push('too few actions registered: ' + Object.keys(ACTIONS).length);
  // Step 6: a new device loads recent rows first, older tasks follow in the background (js/sync.js loadOlder)
  try {
    const day = 864e5, iso = n => new Date(Date.now() - n * day).toISOString();
    W.setUID('u-smoke');
    await W.setEncKey(W.b64(crypto.getRandomValues(new Uint8Array(32))));
    const row = async (id, kind, obj, ageDays) => ({ id, kind, ...(await W.encryptObj(obj)), updated_at: iso(ageDays), deleted: false, version: 1 });
    TABLES.items = [
      await row('c-old', 'client', { name: 'Old Client' }, 400),
      await row('f-old', 'folder', { name: 'Old Folder', clients: [] }, 300),
      await row('t-new', 'task', { id: 't-new', title: 'Recent', client: 'Old Client', status: 'To Do', createdAt: iso(3).slice(0, 10) }, 3),
      await row('t-open', 'task', { id: 't-open', title: 'Old but unfinished', client: 'Old Client', status: 'Proses', createdAt: iso(200).slice(0, 10) }, 200),
      await row('t-done', 'task', { id: 't-done', title: 'Old and done', client: 'Old Client', status: 'Selesai', createdAt: iso(300).slice(0, 10), doneAt: iso(250).slice(0, 10) }, 250),
      { ...(await row('t-gone', 'task', { id: 't-gone', title: 'Deleted' }, 100)), deleted: true },
    ];
    let open; GATE = new Promise(r => { open = r; });
    W.resetSyncState();
    await W.syncFromServer();
    const have = () => W.DB.tasks.map(x => x.id).sort().join(',');
    if (have() !== 't-new') errors.push('step6: first load should only have the recent task, got: ' + have());
    if (!W.DB.clients.some(c => c.name === 'Old Client') || !W.DB.folders.some(f => f.name === 'Old Folder')) errors.push('step6: old clients/folders must load first');
    if (!W.S.olderLoading) errors.push('step6: S.olderLoading should be true while older tasks load');
    if (!QUERIES.some(q => q.includes('deleted=false or'))) errors.push('step6: first load must use the recent filter: ' + QUERIES.join(' | '));
    W.S.view = 'list'; W.S.q = 'old'; W.load();
    if (!W.monthBanner().includes(W.t('ui.loadingOlder'))) errors.push('step6: search should show the "loading older" banner');
    W.S.q = '';
    open(); GATE = null;
    await Promise.race([W.olderReady(), new Promise((_, no) => setTimeout(() => no(new Error('olderReady timeout')), 2000))]);
    if (have() !== 't-done,t-new,t-open') errors.push('step6: after background load expected t-done,t-new,t-open, got: ' + have());
    if (W.S.olderLoading) errors.push('step6: S.olderLoading should be false when done');
    if (!QUERIES.some(q => q.includes('kind=task deleted=false updated_at<'))) errors.push('step6: older query missing: ' + QUERIES.join(' | '));
  } catch (e) { errors.push('step6: ' + (e.stack || e)); }
  // Recurring attachments: form renders, new tasks get the template's files & links, shared files are not deleted
  try {
    const rc = { _id: 'r-att', title: 'Monthly report', freq: 'monthly', day: '12', client: 'Old Client', type: 'Desain', priority: 'Sedang',
      files: [{ id: 'F-shared', name: 'brief.pdf', size: 1200 }], links: [{ url: 'https://figma.com/file/abc/Report' }], from: '2026-01-01' };
    W.DB.recurs.push(rc);
    W.openRecurForm('r-att');
    if (W.ATT.recur.files().length !== 1 || W.attLinks('recur').length !== 1) errors.push('recur att: form should show 1 file + 1 link');
    W.recurFlush(); // nothing changed → links must not be rewritten
    W.makeInstance(rc, '2027-01-12');
    const inst = W.DB.tasks.find(x => x.recur === 'r-att');
    if (!inst || (inst.files || []).length !== 1 || (inst.links || []).length !== 1) errors.push('recur att: new task should carry the file and link: ' + JSON.stringify(inst && { f: inst.files, l: inst.links }));
    REMOVED.length = 0;
    W.attDeleteObjects(['F-shared', 'F-orphan']);
    if (REMOVED.some(p => p.endsWith('F-shared'))) errors.push('recur att: a file still used by a template/task must not be deleted');
    if (!REMOVED.some(p => p.endsWith('F-orphan'))) errors.push('recur att: an unused file should be deleted');
    W.$('#recurForm').close && W.recurClosed();
  } catch (e) { errors.push('recur att: ' + (e.stack || e)); }
  // A client typed into a new task stays in the sidebar after that task is deleted
  try {
    W.S.client = ''; W.S.folder = '';
    const tk = W.createTask({ title: 'One-off', client: 'Typed Client', status: 'To Do', type: 'Desain', priority: 'Sedang' });
    if (!W.DB.clients.some(c => c.name === 'Typed Client')) errors.push('client: typing a new client in a task should create a client record');
    W.mutate('task', tk.id, { t: 'del' }); W.load();
    if (!W.S.clients.includes('Typed Client')) errors.push('client: should stay in the sidebar after its only task is deleted');
    const before = W.DB.clients.length;
    W.DB.tasks.push({ id: 'legacy', title: 'Legacy', client: 'Legacy Client', status: 'To Do' });
    W.ensureTaskClients(); W.ensureTaskClients();
    if (W.DB.clients.length !== before + 1) errors.push('client: backfill should add each missing client exactly once');
  } catch (e) { errors.push('client: ' + (e.stack || e)); }
  // Deadline can't be before the schedule date (the case from the screenshot: schedule 11 Dec, deadline 4 Dec)
  try {
    const d = { date: '2026-12-11', start: '15:30', end: '16:30', deadline: '2026-12-04' };
    const err = W.normSchedule(d);
    if (d.deadline !== '2026-12-11' || err) errors.push('deadline: should move up to the schedule date: ' + JSON.stringify(d) + ' ' + err);
    const ok = { date: '2026-12-01', start: '12:00', end: '13:00', deadline: '2026-12-05' }; W.normSchedule(ok);
    if (ok.deadline !== '2026-12-05') errors.push('deadline: a later deadline must stay as it is');
  } catch (e) { errors.push('deadline: ' + (e.stack || e)); }
  // Folder / project colors: automatic per name, can be changed from the ⋯ menu
  try {
    const a = W.clientColor('Typed Client');
    if (!['blue', 'orange', 'purple', 'green', 'red', 'yellow'].includes(a) || a !== W.clientColor('Typed Client')) errors.push('color: automatic color should be stable');
    W.setClientColor('Typed Client', 'purple');
    if (W.clientColor('Typed Client') !== 'purple') errors.push('color: picked client color not applied');
    W.setClientColor('Legacy Only', 'red'); // project that exists only in tasks → gets a client record with the color
    if (W.clientColor('Legacy Only') !== 'red') errors.push('color: color for a task-only project not applied');
    W.setFolderColor('f-old', 'green');
    const fo = W.DB.folders.find(f => f._id === 'f-old');
    if (!fo || W.folderColor(fo) !== 'green') errors.push('color: picked folder color not applied');
    W.load();
  } catch (e) { errors.push('color: ' + (e.stack || e)); }
  // Toolbar filter / sort / search: filter narrows the visible tasks, menus render, nothing crashes in any view
  try {
    W.S.client = ''; W.S.folder = ''; W.S.q = '';
    W.DB.tasks.push({ id: 'hi', title: 'Urgent', client: 'BSH', status: 'To Do', priority: 'Tinggi', type: 'Desain', createdAt: W.ymd(new Date()) }); W.load();
    const all = W.visible().length;
    W.toggleFilter('prio', 'Tinggi');
    const only = W.visible();
    if (!only.length || only.some(x => x.priority !== 'Tinggi') || only.length >= all) errors.push('filter: priority filter not applied');
    if (!W.filterMenuHTML().includes('toggleFilter')) errors.push('filter: menu did not render');
    W.setSort('priority');
    for (const view of ['board', 'list', 'calendar', 'today']) { W.S.view = view; W.load(); }
    W.clearFilters(); W.setSort('deadline');
    if (W.visible().length !== all) errors.push('filter: clear filters should show everything again');
  } catch (e) { errors.push('filter: ' + (e.stack || e)); }
  // forward references through window must resolve (they are called at runtime from earlier modules)
  for (const n of ['render', 'openForm', 'renderClientNav', 'inScope', 'recurGhosts', 'MONTHS', 'findTask', 'wsLoad', 'startData'])
    if (typeof W[n] === 'undefined') errors.push('missing on window: ' + n);
}
if (errors.length) { console.error('SMOKE FAILED\n' + errors.join('\n\n')); process.exit(1); }
console.log('smoke ok: all modules loaded, every view rendered for 3 scopes × 2 calendar modes');
