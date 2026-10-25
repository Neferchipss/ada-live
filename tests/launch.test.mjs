// Launch jobs: a visible interactive Claude terminal in a folder. Every test uses a fake spawn or the helper's fake
// launcher: nothing here opens a window, starts a process or reads the real ~/.claude folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { buildLaunch, launchTerminal, launchEnv, sanitizeName, projectDirName, folderSessions, folderKnown, SESSION_ID } from '../collector/lib/launch.mjs';
import { APPROVAL_MS_FULL, normalizeMode } from '../collector/lib/fullmode.mjs';
import { openNear } from '../collector/lib/journal.mjs';
import { setup, PIN } from './helpers/fullmode-setup.mjs';

const SID = '7deab5d8-bd37-4d80-a2b1-99cf7d4cc314';
const SID2 = '112d58cb-925a-4783-ae5f-8aea3557b307';
const approve = (s, j, pin = PIN) => s.hub.handle(s.cmd('approve', { job: j.id, approval: j.approvalId, pin }));
const real = (p) => fs.realpathSync(p);
const withIndex = (s, list) => { s.index.set(real(s.proj).toLowerCase(), list); };
const launchJobs = (s) => s.hub.state.jobs.filter((j) => j.mode === 'launch');

// ---- command-line builder ----

test('builder: the four verified claude forms, folder with spaces quoted inside the verbatim start line', () => {
  const folder = 'C:\\Work\\Personal\\live performance viewer';
  const n = buildLaunch({ folder, name: 'viewer', title: 'Ada viewer' });
  assert.equal(n.file, 'cmd.exe');
  assert.equal(n.command, 'claude');
  assert.deepEqual(n.args, ['/d /c start "Ada viewer" /D "C:\\Work\\Personal\\live performance viewer" cmd /k claude']);
  assert.equal(buildLaunch({ folder, session: SID }).command, `claude --resume ${SID}`);
  assert.equal(buildLaunch({ folder, remote: true, name: 'viewer' }).command, 'claude --remote-control "viewer"');
  assert.equal(buildLaunch({ folder, session: SID.toUpperCase(), remote: true, name: 'viewer' }).command, `claude --resume ${SID} --remote-control "viewer"`);
  assert.deepEqual(n.options, { detached: true, windowsHide: false, stdio: 'ignore', shell: false, windowsVerbatimArguments: true });
  assert.equal(buildLaunch({ folder, remote: 'yes' }).command, 'claude', 'only a real true turns Remote Control on');
});

