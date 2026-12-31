import test from 'node:test';
import assert from 'node:assert/strict';
import { dayOf, inSpan, measured, spanOf, unpack } from '../docs/span.mjs';
import { statsHtml, tiles } from '../docs/stats.mjs';

const H = 36e5, now = +new Date(2026, 11, 31, 20, 0), began = +new Date(2026, 11, 25, 3, 30), at = (t) => Math.round((t - began) / 1e4).toString(36), on = (d, h) => +new Date(2026, 11, d, h);
const piece = (id, day, sent, small = '', model = 0) => [id.toString(36), at(on(day, 8)), at(on(day, 9)), at(on(day, 11)), at(on(day, 12)), sent, model, 0, 0, 0, small].join(',');
const history = { from: began, pieces: [piece(1, 25, 0), piece(2, 28, 2), piece(3, 30, 1), piece(4, 31, 0), piece(5, 31, 3, '1', 1), [(6).toString(36), at(on(31, 13)), '', '', '', 0, '', '', 0, 0, ''].join(',')].join(';'),
  runs: [[at(on(28, 9)), (360).toString(36), 0, 0, 0, 2, 1], [at(on(31, 9)), (180).toString(36), 0, 0, 0, 4, 1]].map((r) => r.join(',')).join(';'), back: `${at(on(28, 10))},0;${at(on(30, 10))},1`, reasons: ['review', 'tests'], faults: `${at(on(31, 10))},0`, types: ['save and load'], stops: at(on(30, 5)), more: '', helped: '', advice: '', did: '', trains: `${at(on(31, 12))},${(6).toString(36)},2,1`,
  logins: ['claude4'], models: ['sonnet', 'neon'], agents: ['builder'], areas: ['guns'], trials: [{ name: 'neon', started: 1, right: 0, wrong: 1, verdict: null, tasks: 10, need: 4 }], small: { open: 7, felt: 2 } };
const measure = { name: '<img src=x>', before: new Date(on(28, 0)).toISOString(), from: new Date(on(31, 0)).toISOString(), goal: 50, least: 40, pieces: 1 };
const s = { id: 'x', name: 'Demo', counts: { done: 4, total: 5 }, tasks: [{ id: 6, status: 'ready', title: 'Six' }], finishedTasks: [], workersNow: [], merging: [], posts: [], agents: {}, crew: { seats: { claude4: { sonnet: 2 } }, logins: [] }, page: { areas: [{ id: 'guns', name: 'Guns', about: '', files: [] }], measure }, stats: { history } };

test('the days he chooses: ready ones, his own, the wrong way round, and outside of what there is', () => {
  const day = (p) => { const x = spanOf(p, began, now); return [x.first, x.last, x.now, x.whole]; };
  assert.deepEqual(day('all'), ['2026-12-25', '2026-12-31', true, true]); assert.deepEqual(day('today'), ['2026-12-31', '2026-12-31', true, false]); assert.deepEqual(day('yesterday'), ['2026-12-30', '2026-12-30', false, false]); assert.deepEqual(day('three'), ['2026-12-29', '2026-12-31', true, false]);
  assert.deepEqual(day('2026-12-28..2026-12-26'), ['2026-12-26', '2026-12-28', false, false]); assert.deepEqual(day('2020-01-01..2030-01-01'), day('all')); assert.deepEqual(day('rubbish..x'), day('all')); assert.deepEqual(day(null), day('all')); assert.equal(dayOf(on(5, 1)), '2026-12-05');
});
test('only what happened in those days counts, and clean-ups are counted apart', () => {
  const h = unpack(history), of = (p) => inSpan(s, h, spanOf(p, h.from, now)), tile = (p) => Object.fromEntries(tiles(of(p), now).map(([k, v]) => [k, v]));
  assert.deepEqual(of('all').finishedTasks.map((t) => t.id), [4, 3, 2, 1]); assert.equal(tile('all')['Clean-ups'], 1); assert.equal(tile('all')['Right the first time'], '50%'); assert.equal(tile('today')['Went into the game'], 1); assert.equal(tile('yesterday')['Came back'], 1);
  assert.equal('Working now' in tile('yesterday'), false, 'a past day has no now'); const old = of('2026-12-28..2026-12-28'); assert.deepEqual(old.stats.sent, { review: 1 }); assert.equal(old.stats.stages.build, 60); assert.deepEqual(old.tasks.filter((t) => t.status === 'done').map((t) => t.id).sort(), [1, 2]);
  assert.equal(unpack(null), null); assert.equal(unpack({ from: 1 }), null);
});
test('whether the changes helped: only pieces started after them, without clean-ups', () => {
  const m = measured(unpack(history), measure, now); assert.deepEqual([m.now.first, m.now.n, m.was.first, m.was.n, m.small.n, m.verdict, m.stops.since], [1, 1, 0, 2, 1, 'good', 0]);
  assert.equal(measured(unpack(history), { ...measure, pieces: 20 }, now).verdict, null); assert.equal(measured(unpack(history), null, now), null);
});
test('the page draws every choice, with and without history, and text never becomes markup', () => {
  for (const p of ['all', 'today', 'yesterday', '2026-12-26..2026-12-27', '"><b>..x']) for (const w of [260, 600]) assert.doesNotMatch(statsHtml(s, now, w, p), /<img|undefined|NaN|Infinity/, p);
  assert.match(statsHtml(s, now, 400), /data-day="from"[^]*Trial of Neon/); assert.doesNotMatch(statsHtml({ ...s, stats: null }, now, 400), /data-span/);
});
