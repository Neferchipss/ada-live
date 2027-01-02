import test from 'node:test';
import assert from 'node:assert/strict';
import { dayOf, inSpan, measured, spanOf, unpack } from '../docs/span.mjs';
import { bestFive, statsHtml, tiles } from '../docs/stats.mjs';

const H = 36e5, now = +new Date(2026, 11, 31, 20, 0), began = +new Date(2026, 11, 25, 3, 30), at = (t) => Math.round((t - began) / 1e4).toString(36), on = (d, h) => +new Date(2026, 11, d, h);
const piece = (id, day, sent, small = '', model = 0) => [id.toString(36), at(on(day, 8)), at(on(day, 9)), at(on(day, 11)), at(on(day, 12)), sent, model, 0, 0, 0, small].join(',');
const history = { from: began, pieces: [piece(1, 25, 0), piece(2, 28, 2), piece(3, 30, 1), piece(4, 31, 0), piece(5, 31, 3, '1', 1), [(6).toString(36), at(on(31, 13)), '', '', '', 0, '', '', 0, 0, ''].join(',')].join(';'),
  runs: [[at(on(28, 9)), (360).toString(36), 0, 0, 0, 2, 1], [at(on(31, 9)), (180).toString(36), 0, 0, 0, 4, 1]].map((r) => r.join(',')).join(';'), back: `${at(on(28, 10))},0;${at(on(30, 10))},1`, reasons: ['review', 'tests'], faults: `${at(on(31, 10))},0`, types: ['save and load'], stops: at(on(30, 5)), more: '', helped: '', advice: '', did: '', trains: `${at(on(31, 12))},${(6).toString(36)},2,1`,
  logins: ['claude4'], models: ['sonnet', 'neon'], agents: ['builder'], areas: ['guns'], trials: [{ name: 'gemini-4-neon-high', started: 1, right: 0, wrong: 1, verdict: null, tasks: 10, need: 4 }], small: { open: 7, felt: 2 } };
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
  assert.match(statsHtml(s, now, 400), /data-day="from"[^]*Trial of the Neons/); assert.doesNotMatch(statsHtml({ ...s, stats: null }, now, 400), /data-span/);
});
test('a person whose face is there gets a card of pictures: no words about looks, one voice after his choice', async () => {
  const A = await import('../docs/art.mjs'), BAD = '<img src=x>', pic = (n, says) => ({ n, at: n, ask: false, kind: 'concept', says: 'x', pics: [{ says }], answer: null });
  const make = (over = {}) => A.items({ art: [{ id: 1, title: 'Babuji', group: 'People', state: 'yes', from: [], holds: [], steps: [], rounds: [{ ...pic(1, ''), ask: true, answer: { yes: true, pick: 1, text: '', at: 1 } }, pic(3, 'Hair, sides, back and top'), pic(4, 'Head, front, sides and back')], card: { n: 1, at: 1, role: BAD, details: [['Age', '66'], ['Height', 'tall'], ['Hair', 'grey'], ['Face', 'square'], ['Walk and pace', 'slow']].map(([name, text]) => ({ name, text })), looks: 0, credits: 0, choices: [], choice: null, go: false }, voices: { n: 2, line: 'Beta.', means: '', list: ['A', 'B'].map((id) => ({ id, n: 1, name: `Voice of ${id}`, about: '' })), answer: { pick: 'B', text: '', at: 1 } }, ...over }], tasks: [], workersNow: [] })[0];
  const a = make(), html = (look) => A.entryHtml({ tasks: [], workersNow: [], merging: [] }, a, look, (x) => `p${x.key}`, 9); assert.equal(A.isPerson(a), true); assert.deepEqual(A.setsOf(a).map((g) => g.name), ['Face', 'Head', 'Hair']);
  assert.match(html('1.1'), /66 years old/); assert.doesNotMatch(html('1.1'), /tall|square|grey|undefined|data-look="1\.1"/); assert.ok(!html('1.1').includes('<img src=x>')); assert.match(html('4.1'), /p-cols whole[^]*p-big"><img src="p4\.1"[^]*data-look="1\.1"[^]*data-look="4\.1" aria-pressed="true"/);
  assert.doesNotMatch(A.cardHtml(a), /slow/); assert.match(A.cardHtml(a, false, '', true, true), /slow/); assert.match(A.cardHtml(a, true), /data-draft="c1:4"/); assert.doesNotMatch(A.cardHtml(a, true), /data-draft="c1:2"/, 'what he does not see keeps its words'); assert.equal(A.cardTexts(a, new Map([['c1:4', 'fast']]))[2], 'grey');
  assert.match(A.voicesHtml(a, () => '', true), /Voice of B/); assert.doesNotMatch(A.voicesHtml(a, () => '', true), /Voice of A/); assert.match(A.voicesHtml(make({ voices: { ...a.voices, answer: null } }), () => '', true), /Voice of A/); assert.equal(A.isPerson(make({ rounds: [] })), false);
});
test('on the wall a person is a face with a name and one voice, and says only what he still has to do', async () => {
  const A = await import('../docs/art.mjs'), make = (answer) => A.items({ art: [{ id: 1, title: 'Babuji', group: 'People', state: 'yes', from: [], holds: [], steps: [], rounds: [{ n: 1, at: 1, ask: true, kind: 'concept', says: 'x', pics: [{ says: '' }], answer: { yes: true, pick: 1, text: '', at: 1 } }], card: { n: 1, at: 1, role: 'x', details: [{ name: 'Face', text: 'square' }], looks: 0, credits: 0, choices: [], choice: null, go: false }, voices: { n: 2, line: 'x', means: '', list: ['A', 'B'].map((id) => ({ id, n: 1, name: id, about: '' })), answer } }], tasks: [], workersNow: [] })[0];
  const had = make({ pick: 'B', text: '', at: 1 }), asks = make(null); assert.match(A.galleryHtml([had]), /g-grid faces[^]*g-card person/); assert.equal(A.underHtml(had), '<b>Babuji</b>'); assert.match(A.underHtml(asks), /Needs a voice/);
  assert.equal(A.voiceRowHtml(had).match(/data-voice=/g).length, 1); assert.equal(A.voiceRowHtml(asks).match(/data-voice=/g).length, 2);
});
test('the body stands beside the strips with its front, all sides come with a tap, and a face that is sent back says so', async () => {
  const A = await import('../docs/art.mjs'), pic = (n, says, ask = false, answer = null) => ({ n, at: n, ask, kind: 'concept', says: 'x', pics: [{ says }], answer });
  const make = (yes) => A.items({ art: [{ id: 1, title: 'Golu', group: 'People', state: yes ? 'yes' : 'no', from: [], holds: [], steps: [], rounds: [pic(1, '', true, { yes, pick: 1, text: 'x', at: 1 }), pic(2, 'Head, front, sides and back'), pic(3, 'Body, front, side and back')], card: { n: 1, at: 1, role: 'x', details: [{ name: 'Face', text: 'square' }], looks: 0, credits: 0, choices: [], choice: null, go: false } }], tasks: [], workersNow: [] })[0];
  assert.deepEqual(A.setsOf(make(true)).map((g) => g.name), ['Face', 'Head', 'Body']); assert.match(A.underHtml(make(false)), /New face coming/); assert.doesNotMatch(A.underHtml(make(true)), /New face/); assert.equal(A.face(make(false)).round, 1);
});
test('the 3D model stands first among the sets, says that it is not finished, and never stands in for the face', async () => {
  const A = await import('../docs/art.mjs'), pic = (n, says, ask = false, answer = null) => ({ n, at: n, ask, kind: 'concept', says: 'x', pics: [{ says }], answer });
  const [a] = A.items({ art: [{ id: 1, title: 'Bhola', group: 'People', state: '', from: [], holds: [], steps: [], rounds: [pic(1, ''), pic(2, 'Head, front, sides and back'), pic(3, 'Body, front, side and back'), pic(4, 'Model, not finished')], card: { n: 1, at: 1, role: 'x', details: [{ name: 'Face', text: 'square' }], looks: 0, credits: 0, choices: [], choice: null, go: false } }], tasks: [], workersNow: [] });
  assert.deepEqual(A.setsOf(a).map((g) => g.name), ['Face', 'Model', 'Head', 'Body']); assert.equal(A.face(a).round, 1);
  assert.match(A.entryHtml({ tasks: [], workersNow: [], merging: [] }, a, '', (x) => `p${x.key}`, 9), /<h3 class="low">Model, not finished<\/h3>/);
});
test('a person with a 3D model stays a face on the wall, and the window shows the model instead of pictures of it', async () => {
  const A = await import('../docs/art.mjs'), pic = (n, says) => ({ n, at: n, ask: false, kind: 'concept', says: n === 3 ? 'The 3D model so far. Still missing: hair.' : 'x', pics: [{ says }], answer: null });
  const [a] = A.items({ art: [{ id: 1, title: 'Golu', group: 'People', state: '', from: [], holds: [], steps: [], model: { v: '9' }, rounds: [pic(1, ''), pic(2, 'Head, front'), pic(3, 'Model, not finished')], card: { n: 1, at: 1, role: 'x', details: [{ name: 'Face', text: 'square' }], looks: 0, credits: 0, choices: [], choice: null, go: false } }], tasks: [], workersNow: [] });
  assert.equal(A.hasModel(a), true); assert.equal(A.isPerson(a), true); assert.equal(A.fromModel(a), false); assert.equal(A.face(a).round, 1);
  assert.match(A.galleryHtml([a]), /g-card person/); assert.doesNotMatch(A.galleryHtml([a]), /data-alive/);
  const thumbs = A.thumbsHtml(a, '', (x) => `p${x.key}`); assert.match(thumbs, /v-3d[^]*p1\.1[^]*p2\.1/); assert.doesNotMatch(thumbs, /p3\.1/);
  const card = (look) => A.entryHtml({ tasks: [], workersNow: [], merging: [] }, a, look, (x) => `p${x.key}`, 9);
  assert.match(card(''), /p-big"><img src="p1\.1"[^]*p2\.1[^]*data-3d[^]*Still missing: hair/); assert.doesNotMatch(card(''), /p3\.1/); // the same card as without a model: the model stands where the body stood
  assert.doesNotMatch(card('2.1'), /data-3d/); // a set that he opened takes the whole window
});
test('what the work would cost follows the chosen days, and the best five hours slide along', () => {
  const priced = { ...s, stats: { history: { ...history, runs: [[at(on(28, 9)), (360).toString(36), 0, 0, 0, 2, 1, (1250).toString(36)], [at(on(31, 9)), (180).toString(36), 0, 0, 0, 4, 1, (300).toString(36)]].map((r) => r.join(',')).join(';') } } };
  assert.match(statsHtml(priced, now, 400), /What the work would cost[^]*\$16 in all[^]*Claude 4[^]*\$13/); assert.match(statsHtml(priced, now, 400, 'today'), /\$3\.00 in all/); assert.match(statsHtml(priced, now, 400, 'yesterday'), /Nothing was done in these days/); assert.doesNotMatch(statsHtml(s, now, 400), /would cost/);
  assert.equal(bestFive([[0, 5], [4, 5], [6, 5], [20, 9]].map(([h, usd]) => ({ end: h * H, usd }))), 10);
});
test('every part below the days changes with them, and what cannot says so', () => {
  const part = (p, name) => statsHtml(s, now, 400, p).split('<section').find((x) => x.includes(`<h2>${name}`)) || '', days = ['all', 'today', 'yesterday', '2026-12-28..2026-12-28'];
  for (const name of ['Who worked', 'Every part of it', 'How long pieces take', 'Why work comes back']) assert.ok(new Set(days.map((p) => part(p, name))).size > 1, name);
  assert.match(part('all', 'Who worked'), /data-slide[^]*class="lane"[^]*Hours per day/); assert.match(part('today', 'Who worked'), /class="lane"/); assert.match(part('today', 'The merge train'), /Each bar is one train/); assert.match(part('yesterday', 'The merge train'), /No train ran/);
  const html = statsHtml(s, now, 400, 'yesterday'); assert.ok(html.indexOf('whatever days you choose</h2>') < html.indexOf('What the accounts have left'));
  const many = { ...s, stats: { history: { ...history, trains: Array.from({ length: 40 }, (_, i) => `${at(on(26 + (i % 5), 12))},6,2,${i % 4 ? 1 : 0}`).join(';') } } };
  assert.match(statsHtml(many, now, 400), /40 trains in these days/); assert.match(statsHtml(many, now, 400, 'yesterday'), /Each bar is one train/);
});