test('builder: shell metacharacters in names are stripped; unsafe folders and ids are refused', () => {
  const b = buildLaunch({ folder: 'C:\\Work\\a b', remote: true, name: 'x" & del /q C:\\* | calc %PATH% ^ <y>', title: 'T"&|<>%^!' });
  assert.ok(!/[&|<>%^!]/.test(b.line), b.line);
  assert.equal((b.line.match(/"/g) || []).length, 6, 'only the quotes the builder itself adds');
  assert.match(b.command, /^claude --remote-control "[A-Za-z0-9 ._-]+"$/);
  assert.equal(sanitizeName('  my   project!!  '), 'my project');
  assert.equal(sanitizeName('&&&'), 'Ada');
  assert.equal(sanitizeName('a'.repeat(100)).length, 40);
  for (const folder of ['C:\\Work\\a&b', 'C:\\Work\\a"b', 'C:\\Work\\50%', 'C:\\Work\\a|b', 'C:\\Work\\a^b', 'C:\\Work\\a\nb', 'relative\\x', 'C:\\Work\\', '', null])
    assert.throws(() => buildLaunch({ folder }), /command line/, String(folder));
  for (const session of ['abc', `${SID} --dangerously-skip-permissions`, `${SID}&calc`, 42, ''])
    assert.throws(() => buildLaunch({ folder: 'C:\\Work\\x', session }), /session/i, String(session));
  assert.ok(SESSION_ID.test(SID) && !SESSION_ID.test(`x${SID}`));
});

test('launchTerminal: fake spawn gets exactly the built argv, detached + verbatim, and an env without Claude session vars', async () => {
  const calls = [];
  const spawn = (file, args, opts) => {
    calls.push({ file, args, opts });
    const c = new EventEmitter(); c.pid = 777; c.unref = () => { c.unrefd = true; }; calls.at(-1).child = c;
    setImmediate(() => c.emit('spawn'));
    return c;
  };
  const env = { PATH: 'p', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'x', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_PID: '9', CLAUDE_EFFORT: 'h', CLAUDE: 'y', CLAUDE_CONFIG_DIR: 'keep' };
  const r = await launchTerminal({ folder: 'C:\\Work\\my app', session: SID, remote: true, name: 'my app', title: 'Ada my app' }, { spawn, env });
  assert.deepEqual(r, { pid: 777, command: `claude --resume ${SID} --remote-control "my app"` });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, 'cmd.exe');
  assert.deepEqual(calls[0].args, [`/d /c start "Ada my app" /D "C:\\Work\\my app" cmd /k claude --resume ${SID} --remote-control "my app"`]);
  assert.equal(calls[0].opts.windowsVerbatimArguments, true);
  assert.equal(calls[0].opts.detached, true);
  assert.equal(calls[0].opts.shell, false);
  assert.deepEqual(Object.keys(calls[0].opts.env).sort(), ['CLAUDE_CONFIG_DIR', 'PATH']);
  assert.ok(calls[0].child.unrefd);
  assert.deepEqual(Object.keys(launchEnv({ CLAUDECODE: '1', HOME: 'h' })), ['HOME']);
  const failing = () => { const c = new EventEmitter(); setImmediate(() => c.emit('error', new Error('ENOENT cmd.exe'))); return c; };
  await assert.rejects(launchTerminal({ folder: 'C:\\Work\\x' }, { spawn: failing, env: {} }), /ENOENT/);
  await assert.rejects(launchTerminal({ folder: 'C:\\Work\\x&y' }, { spawn }), /command line/);
  assert.equal(calls.length, 1, 'an unsafe folder never reaches spawn');
});

// ---- session index for the picker ----

function fakeProjects() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ada-launch-idx-'));
  const folder = 'C:\\Work\\demo site';
  const dir = path.join(root, projectDirName(folder));
  fs.mkdirSync(dir, { recursive: true });
  const write = (id, lines, mtime) => {
    const f = path.join(dir, `${id}.jsonl`);
    fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    fs.utimesSync(f, mtime / 1000, mtime / 1000);
  };
  const user = (text, extra = {}) => ({ type: 'user', cwd: folder, entrypoint: 'cli', message: { role: 'user', content: text }, ...extra });
  const t = Date.now();
  write(SID, [{ type: 'permission-mode', cwd: folder }, user('<command-name>/clear</command-name>'), user('meta', { isMeta: true }), user('Fix the hero section on the landing page so it scrolls smoothly on phones and tablets please')], t - 1000);
  write(SID2, [user('Local server')], t - 5000);
  write('aaaaaaaa-1111-2222-3333-444444444444', [user('Job from Ada (Nefer\'s orchestrator), sent from his phone.')], t - 2000);
  write('bbbbbbbb-1111-2222-3333-444444444444', [{ ...user('run headless'), entrypoint: 'sdk-cli' }], t - 3000);
  write('cccccccc-1111-2222-3333-444444444444', [{ ...user('other folder'), cwd: 'C:\\Work\\demo-site' }], t - 100);
  write('dddddddd-1111-2222-3333-444444444444', [user('Ada head session')], t - 4000);
  write('not-a-session-id', [user('junk')], t);
  return { root, folder, dir };
}

test('folderSessions: only this folder\'s real terminal chats, newest first, first prompt clipped to 60 chars', () => {
  const { root, folder } = fakeProjects();
  const list = folderSessions(folder, { root, exclude: (id) => id === 'dddddddd-1111-2222-3333-444444444444' });
  assert.deepEqual(list.map((s) => s.id), [SID, SID2]);
  assert.equal(list[0].title.length, 60);
  assert.match(list[0].title, /^Fix the hero section/);
  assert.equal(list[1].title, 'Local server');
  assert.ok(list.every((s) => Number.isFinite(s.lastAt) && Object.keys(s).every((k) => ['id', 'title', 'lastAt', 'entrypoint'].includes(k))));
  assert.equal(folderSessions(folder, { root, limit: 1 }).length, 1);
  assert.deepEqual(folderSessions(folder, { root, only: SID2.toUpperCase() }).map((s) => s.id), [SID2]);
  assert.deepEqual(folderSessions(folder, { root, only: 'cccccccc-1111-2222-3333-444444444444' }), [], 'only still requires the folder to match');
  assert.deepEqual(folderSessions('C:\\Work\\nothing here', { root }), []);
});

test('folderKnown: trust record (exact or parent), an earlier interactive chat, else false; unreadable is unknown', () => {
  const { root, folder } = fakeProjects();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ada-trust-'));
  const file = path.join(dir, 'claude.json');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'ada-launch-empty-'));
  fs.writeFileSync(file, JSON.stringify({ projects: { 'C:/Work/trusted': { hasTrustDialogAccepted: true }, 'C:/Work/declined': { hasTrustDialogAccepted: false }, 'C:/Work/parent': { hasTrustDialogAccepted: true } } }));
  const now = Date.now() + Math.random() * 1e6; // a fresh cache window per call
  assert.equal(folderKnown('C:\\Work\\trusted', { file, root: empty, now }), true);
  assert.equal(folderKnown('C:\\Work\\parent\\child', { file, root: empty, now }), true);
  assert.equal(folderKnown('C:\\Work\\declined', { file, root: empty, now }), false);
  assert.equal(folderKnown('C:\\Work\\brand new', { file, root: empty, now }), false);
  assert.equal(folderKnown(folder, { file, root, now }), true, 'a cli session was recorded there');
  assert.equal(folderKnown('C:\\Work\\brand new', { file: path.join(dir, 'missing.json'), root: empty, now: now + 1e6 }), 'unknown');
});

