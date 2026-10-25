// The page side of "Launch terminal": pure helpers, then the real docs/app.js against the fake DOM with a fake relay
// socket that answers list-sessions like the collector and then pushes a snapshot holding the new LAUNCH job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installDom, sealFor } from './helpers/fake-dom.mjs';
import { deriveKey, open, seal } from '../collector/lib/crypto.mjs';
import { launchCommand, sanitizeName, sessionRows, trustNote, openNote, resumeOpenNote, launchJobFor, launchRefusal, launchSummary, baseName } from '../docs/launch.mjs';
import { selectable } from '../docs/approvals.mjs';

const SID = '7deab5d8-bd37-4d80-a2b1-99cf7d4cc314';
const SID2 = '112d58cb-925a-4783-ae5f-8aea3557b307';
const FOLDER = 'C:\\Work\\proj site';
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const until = async (fn) => { for (let i = 0; i < 80 && !fn(); i++) await tick(50); };
const now = Date.now();
let n = 0;

test('launchCommand mirrors the laptop: new, resume, remote, both; bad ids and names never reach it', () => {
  assert.equal(launchCommand({ folder: FOLDER }), 'claude');
  assert.equal(launchCommand({ folder: FOLDER, session: SID }), `claude --resume ${SID}`);
  assert.equal(launchCommand({ folder: FOLDER, remote: true }), 'claude --remote-control "proj site"');
  assert.equal(launchCommand({ folder: FOLDER, session: SID, remote: true }), `claude --resume ${SID} --remote-control "proj site"`);
  assert.equal(launchCommand({ folder: FOLDER, session: 'x & calc' }), 'claude');
  assert.equal(launchCommand({ folder: 'C:\\Work\\a&b|"c"', remote: true }), 'claude --remote-control "a b c"');
  assert.equal(sanitizeName('%PATH%^'), 'PATH');
  assert.equal(baseName('C:\\Work\\x\\'), 'x');
});

test('sessionRows / notes / job lookup helpers', () => {
  const rows = sessionRows([{ id: SID.toUpperCase(), title: 't', lastAt: 5, open: true }, { id: '../../etc', title: 'bad' }, null, { id: SID2, title: 'x'.repeat(90), open: 'yes' }]);
  assert.deepEqual(rows.map((r) => [r.id, r.open, r.title.length]), [[SID, true, 1], [SID2, false, 60]]);
  assert.equal(sessionRows(Array.from({ length: 15 }, () => ({ id: SID }))).length, 10);
  assert.equal(trustNote(true), '');
  assert.match(trustNote(false), /trust prompt/);
  assert.match(trustNote('unknown'), /may not trust/);
  assert.equal(openNote([]), '');
  assert.match(openNote([{ where: 'proj › src' }, { where: 'proj' }]), /^A terminal is already open here \(proj › src, proj\) · 2 sessions\.$/);
  assert.match(resumeOpenNote({ open: true }), /two windows/);
  const jobs = [{ id: 'a', mode: 'full', cid: 'c1' }, { id: 'b', mode: 'launch', cid: 'c1' }];
  assert.equal(launchJobFor(jobs, 'c1').id, 'b');
  assert.equal(launchJobFor(jobs, null), null);
  assert.equal(launchRefusal([{ role: 'system', cid: 'c2', text: 'Skipped' }, { role: 'system', cid: 'c3', text: 'ok', jobs: ['x'] }], 'c2'), 'Skipped');
  assert.equal(launchRefusal([{ role: 'system', cid: 'c3', text: 'ok', jobs: ['x'] }], 'c3'), '');
  const sum = launchSummary({ folder: FOLDER, sessionTitle: 'Old', launch: { session: SID, remote: true, name: 'proj site', command: 'claude --resume x' } });
  assert.match(sum, /Session: continue "Old"/);
  assert.match(sum, /Remote Control: on \(proj site\)/);
  assert.match(sum, /Command: claude --resume x/);
  assert.equal(selectable({ status: 'awaiting-approval', mode: 'launch', approvalExpiresAt: now + 1e5 }, now), true, 'launch jobs can be batch-selected');
});

const snap = (chat = {}) => ({
  v: 1, generatedAt: now, host: 'LAPTOP', workRoot: 'C:\\Work', sessions: [], tasks: [], activeMap: [], journal: [], gitActivity: [],
  projects: [{ name: 'proj <i>site</i>', path: FOLDER, kind: 'local', lastActivity: now - 1000, recent: [] }],
  chat: { thread: { id: 'th', brain: { agent: 'claude', model: '' }, busy: false, updatedAt: now, total: 0, messages: [] }, jobs: [], brains: { claude: [''] }, memory: true, safeMode: true, fullModePinSet: true, media: { relay: true, ffmpeg: false, maxUpload: 1e6, maxFiles: 4, chunk: 1e5 }, uploads: [], sessions: [], ...chat },
});

