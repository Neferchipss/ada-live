// Getting a 3D model to the page: late and lost pieces, parts, what stays on the device, and pages and collectors of different age.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { deriveKey, seal, open } from '../collector/lib/crypto.mjs';
import { openFeed } from '../docs/game/feed.mjs';
import { modelStore } from '../docs/game/models.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10e3) => { const end = Date.now() + ms; while (!(await fn()) && Date.now() < end) await wait(20); return fn(); };
const MODEL = crypto.randomBytes(600_000), PACKED = zlib.gzipSync(MODEL);
const same = (bytes) => assert.ok(Buffer.from(bytes).equals(MODEL), 'the model came through whole');
const entry = (id, x = {}) => ({ id, model: { v: 'v1', ...x } }), swarm = { id: 's1' };

/** The laptop as the page sees it. part: bytes per part, answer: may change or lose one answer. */
function laptop({ part = 250_000, answer } = {}) {
  const asks = [];
  const feed = {
    live: true, asks, isLive: () => feed.live, asked: () => 0,
    nameFor: async (t) => crypto.createHash('sha256').update(t).digest('hex'),
    sealBytes: async (b) => ({ ct: Uint8Array.from(Buffer.from(b), (x) => x ^ 90) }),
    openBytes: async (x) => Uint8Array.from(x.ct, (y) => y ^ 90).buffer,
    async ask(cmd, o = {}) {
      if (!feed.live) throw new Error('The laptop is not connected right now.');
      asks.push(cmd); await wait(2);
      const n = Math.ceil(PACKED.length / part), r = { ok: true, v: 'v1', n, d: PACKED.subarray(cmd.part * part, (cmd.part + 1) * part).toString('base64') };
      o.heard?.(1);
      return answer ? answer(cmd, r, asks) : r;
    },
  };
  return feed;
}
function memoryShelf() {
  const data = new Map(), list = new Map();
  return {
    data, get: async (id) => data.get(id), put: async (id, r, note) => { data.set(id, r); list.set(id, { id, ...note }); }, note: async (id, note) => { list.set(id, { id, ...note }); },
    list: async () => [...list.values()], remove: async (id) => { data.delete(id); list.delete(id); }, clear: async () => { data.clear(); list.clear(); },
  };
}
const storeFor = (feed, shelf = memoryShelf(), x = {}) => ({ shelf, models: modelStore({ feed, shelf, pause: () => wait(2), ...x }) });

