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
  for (const tab of ['swarm', 'activity', 'projects', 'research', 'laptop', 'home']) { location.hash = `#/${tab}`; await d.els.get('tabs').fire('click', { target: { closest: () => ({ dataset: { tab } }) } }); assert.equal(d.els.get(tab).hidden, false, tab); }
  assert.ok(d.els.get('swarm-main').innerHTML.includes('8 ms')); assert.ok(d.els.get('plist').innerHTML.includes('Alpha'));
  assert.deepEqual(d.logged, []);
  await d.els.get('lock').fire('click');
  for (const id of ['notes', 'sw', 'swarm-main', 'plist', 'cmap']) assert.equal(d.els.get(id).innerHTML, '', id);
  d.restore();
});
test('a project with its own page: rooms, seats and words, and nothing from the laptop becomes markup or style', async () => {
  const P = await import('../docs/project.mjs');
  const page = { line: BAD, look: { ground: '#5c101b', ink: 'red;}', display: 'Khand', text: BAD }, areas: [{ id: 'guns', name: BAD, about: BAD }, { id: 'x"y', name: 'no' }], map: { wide: ['guns guns'], tall: ['guns" evil'] } };
  const [s] = M.swarms({ swarms: [swarm({ page, crew: { seats: { claude: { opus: 1, sonnet: 2 }, claude4: { opus: 1, sonnet: 1 } }, logins: [{ name: 'claude4', free: 31, week: 7, note: BAD }] }, coach: { looked: null, said: null },
    tasks: [task(1, 'done', { area: 'guns', title: BAD, said: BAD, finished: now }), task(2, 'working', { area: 'guns', model: 'opus', login: 'claude4', phase: 'reviewing', doing: 'writing guns/door.gd', since: now }), task(3, 'ready', { area: null })] })] });
  assert.deepEqual(P.lookOf(page), { vars: { '--ground': '#5c101b', '--display-font': "'Khand'" }, fonts: ['Khand'] });
  assert.equal(P.rows(page.map.wide), '"guns guns"'); assert.equal(P.rows(page.map.tall), ''); assert.equal(P.rows(undefined), '');
  const [room, ...more] = P.areas(s); assert.equal(more.length, 0); assert.deepEqual([room.done, room.tasks.length, room.workers.length, room.share], [1, 2, 1, 0.5]);
  const crew = P.team(s, now); assert.deepEqual(crew.map((c) => [c.title, c.workers.map((w) => w.id), c.state]), [['Claude 1', [], '3 free'], ['Claude 4', [2], '1 working, 1 free']]);
  for (const c of crew) assert.doesNotMatch(P.accountHtml(c), /<img|undefined|NaN/); assert.match(P.accountHtml(crew[1]), /aria-label="Week: 7% used"/);
  for (const h of [P.roomHtml(room), P.newsHtml(s.finishedTasks[0], now, ''), P.placeHtml(crew[1].workers[0], now), P.foldHtml(room), P.foldList(room, s), P.coachHtml(s, now), P.tally(s), P.sentence(s), P.boardHtml(s, '', now), P.filterHtml(s, 'guns'), P.trainHtml(s), P.stripHtml(s.finishedTasks, now)]) { assert.doesNotMatch(h, /<img|undefined|NaN/); }
});
test('workers, notes and news speak in simple words, never in commands, file names or numbers of tasks', async () => {
  const P = await import('../docs/project.mjs'), words = [['make.py match', 'Comparing it with the photo']];
  for (const [doing, said] of [['writing a/door.gd', 'Writing the code'], ['running ada-swarm play rooms/hall/trial_hall.tscn --do "x"', 'Playing it: hall'], ['running godot --headless --script res://tests/run_all.gd', 'Running the tests'], ['reading my24-1-start.png', 'Looking at a picture of it'], ['reading notes/plan.md', 'Reading the notes'], ['using Grep', 'Looking through the project'],
    ['running python tools/make.py match car', 'Comparing it with the photo'], ['running python tools/other.py car', 'Using its own tools'], ['running until grep -q done log.txt; do sleep 5; done', 'Waiting for a test to finish'], ['running cd x && git diff HEAD', 'Going over its changes'], ['some C:/odd/path {x}', 'Working on it'], ['reporting', 'Handing it in'], ['', 'Thinking']]) assert.equal(P.saying({ doing, words }), said, doing);
  const s = { tasks: [task(4, 'done', { title: 'The door' }), task(5, 'ready', { title: 'The lamp' })] }, line = (kind, text, id = 4) => P.happened(s, { kind, text, task: id });
  assert.equal(line('merged', '#4 merged into main'), '“The door” is in the game.'); assert.equal(line('merged', 'Merged #4 #5', null), 'In the game now: “The door”, “The lamp”.'); assert.equal(line('split', 'tests/a.gd failed', null), 'Some finished pieces don’t work together yet. They are tested in smaller groups now.');
  assert.match(line('sent back', 'A reviewer: `x` is null in a.gd'), /^The check found mistakes in “The door”/); assert.match(line('sent back', 'tests/a.gd failed'), /^A test failed on “The door”/); assert.equal(line('model', '#4 goes to Opus'), ''); assert.equal(line('login', 'claude3: limit reached, moving to another login'), 'Claude 3 has reached its limit. Its work moves to another account.');
  assert.equal(P.newsText({ news: 'You can open doors.', said: 'x' }), 'You can open doors.'); assert.equal(P.newsText({ said: 'Fixed `open()` in door.gd' }), ''); assert.equal(P.newsText({ said: 'The door opens.' }), 'The door opens.');
  assert.equal(P.short('Coach: **The door** goes first. Because of the many reasons that follow here.'), 'The door goes first.');
});
test('a chapter in focus: only its pieces on the board, its own parts, and accounts at rest apart', async () => {
  const P = await import('../docs/project.mjs'), W = await import('../collector/lib/swarms.mjs'), fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-')); fs.writeFileSync(path.join(dir, 'focus.json'), JSON.stringify({ name: 'Chapter 1', ideas: ['One'], parts: [{ id: 'hall', name: 'The hall', paths: ['places/hall'] }, { id: 'rest', name: 'The rest', paths: [] }] }));
  const v = { tasks: [task(1, 'done', { title: 'Arch', finished: now }), task(2, 'ready', { title: 'Dogs', held: true }), task(3, 'ready', { title: 'Words' }), task(4, 'ready', { title: 'Lamp', held: true }), task(5, 'working', { title: 'Cow', login: 'claude', model: 'sonnet', phase: 'building', since: now })], page: { areas: [{ id: 'hall', name: 'Whole hall' }] } };
  W.withFocus(v, dir, () => [{ id: 1, idea: 'One: a', touches: ['docs/a.md', 'places/hall/x.gd'] }, { id: 2, idea: 'Two', touches: ['places/hall/y.gd'] }, { id: 3, idea: 'One: b', touches: [] }, { id: 4, idea: 'One: c', touches: ['places/hall/z'] }]);
  const [s] = M.swarms({ swarms: [swarm({ ...v, crew: { seats: { claude: { opus: 0, sonnet: 2 }, claude2: { opus: 0, sonnet: 0 } }, logins: [] } })] });
  assert.deepEqual(P.parts(s).map((a) => [a.id, a.done, a.tasks.map((t) => t.id)]), [['f-hall', 1, [1, 4]], ['f-rest', 0, [3]]]);
  assert.deepEqual(P.board(s).map((c) => c.tasks.map((t) => t.id)), [[], [3], [1]]); assert.match(P.boardHtml(s, '', now), /1 on hold/); assert.match(P.filterHtml(s, 'f-hall'), /All of Chapter 1[^]*data-filter="f-hall" aria-pressed="true"/);
  assert.deepEqual(P.team(s, now).map((c) => c.off), [false, true]); assert.match(P.offHtml(P.team(s, now)[1]), /Resting/); assert.equal(P.boardHtml(s, '', now).includes('Cow'), false);
  const plain = { tasks: [], page: {} }; W.withFocus(plain, path.join(dir, 'none')); assert.equal(plain.focus, undefined); fs.rmSync(dir, { recursive: true });
});
test('the board, the train and the row of pictures', async () => {
  const P = await import('../docs/project.mjs'), page = { areas: [{ id: 'guns', name: 'Guns' }, { id: 'yard', name: 'The yard' }] };
  const [s] = M.swarms({ swarms: [swarm({ page, stats: { trains: [{ start: now - 3e5, end: now - 6e4, ids: [1], ok: true }, { start: null, end: now, ids: [1, 6], ok: false }] }, tasks: [
    task(1, 'done', { area: 'guns', title: 'The pistol', finished: now - 6e5, picture: 5 }), task(2, 'working', { area: 'guns', title: 'The shotgun', phase: 'building', since: now - 6e4 }), task(3, 'working', { area: 'yard', title: 'The wall', phase: 'reviewing', since: now }),
    task(4, 'ready', { area: 'yard', title: 'The gate', waits: [3] }), task(5, 'ready', { area: 'yard', title: 'The lamp', model: 'opus', waits: [] }), task(6, 'queued', { area: 'guns', title: 'The katta', queued: now })] })] });
  const at = (area) => P.board(s, area).map((c) => c.tasks.map((t) => t.id));
  assert.deepEqual(at(''), [[6, 3, 2], [5, 4], [1]]); assert.deepEqual(at('guns'), [[6, 2], [], [1]]);
  const h = P.boardHtml(s, '', now); assert.match(h, /Waits<\/i><em>for “The wall”/); assert.match(h, /Ready<\/i>/); assert.match(h, /10 min ago/); assert.match(P.boardHtml(s, 'guns', now), /Nothing is left to start/);
  const tr = P.trainHtml(s); assert.match(tr, /On the next train<\/h3><ol><li><button type="button" data-piece="6">The katta/); assert.match(tr, /<b>Arrived<\/b> with The pistol, tested in 4 min/); assert.match(tr, /<b>Turned back<\/b> with 2 pieces: The pistol, The katta/);
  assert.deepEqual(P.pictured(s).map((t) => t.id), [1]); assert.match(P.stripHtml(P.pictured(s), now), /data-pic="1"/);
  assert.deepEqual(P.newsGroups([{ finished: now - 6e4 }, { finished: now - 12e4 }, { finished: now - 3 * 864e5 }], now).map((g) => g.tasks.length), [2, 1]);
});
test("another maker's workers carry their own name, and their free places too", async () => {
  const P = await import('../docs/project.mjs'), S = await import('../docs/stats.mjs'), page = { areas: [{ id: 'guns', name: 'Guns' }] };
  const [s] = M.swarms({ swarms: [swarm({ page, crew: { seats: { claude4: { opus: 1, sonnet: 0 }, gemini: { opus: 0, sonnet: 3 } }, logins: [{ name: 'claude4', free: 30 }, { name: 'gemini', free: 80, label: 'Neon' }] }, stats: { sessions: [['gemini', 'n', 'b', 1, now / 1e3 - 900, now / 1e3 - 300]] },
    tasks: [task(1, 'working', { area: 'guns', model: 'neon', login: 'gemini', phase: 'building', doing: 'running godot', since: now - 6e4 }), task(2, 'working', { area: 'guns', model: 'opus', login: 'claude4', phase: 'building', since: now })] })] });
  const [, g] = P.team(s, now); assert.equal(g.title, 'Gemini 1'); assert.equal(M.loginWord('gemini2'), 'Gemini 2'); assert.equal(g.state, '1 working, 2 free'); assert.match(P.placeHtml(g.workers[0], now), /Neon<\/span><span class="tag step">Building[\s\S]*title="Neon"/); assert.match(P.dotWords(s), /the green ones Neon/);
  assert.match(S.statsHtml(s, now, 400), /<i class="c3"><\/i>Neon/);
});
test('a piece that is handed in sits at no account and names no model', async () => {
  const P = await import('../docs/project.mjs'), S = await import('../docs/stats.mjs'), page = { areas: [{ id: 'guns', name: 'Guns' }] };
  const [s] = M.swarms({ swarms: [swarm({ page, crew: { seats: { claude3: { opus: 1, sonnet: 2 }, gemini: { opus: 0, sonnet: 5 } }, logins: [{ name: 'claude3', free: 30 }, { name: 'gemini', free: 80, label: 'Neon' }] }, stats: { sessions: [['gemini', 'n', 'b', 1, now / 1e3 - 900, now / 1e3 - 300]] },
    tasks: [task(1, 'working', { area: 'guns', model: 'opus', login: 'gemini', phase: 'testing', since: now - 6e4 }), task(2, 'working', { area: 'guns', model: 'opus', login: 'claude3', phase: 'testing', since: now }), task(3, 'working', { area: 'guns', model: 'opus', login: 'claude3', phase: 'reviewing', since: now }), task(4, 'working', { area: 'guns', model: 'opus', login: 'claude3', phase: 'reviewing', doing: 'waiting for a turn on Opus', since: now })] })] });
  const [c, g, line, ...more] = P.team(s, now); assert.equal(more.length, 0); assert.deepEqual([c.workers.map((w) => w.id), g.workers, line.title, line.workers.map((w) => w.id)], [[3], [], 'Waiting', [1, 2, 4]]);
  assert.equal(c.state, '1 working, 2 free'); assert.equal(g.state, '5 free'); assert.equal(line.state, 'Use no account'); assert.doesNotMatch(P.placeHtml(line.workers[0], now), /Opus|Sonnet|Neon/); assert.match(P.placeHtml(line.workers[0], now), /lamp test/); assert.match(P.placeHtml(line.workers[2], now), /Needs a check/);
  assert.equal(P.sentence(s), '1 worker is on it right now, and 3 more pieces are waiting.');
  assert.match(P.dotWords(s), /A ring is a piece that is handed in/); assert.doesNotMatch(S.statsHtml(s, now, 400).split('Who worked on what')[1].split('</section>')[0], /by Opus[^"]*"[^>]*>[^]*?by Opus/);
});
test('the stats page: right numbers, drawn with much, little or no data, and text never becomes markup', async () => {
  const S = await import('../docs/stats.mjs'), page = { areas: [{ id: 'guns', name: BAD }] }, H = 36e5;
  const done = Array.from({ length: 24 }, (_, i) => task(i + 1, 'done', { area: 'guns', title: BAD, created: now - 9 * H, started: now - 8 * H + i * 6e5, finished: now - 8 * H + i * 6e5 + 30 * 6e4, sent: i % 4 === 0 ? 2 : 0 }));
  const stats = { stages: { wait: 60, build: 20, check: 5, between: 6, going: 4, of: 24 }, sent: { review: 9, tests: 3 }, agents: { [BAD]: { done: 24, first: 18, sent: 12, minutes: 20 } }, models: { opus: { done: 4, first: 3, minutes: 30 } }, accounts: { claude4: { done: 24, first: 18, minutes: 20 } },
    sessions: [['claude4', 'o', 'b', 1, now / 1e3 - 7200, now / 1e3 - 3600], ['claude4', 's', 'r', 2, now / 1e3 - 5400, now / 1e3 - 5000], ['claude4', 's', 'b', 3, now / 1e3 - 3000, now / 1e3 - 100], ['bad']], trains: [{ start: now - H, end: now - H + 24e4, ids: [1, 2], ok: true }, { start: null, end: now, ids: [3], ok: false }] };
  const make = (over) => M.swarms({ swarms: [swarm({ page, ...over })] })[0], full = make({ stats, tasks: [...done, task(30, 'ready', { title: 'x', created: now - H })], crew: { seats: { claude4: { opus: 1, sonnet: 1 } }, logins: [{ name: 'claude4', session: 90, week: 20, full: now + H }] } });
  for (const s of [full, make({ stats: null, tasks: [] }), make({ stats: { stages: null, sent: null, sessions: null, trains: null }, tasks: [task(1, 'done', { finished: now })] })]) for (const w of [260, 600]) assert.doesNotMatch(S.statsHtml(s, now, w), /<img|undefined|NaN|Infinity/);
  const t = Object.fromEntries(S.tiles(full, now).map(([k, v]) => [k, v])); assert.equal(t['A typical piece'], '30 min'); assert.equal(t['Right the first time'], '75%'); assert.equal(t['Came back'], 12); assert.equal(t['Trains that arrived'], '50%');
  assert.deepEqual(Object.values(S.lanes(stats.sessions.slice(0, 3), 0)).map((l) => l.map((x) => x.map((y) => y[3]))), [[[1, 3], [2]]]);
  assert.equal(S.median([3, 1, 2, NaN]), 2); assert.equal(S.growth(full).length, 2); assert.equal(S.growth(full)[0].all, '1 to 10');
});
test('the agents: whose piece it is now, their own numbers, simple words from the Coach, and text never becomes markup', async () => {
  const A = await import('../docs/agents.mjs'), page = { areas: [] }, done = (id, agent, sent = 0) => task(id, 'done', { title: BAD, agent, sent, started: now - 9e6, finished: now - id * 6e4 });
  const agents = { coach: { sessions: 5, minutes: 3, last: now - 6e5, models: { opus: 5 }, advice: 2, changed: 1, lately: [{ at: now - 6e5, tasks: [1], text: `#1 holds up #99. See tests/test_a.gd first. ${BAD}. It should go first! And one more.` }, { at: now - 7e5, tasks: [2], did: 'first' }] }, reviewer: { sessions: 3, minutes: 200, last: now, models: { sonnet: 2, opus: 1 }, found: 1, lately: [{ task: 1, at: now, found: true }, { task: 77, at: now, found: false }] }, planner: { sessions: 1, minutes: 0, last: now, models: {}, helped: 1, lately: [{ task: 2, at: now }] } };
  const [s] = M.swarms({ swarms: [swarm({ page, agents, tasks: [done(1, 'builder'), done(2, 'builder', 2), done(3, BAD), task(4, 'working', { agent: 'designer', phase: 'building', model: 'opus', login: 'claude', since: now - 12e4 }), task(5, 'working', { agent: 'designer', phase: 'reviewing', model: 'sonnet', login: 'claude', since: now }), task(6, 'working', { agent: 'game-feel', phase: 'testing', since: now })] })] });
  const by = Object.fromEntries(A.agents(s).map((a) => [a.id, a]));
  assert.deepEqual([by.designer.onIt.map((w) => w.id), by.reviewer.onIt.map((w) => w.id), by['game-feel'].onIt, by.player.started], [[4], [5], [], false]);
  assert.deepEqual(by.builder.facts.slice(0, 2).map(([n]) => n), [2, '50%']); assert.deepEqual(by.reviewer.facts.map(([n]) => n), [3, 1, '3.3 hours']); assert.deepEqual(by.coach.facts.map(([n]) => n), [5, 2, 1]);
  assert.equal(A.advice('#1 waits. See a/b.gd now. It should go first! And one more.', { tasks: [{ id: 1, title: 'Doors: open' }] }), '“Doors” waits. It should go first!'); assert.equal(A.advice('Only src/x.mjs', s), '');
  const html = A.agentsHtml(s, now); assert.match(html, /2 of the 9 are at work/); assert.match(html, /Opus on Claude 1, for 2 min/); assert.match(html, /Mostly Sonnet, also Opus/); assert.match(html, /Has not started/);
  for (const x of [s, M.swarms({ swarms: [swarm({ page, tasks: [] })] })[0], M.swarms({ swarms: [swarm({ page, agents: { coach: {} }, tasks: [done(1)] })] })[0]]) assert.doesNotMatch(A.agentsHtml(x, now), /<img|undefined|NaN|Infinity/);
});
test('the art page: what waits, which picture stands for it, what happened, and text never becomes markup', async () => {
  const A = await import('../docs/art.mjs'), P = await import('../docs/project.mjs'), r = (n, ask, answer = null, pics = 1, at = now - 100 * min + n) => ({ n, at, ask, says: BAD, pics: Array.from({ length: pics }, () => ({ says: BAD })), answer });
  const yes = (pick = 1) => ({ yes: true, pick, text: '', at: now - 50 * min }), no = { yes: false, pick: null, text: BAD, at: now - 60 * min };
  const tasks = [task(1, 'done', { finished: now - min, picture: now - 5 * min }), task(2, 'ready', { needs: [2] }), task(3, 'working', { phase: 'building', picture: now - 200 * min })];
  const art = [{ id: 1, title: BAD, group: BAD, state: 'yes', holds: [1], from: [], rounds: [r(1, true, yes(2), 3)] }, { id: 2, title: 'Mill', group: 'Places', state: 'asks', holds: [2], from: [3], rounds: [r(1, true, no), r(2, true, null, 2)] }, { id: 3, title: 'Road', group: 'Places', state: 'made', holds: [], from: [3, 99], rounds: [] }, { id: 4, title: 'Tree', group: '', state: 'made', holds: [], from: [], rounds: [] }];
  const [s] = M.swarms({ swarms: [swarm({ tasks, art })] }), l = A.items(s), by = (id, x = l) => x.find((a) => a.id === id);
  assert.deepEqual(A.waiting(l).map((a) => a.id), [2]); assert.deepEqual(A.wall(l).map((a) => a.id), [2, 3, 4, 1]); assert.deepEqual(A.wall(l, 'Places').map((a) => a.id), [2, 3]);
  assert.deepEqual([A.face(by(1)).pic, A.face(by(2)).round, A.face(by(3)), A.face(by(4))], [2, 2, null, null], 'what testers and workers make stands for nothing');
  const two = (answer) => A.face({ state: 'no', rounds: [r(1, true, yes(3), 3), r(2, true, answer, 2)] });
  assert.deepEqual([two(no), two(null), two(yes(2))].map((f) => `${f.round}.${f.pic}`), ['1.3', '1.3', '2.2'], 'his pick in the newest round he said yes to');
  assert.match(A.entryHtml(s, by(3), '', () => '', now), /How it is coming along[\s\S]*data-look="t3"/);
  const copy = (x) => A.fromModel({ state: 'made', model: { v: '500' }, ...x });
  assert.deepEqual([copy({}), copy({ state: 'asks', q: { at: 900 } }), copy({ state: 'asks', q: { at: 100 } })], [true, false, true], 'only a newer picture that waits for him hides the model'); assert.equal(A.stateOf(by(1))[1], 'In the game'); assert.equal(A.stateOf(by(3))[1], 'Pictures: being worked on'); assert.equal(A.stateOf(by(4))[1], 'Not started yet');
  assert.equal(A.items(s, new Map([['2:2', 'yes']]))[1].state, 'yes', 'his own answer shows at once'); assert.equal(A.items(s, new Map([['2:1', 'yes']]))[1].state, 'asks', 'an answer to an older version does not count');
  assert.match(A.answerHtml(by(2), 2, false, '', true), /data-art-yes="2"[\s\S]*Yes, build number 2/); assert.doesNotMatch(A.answerHtml(by(1), 1, false, '', true), /data-art-yes/); assert.match(A.answerHtml(by(2), 1, false, '', false), /isn’t connected/);
  assert.equal(A.story(l).length, 6); assert.match(A.storyHtml(l, now), /You said yes to/); assert.match(P.boardHtml(s, '', now), /Needs your yes<\/i><em>on its picture/);
  for (const h of [A.pageHtml(s, l, '', by(2)), A.pageHtml(s, l, '', null), A.pageHtml(s, [], '', null), A.kindsHtml(l, ''), A.moreHtml(l, by(2)), A.factsHtml(by(2)), A.pickHtml(by(2), 1, () => BAD), A.answerHtml(by(2), 1, true, BAD, true), A.storyHtml(l, now), ...l.flatMap((a) => [A.cardHtml(a), A.cardHtml(a, true, BAD, false), A.entryHtml(s, a, A.firstLook(a), () => BAD, now)])]) assert.ok(!h.includes(BAD), h.slice(0, 200));
  const html = read('game/index.html'); for (const m of read('art.mjs').matchAll(/icon(?:\(|: |: r\.\w+(?:\.\w+)? \? )'([\w-]+)'|\['(\w+)', '[A-Z]/g)) assert.ok(html.includes(`id="i-${m[1] || m[2]}"`), m[1] || m[2]);
});
test('the cards of the art page: his words first, then the pictures, and what he sent shows at once', async () => {
  const A = await import('../docs/art.mjs'), details = [{ name: 'Age', text: '29' }, { name: BAD, text: BAD }], card = (x = {}) => ({ n: 2, at: now - 10 * min, role: BAD, details, looks: 4, credits: 3, go: false, ...x });
  const shown = (answer, at = now - 5 * min) => [{ n: 1, at, ask: true, says: 'x', pics: [{ says: '' }], answer }], no = { yes: false, pick: null, text: 'older', at: now - 4 * min };
  const art = [{ id: 1, title: 'A', card: card() }, { id: 2, title: 'B', card: card({ go: true }) }, { id: 3, title: 'C', state: 'asks', card: card({ go: true }), rounds: shown(null) }, { id: 4, title: 'D', state: 'no', card: card({ go: true }), rounds: shown(no) }, { id: 5, title: 'E', state: 'no', card: card({ at: now - min }), rounds: shown(no) }, { id: 6, title: 'F', card: card({ looks: 0 }) }, { id: 7, title: 'G' }].map((a) => ({ group: '', state: 'made', holds: [], from: [], rounds: [], ...a }));
  const [s] = M.swarms({ swarms: [swarm({ tasks: [], art })] }), l = A.items(s);
  assert.deepEqual(l.map(A.wordsState), ['read', 'go', '', '', 'read', '', '']); assert.deepEqual(A.wall(l).map((a) => a.id), [3, 5, 1, 4, 2, 6, 7]);
  assert.match(A.pageHtml(s, l, '', null), /2 cards wait/); assert.match(A.cardHtml(l[0]), /data-card-go="1"[\s\S]*Make the 4 pictures, 3 credits/); for (const a of l.slice(1, 4)) assert.doesNotMatch(A.cardHtml(a), /data-card-go/);
  assert.doesNotMatch(A.cardHtml(l[2]), /data-card-edit/); assert.match(A.cardHtml(l[5]), /data-card-edit/); assert.match(A.cardHtml(l[2]), /data-screen="3" data-up>Look and say yes</); assert.doesNotMatch(A.cardHtml(l[5]), /data-up/); assert.match(A.cardHtml({ ...l[2], q: { ...l[2].q, pics: [{}, {}] } }), /See all 2 and choose/); assert.doesNotMatch(A.cardHtml(l[6]), /data-card/);
  assert.match(A.cardHtml(l[0], true), /data-draft="c1:2"[\s\S]*data-card-save="1"[\s\S]*Save and make the 4 pictures/); assert.doesNotMatch(A.cardHtml(l[5], true), /data-card-make/);
  assert.equal(A.cardTexts(l[0], new Map([['c1:0', ' 29 ']])), null); assert.deepEqual(A.cardTexts(l[0], new Map([['c1:0', '31']])), ['31', BAD]); assert.deepEqual(A.cardTexts(l[0], new Map([['c1:2', 'a scar']])), ['29', BAD, 'a scar']);
  const sent = new Map([[1, { n: 2, details: [{ name: 'Age', text: '31' }], go: true, at: now }]]), mine = A.items(s, new Map(), sent)[0];
  assert.equal(A.wordsState(mine), 'go'); assert.match(A.cardHtml(mine), /31[\s\S]*Saved/); assert.doesNotMatch(A.cardHtml(mine), /data-card/); sent.get(1).n = 1; assert.equal(A.items(s, new Map(), sent)[0].card.details[0].text, '29', 'the laptop has a newer one');
  for (const h of l.flatMap((a) => [A.cardHtml(a), A.cardHtml(a, true, BAD, false)])) assert.ok(!h.includes(BAD)); assert.match(A.storyHtml(l, now), /You approved the words for B/);
  const ways = (choice, state = 'made') => A.items({ ...s, art: [{ ...art[5], state, card: card({ looks: 0, choices: ['Draw it', BAD], choice }) }] })[0];
  assert.deepEqual([ways(null), ways(0), ways(null, 'yes')].map(A.wordsState), ['choose', 'chosen', '']); assert.match(A.cardHtml(ways(null)), /data-card-way="6" data-way="1"/); assert.doesNotMatch(A.cardHtml(ways(0)), /data-way/); assert.match(A.stateOf(ways(0))[1], /You chose: Draw it/); assert.ok(!A.cardHtml(ways(1)).includes(BAD)); assert.equal(A.toRead([ways(null), ways(0)]).length, 1);
});
test('the art page: the steps of an entry, concepts and assets apart, and a gallery that says what is happening', async () => {
  const A = await import('../docs/art.mjs'), e = (id, x = {}) => ({ id, title: `T${id}`, group: 'Places', state: 'made', holds: [], from: [], rounds: [], steps: [], ...x });
  const tasks = [task(1, 'done'), task(2, 'working', { phase: 'fixing' }), task(3, 'ready'), task(4, 'queued')];
  const st = (name, side, x) => ({ name, side, ...x }), sketch = st('Sketch', 'concept', { done: true }), r = (n, kind, answer) => ({ n, at: n, ask: true, kind, says: 's', pics: [{ says: '' }], answer });
  const art = [
    e(1, { state: 'yes', steps: [sketch, st('Your yes', 'concept', { yes: true }), st('Shape', 'asset', { tasks: [2, 3] }), st('Sound', 'asset', { done: false })] }),
    e(2, { steps: [sketch, st('Shape', 'asset', { tasks: [1, 999] })] }),
    e(3, { steps: [st('Shape', 'asset', { tasks: [1, 3] })] }),
    e(4, { steps: [st('Shape', 'asset', { tasks: [3], wait: 'Say which roof you want.' })] }),
    e(5, { steps: [st('Shape', 'asset', { tasks: [3] })] }),
    e(6, { steps: [st('Words', 'concept', { words: true }), st('Shape', 'asset', { tasks: [3] })], card: { n: 1, at: 1, role: '', details: [{ name: 'A', text: 'b' }], looks: 2, credits: 1, go: false, choices: [] } }),
    e(7, { state: 'asks', rounds: [r(1, 'concept', { yes: true, pick: 1, text: '', at: 1 }), r(2, 'asset', null)], steps: [st('Your yes', 'concept', { yes: true }), st('Paint', 'asset', { tasks: [4] })] }),
    e(8, {}),
  ];
  const [s] = M.swarms({ swarms: [swarm({ tasks, art })] }), l = A.items(s), of = (id) => l[id - 1], marks = (id) => of(id).track.map((k) => k.st).join(' ');
  assert.deepEqual([marks(1), marks(2), marks(3), marks(4), marks(6), marks(7)], ['done done now next next', 'done done done', 'now next', 'you next', 'you next next', 'done you next']);
  assert.deepEqual(l.map((a) => a.phase), ['asset', 'asset', 'asset', 'asset', 'asset', 'concept', 'asset', 'concept']);
  assert.deepEqual(l.map((a) => A.stateOf(a)[1]), ['Shape: being fixed', 'In the game', 'Shape: 1 of 2 done', 'Say which roof you want.', 'Not started yet', 'Read it, change what you like', 'Waits for your yes', 'Not started yet']);
  assert.equal(A.sumLine(l), '2 concepts, 6 assets, 1 of them in the game'); assert.equal(A.sumLine([of(8)]), '1 concept, no assets');
  // the gallery: what needs him first, what is worked on, the rest, finished; without a picture only the name
  const ids = (h) => [...h.matchAll(/data-art="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(ids(A.galleryHtml(l)), [7, 4, 6, 1, 3, 5, 8, 2]); assert.equal((A.galleryHtml(l).match(/data-see=/g) || []).length, 1, 'only one of them has a picture');
  assert.match(A.galleryHtml(l), /class="g-card asset"[\s\S]*Still without a picture/);
  assert.deepEqual(ids(A.galleryHtml(l, '', 'concept')), [6, 8]); assert.deepEqual(ids(A.galleryHtml(l, '', 'in')), [2]); assert.deepEqual(ids(A.galleryHtml(l, '', '', 7)), [4, 6, 1, 3, 5, 8, 2], 'the one that is large at the top is not there twice');
  assert.match(A.underHtml(of(1)), /<b>T1<\/b>[\s\S]*Asset[\s\S]*is-now[\s\S]*>Being fixed</);
  assert.deepEqual([1, 2, 3, 4, 7].map((i) => A.shortState(of(i))[0]), ['Being fixed', 'In the game', 'Under way', 'Waits for you', 'Waits for your yes']);
  for (const a of l) assert.ok(A.shortState(a)[0].split(' ').length <= 4, A.shortState(a)[0]);
  const many = [['Props', 1], ['Weapons', 2], ['People', 3], ['Zoo', 4], ['Animals', 5], ['Vehicles', 6]].map(([group, id]) => ({ ...of(8), id, group }));
  assert.deepEqual(A.gallery(many).map((g) => g.name), ['People', 'Vehicles', 'Animals', 'Weapons', 'Props', 'Zoo']);
  const win = A.entryHtml(s, of(7), '', () => '', now); assert.match(win, /strip-of concept[\s\S]*data-look="1\.1"[\s\S]*strip-of asset[\s\S]*data-look="2\.1"/); assert.match(win, /class="steps"[\s\S]*Paint[\s\S]*data-piece="4"/);
});
test("the project's own page: same version everywhere, only icons and ids that exist, nothing about any project in it", () => {
  const html = read('game/index.html'), js = read('game/game.js'), all = html + js + read('game/feed.mjs') + read('game/style.css') + read('stats.mjs') + read('project.mjs') + read('art.mjs');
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
test('the viewer: only entries with a model lead to it, it goes round its group, it says what it shows, and text never becomes markup', async () => {
  const A = await import('../docs/art.mjs'), e = (id, x = {}) => ({ id, title: BAD, group: 'Animals', state: 'made', holds: [], from: [], rounds: [], card: { n: 1, at: 1, role: '', details: [], looks: 0, credits: 0, choices: [] }, ...x });
  const [s] = M.swarms({ swarms: [swarm({ tasks: [], art: [e(1, { model: { v: 'abc', bytes: 5, game: true } }), e(2), e(3, { model: { v: 7 } }), e(4, { model: { v: 'd' } }), e(5, { group: 'Props', model: { v: 'e' } })] })] }), l = A.items(s), page = A.galleryHtml(l);
  assert.deepEqual(l.map(A.hasModel), [true, false, false, true, true]); assert.equal((page.match(/data-alive/g) || []).length, 3); assert.match(page, /data-art="1" data-alive/); assert.ok(A.fromModel(l[0])); assert.ok(!page.includes(BAD));
  assert.deepEqual(A.modelOrder(l, '', 1).sort(), [1, 4, 5]); assert.deepEqual(A.modelOrder(l, 'Animals', 1), [1, 4]); assert.deepEqual(A.modelOrder(l, 'Animals', 5).sort(), [1, 4, 5], 'outside the chosen group it goes round all of them');
  // the window of an entry with a model has no heading and no button of its own: the model is already there
  assert.doesNotMatch(A.entryHtml(s, l[0], '', () => '', now), /<h2|data-model|data-look/); assert.match(A.entryHtml(s, l[1], '', () => '', now), /<h2 id="piece-title">/);
  assert.equal(A.thumbsHtml(l[0], '', () => ''), '', 'a model alone needs no thumbs');
  const drawn = { ...l[0], rounds: [{ n: 1, at: 1, says: BAD, ask: false, answer: null, pics: [{ says: BAD }] }] }, thumbs = A.thumbsHtml(drawn, '', () => '');
  assert.match(thumbs, /^<button type="button" class="v-3d" data-look="" aria-pressed="true"[\s\S]*data-look="1\.1" aria-pressed="false"/); assert.ok(!thumbs.includes(BAD));
  const on = { light: 'night', look: 'mesh', bones: false, person: true }, real = A.lookHtml({ tris: 60033, size: [1.79, 1.6, 4.2], moves: [], bones: 55 }, on), copy = A.lookHtml({ tris: 5, size: null, moves: [], bones: 0 }, on);
  assert.match(real, /4\.2 m long, 1\.8 m wide, 1\.6 m high\. 60,033 triangles/); assert.match(real, /data-light="night" aria-pressed="true"/); assert.match(real, /data-shown="mesh" aria-pressed="true"/); assert.match(real, /data-flip="person" aria-pressed="true"/); assert.match(real, /data-flip="bones" aria-pressed="false"/); assert.match(real, /55 bones/);
  assert.doesNotMatch(copy, /person| long|Skeleton/); assert.match(A.lookHtml(null, on), /data-light="day"/);
  const js = read('game/game.js') + read('game/viewer.mjs'), html = read('game/index.html');
  for (const m of js.matchAll(/\$\('(v-[\w-]+)'\)/g)) assert.ok(html.includes(`id="${m[1]}"`), m[1]);
  for (const m of read('game/viewer.mjs').matchAll(/icon\((?:\w+ \? )?'(\w+)'(?: : '(\w+)')?\)/g)) for (const name of m.slice(1).filter(Boolean)) assert.ok(html.includes(`id="i-${name}"`), name);
  assert.doesNotMatch(html, /id="table"/);
  for (const f of ['three.module.min.js', 'GLTFLoader.js', 'RoomEnvironment.js']) { assert.ok(read('game/turntable.mjs').includes(`../vendor/three/${f}`)); assert.doesNotMatch(read(`vendor/three/${f}`), /from ['"]three['"]/); }
});

test('the colours of a model: dots on its card, a row under the model, and names never become markup', async () => {
  const A = await import('../docs/art.mjs'), e = (id, looks) => ({ id, title: BAD, group: 'Vehicles', state: 'made', holds: [], from: [], rounds: [], model: { v: 'a', looks } });
  const two = [{ name: BAD, paint: '#112233' }, { name: 'Red', paint: '#702020' }];
  const [s] = M.swarms({ swarms: [swarm({ tasks: [], art: [e(1, two), e(2, two.slice(1)), e(3, [...two.slice(1), { name: 'x', paint: 'red;background:url(x)' }])] })] }), l = A.items(s), page = A.galleryHtml(l);
  assert.deepEqual(l.map((a) => A.looksOf(a).length), [2, 0, 0]);
  assert.equal((page.match(/data-dot=/g) || []).length, 2); assert.match(page, /data-art="1" data-dot="1"/); assert.ok(!page.includes(BAD));
  const row = A.paintRowHtml(A.looksOf(l[0]), 1, false);
  assert.match(row, /data-paint="1" aria-pressed="true"[\s\S]*class="v-cname">Red<[\s\S]*data-lineup aria-pressed="false"/); assert.ok(!row.includes(BAD));
  assert.match(A.paintRowHtml(A.looksOf(l[0]), 1, true), /All colours/); assert.equal(A.paintRowHtml([], 0, false), '');
});
test('notes for him are short, what is settled is gone, and the week is the outer ring', async () => {
  const M = await import('../docs/model.mjs'), D = await import('../docs/draw.mjs'), s = { id: 'x', name: 'P', posts: [{ id: 1, kind: 'decision', text: 'long '.repeat(100), plain: 'Short.', at: 1 }, { id: 2, kind: 'decision', text: 'old', late: true, at: 2 }, { id: 3, kind: 'decision', text: 'word '.repeat(100), at: 3 }] };
  const you = M.forYou([s], [], 9); assert.deepEqual(you.map((x) => x.note), [3, 1]); assert.equal(you[1].text, 'Short.'); assert.ok(you[1].more); assert.ok(you[0].text.length < 181);
  assert.match(D.loginRing({ name: 'c', known: true, session: { pct: 10 }, weekly: { pct: 90 } }), /class="a"[^>]*r="21\.5"[^]*class="w"[^>]*r="29"/);
});

test('an account at its limit says when it is back, and nothing else', async () => {
  const P = await import('../docs/project.mjs'), at = now + 2 * 36e5;
  const [s] = M.swarms({ swarms: [swarm({ page: { areas: [] }, tasks: [], crew: { seats: { codex: { opus: 0, sonnet: 1 } }, logins: [{ name: 'codex', label: 'Sol-6.2', free: 0, full: at, week: 15, session: 99 }] } })] }), [c] = P.team(s, now);
  assert.equal(c.rests, true); assert.equal(c.state, `Back ${P.clock(at)}`); assert.match(P.accountHtml(c), /bar high[^]*5 hours: 99% used[^]*Week: 15% used/);
});

test('a worker has a running clock, and its markup does not change with the time', async () => {
  const P = await import('../docs/project.mjs'), w = { id: 1, title: 'x', model: 'sonnet', phase: 'building', since: now };
  assert.deepEqual([7e3, 76e4, 3909e3, -5].map(P.running), ['0:07', '12:40', '1:05:09', '0:00']);
  assert.equal(P.placeHtml(w, now), P.placeHtml(w, now + 9e5)); assert.match(P.placeHtml(w, now), new RegExp(`data-since="${now}"`));
});

test('tags: a colour per family, more bars the larger the model is in it', async () => {
  const P = await import('../docs/project.mjs'), bars = (m) => (P.modelTag(m).match(/class="on"/g) || []).length, fam = (m) => /class="tag (\w+)/.exec(P.modelTag(m))[1];
  assert.deepEqual(['haiku', 'sonnet', 'opus'].map(bars), [1, 2, 3]); assert.deepEqual(['terra-6.1', 'sol-6.2', 'astra-6.3'].map(bars), [1, 2, 3]);
  assert.deepEqual(['opus', 'sol-6.2', 'neon', BAD].map(fam), ['claude', 'gpt', 'gemini', 'plain']); assert.match(P.modelTag('sol-6.2'), />6\.2 Sol</); assert.doesNotMatch(P.modelTag(BAD), /<img/);
  assert.match(P.accountTag('Claude 3'), /tag fam claude">Claude<\/span><span class="num">3/); assert.match(P.accountTag('ChatGPT'), /gpt">GPT<[^]*>1</); assert.equal(P.accountTag('Waiting'), 'Waiting');
});
