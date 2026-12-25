// The pictures of the art page: the small copies the collector makes, several in one answer, and what the page keeps of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { contentBox, makeSmall, seam, pictureFile, pictures, knownPictures, aheadPictures } from '../collector/lib/pictures.mjs';
import { swarmPicture } from '../collector/lib/swarms.mjs';
import { thumbStore } from '../docs/game/thumbs.mjs';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pics-'));
function made() {
  const home = dir(), art = path.join(home, 'projects', 'a', 'art'), own = path.join(home, 'projects', 'a', 'pictures');
  fs.mkdirSync(art, { recursive: true }); fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(art, '1-1-1.jpg'), 'one'); fs.writeFileSync(path.join(art, '1-1-2.jpg'), 'two'); fs.writeFileSync(path.join(own, 't7.png'), 'task');
  const swarm = { id: 'a', tasks: [{ id: 7, picture: 5 }], art: [{ id: 1, rounds: [{ n: 1, pics: [{}, {}] }] }] };
  return { home, keep: dir(), swarm, make: async (f) => Buffer.from(`small ${path.basename(f)}`) };
}

test('a plain border is found and cut away, a photo is left as it is', () => {
  const W = 40, H = 30, raw = Buffer.alloc(W * H * 3, 200);
  for (let y = 10; y < 20; y++) for (let x = 5; x < 15; x++) raw.fill(20, (y * W + x) * 3, (y * W + x) * 3 + 3);
  const box = contentBox(raw, W);
  assert.ok(box.x > .05 && box.x < .15 && box.w > .25 && box.w < .4 && box.y > .25 && box.h < .45, JSON.stringify(box)); assert.equal(box.colour, 'c8c8c8');
  const busy = Buffer.from(Array.from({ length: W * H * 3 }, (_, i) => (i * 97) % 251));
  assert.equal(contentBox(busy, W), null); assert.equal(contentBox(Buffer.alloc(W * H * 3, 90), W), null, 'nothing on it');
});
test('the small copy is webp, at most 900 wide and 4:3 where the border was plain', async (t) => {
  const d = dir(), file = path.join(d, 'x.png');
  try { execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=1600x1600', '-vf', 'drawbox=x=600:y=700:w=400:h=200:color=red:t=fill', '-frames:v', '1', file]); } catch { return t.skip('no ffmpeg'); }
  const out = await makeSmall(file);
  assert.equal(out.subarray(8, 12).toString(), 'WEBP'); assert.ok(out.length < 130_000);
  const size = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', '-'], { input: out }).toString().trim();
  assert.equal(size, '900,676');
  // almost 4:3 once cut: the frame must still come out, with its odd height rounded
  const near = path.join(path.dirname(file), 'near.jpg');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=2010x1510', '-vf', 'drawbox=x=0:y=300:w=2010:h=900:color=red:t=fill,drawbox=x=400:y=0:w=900:h=1510:color=red:t=fill', '-frames:v', '1', near]);
  assert.ok(await makeSmall(near), 'a picture of nearly 4:3 gets its small copy');
});
test('two pictures side by side are told from one wide picture', () => {
  const W = 128, H = 36, raw = (at) => Buffer.from(Array.from({ length: W * H * 3 }, (_, i) => at((i / 3 | 0) % W, (i / 3 | 0) / W | 0)));
  const at = seam(raw((x) => (x < 63 ? 30 : 220)), W); assert.ok(at > .46 && at < .52, String(at));
  assert.equal(seam(raw((x, y) => (y > 12 && y < 22 && x > 10 && x < 118 ? 20 : 220)), W), 0, 'one long thing on a plain ground');
});
test('several pictures in one answer, made once, kept, and answered from the last look', async () => {
  const { home, keep, swarm, make } = made(); let n = 0;
  const count = (f) => { n++; return make(f); }, cmd = { swarm: 'a', thumbs: [[1, 1, 1], [1, 1, 2], [0, 7, 0], [1, 2, 1], [9, 1, 1]] };
  const r = await pictures(cmd, { swarms: [swarm], home, keep, make: count });
  assert.equal(r.ok, true); assert.deepEqual(r.pics.map((p) => p && Buffer.from(p.webp, 'base64').toString()), ['small 1-1-1.jpg', 'small 1-1-2.jpg', 'small t7.png', null, null]); assert.equal(n, 3);
  await aheadPictures([swarm], { home, keep, make: count }); assert.equal(n, 3, 'what is there is not made again');
  assert.equal((await knownPictures(cmd, home, { keep, make: count })).pics.length, 5); assert.equal(knownPictures({ swarm: 'b', thumbs: [] }, home), null); assert.equal(knownPictures({ swarm: 'a', art: 1 }, home), null);
  assert.equal((await pictures({ swarm: 'a', thumbs: Array(7).fill([1, 1, 1]) }, { swarms: [swarm], home, keep, make })).ok, false);
  assert.equal(pictureFile(swarm, [1, 1, '1'], home), null); assert.equal(pictureFile(swarm, [1, 1, 3], home), null); assert.equal(pictureFile(swarm, [0, 8, 0], home), null);
  assert.equal((await swarmPicture({ swarm: 'nobody', thumbs: [[1, 1, 1]] }, { swarms: [swarm], home })).ok, false);
});

function laptop({ old = false, fail = 0 } = {}) {
  const asks = [];
  const feed = {
    asks, live: true, isLive: () => feed.live, asked: () => 0,
    nameFor: async (t) => `n-${t}`, sealBytes: async (b) => ({ ct: Uint8Array.from(Buffer.from(b)) }), openBytes: async (x) => Uint8Array.from(x.ct).buffer,
    async ask(cmd) {
      asks.push(cmd);
      if (fail-- > 0) throw new Error('The laptop did not answer.');
      const data = (w) => Buffer.from(`picture ${w}`).toString('base64');
      if (cmd.thumbs) return old ? { ok: false, err: 'no such task' } : { ok: true, pics: cmd.thumbs.map((w) => ({ at: 1, webp: data(w.join('.')) })) };
      return { ok: true, jpg: data(cmd.task ?? cmd.pic) };
    },
  };
  return feed;
}
function shelf() {
  const data = new Map(), list = new Map();
  return { data, get: async (id) => data.get(id), put: async (id, r, n) => { data.set(id, r); list.set(id, { id, ...n }); }, note: async (id, n) => { list.set(id, { id, ...n }); }, list: async () => [...list.values()], remove: async (id) => { data.delete(id); list.delete(id); }, clear: async () => { data.clear(); list.clear(); } };
}
const items = (n, v = 1) => Array.from({ length: n }, (_, i) => ({ key: `s:${i}`, v, swarm: 's', cmd: [i + 1, 1, 1] }));

test('pictures come six to a request, are kept sealed, and are there at once on the next visit', async () => {
  const feed = laptop(), place = shelf(), a = thumbStore({ feed, shelf: place });
  a.want(items(14)); assert.equal(a.busy(), true); await a.idle();
  assert.deepEqual(feed.asks.map((c) => c.thumbs.length), [6, 6, 2]); assert.equal(place.data.size, 14); assert.ok(a.src('s:13').startsWith('blob:')); assert.equal(a.busy(), false);
  const offline = laptop(); offline.live = false;
  const b = thumbStore({ feed: offline, shelf: place }); b.want(items(14)); await b.idle();
  assert.equal(offline.asks.length, 0); assert.ok(b.has('s:0', 1));
  const c = thumbStore({ feed, shelf: place }); c.want(items(1, 2)); await c.idle(); assert.ok(c.has('s:0', 2), 'a newer version is asked for'); assert.equal(feed.asks.at(-1).thumbs.length, 1);
  await c.clear(); assert.equal(place.data.size, 0); assert.equal(c.src('s:0'), '');
});
test('a lost answer is asked for again later, and an older laptop sends one at a time', async () => {
  let t = 0;
  const feed = laptop({ fail: 1 }), a = thumbStore({ feed, shelf: shelf(), now: () => t });
  a.want(items(2)); await a.idle(); assert.equal(a.src('s:0'), ''); assert.equal(feed.asks.length, 1, 'not at once');
  t += 60e3; a.want(items(2)); await a.idle(); assert.ok(a.src('s:1'));
  const before = laptop({ old: true }), b = thumbStore({ feed: before, shelf: shelf() });
  b.want([...items(2), { key: 's:t', v: 3, swarm: 's', cmd: [0, 4] }]); await b.idle();
  assert.equal(before.asks.length, 4); assert.deepEqual(before.asks.slice(1).map((c) => c.art ?? c.task), [1, 2, 4]); assert.ok(b.has('s:t', 3));
});
