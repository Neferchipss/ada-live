// The voices of a character: what the page is told, what it may ask for, how his choice goes back, what he sees, and how one voice plays at a time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readSwarms, checkAct, swarmAct, swarmPicture } from '../collector/lib/swarms.mjs';
import { knownVoice } from '../collector/lib/voices.mjs';
import { voicePlayer } from '../docs/game/voices.mjs';
import * as A from '../docs/art.mjs';
import * as M from '../docs/model.mjs';

const BAD = '<img src=x onerror=alert(1)>', wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; while (!fn() && Date.now() < end) await wait(); assert.ok(fn(), String(fn)); };
const voice = (id, x = {}) => ({ id, name: `Voice ${id}`, about: 'Calm.', n: 1, at: 1, ...x });
/** A made-up project. The team's own page file doesn't know voices: a team that started before them never writes them there. */
function home(voices, files = { A: 'sound a', B: 'sound b' }) {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'ada-vo-')), root = path.join(h, 'projects', 'a'), art = [{ id: 1, title: 'The miller', rounds: [] }, { id: 2, title: 'A mill', rounds: [] }];
  fs.mkdirSync(path.join(root, 'art'), { recursive: true });
  fs.writeFileSync(path.join(root, 'view.json'), JSON.stringify({ v: 1, id: 'a', name: 'a', dir: os.tmpdir(), at: Date.now(), running: true, tasks: [], events: [{ at: Date.now() }], posts: [], art }));
  for (const [id, x] of Object.entries(files)) fs.writeFileSync(path.join(root, 'art', `1-voice-${id}.mp3`), x);
  const db = new DatabaseSync(path.join(root, 'state.db'));
  db.exec('CREATE TABLE kv(k TEXT PRIMARY KEY, v TEXT)'); db.prepare('INSERT INTO kv VALUES(?,?)').run('art', JSON.stringify([{ id: 1, voices }, { id: 2 }])); db.close();
  return h;
}
const VOICES = { n: 3, last: 'C', line: 'Bonjour.', means: 'Hello.', list: [voice('A'), voice('B', { n: 2 }), voice('C', { n: 3 })], answer: { pick: 'B', text: '', at: 5, handled: true } };