async function boot(reply) {
  const feed = sealFor(snap());
  const d = installDom({ feed, config: { source: 'local', path: 'data/live.enc.json', pollSec: 3600, relayUrl: 'https://relay.test' } });
  const key = deriveKey('test-pass', feed.salt);
  const cmds = [];
  let sock = null;
  globalThis.WebSocket = class {
    constructor() { this.readyState = 1; this.bufferedAmount = 0; sock = this; setTimeout(() => this.onopen?.(), 0); }
    send(str) {
      const cmd = open(JSON.parse(str), key);
      cmds.push(cmd);
      const obj = reply(cmd);
      if (!obj) return;
      const body = JSON.stringify(obj);
      setTimeout(() => this.onmessage?.({ data: JSON.stringify({ m: 1, ...seal({ sv: cmd.id, i: 0, n: 1, d: body }, key, feed.salt) }) }), 0);
    }
    close() {}
  };
  await import(`../docs/app.js?launchpage=${++n}`);
  await tick();
  d.els.get('password').value = 'test-pass';
  await d.els.get('login-form').fire('submit');
  for (let i = 0; i < 300 && d.els.get('unlock').textContent !== 'Unlock'; i++) await tick(50);
  await tick(100);
  const push = (s) => sock.onmessage({ data: JSON.stringify(seal(s, key, feed.salt)) });
  return { d, el: (id) => d.els.get(id), cmds, push };
}

const target = (map) => ({ closest: (sel) => map[sel] || null, matches: () => false });

test('sheet: Work card button, picker from list-sessions, Remote switch, command shown, then the PIN dialog for the LAUNCH job', async () => {
  const b = await boot((cmd) => cmd.type === 'list-sessions' ? {
    ok: true, folder: FOLDER, folderKnown: false, openHere: [{ agent: 'claude', id: SID2, where: 'proj site', state: 'waiting' }],
    sessions: [{ id: SID, title: 'Fix the <b>hero</b>', lastAt: now - 3600e3, open: false }, { id: SID2, title: 'Local server', lastAt: now - 60e3, open: true }],
  } : null);
  try {
    // Work tab: the card carries the button with the escaped path; the project name is escaped too.
    const work = b.el('work').innerHTML;
    assert.match(work, /data-launch="C:\\Work\\proj site"/);
    assert.ok(!work.includes('<i>site</i>'));
    await b.el('work').fire('click', { target: target({ '[data-launch]': { dataset: { launch: FOLDER } } }) });
    assert.equal(b.el('launch-sheet').hidden, false);
    assert.equal(b.el('launch-folder').textContent, FOLDER);
    assert.equal(b.el('launch-remote').checked, true, 'Remote Control defaults to on');
    await until(() => b.cmds.some((c) => c.type === 'list-sessions'));
    const ls = b.cmds.find((c) => c.type === 'list-sessions');
    assert.deepEqual(Object.keys(ls).sort(), ['folder', 'id', 'kind', 'ts', 'type']);
    assert.equal(ls.folder, FOLDER);
    await until(() => /trust prompt/.test(b.el('launch-warn').textContent));
    assert.match(b.el('launch-warn').textContent, /A terminal is already open here/);
    assert.equal(b.el('launch-cmd').textContent, 'claude --remote-control "proj site"');
    // Continue an old chat: rows escaped, open tag, pick one.
    b.el('launch-old').checked = true;
    await b.el('launch-sheet').fire('change');
    const list = b.el('launch-list').innerHTML;
    assert.equal(b.el('launch-list').hidden, false);
    assert.ok(!list.includes('<b>hero</b>') && list.includes('&lt;b&gt;hero'));
    assert.match(list, /open now/);
    assert.equal(b.el('launch-submit').disabled, true, 'continue needs a picked chat');
    await b.el('launch-sheet').fire('click', { target: target({ '[data-ln-pick]': { dataset: { lnPick: SID2 } } }) });
    assert.match(b.el('launch-warn').textContent, /two windows/);
    b.el('launch-remote').checked = false;
    await b.el('launch-sheet').fire('change');
    assert.equal(b.el('launch-cmd').textContent, `claude --resume ${SID2}`);
    assert.equal(b.el('launch-submit').disabled, false);
    await b.el('launch-form').fire('submit');
    await until(() => b.cmds.some((c) => c.type === 'propose-launch'));
    const pl = b.cmds.find((c) => c.type === 'propose-launch');
    assert.deepEqual({ folder: pl.folder, session: pl.session, remote: pl.remote }, { folder: FOLDER, session: SID2, remote: false });
    assert.deepEqual(Object.keys(pl).sort(), ['folder', 'id', 'kind', 'remote', 'session', 'ts', 'type'], 'no name, title or prompt from the page');
    assert.equal(b.el('launch-submit').disabled, true);
    // The laptop answers with a snapshot holding the job: the sheet gives way to the PIN dialog.
    const job = { id: 'j1', cid: pl.id, mode: 'launch', status: 'awaiting-approval', title: 'Terminal in proj site · continue chat', folder: FOLDER, agent: 'claude', approvalId: 'a'.repeat(48), approvalExpiresAt: Date.now() + 5 * 60e3, createdAt: Date.now(), sessionTitle: 'Local server',
      launch: { folder: FOLDER, session: SID2, remote: false, name: 'proj site', title: 'Ada proj site', command: `claude --resume ${SID2}` }, openHere: [{ id: SID2, where: 'proj site' }], folderKnown: true };
    await b.push(snap({ jobs: [job], thread: { id: 'th', brain: { agent: 'claude', model: '' }, busy: false, updatedAt: now, total: 1, messages: [{ id: 'm1', t: now, role: 'system', text: 'Launch terminal waiting', jobs: ['j1'], cid: pl.id }] } }));
    await until(() => b.el('approval-sheet').hidden === false);
    assert.equal(b.el('launch-sheet').hidden, true);
    assert.equal(b.el('approval-title').textContent, 'Approve LAUNCH job');
    assert.match(b.el('approval-review').textContent, new RegExp(`Command: claude --resume ${SID2}`));
    assert.match(b.el('approval-review').textContent, /A terminal is already open here/);
    assert.match(b.el('appr-list').innerHTML, /data-mode="launch">LAUNCH</);
    assert.equal(b.d.logged.filter((l) => /failed/i.test(l)).length, 0, b.d.logged.join('\n'));
  } finally { b.d.restore(); }
});

