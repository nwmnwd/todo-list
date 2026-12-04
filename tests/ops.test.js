// Tes operasi sinkron (public/js/ops.js): idempoten, aman diterapkan ulang (rebase), riwayat aktivitas benar.
const test = require('node:test');
const assert = require('node:assert/strict');
const { applyOp, applyOps, getLinks, ACT_MERGE_MS } = require('../public/js/ops.js');

const base = () => ({ id: 't1', title: 'Email', status: 'To Do', priority: 'Sedang', links: [], subtasks: [] });
const T = 1_700_000_000_000;

test('create builds the object and logs it; resending does not overwrite', () => {
  const o = applyOp(null, { t: 'create', obj: base(), ts: T, by: 'A' });
  assert.equal(o.title, 'Email');
  assert.deepEqual(o.activity.map(e => e.k), ['create']);
  const again = applyOp(o, { t: 'create', obj: { ...base(), title: 'Other' }, ts: T + 1 });
  assert.equal(again.title, 'Email');
});

test('create does not mutate the op payload', () => {
  const op = { t: 'create', obj: base() };
  const o = applyOp(null, op);
  o.title = 'changed';
  assert.equal(op.obj.title, 'Email');
});

test('del removes; ops on a deleted row are ignored', () => {
  assert.equal(applyOp(base(), { t: 'del' }), null);
  assert.equal(applyOp(null, { t: 'set', f: { title: 'x' } }), null);
});

test('set merges fields and logs changes', () => {
  const o = applyOp(base(), { t: 'set', f: { status: 'Proses', title: 'Email owner' }, ts: T, by: 'A' });
  assert.equal(o.status, 'Proses');
  assert.equal(o.title, 'Email owner');
  assert.deepEqual(o.activity.map(e => e.k).sort(), ['status', 'title']);
});

test('set to Selesai stamps doneAt once; reopening clears it', () => {
  let o = applyOp(base(), { t: 'set', f: { status: 'Selesai' }, at: '2026-12-04' });
  assert.equal(o.doneAt, '2026-12-04');
  o = applyOp(o, { t: 'set', f: { status: 'Selesai' }, at: '2026-12-09' });
  assert.equal(o.doneAt, '2026-12-04');
  o = applyOp(o, { t: 'set', f: { status: 'Proses' } });
  assert.equal(o.doneAt, '');
});

test('rapid title edits merge into one activity entry; changing back removes it', () => {
  let o = base();
  o = applyOp(o, { t: 'set', f: { title: 'A' }, ts: T, by: 'X' });
  o = applyOp(o, { t: 'set', f: { title: 'AB' }, ts: T + 1000, by: 'X' });
  assert.equal(o.activity.filter(e => e.k === 'title').length, 1);
  assert.equal(o.activity.at(-1).to, 'AB');
  o = applyOp(o, { t: 'set', f: { title: 'Email' }, ts: T + 2000, by: 'X' });
  assert.equal(o.activity.filter(e => e.k === 'title').length, 0);
});

test('edits further apart than the merge window are logged separately', () => {
  let o = applyOp(base(), { t: 'set', f: { title: 'A' }, ts: T, by: 'X' });
  o = applyOp(o, { t: 'set', f: { title: 'B' }, ts: T + ACT_MERGE_MS + 1, by: 'X' });
  assert.equal(o.activity.filter(e => e.k === 'title').length, 2);
});

test('subtasks: add is idempotent, insert after, done, rename, remove', () => {
  let o = base();
  const s1 = { id: 's1', title: 'One', done: false }, s2 = { id: 's2', title: 'Two', done: false }, s3 = { id: 's3', title: 'Mid', done: false };
  o = applyOps(o, [{ t: 'sub+', s: s1 }, { t: 'sub+', s: s2 }, { t: 'sub+', s: s1 }, { t: 'sub+', s: s3, after: 's1' }]);
  assert.deepEqual(o.subtasks.map(s => s.id), ['s1', 's3', 's2']);
  o = applyOp(o, { t: 'subDone', id: 's1', done: true, at: '2026-12-04' });
  assert.equal(o.subtasks[0].done, true);
  assert.equal(o.subtasks[0].doneAt, '2026-12-04');
  o = applyOp(o, { t: 'subTitle', id: 's2', title: 'Two!' });
  assert.equal(o.subtasks[2].title, 'Two!');
  o = applyOp(o, { t: 'sub-', id: 's3' });
  assert.deepEqual(o.subtasks.map(s => s.id), ['s1', 's2']);
  // op on a subtask removed elsewhere is a no-op
  assert.deepEqual(applyOp(o, { t: 'subDone', id: 'gone', done: true }).subtasks.length, 2);
});

test('files: add/remove by id are idempotent', () => {
  let o = base();
  const f = { id: 'f1', name: 'brief.pdf', size: 10 };
  o = applyOps(o, [{ t: 'file+', f }, { t: 'file+', f }]);
  assert.equal(o.files.length, 1);
  o = applyOps(o, [{ t: 'file-', id: 'f1' }, { t: 'file-', id: 'f1' }]);
  assert.equal(o.files.length, 0);
});

test('comments: add once per id, delete by id', () => {
  let o = base();
  o = applyOps(o, [{ t: 'cmt+', id: 'c1', text: 'hi', ts: T, by: 'A' }, { t: 'cmt+', id: 'c1', text: 'hi', ts: T, by: 'A' }]);
  assert.equal(o.activity.filter(e => e.k === 'comment').length, 1);
  o = applyOp(o, { t: 'cmt-', id: 'c1' });
  assert.equal(o.activity.filter(e => e.k === 'comment').length, 0);
});

test('rebase: replaying local ops on a newer server version keeps both changes', () => {
  // server got a status change from another device; our queued ops change title + add a subtask
  const server = applyOp(base(), { t: 'set', f: { status: 'Revisi' } });
  const queued = [{ t: 'set', f: { title: 'Email v2' } }, { t: 'sub+', s: { id: 's1', title: 'Check', done: false } }];
  const merged = applyOps(structuredClone(server), queued);
  assert.equal(merged.status, 'Revisi');
  assert.equal(merged.title, 'Email v2');
  assert.equal(merged.subtasks.length, 1);
  // applying the same queue twice (retry after a lost response) gives the same result
  assert.deepEqual(applyOps(structuredClone(merged), queued.slice(1)).subtasks, merged.subtasks);
});

test('old single-link tasks are read as a list', () => {
  assert.deepEqual(getLinks({ link: 'https://figma.com/x' }), [{ url: 'https://figma.com/x' }]);
  assert.deepEqual(getLinks({ links: [{ url: 'a' }, null, { url: '' }] }), [{ url: 'a' }]);
  // setting links drops the legacy field
  const o = applyOp({ ...base(), link: 'old' }, { t: 'set', f: { links: [{ url: 'new' }] } });
  assert.equal('link' in o, false);
});
