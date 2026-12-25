// Tes aturan bisnis (public/js/domain.js): rentang jadwal→deadline, bulan tugas, deadline, scope klien/folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../public/js/domain.js');

const ids = list => list.map(t => t.id).sort();
// Jadwal 4 Des 12:00 → deadline 10 Des 13:00
const multi = { id: 'm', status: 'To Do', date: '2026-12-04', start: '12:00', end: '13:00', deadline: '2026-12-10' };
const single = { id: 's', status: 'To Do', date: '2026-12-04', start: '09:00', end: '10:00' };
const noTime = { id: 'n', status: 'Proses', date: '2026-12-04', deadline: '2026-12-06' };
const dueOnly = { id: 'd', status: 'To Do', deadline: '2026-12-05' };
const done = { id: 'x', status: 'Selesai', deadline: '2026-12-05', doneAt: '2026-12-03' };
const all = [multi, single, noTime, dueOnly, done];

test('endDay / multiDay: end time belongs to the deadline when it is after the schedule date', () => {
  assert.equal(D.endDay(multi), '2026-12-10');
  assert.equal(D.multiDay(multi), true);
  assert.equal(D.endDay(single), '2026-12-04');
  assert.equal(D.multiDay(single), false);
  assert.equal(D.multiDay({ date: '2026-12-04', start: '09:00', deadline: '2026-12-04' }), false); // same day
  assert.equal(D.multiDay({ date: '2026-12-04', start: '09:00', deadline: '2026-12-01' }), false); // deadline before schedule
  assert.equal(D.multiDay(noTime), false); // no start time
});

test('calendar: start day and days in between are spans, deadline day is a deadline chip', () => {
  const day = ds => D.calendarTaskParts(all, ds);
  assert.deepEqual(ids(day('2026-12-04').timed), ['s']);           // single-day block only
  assert.deepEqual(ids(day('2026-12-04').span), ['m', 'n']);        // multi start day + date without time
  assert.deepEqual(ids(day('2026-12-07').span), ['m']);             // in between
  assert.deepEqual(ids(day('2026-12-10').span), []);                // deadline day: not a span…
  assert.deepEqual(ids(day('2026-12-10').deadline), ['m']);         // …but a deadline chip
  assert.deepEqual(ids(day('2026-12-05').deadline), ['d', 'x']);    // finished tasks keep their chip (shown as done)
  assert.deepEqual(ids(day('2026-12-11').span), []);                // after the deadline
});

test('schedule page: timed, ongoing, due today and backlog never overlap', () => {
  const p = D.scheduleParts(all, '2026-12-05');
  assert.deepEqual(ids(p.timed), []);
  assert.deepEqual(ids(p.run), ['m']);                                // multi-day task is ongoing
  assert.deepEqual(ids(p.due), ['d']);                                // done task is not "due"
  assert.deepEqual(ids(p.backlog), ['n', 's']);
  const seen = [...p.timed, ...p.run, ...p.due, ...p.backlog].map(t => t.id);
  assert.equal(new Set(seen).size, seen.length);
  const start = D.scheduleParts(all, '2026-12-04');
  assert.deepEqual(ids(start.timed), ['m', 's']);
});

test('taskMonth: done tasks move to the month they were finished', () => {
  const today = '2026-12-04';
  assert.equal(D.taskMonth({ status: 'Selesai', doneAt: '2027-01-02', createdAt: '2026-12-01' }, today), '2027-01');
  assert.equal(D.taskMonth({ status: 'Proses', period: '2027-02', createdAt: '2026-12-01' }, today), '2027-02');
  assert.equal(D.taskMonth({ status: 'To Do', createdAt: '2026-11-20' }, today), '2026-11');
  assert.equal(D.taskMonth({ status: 'To Do' }, today), '2026-12');
});

test('dueState: overdue / today / later, finished tasks are never overdue', () => {
  const today = '2026-12-04';
  assert.equal(D.dueState({ status: 'To Do', deadline: '2026-12-03' }, today), 'late');
  assert.equal(D.dueState({ status: 'To Do', deadline: '2026-12-04' }, today), 'soon');
  assert.equal(D.dueState({ status: 'To Do', deadline: '2026-12-09' }, today), '');
  assert.equal(D.dueState({ status: 'Selesai', deadline: '2026-12-01' }, today), '');
  assert.equal(D.dueState({ status: 'To Do' }, today), '');
});

test('client scope: all projects, one project, or a folder of projects', () => {
  assert.equal(D.inClientScope('BSH', { client: '', folderClients: null }), true);
  assert.equal(D.inClientScope('BSH', { client: 'BSH', folderClients: null }), true);
  assert.equal(D.inClientScope('Google Map', { client: 'BSH', folderClients: null }), false);
  assert.equal(D.inClientScope('Google Map', { client: '', folderClients: ['Google Map', 'BSH'] }), true);
  assert.equal(D.inClientScope('', { client: '', folderClients: ['BSH'] }), false); // task without client is not in a folder
  assert.equal(D.inClientScope('BSH', { client: '', folderClients: [] }), false);   // folder removed / empty
});