test('a model comes in parts, is kept sealed, and opens again while the laptop is not connected', async () => {
  const feed = laptop(), { shelf, models } = storeFor(feed), seen = [];
  same(await models.get(swarm, entry(1), (x) => seen.push(x)));
  assert.deepEqual(feed.asks.map((c) => c.part), [0, 1, 2]); assert.equal(seen.at(-1), 1); assert.ok(seen.every((x, i) => !i || x >= seen[i - 1]), 'the bar only goes forward');
  const [record] = shelf.data.values();
  assert.ok(!Buffer.from(record.data.ct).subarray(0, 20).equals(PACKED.subarray(0, 20)), 'nothing readable stays on the device');
  feed.live = false;
  const again = storeFor(feed, shelf).models; // the page was loaded anew
  same(await again.get(swarm, entry(1))); assert.equal(feed.asks.length, 3, 'the laptop was not asked');
  await assert.rejects(again.get(swarm, entry(2)), /not connected/);
  await assert.rejects(again.get(swarm, entry(1, { v: 'v2' })), /not connected/); assert.equal(shelf.data.size, 0, 'an old version is thrown away');
});
test('a lost part is asked for again, and only that one; after three tries it gives up', async () => {
  let lost = 2;
  const feed = laptop({ answer: (cmd, r) => { if (cmd.part === 1 && lost-- > 0) throw new Error('The laptop did not answer.'); return r; } });
  same(await storeFor(feed).models.get(swarm, entry(1)));
  assert.deepEqual(feed.asks.map((c) => c.part).sort(), [0, 1, 1, 1, 2]);
  const dead = laptop({ answer: () => { throw new Error('The laptop did not answer.'); } });
  await assert.rejects(storeFor(dead).models.get(swarm, entry(1)), /did not answer/); assert.equal(dead.asks.length, 3);
});
test('a collector from before, with one large part, still works', async () => {
  const feed = laptop({ part: 1_200_000 });
  same(await storeFor(feed).models.get(swarm, entry(1))); assert.equal(feed.asks.length, 1);
});
test('locking removes what is kept, also of a model that is still coming', async () => {
  const feed = laptop(), { shelf, models } = storeFor(feed);
  await models.get(swarm, entry(1)); assert.equal(shelf.data.size, 1);
  const late = models.get(swarm, entry(2)).catch((e) => e.message); await models.clear();
  assert.match(await late, /Locked/); await wait(30); assert.equal(shelf.data.size, 0);
  await models.fill(swarm, [entry(3)]); assert.equal(shelf.data.size, 1, 'after signing in again it goes on as before');
});
test('when nothing can be kept, a model still opens and nothing is fetched ahead', async () => {
  const no = async () => { throw new Error('no storage'); }, feed = laptop(), { models } = storeFor(feed, { get: no, put: no, note: no, list: no, remove: no, clear: no });
  await models.fill(swarm, [entry(2)]); assert.equal(feed.asks.length, 0);
  same(await models.get(swarm, entry(1))); await models.clear();
});
test('the longest unused go when there is no room', async () => {
  const feed = laptop(), { shelf, models } = storeFor(feed, memoryShelf(), { cap: PACKED.length * 2 + 100 });
  for (const id of [1, 2, 3]) { await models.get(swarm, entry(id)); await wait(5); }
  assert.deepEqual((await shelf.list()).map((x) => x.id).sort(), (await Promise.all([2, 3].map((id) => feed.nameFor(`s1|${id}`)))).sort());
});
test('models are fetched quietly: those with movements first, one at a time, never while he loads one, not when data is saved', async () => {
  const saver = laptop(); await storeFor(saver, memoryShelf(), { saving: () => true }).models.fill(swarm, [entry(1)]); assert.equal(saver.asks.length, 0);
  const feed = laptop(), { shelf, models } = storeFor(feed);
  await models.fill(swarm, [entry(1), entry(2, { moves: ['walk'] }), entry(3)]);
  assert.deepEqual([...new Set(feed.asks.map((c) => c.art))], [2, 1, 3]); assert.deepEqual(feed.asks.map((c) => c.art), [2, 2, 2, 1, 1, 1, 3, 3, 3]); assert.equal(shelf.data.size, 3);
  await models.fill(swarm, [entry(1), entry(2), entry(3)]); assert.equal(feed.asks.length, 9, 'what is there is not fetched again');
  let release;
  const held = new Promise((r) => { release = r; }), busy = laptop({ answer: async (cmd, r) => { if (cmd.art === 9) await held; return r; } }), two = storeFor(busy).models;
  const his = two.get(swarm, entry(9)); await two.fill(swarm, [entry(1)]); assert.ok(busy.asks.every((c) => c.art === 9), 'nothing else while he waits');
  release(); same(await his);
  await two.fill(swarm, [entry(1)]); assert.equal(busy.asks.filter((c) => c.art === 1).length, 3, 'and it goes on afterwards');
  const off = laptop(); off.live = false; await storeFor(off).models.fill(swarm, [entry(1)]); assert.equal(off.asks.length, 0);
});

