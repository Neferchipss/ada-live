// The page: what it works out from a snapshot, what it draws, and the real app.js unlocking in a stand-in browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as M from '../docs/model.mjs';
import * as D from '../docs/draw.mjs';
import { approvalMessage, noteKey } from '../docs/approvals.mjs';
import { launchJobFor, launchRefusal } from '../docs/launch.mjs';
import { installDom, sealFor } from './helpers/fake-dom.mjs';

const read = (f) => fs.readFileSync(new URL(`../docs/${f}`, import.meta.url), 'utf8');
const now = new Date(2026, 11, 23, 15).getTime(), min = 60e3, BAD = '<img src=x onerror=alert(1)>';
const task = (id, status, x = {}) => ({ id, title: `Task ${id}`, status, phase: null, since: null, finished: null, ...x });
const swarm = (x = {}) => {
  const tasks = x.tasks || [task(1, 'done', { finished: now - min }), task(2, 'working', { phase: 'reviewing', since: now - 12 * min, login: 'claude' }), task(3, 'ready')];
  return { id: 's1', name: 'Alpha', dir: 'C:\\Work\\Alpha', running: true, paused: false, guard: null, hold: null, tasks, counts: { done: tasks.filter((t) => t.status === 'done').length, total: tasks.length }, events: [], posts: [], blocks: [], last: now - min, ...x };
};
const chat = (session, status, x = {}) => ({ agent: 'claude', session, title: session, project: 'Alpha', source: 'terminal', status, lastAt: now - 3 * min, ...x });

