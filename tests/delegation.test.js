// Tes event delegation (public/js/core.js): on() → atribut data-on-*, dispatch() menjalankan aksi terdaftar
// dari elemen terdalam ke atas, penanda A.* diisi saat event, ['stop'] menghentikan handler induk.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../public/js/core.js');

/** Elemen tiruan minimal: atribut, induk, closest('[data-on-x]'). */
function el(attrs = {}, parent = null, props = {}) {
  const e = { attrs: { ...attrs }, parentElement: parent, parentNode: parent, ...props,
    getAttribute: n => (n in e.attrs ? e.attrs[n] : null),
    hasAttribute: n => n in e.attrs,
    closest(sel) { const n = sel.slice(1, -1); for (let x = e; x; x = x.parentElement) if (x.hasAttribute(n)) return x; return null; } };
  return e;
}
/** Ambil nilai atribut dari string on(): ` data-on-click="…"` → JSON mentah (seperti yang dibaca browser). */
const attrOf = html => {
  const m = html.match(/^ (data-on-[a-z]+)="(.*)"$/);
  return [m[1], m[2].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')];
};
function ev(target) {
  const e = { target, cancelBubble: false, defaultPrevented: false, immediate: false,
    stopPropagation() { e.cancelBubble = true; }, preventDefault() { e.defaultPrevented = true; },
    stopImmediatePropagation() { e.immediate = true; } };
  return e;
}

test('on() escapes values as data, never as code', () => {
  const html = C.on('click', ['t_open', `x" onclick="alert(1)'<b>`]);
  assert.ok(!html.slice(' data-on-click="'.length, -1).includes('"'), 'no raw double quote inside the attribute');
  const [, json] = attrOf(html);
  assert.deepEqual(JSON.parse(json), [['t_open', `x" onclick="alert(1)'<b>`]]);
});

test('dispatch runs inner then outer handlers, fills A.* markers', () => {
  const log = [];
  C.actions({ t_outer: id => log.push('outer:' + id), t_inner: (v, elArg, parent, e) => log.push(['inner', v, elArg === inner, parent === outer, !!e.target]) });
  const [oa, oj] = attrOf(C.on('click', ['t_outer', 'card1']));
  const outer = el({ [oa]: oj });
  const [ia, ij] = attrOf(C.on('click', ['t_inner', C.A.value, C.A.el, C.A.parent, C.A.event]));
  const inner = el({ [ia]: ij }, outer, { value: 'typed' });
  const leaf = el({}, inner);
  const e = ev(leaf);
  C.dispatch('click', e);
  assert.deepEqual(log, [['inner', 'typed', true, true, true], 'outer:card1']);
  assert.equal(e.immediate, false);
});

test("['stop'] keeps parent handlers (and other document listeners) from running", () => {
  const log = [];
  C.actions({ t_a: () => log.push('a'), t_b: () => log.push('b') });
  const [oa, oj] = attrOf(C.on('click', ['t_a']));
  const outer = el({ [oa]: oj });
  const [ia, ij] = attrOf(C.on('click', ['stop'], ['prevent'], ['t_b']));
  const inner = el({ [ia]: ij }, outer);
  const e = ev(inner);
  C.dispatch('click', e);
  assert.deepEqual(log, ['b']);
  assert.ok(e.defaultPrevented && e.cancelBubble && e.immediate);
});

test('handler that re-renders (detaches the element) still lets parent handlers run', () => {
  const log = [];
  const [oa, oj] = attrOf(C.on('click', ['t_parent']));
  const outer = el({ [oa]: oj });
  const [ia, ij] = attrOf(C.on('click', ['t_detach']));
  const inner = el({ [ia]: ij }, outer);
  C.actions({ t_detach: () => { log.push('detach'); inner.parentElement = null; }, t_parent: () => log.push('parent') });
  C.dispatch('click', ev(inner));
  assert.deepEqual(log, ['detach', 'parent']);
});

test('blur only fires on the element itself; unknown actions are reported, not thrown', () => {
  const log = [];
  C.actions({ t_blur: v => log.push(v) });
  const [ba, bj] = attrOf(C.on('blur', ['t_blur', C.A.value]));
  const parent = el({ [ba]: bj }, null, { value: 'parent' });
  const child = el({}, parent);
  C.dispatch('blur', ev(child));
  assert.deepEqual(log, []);
  C.dispatch('blur', ev(el({ [ba]: bj }, null, { value: 'self' })));
  assert.deepEqual(log, ['self']);
  const err = console.error; let msg = ''; console.error = m => { msg = m; };
  const [ua, uj] = attrOf(C.on('click', ['t_doesNotExist']));
  assert.doesNotThrow(() => C.dispatch('click', ev(el({ [ua]: uj }))));
  console.error = err;
  assert.match(msg, /Unknown action: t_doesNotExist/);
});

test('actions never use e.currentTarget (with delegation it is document; pass the element via A.el)', () => {
  const fs = require('node:fs'), path = require('node:path'), dir = path.join(__dirname, '..', 'public', 'js');
  const hits = fs.readdirSync(dir).filter(f => f.endsWith('.js') && f !== 'core.js')
    .flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').map((l, i) => [f, i + 1, l]))
    .filter(([, , l]) => /\bcurrentTarget\b/.test(l.replace(/\/\*.*?\*\/|\/\/.*$/g, '')));
  assert.deepEqual(hits.map(([f, n]) => `${f}:${n}`), []);
});