test('an answer may be late: the time counts from the last piece, and pieces that came are kept for the next try', async () => {
  const salt = crypto.randomBytes(16).toString('base64'), key = deriveKey('right', salt), env = seal({ swarms: [] }, key, salt), got = [];
  let socket;
  class Socket { constructor() { socket = this; this.readyState = 1; setTimeout(() => this.onopen(), 0); } send(body) { got.push(open(JSON.parse(body), key)); } close() {} }
  Object.assign(globalThis, { WebSocket: Socket, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, fetch: async () => ({ ok: true, json: async () => env }) });
  const feed = openFeed({ config: { source: 'local', path: 'x', pollSec: 3600, relayUrl: 'https://relay.test' }, onData: () => {}, quiet: 500 });
  await feed.unlock('right'); await until(() => feed.isLive());
  const text = JSON.stringify({ ok: true, d: 'x'.repeat(60) }), piece = (i) => socket.onmessage({ data: JSON.stringify({ m: 1, ...seal({ sv: got.at(-1).id, i, n: 6, d: text.slice(i * 14, (i + 1) * 14) }, key, salt) }) });
  const sentNow = async (n) => assert.ok(await until(() => got.length === n));
  // six pieces, each well within the time, all of them together far over it
  const slow = feed.ask({ type: 'swarm-picture' }); await sentNow(1);
  for (let i = 0; i < 6; i++) { await wait(150); await piece(i); }
  assert.equal((await slow).d.length, 60);
  // one piece never comes; the second try only has to bring that one
  const keep = new Map(), heard = [], first = feed.ask({ type: 'swarm-picture' }, { keep, heard: (x) => heard.push(x) }); await sentNow(2);
  for (const i of [0, 1, 2, 4, 5]) await piece(i);
  await assert.rejects(first, /did not answer/); assert.equal(keep.size, 5); assert.equal(heard.at(-1), 5 / 6);
  const second = feed.ask({ type: 'swarm-picture' }, { keep }); await sentNow(3); await piece(3);
  assert.equal((await second).d.length, 60); assert.equal(feed.asked(), 3);
  feed.lock();
});

test('the collector hands out small parts, which a page from before puts together just as well, and knows the movements', async () => {
  process.env.ADA_GLTF_TOOLS = path.join(os.tmpdir(), 'no-such-tools'); // the made-up model is kept as it is
  const { withModels, modelPart, knownPart } = await import('../collector/lib/models3d.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'parts-')), keep = path.join(root, 'kept'), s = path.join(root, 'projects', 's1');
  fs.mkdirSync(path.join(s, 'art'), { recursive: true });
  const chunk = (type, b) => { const h = Buffer.alloc(8); h.writeUInt32LE(b.length, 0); h.write(type, 4, 'latin1'); return Buffer.concat([h, b]); };
  let json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, animations: [{ name: 'walk' }, { name: 'lie' }], buffers: [{ byteLength: 600_000 }] })); json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
  const body = Buffer.concat([chunk('JSON', json), chunk('BIN\0', crypto.randomBytes(600_000))]), top = Buffer.alloc(12); top.writeUInt32LE(0x46546c67, 0); top.writeUInt32LE(2, 4); top.writeUInt32LE(12 + body.length, 8);
  const glb = Buffer.concat([top, body]); fs.writeFileSync(path.join(s, 'art', '7-model.glb'), glb);
  const list = [{ id: 7, model: { file: null } }], look = () => { const art = [{ id: 7 }]; withModels(art, list, { dir: s, root: s, keep }); return art; };
  look(); let art;
  assert.ok(await until(() => (art = look())[0].model.moves, 60e3), 'the movements are read from the small copy');
  assert.deepEqual(art[0].model.moves, ['walk', 'lie']);
  const got = [];
  for (let i = 0, n = 1; i < n; i++) { const r = await modelPart({ art: 7, part: i }, { swarm: { id: 's1', dir: s, art }, list, root: s, keep }); assert.ok(r.d.length < 340_000); n = r.n; got.push(Buffer.from(r.d, 'base64')); }
  assert.ok(got.length >= 3); assert.ok(zlib.gunzipSync(Buffer.concat(got)).equals(glb));
  // a part of a model the last look knows is answered without looking again
  assert.equal((await knownPart({ model: true, swarm: 's1', art: 7, part: 0 }, root)).d, got[0].toString('base64'));
  for (const cmd of [{ model: true, swarm: 's1', art: 8, part: 0 }, { model: true, swarm: '../s1', art: 7, part: 0 }, { swarm: 's1', art: 7 }]) assert.equal(knownPart(cmd, root), null);
  fs.rmSync(root, { recursive: true, force: true });
});
test('a look at what is already here asks the laptop for nothing, and the quiet work waits while pictures are fetched', async () => {
  const feed = laptop(), { shelf, models } = storeFor(feed);
  assert.equal(await models.peek(swarm, entry(1)), null); assert.equal(feed.asks.length, 0);
  await models.get(swarm, entry(1)); const n = feed.asks.length;
  same(await storeFor(feed, shelf).models.peek(swarm, entry(1))); assert.equal(await models.peek(swarm, entry(1, { v: 'v2' })), null); assert.equal(feed.asks.length, n);
  let pictures = true;
  const slow = laptop(), two = storeFor(slow, memoryShelf(), { busy: () => pictures }).models, done = two.fill(swarm, [entry(2)]);
  await wait(30); assert.equal(slow.asks.length, 0); pictures = false; await done; assert.ok(slow.asks.length);
});