test('swarms: state, stage and the headline', () => {
  const st = (x) => M.swarms({ swarms: [swarm(x)] })[0];
  assert.equal(st().state, 'running'); assert.equal(st().workersNow[0].stage, 2);
  assert.equal(st({ paused: true }).state, 'paused'); assert.equal(st({ guard: 'main changed' }).state, 'held');
  const off = st({ running: false });
  assert.equal(off.state, 'stopped'); assert.equal(off.workersNow.length, 0, 'a stopped swarm has no workers, whatever it last wrote'); assert.equal(off.rest.length, 2);
  assert.equal(st({ running: false, tasks: [task(1, 'done')] }).state, 'finished');
  const sw = M.swarms({ swarms: [swarm()] });
  assert.equal(M.headline(sw, [], []), 'One worker on Alpha. Nothing needs you.');
  assert.equal(M.headline([], [], []), 'All quiet. Nothing needs you.');
  assert.deepEqual(M.swarms({}), []); assert.deepEqual(M.swarms(null), []);
});
test('chats: whose turn it is, his first', () => {
  const list = M.chats({ chat: { sessions: [chat('done', 'idle'), chat('work', 'working'), chat('quiet', 'waiting', { lastAt: now - 50 * min }), chat('turn', 'waiting'), chat('stuck', 'blocked'), chat('answered', 'working', { replied: true }), chat('job', 'working', { source: 'job' })] } }, now);
  assert.deepEqual(list.map((c) => c.state), ['wait', 'wait', 'wait', 'work', 'idle', 'done']);
  assert.equal(M.openChats(list).length, 5);
});
test('for you: unanswered notes and waiting chats, amber first', () => {
  const sw = M.swarms({ swarms: [swarm({ guard: 'main changed', posts: [{ id: 1, kind: 'decision', text: 'a', at: now }, { id: 2, kind: 'attention', text: 'b', at: now - min }, { id: 3, kind: 'decision', text: 'c', seen: true }, { id: 4, kind: 'decision', text: 'd', reply: 'no' }] })] });
  const you = M.forYou(sw, M.chats({ chat: { sessions: [chat('turn', 'waiting')] } }, now), now);
  assert.deepEqual(you.map((x) => x.key), ['gs1', 'cturn', 'ns1:2', 'ns1:1']);
});
test('limits: a window that has reset is empty again, weekly-only logins stay weekly-only, high ones warn', () => {
  const data = { accounts: [
    { service: 'claude', name: 'Claude', email: 'x', session: { pct: 90, resetsAt: now - 1 }, weekly: { pct: 10, resetsAt: now + 1e8 } },
    { service: 'claude:3', name: 'Claude · 3', email: 'x', session: { pct: 83, resetsAt: now + 80 * min }, weekly: { pct: 55, resetsAt: now + 1e8 } },
    { service: 'claude:5', name: 'Claude · 5', email: 'x', session: null, noSession: true, weekly: { pct: 21, resetsAt: now + 1e8 } }, { service: 'chatgpt', name: 'ChatGPT' }] };
  assert.deepEqual(M.logins(data, now).map((l) => [l.name, l.session?.pct ?? null, l.weekly.pct, l.noSession]), [['claude', 0, 10, false], ['claude3', 83, 55, false], ['claude5', null, 21, true]]);
  assert.deepEqual(M.limitWarnings(data, now).map((w) => w.text), ['claude3 is running high.']);
});
test('projects: linked to their swarm by folder, filtered, and a search looks everywhere', () => {
  const data = { swarms: [swarm()], projects: [{ name: 'Alpha', path: 'c:/work/alpha/', lastActivity: 1 }, { name: 'Old thing', path: 'C:\\Work\\Old', lastActivity: 1 }, { name: 'Dirty', path: 'C:\\Work\\Dirty', lastActivity: 1, git: { changed: 2 } }] };
  const all = M.projects(data, M.swarms(data), now);
  assert.equal(all[0].swarm.id, 's1'); assert.equal(all[0].status, 'Swarm working');
  const names = (o) => M.filterProjects(all, o, now).map((p) => p.name);
  assert.deepEqual(names({ filter: 'active' }), ['Alpha']); assert.deepEqual(names({ filter: 'unsaved' }), ['Dirty']); assert.deepEqual(names({ filter: 'active', q: 'OLD' }), ['Old thing']);
});
test('projects lie in their folders, A to Z, whatever the filter', () => {
  const P = (path, x = {}) => ({ name: path.split('\\').pop(), path: `C:\\Work\\${path}`, lastActivity: 1, ...x });
  const all = M.projects({ projects: [P('zeta', { isRepo: true }), P('Santosh\\bank 10'), P('Santosh\\bank 2', { git: { changed: 1 } }), P('Santosh', { looseOnly: true }), P('Ababil\\tower', { lastActivity: now })] }, [], now);
  const shape = (l) => M.folders(l, all, 'C:\\Work').map((f) => (f.items ? [f.name, f.count, f.unsaved, f.items.map((p) => p.name)] : f.name));
  assert.deepEqual(shape(all), [['Ababil', 1, 0, ['tower']], ['Santosh', 2, 1, ['bank 2', 'bank 10', 'Loose files']], 'zeta']);
  assert.deepEqual(shape(M.filterProjects(all, { filter: 'unsaved' }, now)), [['Santosh', 1, 1, ['bank 2']]]);
  assert.deepEqual(M.folders([], all, undefined), []);
});
test('pinned folders and projects come first, wherever they lie', () => {
  const P = (path) => ({ name: path.split('\\').pop(), path: `C:\\Work\\${path}`, lastActivity: 1 });
  const all = M.projects({ projects: [P('zeta'), P('Santosh\\bank'), P('Ababil\\tower')] }, [], now);
  const pins = new Set(['C:\\Work\\Santosh', 'c:/work/ababil/tower', 'C:\\Work\\zeta', 'C:\\Work\\gone'].map(M.pathKey));
  assert.deepEqual(M.pinned(all, 'C:\\Work', pins).map((f) => [f.name, f.within || '', !!f.items]), [['Santosh', '', true], ['tower', 'Ababil', false], ['zeta', '', false]]);
});
test('programs: sorted by what was picked, and a memory spike is told in words', () => {
  const st = { now: { ramTotalGB: 64 }, apps: { list: [{ n: 'A', c: 3, ram: 32768, cpu: 0.4, gpu: 0, vram: 0, io: 0 }, { n: 'B', c: 1, ram: 500, cpu: 20, gpu: 5, vram: 200, io: 3, peak: { t: now - 6 * 60e3, ram: 43008 } }] } };
  assert.deepEqual(M.programs(st, 'ram', now).map((r) => [r.name, r.ram, Math.round(r.share)]), [['A', '32.0 GB', 50], ['B', '500 MB', 1]]);
  assert.deepEqual(M.programs(st, 'cpu', now).map((r) => [r.name, r.cpu]), [['B', '20%'], ['A', 'under 1%']]);
  assert.deepEqual(M.programs(st, 'io', now).map((r) => [r.name, r.io]), [['B', '3.0 MB/s']]);
  assert.deepEqual(M.spikes(st, now).map((x) => x.text), ['B held 42.0 GB 6 min ago. Now 500 MB.']);
  assert.deepEqual(M.programs(null, 'ram', now), []); assert.deepEqual(M.spikes({}, now), []);
});
test('timeline: one line per change, and a merged task is listed once', () => {
  const data = { swarms: [swarm({ events: [{ at: now - min, kind: 'merged', task: 1, text: 'x' }] })], journal: [{ kind: 'commit', path: 'C:\\Work\\B', project: 'B', hash: 'abcdef123', subject: 'Fix', ct: now - 2 * min }],
    gitActivity: [{ name: 'Alpha', path: 'C:\\Work\\Alpha', commits: [{ h: '1111111', s: 'Task 1 (#3)', t: now - min }] }, { name: 'B', path: 'C:\\Work\\B', commits: [{ h: 'abcdef1', s: 'Fix', t: now - 2 * min }] }] };
  assert.deepEqual(M.timeline(data, M.swarms(data), [], {}, now).map((x) => x.text), ['Task 1: merged', 'Fix']);
  assert.deepEqual(M.timeline(data, M.swarms(data), [], { filter: 'chat' }, now), []);
});
test('drawings never let text from the laptop become markup, and cope with nothing', () => {
  const s = M.swarms({ swarms: [swarm({ id: BAD, name: BAD, tasks: [task(1, 'working', { title: BAD, login: BAD, phase: 'testing' })] })] });
  const c = M.chats({ chat: { sessions: [chat(BAD, 'working', { project: BAD, context: { pct: 40 } })] } }, now);
  for (const W of [340, 900]) for (const h of [D.swarmMap(s, W, now), D.lanes(s[0], W, now), D.chatMap(c, W, now), D.bars([[BAD, 3]], W), D.loginRing({ name: BAD, known: false })]) { assert.doesNotMatch(h, /<img/); assert.doesNotMatch(h, /NaN|undefined/); }
  assert.equal(D.lanes({ ...s[0], workersNow: [] }, 300, now), '');
  assert.equal(D.tempLine([null, 60], 300, ''), null);
  assert.ok(D.tempLine([60, null, 65, 61], 300, '').html.includes('65°'));
});
test('PIN refusals in words, and the start it belongs to', () => {
  const j = (n, x = {}) => ({ id: 'j', status: 'awaiting-approval', approvalExpiresAt: now + 1e6, approvalNote: n, ...x });
  assert.equal(approvalMessage(j({ reason: 'wrong-pin', attemptsLeft: 1, at: 5 }), now).text, 'Wrong PIN. 1 try left.');
  const l = approvalMessage(j({ reason: 'locked', lockedUntil: now + 272e3 }), now); assert.equal(l.locked, true); assert.match(l.text, /4:32/);
  assert.equal(approvalMessage(j({ reason: 'locked', lockedUntil: now - 1 }), now).kind, 'none');
  assert.equal(approvalMessage(j(null, { approvalExpiresAt: now - 1 }), now).kind, 'expired'); assert.equal(noteKey(j({ at: 5 })), 'j:5');
  assert.equal(launchJobFor([{ mode: 'full', cid: 'a' }, { mode: 'launch', cid: 'a', id: 1 }], 'a').id, 1); assert.equal(launchJobFor([{ mode: 'launch' }], undefined), null);
  assert.equal(launchRefusal([{ role: 'system', cid: 'a', text: 'no' }], 'a'), 'no');
});
test('the page has every part the program uses, one version everywhere, and nothing personal', () => {
  const app = read('app.js'), html = read('index.html'), all = app + html + read('model.mjs') + read('draw.mjs') + read('project.mjs');
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of app.matchAll(/\$\('#([\w-]+)'\)/g)) assert.ok(ids.has(m[1]) || ['week', 'one-notes'].includes(m[1]), m[1]);
  for (const m of all.matchAll(/#i-([a-z]+)"/g)) assert.ok(ids.has(`i-${m[1]}`), m[1]);
  for (const m of all.matchAll(/icon\('([a-z]+)'\)/g)) assert.ok(ids.has(`i-${m[1]}`), m[1]);
  assert.equal(new Set([...all.matchAll(/\?v=([\w-]+)/g)].map((m) => m[1])).size, 1);
  assert.doesNotMatch(all, /@gmail|C:\\\\Users/);
});
test('the real page unlocks, draws every tab and forgets everything when locked', async () => {
  const t = Date.now(), snap = { v: 1, generatedAt: t, swarms: [swarm({ events: [{ at: t, kind: 'merged', task: 1, text: '' }], posts: [{ id: 1, kind: 'attention', text: BAD, at: t }], blocks: [{ name: 'Speed', value: '8 ms' }] })], accounts: [], projects: [{ name: 'Alpha', path: 'C:\\Work\\Alpha', lastActivity: t }], chat: { sessions: [chat('turn', 'waiting', { lastAt: t })], jobs: [], thread: { messages: [] } }, stats: null };
  const d = installDom({ feed: sealFor(snap) });
  globalThis.CSS = { escape: String };
  await import('../docs/app.js');
  const until = async (fn) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 50)); };
  await new Promise((r) => setTimeout(r, 50));
  d.els.get('password').value = 'test-pass'; await d.els.get('login-form').fire('submit');
  await until(() => !d.els.get('app').hidden);
  assert.equal(d.els.get('say').textContent, 'One worker on Alpha. Two things for you.');
  assert.ok(d.els.get('notes').innerHTML.includes('&lt;img') && !d.els.get('notes').innerHTML.includes('<img'));
  for (const tab of ['swarm', 'activity', 'projects', 'laptop', 'home']) { location.hash = `#/${tab}`; await d.els.get('tabs').fire('click', { target: { closest: () => ({ dataset: { tab } }) } }); assert.equal(d.els.get(tab).hidden, false, tab); }
  assert.ok(d.els.get('swarm-main').innerHTML.includes('8 ms')); assert.ok(d.els.get('plist').innerHTML.includes('Alpha'));
  assert.deepEqual(d.logged, []);
  await d.els.get('lock').fire('click');
  for (const id of ['notes', 'sw', 'swarm-main', 'plist', 'cmap']) assert.equal(d.els.get(id).innerHTML, '', id);
  d.restore();
});
test('a project with its own page: rooms, seats and words, and nothing from the laptop becomes markup or style', async () => {
  const P = await import('../docs/project.mjs');
  const page = { line: BAD, look: { ground: '#5c101b', ink: 'red;}', display: 'Khand', text: BAD }, areas: [{ id: 'guns', name: BAD, about: BAD }, { id: 'x"y', name: 'no' }], map: { wide: ['guns guns'], tall: ['guns" evil'] } };
  const [s] = M.swarms({ swarms: [swarm({ page, crew: { seats: { claude: { opus: 1, sonnet: 2 }, claude4: { opus: 1, sonnet: 1 } }, logins: [{ name: 'claude4', week: 7, note: BAD }] }, coach: { looked: null, said: null },
    tasks: [task(1, 'done', { area: 'guns', title: BAD, said: BAD, finished: now }), task(2, 'working', { area: 'guns', model: 'opus', login: 'claude4', phase: 'reviewing', doing: 'writing guns/door.gd', since: now }), task(3, 'ready', { area: null })] })] });
  assert.deepEqual(P.lookOf(page), { vars: { '--ground': '#5c101b', '--display-font': "'Khand'" }, fonts: ['Khand'] });
  assert.equal(P.rows(page.map.wide), '"guns guns"'); assert.equal(P.rows(page.map.tall), ''); assert.equal(P.rows(undefined), '');
  const [room, ...more] = P.areas(s); assert.equal(more.length, 0); assert.deepEqual([room.done, room.tasks.length, room.workers.length, room.share], [1, 2, 1, 0.5]);
  const crew = P.team(s); assert.deepEqual(crew.map((c) => [c.title, c.places.map((p) => (p.w ? p.w.id : 0))]), [['Claude 1', [0, 0, 0]], ['Claude 4', [2, 0]]]);
  for (const h of [P.roomHtml(room), P.newsHtml(s.finishedTasks[0], now, ''), P.placeHtml(crew[1].places[0], now), P.placeHtml(crew[0].places[0], now), P.areaList(room, s), P.coachHtml(s, now), P.tally(s, 1), P.sentence(s)]) { assert.doesNotMatch(h, /<img|undefined|NaN/); }
  for (const [doing, words] of [['writing a/door.gd', 'Writing door.gd'], ['running ada-swarm play rooms/hall/trial_hall.tscn --do "x"', 'Playing it: hall'], ['running godot --headless --script res://tests/run_all.gd', 'Running the tests'], ['reading my24-1-start.png', 'Looking at a picture of it'], ['using Grep', 'Searching the files'], ['', 'Thinking']]) assert.equal(P.saying({ doing }), words, doing);
});
test("the project's own page: same version everywhere, only icons and ids that exist, nothing about any project in it", () => {
  const html = read('game/index.html'), js = read('game/game.js'), all = html + js + read('game/feed.mjs') + read('game/style.css');
  assert.deepEqual([...new Set([...(all + read('app.js')).matchAll(/\?v=([\w-]+)/g)].map((m) => m[1]))].length, 1);
  for (const m of (js + read('project.mjs')).matchAll(/icon\('([\w-]+)'\)/g)) assert.ok(html.includes(`id="i-${m[1]}"`), `icon ${m[1]}`);
  for (const m of js.matchAll(/\$\('#([\w-]+)'\)/g)) if (m[1] !== 'own-fonts') assert.ok(html.includes(`id="${m[1]}"`), `#${m[1]}`);
  for (const m of js.matchAll(/: '(merge|check|eye|build|choice|pause|play|flag|edit)'/g)) assert.ok(html.includes(`id="i-${m[1]}"`), m[1]);
  assert.doesNotMatch(all, /[\w.]+@[\w.]+\.\w+|C:\\\\|Desktop/);
});
test("the project's own page opens the feed with the password, refuses a wrong one, and asks the laptop only while it is connected", async () => {
  const { openFeed } = await import('../docs/game/feed.mjs');
  const env = await sealFor({ generatedAt: now, swarms: [] }, 'right'), store = new Map(), got = [];
  Object.assign(globalThis, { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }, fetch: async () => ({ ok: true, json: async () => env }) });
  const make = () => openFeed({ config: { source: 'local', path: 'x', pollSec: 3600 }, onData: (d) => got.push(d) });
  const a = make(); await assert.rejects(a.unlock('wrong', true), { name: 'OperationError' }); assert.equal(a.isOpen(), false); assert.equal(store.size, 0);
  await a.unlock('right', true); assert.equal(got.length, 1); assert.equal(a.isOpen(), true); await assert.rejects(a.ask({ type: 'swarm' }), /not connected/);
  const b = make(); assert.equal(await b.restore(), true); assert.equal(got.length, 2);
  a.lock(); b.lock(); assert.equal(store.size, 0); assert.equal(await make().restore(), false);
});
