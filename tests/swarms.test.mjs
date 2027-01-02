import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readSwarms, checkAct, swarmAct, swarmPicture, inSwarmCopy } from '../collector/lib/swarms.mjs';
import { ChatHub } from '../collector/lib/chat.mjs';
import { buildLaunch, ORCHESTRATOR_PROMPT } from '../collector/lib/launch.mjs';
import { AppUse } from '../collector/lib/apps.mjs';
import { readPins, setPin } from '../collector/lib/pins.mjs';
import { daysOf } from '../collector/lib/gitactivity.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ada-sw-'));
const view = (id, x = {}) => ({ v: 1, id, name: id, dir: os.tmpdir(), at: Date.now(), running: true, tasks: [], events: [{ at: Date.now() }], posts: [{ id: 1, text: 'n' }], ...x });
function home(...views) {
  const h = tmp();
  for (const v of views) { fs.mkdirSync(path.join(h, 'projects', v.id), { recursive: true }); fs.writeFileSync(path.join(h, 'projects', v.id, 'view.json'), JSON.stringify(v)); }
  return h;
}

test('swarms: running first, a silent one is not running, old and broken ones are left out', () => {
  const h = home(view('old', { running: false, events: [{ at: 5 }] }), view('done', { running: false }), view('crashed', { at: Date.now() - 120e3, events: [{ at: Date.now() - 120e3 }] }), view('live'));
  fs.mkdirSync(path.join(h, 'projects', 'bad')); fs.writeFileSync(path.join(h, 'projects', 'bad', 'view.json'), '{"v":1');
  fs.mkdirSync(path.join(h, 'projects', 'empty'));
  const l = readSwarms({ home: h });
  assert.deepEqual(l.map((s) => [s.id, s.running]), [['live', true], ['done', false], ['crashed', false]]);
  assert.equal('at' in l[0], false);
  assert.deepEqual(readSwarms({ home: path.join(h, 'nothing') }), []);
});
test('a new swarm shows up before anything has happened in it', () => {
  assert.equal(readSwarms({ home: home(view('new', { running: false, events: [], posts: [] })) }).length, 1);
});
test('a worker folder is recognised, a normal one is not', () => {
  assert.equal(inSwarmCopy('C:\\U\\.ada-swarm\\projects\\x\\copies\\t1', 'C:\\U\\.ada-swarm'), true);
  assert.equal(inSwarmCopy('C:\\Work\\Personal\\ada-swarm', 'C:\\U\\.ada-swarm'), false);
  assert.equal(inSwarmCopy(undefined), false);
});
test('the page may only pause, resume and answer notes that exist', async () => {
  const l = [view('a')];
  for (const [cmd, err] of [[{ swarm: 'a', action: 'stop' }, /not allowed/], [{ swarm: 'a', action: 'ok', note: 1 }, /not allowed/], [{ swarm: 'b', action: 'pause' }, /no such swarm/], [{ swarm: 'a', action: 'seen', note: 9 }, /no such note/], [{ swarm: 'a', action: 'reply', note: 1, text: '  ' }, /write what/], [{ swarm: 'a', action: 'reply', note: 1, text: 'x'.repeat(5000) }, /write what/]]) assert.match(checkAct(cmd, l).err, err);
  assert.deepEqual(checkAct({ swarm: 'a', action: 'reply', note: 1, text: ' red ', dir: 'C:\\evil' }, l), { dir: os.tmpdir(), input: { action: 'reply', id: 1, text: 'red' } });
  const prog = path.join(tmp(), 'p.mjs');
  fs.writeFileSync(prog, "let s='';for await(const d of process.stdin)s+=d;const a=JSON.parse(s);if(process.argv[2]!=='act'||a.text!=='\"&calc|')process.exit(1);");
  assert.deepEqual(await swarmAct({ swarm: 'a', action: 'reply', note: 1, text: '"&calc|' }, { swarms: l, program: prog }), { ok: true });
  assert.equal((await swarmAct({ swarm: 'a', action: 'pause' }, { swarms: l, program: prog })).ok, false);
  assert.match((await swarmAct({ swarm: 'a', action: 'pause' }, { swarms: l, program: null })).err, /not installed/);
});
test('with the simplified page, chatting, uploads and jobs are switched off on the laptop itself', async () => {
  const sent = [], ran = [];
  const hub = new ChatHub({ workRoot: tmp(), projects: () => [], stateDir: tmp(), mediaOut: async (o) => { sent.push(o); }, relayMedia: () => true,
    services: { only: ['swarm', 'approve'], swarmAct: async (c) => { ran.push(c.action); return { ok: true }; }, runAgent: () => { throw new Error('must not run'); } } });
  const cmd = (type, x = {}) => hub.handle({ kind: 'cmd', id: `${type}${Math.random()}`, ts: Date.now(), type, ...x });
  for (const t of ['say', 'reset', 'upload-chunk', 'media-get', 'approve-batch', 'override-hold', 'kill']) assert.equal(cmd(t, { text: 'hi' }), 'switched off', t);
  const once = { kind: 'cmd', id: 'one', ts: Date.now(), type: 'swarm', action: 'pause', swarm: 'a' };
  assert.equal(hub.handle(once), null); assert.equal(hub.handle(once), 'replayed'); assert.equal(hub.handle({ ...once, id: 'two', ts: 5 }), 'stale');
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(ran, ['pause']); assert.equal(sent[0].sv, 'one'); assert.equal(JSON.parse(sent[0].d).ok, true);
});
test('starting an orchestrator adds one fixed message, and only to a new session', () => {
  assert.doesNotMatch(ORCHESTRATOR_PROMPT, /["%^&|<>!\r\n]/);
  const b = buildLaunch({ folder: 'C:\\Work\\x', remote: true, name: 'x', orchestrator: true });
  assert.equal(b.command, `claude "${ORCHESTRATOR_PROMPT}" --remote-control "x"`);
  assert.doesNotMatch(buildLaunch({ folder: 'C:\\Work\\x', session: '11111111-1111-1111-1111-111111111111', orchestrator: true }).command, /orchestrator/);
  assert.equal(buildLaunch({ folder: 'C:\\Work\\x' }).command, 'claude');
});
test('pins: only listed folders inside the work folder, once each, and they can always be taken off', () => {
  const root = 'C:\\Work', projects = [{ path: 'C:\\Work\\Santosh\\bank' }], o = { root, projects, file: path.join(tmp(), 'pins.json') };
  const pin = (p, on = true) => setPin({ path: p, on }, o).ok;
  assert.deepEqual(readPins(o.file), []);
  assert.equal(pin('C:\\Work\\Santosh'), true); assert.equal(pin('c:/work/santosh'), true); assert.equal(pin('C:\\Work\\Santosh\\bank'), true);
  assert.equal(readPins(o.file).length, 2);
  for (const bad of ['C:\\Work', 'C:\\', 'C:\\Windows', 'C:\\Work\\San', 'C:\\Work\\Santosh\\..\\..', '', 5, 'x'.repeat(500)]) assert.equal(pin(bad), false, String(bad));
  assert.equal(setPin({ path: 'C:\\Work\\Santosh', on: 'yes' }, o).ok, false);
  o.projects = []; assert.equal(pin('C:\\Work\\Santosh', false), true); assert.equal(readPins(o.file).length, 1);
});
test('programs: use is the difference between two readings, added up per program', () => {
  const u = new AppUse(4), MB = 2 ** 20, S = 1e7, now = 1e12;
  const read = (t, rows, extra = [], at = now) => { let r = null; for (const l of [...rows, ...extra, `E\t${t}`]) r = u.line(l + '\r', at); return r; };
  const P = (n, pid, cpu, ram, io) => `P\t${n}\t${pid}\t${cpu}\t${ram * MB}\t${io * MB}`;
  assert.equal(read(0, ['N\tbrave\tbrave\tBrave Browser', P('brave', 1, 0, 100, 0), P('brave', 2, 5 * S, 50, 0), P('leaky', 3, 0, 40000, 0), P('_total', 0, 9, 9, 9)], ['G\tpid_1_eng_0_engtype_3D\t0']), null);
  const r = read(10 * S, [P('brave', 1, 10 * S, 100, 20), P('brave', 2, 15 * S, 50, 0), P('leaky', 9, 99 * S, 1000, 5)], ['G\tpid_1_eng_0_engtype_3D\t' + 5 * S, 'G\tpid_1_eng_1_engtype_Copy\t' + S, 'M\tpid_1_luid_a\t' + 300 * MB], now + 60e3);
  const [b, l] = ['Brave Browser', 'leaky'].map((n) => r.list.find((x) => x.n === n));
  assert.deepEqual(b, { n: 'Brave Browser', c: 2, cpu: 50, ram: 150, gpu: 50, vram: 300, io: 2 });
  assert.equal(l.cpu, 0, 'a new process with an old name has nothing to compare with');
  assert.deepEqual(l.peak, { t: now, ram: 40000 });
  assert.equal(r.list.some((x) => x.n === '_total'), false);
  assert.equal(read(20 * S, [P('brave', 1, 0, 100, 0)], [], now + 120e3).list.find((x) => x.n === 'leaky').c, 0, 'closed, but its peak is still told');
  assert.equal(read(30 * S, [P('brave', 1, 0, 100, 0)], [], now + 2 * 3600e3).list.some((x) => x.n === 'leaky'), false);
});
test('commits per day: today last, older than two weeks left out', () => {
  const now = new Date(2026, 11, 23, 12).getTime(), d = 86400e3;
  const days = daysOf([now, now - 1000, now - d, now - 13 * d, now - 14 * d, now + 3 * d], now);
  assert.equal(days.length, 14); assert.equal(days[13], 2); assert.equal(days[12], 1); assert.equal(days[0], 1); assert.equal(days.reduce((a, b) => a + b), 4);
});
test('pictures: only the ones a listed swarm keeps, made small once', async () => {
  const h = home(view('a', { tasks: [{ id: 3 }] })), l = readSwarms({ home: h }), dir = path.join(h, 'projects', 'a', 'pictures'); let n = 0;
  const get = (cmd) => swarmPicture(cmd, { swarms: l, home: h, shrink: async () => { n++; return Buffer.from('small'); } });
  for (const cmd of [{ swarm: 'b', task: 3 }, { swarm: 'a', task: 4 }, { swarm: 'a', task: '../../x' }, { swarm: 'a' }]) assert.equal((await get(cmd)).err, 'no such task');
  assert.equal((await get({ swarm: 'a', task: 3 })).err, 'no picture yet');
  fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 't3.png'), 'x');
  const r = await get({ swarm: 'a', task: 3 }); assert.equal(Buffer.from(r.jpg, 'base64').toString(), 'small'); assert.ok(r.at); await get({ swarm: 'a', task: 3 }); assert.equal(n, 1);
});
const ART = [{ id: 2, title: 'Mill', rounds: [{ n: 1, ask: true, says: 'x', pics: [{ says: '' }, { says: '' }] }, { n: 2, ask: false, says: 'y', pics: [{ says: '' }] }] }];
test('art: a yes or no only for a version that was asked, and only for one of its pictures', () => {
  const l = readSwarms({ home: home(view('a', { art: ART })) }), go = (x) => checkAct({ swarm: 'a', art: 2, round: 1, ...x }, l);
  assert.deepEqual(go({ action: 'art-yes', pick: 2, text: ' ok ' }).input, { action: 'art-yes', id: 2, round: 1, text: 'ok', pick: 2 });
  assert.deepEqual(go({ action: 'art-no', text: 'darker' }).input, { action: 'art-no', id: 2, round: 1, text: 'darker' });
  for (const x of [{ action: 'art-yes' }, { action: 'art-yes', pick: 3 }, { action: 'art-yes', pick: '1' }, { action: 'art-no', text: ' ' }, { action: 'art-no', text: 'x'.repeat(4001) }, { action: 'art-yes', pick: 1, round: 2 }, { action: 'art-yes', pick: 1, art: 9 }, { action: 'art-yes', pick: 1, art: '2' }]) assert.ok(go(x).err, JSON.stringify(x));
});
test('art cards: only the version he saw, only his words, and a team from before the cards still shows them', () => {
  const card = { n: 3, at: 1, role: 'r', details: [{ name: 'Age', text: '29' }, { name: 'Hair', text: 'short' }], looks: 4, credits: 3, go: false, choices: ['a', 'b'], choice: null }, h = home(view('a', { art: ART })), db = new DatabaseSync(path.join(h, 'projects', 'a', 'state.db'));
  db.exec('CREATE TABLE kv(k TEXT PRIMARY KEY, v TEXT)'); db.prepare('INSERT INTO kv VALUES(?,?)').run('art', JSON.stringify([{ id: 2, card: { ...card, changed: ['Age'], handled: false } }, { id: 9, card }])); db.close();
  const l = readSwarms({ home: h }), go = (x) => checkAct({ swarm: 'a', action: 'art-card', art: 2, round: 3, ...x }, l);
  assert.deepEqual(l[0].art[0].card, card); assert.deepEqual(go({ texts: ['31', '', 'a scar'], go: true, extra: 1 }).input, { action: 'art-card', id: 2, round: 3, texts: ['31', '', 'a scar'], go: true }); assert.deepEqual(go({ go: true }).input, { action: 'art-card', id: 2, round: 3, texts: null, go: true }); assert.equal(go({ choice: 1 }).input.choice, 1);
  for (const x of [{}, { go: 'yes' }, { go: true, round: 2 }, { go: true, art: 9 }, { texts: ['a'] }, { texts: ['a', 'b', 'c', 'd'] }, { texts: ['a', 1] }, { texts: ['a', 'x'.repeat(601)] }, { texts: 'ab' }, { choice: 2 }, { choice: '1' }]) assert.ok(go(x).err, JSON.stringify(x));
  assert.ok(checkAct({ swarm: 'a', action: 'art-card', art: 2, round: 1, go: true }, readSwarms({ home: home(view('a', { art: ART })) })).err);
});
test('a project with a full art page is still shown', () => {
  const art = Array.from({ length: 150 }, (_, i) => ({ id: i + 1, title: 'Heron', card: null, steps: [], rounds: [], says: 'x'.repeat(4000) }));
  assert.equal(readSwarms({ home: home(view('a', { art })) })[0]?.art.length, 150);
});
test('art steps: a team from before them still hands them on, without the tasks that were dropped', () => {
  const art = [{ id: 2, title: 'Mill', rounds: [{ n: 1, ask: true, says: 'x', pics: [] }] }, { id: 3, title: 'Heron', rounds: [] }], h = home(view('a', { art, tasks: [{ id: 4, status: 'done' }] })), db = new DatabaseSync(path.join(h, 'projects', 'a', 'state.db'));
  const steps = [{ name: 'Shape', side: 'asset', tasks: [4, 5] }, { name: 'Sound', side: 'asset', done: false, wait: 'Pick one.' }];
  db.exec('CREATE TABLE kv(k TEXT PRIMARY KEY, v TEXT)'); db.prepare('INSERT INTO kv VALUES(?,?)').run('art', JSON.stringify([{ id: 2, steps, rounds: [{ n: 1, kind: 'asset' }] }, { id: 3 }])); db.close();
  const [a, b] = readSwarms({ home: h })[0].art;
  assert.deepEqual(a.steps, [{ ...steps[0], tasks: [4] }, steps[1]]); assert.equal(a.rounds[0].kind, 'asset'); assert.equal('steps' in b, false);
});
test('agents: sessions, checks, advice and changes are read from the records, and a team without them still shows up', () => {
  const h = home(view('a'), view('b')), db = new DatabaseSync(path.join(h, 'projects', 'a', 'state.db')), t = Date.now() - 36e5, m = 6e4;
  db.exec('CREATE TABLE attempts (id INTEGER PRIMARY KEY, task INTEGER, role TEXT, model TEXT, started INTEGER, ended INTEGER, outcome TEXT, agent TEXT); CREATE TABLE events (id INTEGER PRIMARY KEY, at INTEGER, kind TEXT, task INTEGER, text TEXT); CREATE TABLE kv (k TEXT, v TEXT)');
  const a = db.prepare('INSERT INTO attempts (task, role, model, started, ended, outcome, agent) VALUES (?, ?, ?, ?, ?, ?, ?)'), e = db.prepare('INSERT INTO events (at, kind, task, text) VALUES (?, ?, ?, ?)');
  a.run(1, 'build', 'haiku', t, t + 10 * m, 'done', 'designer'); a.run(1, 'build', 'opus', t, null, null, 'designer'); a.run(1, 'review', 'sonnet', t + 10 * m, t + 14 * m, 'done', null); a.run(2, 'review', 'sonnet', t + 20 * m, t + 21 * m, 'done', 'reviewer'); a.run(null, 'coach', 'opus', t, t + m, 'done', 'coach'); a.run(null, 'plan', 'opus', t, t + 2 * m, 'done', null);
  e.run(t + 14 * m + 500, 'sent back', 1, 'A reviewer found problems: x'); e.run(t + 21 * m, 'sent back', 2, 'The tests failed.'); e.run(t, 'planner', 1, 'Planner decided: y'); e.run(t, 'coach', null, 'The Coach looked and changed nothing. Fine'); e.run(t + m, 'coach', null, `The Coach tells the orchestrator: #12 and #7 and #12. ${'word '.repeat(200)}`);
  db.prepare('INSERT INTO kv VALUES (?, ?)').run('coach_did', JSON.stringify([{ at: t + 2 * m, do: 'first', task: 7 }]));
  const w = readSwarms({ home: h }).find((s) => s.id === 'a').agents;
  assert.deepEqual([w.designer.sessions, w.designer.minutes, w.designer.models], [2, 10, { sonnet: 1, opus: 1 }]); assert.deepEqual([w.reviewer.sessions, w.reviewer.found, w.reviewer.lately.map((r) => [r.task, r.found])], [2, 1, [[2, false], [1, true]]]);
  assert.deepEqual([w.planner.sessions, w.planner.helped, w.planner.lately[0].task], [1, 1, 1]); assert.deepEqual([w.coach.advice, w.coach.changed, w.coach.lately[0], w.coach.lately[1].tasks], [1, 1, { at: t + 2 * m, did: 'first', tasks: [7] }, [12, 7]]); assert.ok(w.coach.lately[1].text.length <= 601);
  a.run(3, 'build', 'opus', t, t + m, 'done', 'designer'); assert.equal(readSwarms({ home: h }).find((s) => s.id === 'a').agents.designer.sessions, 3); db.close();
  assert.equal('agents' in readSwarms({ home: h }).find((s) => s.id === 'b'), false);
});
test('art pictures: only numbers from a listed version reach a file, large and small are kept apart', async () => {
  const h = home(view('a', { art: ART })), l = readSwarms({ home: h }), dir = path.join(h, 'projects', 'a', 'art'), widths = [];
  const get = (cmd) => swarmPicture({ swarm: 'a', ...cmd }, { swarms: l, home: h, shrink: async (f, w) => { widths.push(w); return Buffer.from(path.basename(f)); } });
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, '2-1-2.png'), 'x');
  for (const x of [{ art: 9, round: 1, pic: 1 }, { art: 2, round: 7, pic: 1 }, { art: 2, round: 1, pic: 3 }, { art: 2, round: 1, pic: 0 }, { art: '../2', round: 1, pic: 1 }, { art: 2, round: 1, pic: 1 }]) assert.equal((await get(x)).err, 'no such picture', JSON.stringify(x));
  const r = await get({ art: 2, round: 1, pic: 2 }); assert.equal(Buffer.from(r.jpg, 'base64').toString(), '2-1-2.png');
  await get({ art: 2, round: 1, pic: 2, big: true }); await get({ art: 2, round: 1, pic: 2 }); assert.deepEqual(widths, [720, 1600]);
});
test('3D models: one of the game comes from its main branch, any other is a copy, and it goes out in small parts', async () => {
  const { withModels, modelPart, lighter } = await import('../collector/lib/models3d.mjs'), zlib = await import('node:zlib'), root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3d-')), hash = 'a'.repeat(40), asked = [];
  const chunk = (type, b) => { const h = Buffer.alloc(8); h.writeUInt32LE(b.length, 0); h.write(type, 4, 'latin1'); return Buffer.concat([h, b]); };
  const glb = (json, bin) => { let j = Buffer.from(JSON.stringify(json)); j = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 32)]); const body = Buffer.concat([chunk('JSON', j), chunk('BIN\0', bin)]), h = Buffer.alloc(12); h.writeUInt32LE(0x46546c67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(12 + body.length, 8); return Buffer.concat([h, body]); };
  const one = glb({ asset: { version: '2.0' }, bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4 }, { buffer: 0, byteOffset: 4, byteLength: 64 }], images: [{ bufferView: 1, mimeType: 'image/png' }], buffers: [{ byteLength: 68 }] }, Buffer.concat([Buffer.from('MESH'), Buffer.alloc(64, 7)]));
  const git = async (args) => { asked.push(args[0]); return args[0] === 'ls-tree' ? Buffer.from(`100644 blob ${hash}  ${one.length}\tcars/red car.glb\n`) : args[2] === hash ? one : null; };
  const list = [{ id: 1, model: { file: 'cars/red car.glb' } }, { id: 2, model: { file: null } }, { id: 3, model: { file: '../../secret.glb' } }, { id: 4, model: { file: 'cars/later.glb' } }, { id: 5 }], art = () => [1, 2, 3, 4, 5].map((id) => ({ id }));
  fs.mkdirSync(path.join(root, 'art')); fs.writeFileSync(path.join(root, 'art', '2-model.glb'), one);
  withModels(art(), list, { dir: root, root, git, keep: null }); await new Promise((r) => setTimeout(r, 20));
  const a = art(); withModels(a, list, { dir: root, root, git, keep: null }); assert.deepEqual(a.map((x) => x.model?.game), [true, false, undefined, undefined, undefined]); assert.equal(asked.filter((x) => x === 'ls-tree').length, 1, 'the branch is only looked at once a minute');
  const swarm = { id: 'a', dir: root, art: a }, pics = async () => Buffer.from('tiny!'), get = (cmd) => modelPart(cmd, { swarm, list, root, git, pics, keep: null });
  for (const x of [{ art: 3, part: 0 }, { art: 4, part: 0 }, { art: 9, part: 0 }, { art: '1', part: 0 }]) assert.equal((await get(x)).err, 'no such model'); for (const part of [1, -1, undefined, '0']) assert.equal((await get({ art: 1, part })).err, 'no such part');
  for (const id of [1, 2]) { const r = await get({ art: id, part: 0 }), b = zlib.gunzipSync(Buffer.from(r.d, 'base64')), n = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + n)); assert.equal(r.n, 1); assert.equal(b.readUInt32LE(8), b.length); assert.equal(j.images[0].mimeType, 'image/webp'); assert.equal(b.subarray(28 + n, 32 + n).toString(), 'MESH'); const v = j.bufferViews[1]; assert.equal(b.subarray(28 + n + v.byteOffset, 28 + n + v.byteOffset + v.byteLength).toString(), 'tiny!'); }
  await assert.rejects(lighter(Buffer.from('not a model at all, sorry')), /not a model/);
  // the small copies are made ahead, once, and those of older versions go
  const keep = path.join(root, 'kept'), until = async (fn) => { for (let i = 0; i < 400 && !fn(); i++) await new Promise((r) => setTimeout(r, 25)); return fn(); }, files = () => (fs.existsSync(keep) ? fs.readdirSync(keep).filter((f) => f.endsWith('.gz')).sort() : []);
  const b = art(); withModels(b, list, { dir: root, root, git, keep }); assert.ok(await until(() => files().length === 2), 'two small copies'); const old = files().find((f) => f.includes('-2-'));
  const n = asked.length, r = await modelPart({ art: 1, part: 0 }, { swarm: { id: 'b', dir: root, art: b }, list, root, git, pics, keep }); assert.ok(r.ok); assert.equal(asked.length, n, 'it came from the shelf');
  const t = new Date(Date.now() + 5000); fs.utimesSync(path.join(root, 'art', '2-model.glb'), t, t); await new Promise((r2) => setTimeout(r2, 60));
  withModels(art(), list, { dir: root, root, git, keep }); assert.ok(await until(() => files().length === 2 && !files().includes(old)), 'the newer one took its place');
  fs.rmSync(root, { recursive: true, force: true });
});

test('the minutes of a worker count the step it is in, not the whole round', async () => {
  const { stepTimes } = await import('../collector/lib/swarms.mjs'), seen = new Map(), look = (at, phase, doing = '') => { const v = { id: 'x', tasks: [{ id: 1, status: 'working', phase, doing, since: 1000 }, { id: 2, status: 'ready' }] }; stepTimes(v, at, seen); return v.tasks[0].since; };
  assert.equal(look(5000, 'building'), 1000); assert.equal(look(6000, 'building', 'running godot'), 1000);
  assert.equal(look(7000, 'reviewing'), 7000); assert.equal(look(9000, 'reviewing', 'using Read'), 7000);
  assert.equal(look(9500, 'fixing', 'waiting for a turn on Sonnet'), 9500); assert.equal(look(9900, 'fixing'), 9900);
});