test('the page is told which voices there are, and gets the sound of one when it asks for it', async () => {
  const h = home(VOICES), l = readSwarms({ home: h }), [a, none] = l[0].art, get = (x) => swarmPicture({ swarm: 'a', art: 1, ...x }, { swarms: l, home: h });
  assert.deepEqual([a.voices.line, a.voices.means, a.voices.n], ['Bonjour.', 'Hello.', 3]); assert.deepEqual(a.voices.answer, { pick: 'B', text: '', at: 5 });
  assert.deepEqual(a.voices.list.map((x) => x.id), ['A', 'B'], 'C has no file any more'); assert.equal('voices' in none, false);
  assert.ok(!JSON.stringify(l).includes('.mp3') && !JSON.stringify(l).includes(Buffer.from('sound a').toString('base64')), 'the snapshot holds no sound');
  const r = await get({ voice: 'A' }); assert.equal(Buffer.from(r.mp3, 'base64').toString(), 'sound a'); assert.equal(r.v, a.voices.list[0].v);
  for (const x of [{ voice: 'C' }, { voice: 'Z' }, { voice: '../A' }, { voice: 1 }, { voice: ['A'] }, { voice: 'A', art: 2 }, { voice: 'A', art: '1' }]) assert.equal((await get(x)).ok, false, JSON.stringify(x));
  // the quick way answers what the last look has seen, and leaves everything else to the long way
  assert.equal((await knownVoice({ swarm: 'a', art: 1, voice: 'B' }, h)).ok, true); assert.equal(knownVoice({ swarm: 'a', art: 1, voice: 'Z' }, h), null); assert.equal(knownVoice({ swarm: 'a', art: 1, round: 1, pic: 1 }, h), null);
  // a new take has another mark, so the page asks for it again
  const f = path.join(h, 'projects', 'a', 'art', '1-voice-A.mp3'); fs.writeFileSync(f, 'sound a, again'); fs.utimesSync(f, new Date(), new Date(Date.now() + 9000));
  assert.notEqual(readSwarms({ home: h })[0].art[0].voices.list[0].v, r.v);
});
test('his choice goes to the laptop with the take he heard, and nothing else gets through', async () => {
  const h = home(VOICES), l = readSwarms({ home: h }), go = (x) => checkAct({ swarm: 'a', action: 'art-voice', art: 1, ...x }, l);
  assert.deepEqual(go({ pick: 'B', round: 2, text: 'no note with a choice' }).input, { action: 'art-voice', id: 1, round: 2, pick: 'B', text: '' });
  assert.deepEqual(go({ pick: null, round: 3, text: ' deeper ' }).input, { action: 'art-voice', id: 1, round: 3, pick: null, text: 'deeper' }); assert.equal(go({ pick: null, round: 3 }).input.text, '');
  for (const x of [{}, { pick: 'B' }, { pick: 'B', round: 1 }, { pick: 'C', round: 3 }, { pick: 'b', round: 2 }, { round: 3 }, { pick: null, round: 2 }, { pick: null, round: 3, text: 'x'.repeat(601) }, { pick: 'A', round: 1, art: 2 }, { pick: 'A', round: 1, art: '1' }]) assert.ok(go(x).err, JSON.stringify(x));
  const prog = path.join(h, 'prog.mjs'), out = path.join(h, 'out.json');
  fs.writeFileSync(prog, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(out)}, fs.readFileSync(0, 'utf8')); console.log('{"ok":true}');`);
  assert.deepEqual(await swarmAct({ swarm: 'a', action: 'art-voice', art: 1, pick: 'A', round: 1 }, { swarms: l, program: prog }), { ok: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), { action: 'art-voice', id: 1, round: 1, pick: 'A', text: '' });
});

const entry = (id, voices) => ({ id, title: `Entry ${id}`, group: 'People', state: 'made', holds: [], from: [], rounds: [], ...(voices ? { voices } : {}) });
const shown = (art, voiced) => { const [s] = M.swarms({ swarms: [{ id: 's', name: 's', at: 1, running: true, tasks: [], events: [], posts: [], art }] }); return A.items(s, new Map(), new Map(), voiced); };
const V = (answer = null, x = {}) => ({ n: 2, line: 'Bonjour.', means: 'Hello.', list: [voice('A', { v: '1.1' }), voice('B', { v: '1.1' })], answer, ...x });

test('he sees who still needs a voice, what he chose, and what he asked for instead', () => {
  const l = shown([entry(1, V()), entry(2, V({ pick: 'B', text: '', at: 1 })), entry(3, V({ pick: null, text: 'deeper', at: 1 })), entry(4)]), [asks, chosen, other, none] = l;
  assert.deepEqual(l.map(A.voiceState), ['asks', 'chosen', 'other', '']); assert.deepEqual(A.toHear(l).map((a) => a.id), [1]);
  assert.match(A.voicesHtml(asks), /Choose a voice[\s\S]*Bonjour\.[\s\S]*Hello\.[\s\S]*data-voice="1:A"[\s\S]*data-voice-pick="1:A"[\s\S]*data-voice="1:B"/); assert.doesNotMatch(A.voicesHtml(asks), /quiet|mine/);
  assert.match(A.voicesHtml(chosen), /class="vo quiet"[\s\S]*class="vo mine"/); assert.match(A.voiceNoteHtml(chosen), /You chose voice B\./); assert.match(A.voiceNoteHtml(other), /You want other voices: “deeper”/);
  assert.match(A.voicesHtml(asks, (x) => (x.id === 'B' ? 'playing' : '')), /data-voice="1:A" aria-label="Play voice A[\s\S]*is-playing" data-voice="1:B" aria-label="Pause voice B/);
  assert.match(A.voiceRowHtml(asks), /Needs a voice[\s\S]*1:A[\s\S]*1:B/); assert.match(A.voiceRowHtml(chosen), /Voice B, Voice B/); assert.doesNotMatch(A.voiceRowHtml(chosen), /data-voice="2:A"/, 'only the chosen one stays on the card');
  // a card without voices has nothing of it
  assert.equal(A.voicesHtml(none) + A.voiceNoteHtml(none) + A.voiceRowHtml(none), ''); assert.doesNotMatch(A.galleryHtml([none]), /voice/); assert.doesNotMatch(A.phasesHtml(''), /voice/);
  assert.match(A.galleryHtml(l, '', 'voice'), /data-voices="1"/); assert.doesNotMatch(A.galleryHtml(l, '', 'voice'), /data-voices="[23]"/);
  // what he has just pressed counts at once, unless that voice is gone
  assert.equal(shown([entry(1, V())], new Map([['s:1', { pick: 'A', text: '', at: 1 }]]))[0].voices.answer.pick, 'A'); assert.equal(shown([entry(1, V())], new Map([['s:1', { pick: 'Z', text: '', at: 1 }]]))[0].voices.answer, null);
  assert.equal(A.voiceState(shown([entry(1, V({ pick: 'Z', text: '', at: 1 }))])[0]), 'asks', 'the chosen one is not there any more');
  const [bad] = shown([{ ...entry(1, V({ pick: null, text: BAD, at: 1 }, { line: BAD, means: BAD, list: [voice('A', { name: BAD, about: BAD }), voice(BAD)] })), title: BAD }]);
  for (const h of [A.voicesHtml(bad), A.voiceNoteHtml(bad, true, BAD), A.voiceRowHtml(bad), A.voiceRowHtml(bad, () => 'playing', BAD), A.storyHtml([bad], 2)]) assert.ok(!h.includes('<img'), h.slice(0, 200));
});

/** A player like the one of an iPhone: it only starts inside a tap, or when this same player was started inside one before. */
function phone() {
  const on = {}, log = [], a = {
    src: '', paused: true, ended: false, currentTime: 0, duration: 4, tap: false, open: false, log,
    addEventListener: (n, f) => { (on[n] ||= []).push(f); }, removeAttribute() { a.src = ''; }, load() {},
    play() { if (!a.tap && !a.open) return Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })); a.open = true; a.paused = false; log.push(a.src.startsWith('data:audio/wav') ? 'silence' : 'voice'); return Promise.resolve(); },
    pause() { a.paused = true; }, say(n) { for (const f of on[n] || []) f(); },
  };
  return a;
}
function shelf() { const m = new Map(), l = new Map(); return { m, get: async (id) => m.get(id), put: async (id, r, note) => { m.set(id, r); l.set(id, { id, ...note }); }, note: async (id, note) => { l.set(id, { id, ...note }); }, list: async () => [...l.values()], remove: async (id) => { m.delete(id); l.delete(id); }, clear: async () => { m.clear(); l.clear(); } }; }
function setup({ kept = shelf(), answer = async () => ({ ok: true, mp3: 'SUQz' }) } = {}) {
  const a = phone(), asks = [], feed = { live: true, isLive: () => feed.live, asked: () => 0, nameFor: async (t) => crypto.createHash('sha256').update(t).digest('hex'), sealBytes: async (b) => ({ ct: Uint8Array.from(new Uint8Array(b), (x) => x ^ 90) }), openBytes: async (x) => Uint8Array.from(x.ct, (y) => y ^ 90).buffer, ask: async (c) => { asks.push(c.voice); await wait(); return answer(c); } };
  const p = voicePlayer({ feed, shelf: kept, sound: () => a }), s = { id: 's' }, e = { id: 1 }, X = voice('A', { v: '1.1' }), Y = voice('B', { v: '1.1' });
  return { a, asks, feed, p, s, e, X, Y, kept, tap: (x) => { a.tap = true; p.press(s, e, x); a.tap = false; }, does: () => [p.state(s, e, X), p.state(s, e, Y)] };
}
test('a voice starts from the tap itself, one at a time, and is asked for only once', async () => {
  const t = setup(); t.tap(t.X);
  assert.deepEqual(t.a.log, ['silence'], 'the player is started inside the tap, before the voice is here'); assert.deepEqual(t.does(), ['coming', '']);
  await until(() => t.does()[0] === 'playing'); assert.deepEqual(t.a.log, ['silence', 'voice']); assert.deepEqual(t.asks, ['A']);
  t.a.currentTime = 1; assert.deepEqual(t.p.at(), { key: 's:1:A', share: 0.25 });
  t.tap(t.X); assert.deepEqual([t.does()[0], t.a.paused], ['paused', true]); t.tap(t.X); assert.deepEqual([t.does()[0], t.a.paused], ['playing', false]);
  t.tap(t.Y); assert.deepEqual(t.does(), ['', 'coming']); await until(() => t.does()[1] === 'playing');
  t.tap(t.X); assert.deepEqual(t.does(), ['playing', ''], 'this one is here already'); assert.deepEqual(t.asks, ['A', 'B']);
  t.a.ended = true; t.a.say('ended'); assert.deepEqual(t.does(), ['', '']); t.a.ended = false;
  assert.ok(![...t.kept.m.values()].some((r) => Buffer.from(r.data?.ct || r.ct || []).includes('ID3')), 'nothing readable stays on the device');
  const again = setup({ kept: t.kept }); again.tap(again.X); await until(() => again.does()[0] === 'playing'); assert.deepEqual(again.asks, [], 'after a reload it comes from the device');
  again.p.press(again.s, again.e, { ...again.X, v: '2.1' }); await until(() => again.asks.length === 1); // a new take
});
test('two quick presses, a lost answer, a closed window and a locked page', async () => {
  const t = setup(); t.tap(t.X); t.tap(t.Y); await until(() => t.does()[1] === 'playing'); await wait(30);
  assert.deepEqual(t.does(), ['', 'playing'], 'the first one doesn’t cut in when it arrives late'); assert.equal(t.a.log.filter((x) => x === 'voice').length, 1);
  t.p.only('s:1:'); assert.equal(t.does()[1], 'playing'); t.p.only('s:2:'); assert.deepEqual([t.does()[1], t.a.paused], ['', true]);
  const lost = setup({ answer: async () => ({ ok: false, err: 'the sound could not be read' }) }); lost.tap(lost.X); await until(() => lost.p.words(lost.s, lost.e)); assert.match(lost.p.words(lost.s, lost.e), /could not send it/); assert.deepEqual(lost.does(), ['', '']);
  const late = setup(); late.feed.live = false; late.tap(late.X); await wait(30); assert.deepEqual([late.does()[0], late.asks.length], ['coming', 0]); late.feed.live = true; await until(() => late.does()[0] === 'playing');
  const o = setup(); await o.p.ahead(o.s, o.e, [o.X, o.Y]); assert.deepEqual([o.asks, o.a.log], [['A', 'B'], []], 'an opened entry is fetched ahead, silently'); o.tap(o.Y); assert.deepEqual(o.a.log, ['voice']); o.p.leave(); assert.deepEqual([o.does()[1], o.a.paused], ['', true]);
  await o.p.clear(); assert.equal(o.kept.m.size, 0); assert.equal(o.a.src, '');
});
test('every sign the voices use is on the page', () => {
  const read = (f) => fs.readFileSync(new URL(`../docs/${f}`, import.meta.url), 'utf8'), html = read('game/index.html');
  for (const n of ['voice', 'play', 'pause', 'dots', 'check']) assert.ok(html.includes(`id="i-${n}"`), n);
  assert.match(html, /id="v-voices"/);
});
