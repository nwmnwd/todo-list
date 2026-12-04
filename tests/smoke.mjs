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
  supabase: { createClient: () => anything('sb') }, morphdom: (a, b) => a, google: undefined,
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
  // forward references through window must resolve (they are called at runtime from earlier modules)
  for (const n of ['render', 'openForm', 'renderClientNav', 'inScope', 'recurGhosts', 'MONTHS', 'findTask', 'wsLoad', 'startData'])
    if (typeof W[n] === 'undefined') errors.push('missing on window: ' + n);
}
if (errors.length) { console.error('SMOKE FAILED\n' + errors.join('\n\n')); process.exit(1); }
console.log('smoke ok: all modules loaded, every view rendered for 3 scopes × 2 calendar modes');
