// The devlog and its films: what the laptop hands out, how the page fetches and plays them, and that no text becomes markup.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { filmPart, knownFilm, rememberFilms, showFile } from '../collector/lib/films.mjs';
import { filmStore } from '../docs/game/films.mjs';
import * as L from '../docs/devlog.mjs';

const BAD = '<img src=x onerror=alert(1)>"\'';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-films-')), dir = path.join(home, 'projects', 'p1', 'videos'), film = crypto.randomBytes(5_300_001);
fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 't5.mp4'), film); fs.writeFileSync(path.join(dir, 'd2.mp4'), 'small');
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const s = { id: 'p1', name: 'P', tasks: [{ id: 5, title: 'Five', video: 7 }, { id: 6, title: 'Six', picture: 3 }], devlog: [{ day: '2026-12-31', title: BAD, text: `one\n${BAD}`, pieces: 3, shows: [{ id: 'd2', says: BAD, video: 9 }, { id: 't6', says: 'six', picture: 3 }, { id: 't9', says: 'nothing to see' }, { id: BAD, says: 'x', picture: 1 }] }, { day: BAD, title: 'x', shows: [] }] };
const swarms = [s];

test('a film comes in at most sixteen parts, and only films the page was told about', async () => {
  const one = await filmPart({ swarm: 'p1', video: 't5', part: 0 }, { swarms, home }), all = [one];
  assert.ok(one.ok && one.n <= 16);
  for (let i = 1; i < one.n; i++) all.push(await filmPart({ swarm: 'p1', video: 't5', part: i }, { swarms, home }));
  assert.ok(Buffer.concat(all.map((x) => Buffer.from(x.d, 'base64'))).equals(film));
  for (const c of [{ video: 't6', part: 0 }, { video: 't1', part: 0 }, { video: '../t5', part: 0 }, { video: 5, part: 0 }, { video: 't5', part: 99 }, { video: 't5' }, { video: 't5', part: 0, swarm: 'other' }]) assert.equal((await filmPart({ swarm: 'p1', ...c }, { swarms, home })).ok, false, JSON.stringify(c));
  assert.equal(knownFilm({ swarm: 'p1', video: 'd2', part: 0 }, home), null, 'not looked yet'); rememberFilms(swarms);
  assert.equal(Buffer.from((await knownFilm({ swarm: 'p1', video: 'd2', part: 0 }, home)).d, 'base64').toString(), 'small'); assert.equal(knownFilm({ swarm: 'p1', thumbs: [] }, home), null);
  assert.match(showFile(s, 'd2', home), /videos.d2\.mp4$/); assert.match(showFile(s, 't6', home), /pictures.t6\.png$/); assert.equal(showFile(s, 't9', home), null);
});
test('the page draws the days, and text never becomes markup', () => {
  const [d, ...rest] = L.daysOf(s); assert.equal(rest.length, 0); assert.deepEqual(d.shows.map((x) => x.id), ['d2', 't6']);
  const page = L.pageHtml(s, [d]) + L.stageHtml(d.shows[0], '', null, true) + L.choicesHtml(d, d.shows[0], () => '') + L.stageHtml(d.shows[0], BAD, { state: 'failed', words: BAD }, true) + L.stageHtml(d.shows[0], '', { state: 'here', url: 'blob:x' }, true);
  assert.ok(!page.includes(BAD) && !page.includes('<img src=x')); assert.match(page, /<b>31<\/b>/); assert.match(page, /3 pieces went/); assert.match(page, /<video src="blob:x" controls playsinline/);
  assert.match(L.stageHtml(d.shows[0], '', null, false), /when the laptop is connected/); assert.doesNotMatch(L.stageHtml(d.shows[1], 'blob:y', null, true), /button|video/); assert.match(L.pageHtml(s, []), /No day has been written/);
});
test('a film is asked for once, opens on the device, can be tried again, and is gone when the page is locked', async () => {
  let asks = 0, broken = true; const urls = new Set(), kept = new Map();
  const feed = { isLive: () => true, asked: () => 0, nameFor: async (x) => x, sealBytes: async (b) => b, openBytes: async (b) => b, ask: async (c) => { asks++; if (broken) return { ok: false, err: 'busy' }; return filmPart(c, { swarms, home }).then((r) => ({ ...r, v: '7' })); } };
  const shelf = { get: async (k) => kept.get(k), put: async (k, r) => { kept.set(k, r); }, note: async () => {}, list: async () => [], remove: async (k) => { kept.delete(k); }, clear: async () => kept.clear() };
  const make = () => filmStore({ feed, shelf, urlOf: (b) => { const u = `blob:${b.byteLength}`; urls.add(u); return u; }, forget: (u) => urls.delete(u) }), x = { id: 't5', video: 7 };
  let f = make(); assert.equal(await f.play(s, x), false); assert.match(f.state(s, x).words, /busy.*Press play to try again/);
  broken = false; asks = 0; const [a, b] = await Promise.all([f.play(s, x), f.play(s, x)]); assert.deepEqual([a, b], [true, false]); assert.equal(f.state(s, x).url, `blob:${film.length}`); assert.ok(asks <= 16);
  f = make(); asks = 0; assert.equal(await f.play(s, x), true); assert.equal(asks, 0, 'from the device'); await f.clear(); assert.equal(f.state(s, x), null); assert.equal(kept.size, 0);
});