// ---- policy + hub: proposal, gating, start ----

test('mode launch is recognised; everything else still normalises as before', () => {
  assert.equal(normalizeMode('launch'), 'launch');
  assert.equal(normalizeMode('LAUNCH'), 'safe');
});

test('Ada proposal: waits for PIN approval with the 5-minute window, sanitised name, no spawn before approval', async () => {
  const s = setup();
  withIndex(s, [{ id: SID, title: 'Old chat', lastAt: 1, entrypoint: 'cli' }]);
  const [j] = await s.propose([{ mode: 'launch', folder: s.proj, session: SID, remote: true, title: 'Continue the old chat', name: 'proj & calc | x' }]);
  assert.equal(j.mode, 'launch');
  assert.equal(j.status, 'awaiting-approval');
  assert.equal(j.approvalExpiresAt, s.clock.t + APPROVAL_MS_FULL);
  assert.equal(j.launch.session, SID);
  assert.equal(j.launch.name, 'proj calc x');
  assert.equal(j.launch.command, `claude --resume ${SID} --remote-control "proj calc x"`);
  assert.equal(s.launches.length, 0);
  assert.match(s.policy.authorizeStart(j), /needs its own PIN approval/);
  assert.equal(s.launches.length, 0);
  assert.equal(j.session, undefined, 'the resumed chat is not claimed as an Ada session');
  assert.ok(!s.hub.ownSessions().has(SID));
});