test('sheet: a refusal from the laptop shows in place and the sheet stays usable', async () => {
  const b = await boot((cmd) => cmd.type === 'list-sessions' ? { ok: true, folder: FOLDER, folderKnown: true, openHere: [], sessions: [] } : null);
  try {
    await b.el('work').fire('click', { target: target({ '[data-launch]': { dataset: { launch: FOLDER } } }) });
    await until(() => b.cmds.some((c) => c.type === 'list-sessions'));
    await tick(100);
    assert.equal(b.el('launch-warn').hidden, true, 'a trusted folder with nothing open has no warning');
    await b.el('launch-form').fire('submit');
    await until(() => b.cmds.some((c) => c.type === 'propose-launch'));
    const pl = b.cmds.find((c) => c.type === 'propose-launch');
    assert.equal(pl.session, undefined);
    assert.equal(pl.remote, true);
    await b.push(snap({ thread: { id: 'th', brain: { agent: 'claude', model: '' }, busy: false, updatedAt: now, total: 1, messages: [{ id: 'm1', t: now, role: 'system', text: 'Skipped a launch in proj: 3 launches are already waiting for approval.', cid: pl.id }] } }));
    await until(() => /already waiting/.test(b.el('launch-error').textContent));
    assert.equal(b.el('launch-sheet').hidden, false);
    assert.equal(b.el('launch-submit').disabled, false);
  } finally { b.d.restore(); }
});

test('Map project nodes carry the Launch terminal button, which opens the sheet', async () => {
  const b = await boot((cmd) => cmd.type === 'list-sessions' ? { ok: true, folder: FOLDER, folderKnown: true, openHere: [], sessions: [] } : null);
  try {
    await b.push(snap({ sessions: [{ agent: 'claude', session: SID, title: 'Live one', project: 'proj <i>site</i>', subfolder: '', source: 'terminal', status: 'waiting', startedAt: now - 1e5, lastAt: now - 1e3 }] }));
    await until(() => b.el('sv-bar').hidden === false);
    await b.el('sv-bar').fire('click', { target: target({ '[data-sv-map]': {} }) });
    const html = b.el('map-body').innerHTML;
    assert.ok(html.includes(`class="mp-launch" data-launch="${FOLDER}"`), html);
    assert.ok(!html.includes('<i>site</i>'));
    await b.el('map-body').fire('click', { target: target({ '[data-launch]': { dataset: { launch: FOLDER } } }) });
    assert.equal(b.el('map-sheet').hidden, true);
    assert.equal(b.el('launch-sheet').hidden, false);
    await until(() => b.cmds.some((c) => c.type === 'list-sessions' && c.folder === FOLDER));
  } finally { b.d.restore(); }
});
