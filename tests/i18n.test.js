// Tes teks UI (public/js/i18n/en.js): setiap kunci t('…') di kode ada di kamus, dan teks bahasa Inggris
// yang tertulis di index.html sama dengan nilai kuncinya (index.html hanya cadangan sebelum JS jalan).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../public/js/core.js');

const PUB = path.join(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const get = key => key.split('.').reduce((o, k) => (o == null ? o : o[k]), C.DICT);
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const norm = s => s.replace(/\s+/g, ' ').trim();

test('every t() key used in the modules exists in en.js', () => {
  const missing = [];
  const files = fs.readdirSync(path.join(PUB, 'js')).filter(f => f.endsWith('.js'));
  for (const f of files) {
    const src = fs.readFileSync(path.join(PUB, 'js', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of src.matchAll(/\bt\(\s*'([\w.]+)'/g)) {
      const v = get(m[1]);
      if (typeof v !== 'string' && typeof v !== 'function') missing.push(`${f}: ${m[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('index.html: data-i18n keys exist and match the English text written in the page', () => {
  const bad = [];
  for (const m of html.matchAll(/<([a-z]+)([^>]*?)\sdata-i18n="([\w.]+)"([^>]*)>([^<]*)/g)) {
    const v = get(m[3]);
    if (typeof v !== 'string') bad.push('missing ' + m[3]);
    else if (norm(decode(m[5])) && norm(decode(m[5])) !== norm(v)) bad.push(`${m[3]}: page "${norm(decode(m[5]))}" ≠ en.js "${v}"`);
  }
  for (const m of html.matchAll(/<[a-z]+([^>]*?)\sdata-i18n-attr="([^"]+)"([^>]*)>/g)) {
    const tag = m[0];
    for (const pair of m[2].split(';')) {
      const [a, k] = pair.split(':');
      const v = get(k), cur = (tag.match(new RegExp('\\s' + a + '="([^"]*)"')) || [])[1];
      if (typeof v !== 'string') bad.push('missing ' + k);
      else if (cur !== undefined && decode(cur) !== v) bad.push(`${k} (${a}): page "${decode(cur)}" ≠ en.js "${v}"`);
    }
  }
  for (const m of html.matchAll(/data-i18n-html="([\w.]+)"[^>]*>([\s\S]*?)<\/div>/g))
    if (norm(m[2]) !== norm(get(m[1]) || '')) bad.push(`${m[1]}: html differs`);
  assert.deepEqual(bad, []);
  assert.ok((html.match(/data-i18n/g) || []).length > 100);
});

test('t() fills {vars}, supports function values, and falls back to the key', () => {
  assert.equal(C.t('views.board'), 'Board');
  assert.equal(C.t('page.form.save'), 'Save');
  const warn = console.warn; console.warn = () => {};
  assert.equal(C.t('no.such.key'), 'no.such.key');
  console.warn = warn;
  C.DICT.__test = { hi: 'Hi {name}, {n} left', n: ({ n }) => `${n} task${n === 1 ? '' : 's'}` };
  assert.equal(C.t('__test.hi', { name: 'Rani', n: 2 }), 'Hi Rani, 2 left');
  assert.equal(C.t('__test.n', { n: 1 }), '1 task');
  assert.equal(C.t('__test.n', { n: 3 }), '3 tasks');
  delete C.DICT.__test;
});