test('launch prepare refuses folders outside the root, bad ids and sessions the folder does not have', async () => {
  const s = setup();
  withIndex(s, [{ id: SID, title: 'Old chat', lastAt: 1, entrypoint: 'cli' }]);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ada-outside-'));
  const jobs = await s.propose([
    { mode: 'launch', folder: outside },
    { mode: 'launch', folder: s.proj, session: 'not-a-uuid' },
    { mode: 'launch', folder: s.proj, session: SID2 },
    { mode: 'launch', folder: s.proj, session: `${SID} --dangerously-skip-permissions` },
  ]);
  assert.equal(jobs.length, 0);
  const sys = s.system();
  assert.match(sys, /not a folder inside/);
  assert.match(sys, /session id is not valid/);
  assert.match(sys, /not one of this folder's Claude chats/);
  // The policy refuses on its own too, whatever the hub let through.
  const job = { id: 'x', mode: 'launch', folder: s.proj, launch: { session: SID2 } };
  assert.match(s.policy.prepare(job), /Unknown session/);
  assert.match(s.policy.prepare({ id: 'y', mode: 'launch', folder: outside, launch: {} }), /inside/);
  assert.equal(s.launches.length, 0);
});

test('approve with PIN starts exactly the validated launch, records the pid, reports and audits propose/approve/start/done', async () => {
  const s = setup();
  withIndex(s, [{ id: SID, title: 'Old chat', lastAt: 1, entrypoint: 'cli' }]);
  const [j] = await s.propose([{ mode: 'launch', folder: s.proj, session: SID, remote: true, title: 'Resume' }]);
  assert.equal(approve(s, j, '000000'), 'Incorrect approval PIN.');
  assert.equal(j.approvalNote.reason, 'wrong-pin');
  assert.equal(s.launches.length, 0);
  assert.equal(approve(s, j), null);
  await s.flush();
  assert.equal(s.launches.length, 1);
  assert.deepEqual(s.launches[0], { folder: real(s.proj), session: SID, remote: true, name: 'proj', title: 'Ada proj' });
  assert.equal(j.status, 'done');
  assert.equal(j.launchPid, 4242);
  assert.equal(j.result, `Opened terminal in ${real(s.proj)} (resumed "Old chat") remote: on, pid 4242`);
  const lines = s.audit().filter((l) => l.jobId === j.id);
  assert.deepEqual(lines.map((l) => l.outcome), ['proposed', 'pin-failed attemptsLeft=4', 'approved', 'started', 'done']);
  assert.ok(lines.every((l) => l.mode === 'launch'));
  assert.deepEqual(lines.at(-1).launch, { session: SID, remote: true, name: 'proj', pid: 4242 });
  assert.equal(s.runs.length, 0, 'no headless agent runs for a launch');
});

test('a changed launch after proposal is refused (digest binding), and expiry means nothing opens', async () => {
  const s = setup();
  withIndex(s, [{ id: SID, title: 'Old chat', lastAt: 1, entrypoint: 'cli' }, { id: SID2, title: 'Other', lastAt: 1, entrypoint: 'cli' }]);
  const [a, b, c] = await s.propose([
    { mode: 'launch', folder: s.proj, session: SID, remote: false },
    { mode: 'launch', folder: s.proj, remote: false },
    { mode: 'launch', folder: s.proj, remote: true },
  ]);
  a.launch.session = SID2;
  assert.match(approve(s, a), /changed/);
  b.launch = { ...b.launch, command: 'claude --dangerously-skip-permissions' };
  assert.match(approve(s, b), /changed/);
  s.clock.t += APPROVAL_MS_FULL + 1;
  assert.match(approve(s, c), /not awaiting approval|expired/i); // the hub's sweep marks it expired first
  await s.flush();
  assert.equal(s.launches.length, 0);
  assert.equal(c.status, 'expired');
});

test('the approved launch is re-checked at start: a tampered job after approval does not open', async () => {
  const s = setup();
  withIndex(s, [{ id: SID, title: 'Old chat', lastAt: 1, entrypoint: 'cli' }]);
  const [j] = await s.propose([{ mode: 'launch', folder: s.proj, session: SID, remote: false }]);
  assert.equal(s.policy.approve(j, { job: j.id, approval: j.approvalId, pin: PIN }), null);
  j.launch.remote = true;
  assert.match(s.policy.authorizeStart(j), /changed/);
  j.launch.remote = false;
  s.index.clear(); // the chat vanished from the index meanwhile
  assert.match(s.policy.authorizeStart(j), /Unknown session/);
});

test('batch approve covers launch jobs with the same single PIN check', async () => {
  const s = setup();
  const jobs = await s.propose([{ mode: 'launch', folder: s.proj, remote: true }, { mode: 'ops', op: 'echo-ok', title: 'Echo' }]);
  assert.equal(s.hub.handle(s.cmd('approve-batch', { jobs: jobs.map((j) => ({ job: j.id, approval: j.approvalId })), pin: PIN })), null);
  await s.flush();
  assert.equal(s.launches.length, 1);
  assert.equal(launchJobs(s)[0].status, 'done');
  assert.match(launchJobs(s)[0].result, /\(new\) remote: on, pid 4242$/);
  assert.ok(s.audit().some((l) => l.mode === 'launch' && l.outcome === 'approved-batch'));
});

test('a failing launcher marks the job failed with the reason', async () => {
  const s = setup();
  s.launchResult.fail = 'spawn cmd.exe ENOENT';
  const [j] = await s.propose([{ mode: 'launch', folder: s.proj }]);
  approve(s, j);
  await s.flush();
  assert.equal(j.status, 'failed');
  assert.match(j.result, /Could not open the terminal: spawn cmd.exe ENOENT/);
});

test('launch jobs are not held by the conflict guard, and the view carries openHere + folderKnown, never the digest', async () => {
  const s = setup();
  const sub = path.join(s.proj, 'src');
  fs.mkdirSync(sub);
  const sessions = [{ agent: 'claude', id: SID, cwd: sub, title: 'My terminal', status: 'idle', open: true, lastActivity: s.clock.t - 3600e3 }];
  s.hub.external = () => ({ sessions, tasks: [] });
  const [j] = await s.propose([{ mode: 'launch', folder: s.proj }]);
  const v = s.hub.view().jobs.find((x) => x.id === j.id);
  assert.deepEqual(v.openHere.map((o) => [o.id, o.state]), [[SID, 'waiting']]);
  assert.equal(v.folderKnown, 'unknown');
  assert.ok(!('approvalDigest' in v) && !('approvedPinVersion' in v));
  assert.equal(v.launch.command, 'claude');
  approve(s, j);
  await s.flush();
  assert.equal(j.holdReason, undefined);
  assert.equal(s.launches.length, 1);
});

test('openNear lists open sessions at, below and above a folder, not at the Work root or elsewhere', () => {
  const now = Date.now();
  const mk = (id, cwd, extra = {}) => ({ agent: 'claude', id, cwd, title: id, status: 'idle', open: true, lastActivity: now - 3600e3, ...extra });
  const sessions = [mk('a', 'C:\\Work\\p'), mk('b', 'C:\\Work\\p\\src'), mk('c', 'C:\\Work'), mk('d', 'C:\\Work\\other'), mk('e', 'C:\\Work\\p', { open: false }), mk('f', 'C:\\Work\\p', { firstPrompt: 'Job from Ada (x)' })];
  assert.deepEqual(openNear('C:\\Work\\p', { workRoot: 'C:\\Work', sessions, now }).map((x) => x.id), ['a', 'b']);
  assert.deepEqual(openNear('C:\\Work\\p\\src\\deep', { workRoot: 'C:\\Work', sessions, now }).map((x) => x.id), ['a', 'b']);
});

// ---- page commands: propose-launch and list-sessions ----

test('propose-launch: validated like Ada proposals, ignores free text, needs a PIN, does not wake Ada', async () => {
  const s = setup();
  withIndex(s, [{ id: SID, title: 'Old chat', lastAt: 1, entrypoint: 'cli' }]);
  const send = (extra) => s.hub.handle(s.cmd('propose-launch', extra));
  assert.equal(send({ folder: s.proj, remote: 'yes' }), 'bad remote');
  assert.equal(send({ folder: 42, remote: true }), 'bad folder');
  assert.equal(send({ folder: s.proj, session: 7, remote: true }), 'bad session');
  assert.match(send({ folder: s.proj, session: SID2, remote: true }), /not one of this folder's Claude chats/);
  assert.match(send({ folder: os.tmpdir(), remote: true }), /not a folder inside/);
  const c = s.cmd('propose-launch', { folder: s.proj, session: SID, remote: true, name: 'evil & calc', title: 'x" & y', prompt: 'rm -rf' });
  assert.equal(s.hub.handle(c), null);
  assert.equal(s.hub.handle(c), 'replayed');
  const [j] = launchJobs(s);
  assert.equal(j.status, 'awaiting-approval');
  assert.equal(j.by, 'page');
  assert.equal(j.cid, c.id);
  assert.equal(j.launch.name, 'proj', 'page names come from the folder only');
  assert.equal(j.title, 'Terminal in proj · continue chat');
  assert.equal(j.prompt, '');
  assert.ok(s.hub.state.thread.messages.some((m) => m.cid === c.id && m.jobs?.includes(j.id)));
  const heads = s.heads.length;
  approve(s, j);
  await s.flush();
  assert.equal(j.status, 'done');
  assert.equal(s.heads.length, heads, 'a page launch result does not start an Ada turn');
  assert.equal(s.hub.state.thread.pending.length, 0);
  assert.ok(s.hub.state.thread.messages.some((m) => m.role === 'system' && /^LAUNCH: Opened terminal/.test(m.text)));
  for (let i = 0; i < 3; i++) assert.equal(send({ folder: s.proj, remote: false }), null);
  assert.match(send({ folder: s.proj, remote: false }), /already waiting/);
});

test('list-sessions: collector-indexed ids only, Ada-owned excluded, open tag, warnings, replay + rate limit', async () => {
  const s = setup({ media: true });
  const own = 'dddddddd-1111-2222-3333-444444444444';
  s.hub.state.headSessions = [own];
  withIndex(s, [
    { id: SID, title: 'Fix the hero', lastAt: 100, entrypoint: 'cli', context: { used: 1, window: 2, pct: 50 } },
    { id: own, title: 'Ada head', lastAt: 90, entrypoint: 'cli' },
    { id: SID2, title: 'Local server', lastAt: 80, entrypoint: 'cli' },
  ]);
  s.hub.external = () => ({ sessions: [{ agent: 'claude', id: SID2, cwd: s.proj, title: 'Local server', status: 'idle', open: true, lastActivity: 1 }], tasks: [] });
  const ask = (extra = {}) => { const c = s.cmd('list-sessions', { folder: s.proj, ...extra }); return [c, s.hub.handle(c)]; };
  const [c1, why] = ask();
  assert.equal(why, null);
  await s.flush();
  const res = JSON.parse(s.sent.filter((o) => o.sv === c1.id).map((o) => o.d).join(''));
  assert.equal(res.ok, true);
  assert.equal(res.folder, real(s.proj));
  assert.deepEqual(res.sessions.map((x) => [x.id, x.title, x.open]), [[SID, 'Fix the hero', false], [SID2, 'Local server', true]]);
  assert.deepEqual(res.sessions[0].context, { used: 1, window: 2, pct: 50 });
  assert.ok(res.sessions.every((x) => !('entrypoint' in x)));
  assert.equal(res.folderKnown, 'unknown');
  assert.deepEqual(res.openHere.map((o) => o.id), [SID2]);
  assert.equal(s.hub.handle(c1), 'replayed');
  assert.equal(ask()[1], 'rate limited');
  s.clock.t += 1500;
  assert.equal(ask()[1], null);
  assert.equal(ask({ folder: os.tmpdir() })[1], 'bad folder');
  assert.equal(ask({ folder: { path: s.proj } })[1], 'bad folder');
  // Global cap: 30 a minute across folders.
  for (let i = 0; i < 40; i++) {
    const d = path.join(s.work, `p${i}`);
    fs.mkdirSync(d, { recursive: true });
    ask({ folder: d });
  }
  s.clock.t += 1500;
  assert.equal(ask()[1], 'rate limited');
  assert.equal(s.hub.state.seen.length, 0, 'on-demand reads stay out of the saved replay window');
});

test('list-sessions needs a relay that carries the sealed channel', () => {
  const s = setup();
  assert.equal(s.hub.handle(s.cmd('list-sessions', { folder: s.proj })), 'relay cannot carry sessions');
});

test("Ada's system prompt explains launch: schema, approval, unrestricted terminal she cannot type into", async () => {
  const s = setup();
  await s.propose([]);
  const sys = s.heads.at(-1).system;
  assert.match(sys, /"mode":"launch"/);
  assert.match(sys, /cannot type into that terminal/);
  assert.match(sys, /approval and PIN within 5 minutes/);
  assert.match(sys, /unrestricted/);
  assert.match(sys, /Remote Control/);
  assert.match(sys, /ops, full and launch jobs never start on their own/);
});