test('the colours of a model go to the page, and its paint mask travels inside the small copy', async (t) => {
  const { execFileSync } = await import('node:child_process'), { withModels, modelPart } = await import('../collector/lib/models3d.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'paint-')), keep = path.join(root, 'kept');
  fs.mkdirSync(path.join(root, 'art'), { recursive: true });
  try { execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red@0.5:s=16x16,format=rgba', '-frames:v', '1', path.join(root, 'art', '3-mask.png')]); } catch { return t.skip('no ffmpeg'); }
  let json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ byteLength: 4 }], bufferViews: [{ buffer: 0, byteLength: 4 }] })); json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
  const chunk = (type, b) => { const h = Buffer.alloc(8); h.writeUInt32LE(b.length, 0); h.write(type, 4, 'latin1'); return Buffer.concat([h, b]); }, top = Buffer.alloc(12);
  const body = Buffer.concat([chunk('JSON', json), chunk('BIN\0', Buffer.from('abcd'))]); top.writeUInt32LE(0x46546c67, 0); top.writeUInt32LE(2, 4); top.writeUInt32LE(12 + body.length, 8);
  fs.writeFileSync(path.join(root, 'art', '3-model.glb'), Buffer.concat([top, body]));
  const looks = [{ name: 'White', paint: '#DDDDDD' }, { name: 'Red', paint: '#702020' }, { name: 'Bad', paint: 'url(x)' }];
  const note = (paint, l = looks) => { const art = [{ id: 3 }]; withModels(art, [{ id: 3, model: { file: null, looks: l, paint } }], { dir: root, root, keep: null }); return art[0].model; };
  const masked = note({ mask: null });
  assert.deepEqual(masked.looks, [{ name: 'White', paint: '#dddddd' }, { name: 'Red', paint: '#702020' }]); assert.deepEqual(masked.paint, { mask: true });
  assert.deepEqual(note({ material: 'paint' }).paint, { material: ['paint'] }); assert.equal(note({ material: 'paint' }, looks.slice(0, 1)).looks, undefined, 'one colour is no choice');
  assert.match(masked.v, /-/, 'another mask is another version');
  const list = [{ id: 3, model: { file: null, looks, paint: { mask: null } } }], art = [{ id: 3 }]; withModels(art, list, { dir: root, root, keep: null });
  const r = await modelPart({ art: 3, part: 0 }, { swarm: { id: 's', dir: root, art }, list, root, keep: null }), glb = zlib.gunzipSync(Buffer.from(r.d, 'base64'));
  const out = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
  assert.equal(out.asset.extras.paint, 0); assert.equal(out.images[0].mimeType, 'image/png'); assert.equal(out.bufferViews.length, 2); assert.equal(glb.length, glb.readUInt32LE(8));
});