test('filter: priority, type and deadline groups combine (AND); empty filter shows everything', () => {
  const today = '2026-12-04';
  const ts = [
    { id: 'a', priority: 'Tinggi', type: 'Desain', status: 'To Do', deadline: '2026-12-01' },  // overdue
    { id: 'b', priority: 'Sedang', type: 'Meeting', status: 'To Do', deadline: '2026-12-04' }, // today
    { id: 'c', priority: 'Rendah', type: 'Desain', status: 'To Do', deadline: '2026-12-10' },  // within 7 days
    { id: 'd', priority: 'Tinggi', type: 'Admin', status: 'Selesai', deadline: '2026-11-20' }, // done → not overdue
    { id: 'e', type: 'Desain', status: 'To Do' },                                             // no deadline, default priority Sedang
  ];
  const run = f => ids(ts.filter(t => D.matchFilter(t, { ...D.EMPTY_FILTER, ...f }, today)));
  assert.deepEqual(run({}), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(run({ prio: ['Tinggi'] }), ['a', 'd']);
  assert.deepEqual(run({ prio: ['Sedang'] }), ['b', 'e']);
  assert.deepEqual(run({ type: ['Desain'], prio: ['Tinggi', 'Rendah'] }), ['a', 'c']);
  assert.deepEqual(run({ due: 'overdue' }), ['a']);
  assert.deepEqual(run({ due: 'today' }), ['b']);
  assert.deepEqual(run({ due: 'week' }), ['b', 'c']);
  assert.deepEqual(run({ due: 'none' }), ['e']);
  assert.equal(D.filterCount({ prio: ['Tinggi'], type: ['Desain', 'Admin'], due: 'week' }), 4);
});

test('sort: each key orders as expected, ties fall back to deadline then title', () => {
  const ts = [
    { id: 'x', title: 'banner', priority: 'Rendah', createdAt: '2026-12-01', deadline: '2026-12-09', client: 'BSH' },
    { id: 'y', title: 'Agenda', priority: 'Tinggi', createdAt: '2026-12-03', client: '' },
    { id: 'z', title: 'Copy', priority: 'Tinggi', createdAt: '2026-11-28', deadline: '2026-12-05', client: 'Acme' },
  ];
  const order = k => ts.slice().sort(D.taskSorter(k)).map(t => t.id);
  assert.deepEqual(order('deadline'), ['z', 'x', 'y']); // no deadline last
  assert.deepEqual(order('priority'), ['z', 'y', 'x']); // High (tie → deadline first), then Low
  assert.deepEqual(order('newest'), ['y', 'x', 'z']);
  assert.deepEqual(order('title'), ['y', 'x', 'z']);    // case-insensitive
  assert.deepEqual(order('client'), ['z', 'x', 'y']);   // no client last
  assert.deepEqual(order('unknown'), order('deadline'));
});

// Ekspor CSV laporan ruang kerja (format sama dengan impor)
test('reportCSV: header impor, urut per status lalu order, PIC digabung, BOM + CRLF', () => {
  const items = [
    { item: 'Feed IG', status: 'Complete', order: 1, pic: ['Rani'] },
    { item: 'Brosur', status: 'On Going', order: 5, pic: ['Rani', 'Budi'], details: 'A5, 2 sisi' },
    { item: 'Banner', status: 'On Going', order: 2, pic: [] },
    { item: 'Video', status: 'Pending', order: 0 },
  ];
  const csv = D.reportCSV(items, ['On Going', 'Pending', 'Blocked', 'Complete']);
  assert.ok(csv.startsWith('\ufeffItem,Details,Division,PIC,Remark,Progress,Update Progress\r\n'));
  const lines = csv.slice(1).trim().split('\r\n');
  assert.deepEqual(lines.slice(1).map(l => l.split(',')[0]), ['Banner', 'Brosur', 'Video', 'Feed IG']);
  assert.equal(lines[2], 'Brosur,"A5, 2 sisi",,"Rani, Budi",,,On Going');
});
test('toCSV: tanda kutip, baris baru & koma di dalam sel', () => {
  assert.equal(D.toCSV([['Menunggu "final" copy', 'baris 1\nbaris 2', 'a,b', '']]),
    '\ufeff"Menunggu ""final"" copy","baris 1\nbaris 2","a,b",\r\n');
});
test('CSV: sel yang mirip rumus dilindungi saat ekspor & dipulihkan saat impor', () => {
  for (const v of ['=SUM(A1)', '+62 812', '-revisi', '@here']) {
    const cell = D.csvCell(v);
    assert.equal(cell, "'" + v);
    assert.equal(D.csvUnguard(cell), v);
  }
  assert.equal(D.csvCell('Biasa'), 'Biasa');
  assert.equal(D.csvUnguard("'teks biasa"), "'teks biasa"); // apostrof biasa tidak dibuang
});
