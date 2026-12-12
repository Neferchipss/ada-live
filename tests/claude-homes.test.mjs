// Several Claude logins on one PC, hundreds of recent sessions, and a snapshot that must fit through the relay.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeHomes, sharedDirs } from '../collector/lib/homes.mjs';
import { collectClaude, claudeSessionFile, cleanTitle, parseCount } from '../collector/lib/claude.mjs';
import { claudeFailure, usageDelay } from '../collector/lib/accounts.mjs';
import { fitSnapshot } from '../collector/lib/fit.mjs';

function tmpHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ada-homes-'));
  for (const d of ['.claude', '.claude-acct2', '.claude-acct5', '.claude-acct10', '.claude-mem']) fs.mkdirSync(path.join(home, d));
  fs.mkdirSync(path.join(home, '.claude', 'projects', 'C--Work-a'), { recursive: true });
  fs.symlinkSync(path.join(home, '.claude', 'projects'), path.join(home, '.claude-acct2', 'projects'), 'junction');
  fs.mkdirSync(path.join(home, '.claude-acct5', 'projects', 'C--Work-b'), { recursive: true });
  return home;
}
const line = (o) => JSON.stringify(o) + '\n';
const prompt = (text, cwd = 'C:\\Work\\a') => line({ type: 'user', cwd, timestamp: new Date().toISOString(), message: { content: text } });
function addSession(home, acct, dir, id, text = 'hello', ageMs = 0) {
  const f = path.join(home, acct, 'projects', dir, `${id}.jsonl`);
  fs.writeFileSync(f, prompt(text));
  const t = new Date(Date.now() - ageMs);
  fs.utimesSync(f, t, t);
  return f;
}

test('every ~/.claude-acctN login is found by itself, in number order', () => {
  assert.deepEqual(claudeHomes(tmpHome()).map((h) => path.basename(h.dir)), ['.claude', '.claude-acct2', '.claude-acct5', '.claude-acct10']);
});

test('logins that share one projects folder through a link are read once', () => {
  assert.equal(sharedDirs('projects', tmpHome()).length, 2);
});

test('sessions of a login with its own projects folder show up and open', () => {
  const home = tmpHome();
  addSession(home, '.claude', 'C--Work-a', 'aaaaaaaa-1');
  const f5 = addSession(home, '.claude-acct5', 'C--Work-b', 'bbbbbbbb-5');
  assert.deepEqual(collectClaude({ home }).map((s) => s.id).sort(), ['aaaaaaaa-1', 'bbbbbbbb-5']);
  assert.equal(fs.realpathSync(claudeSessionFile('bbbbbbbb-5', home)), fs.realpathSync(f5));
});

test('an unchanged transcript is parsed once; a changed one is parsed again', () => {
  const home = tmpHome();
  addSession(home, '.claude', 'C--Work-a', 'aaaaaaaa-1');
  const f = addSession(home, '.claude', 'C--Work-a', 'aaaaaaaa-2');
  collectClaude({ home });
  const before = parseCount();
  collectClaude({ home });
  assert.equal(parseCount(), before);
  fs.appendFileSync(f, prompt('more'));
  assert.equal(collectClaude({ home, fresh: true }).find((s) => s.id === 'aaaaaaaa-2').steps.length, 2);
  assert.equal(parseCount(), before + 1);
});

test('a cached session still falls asleep as time passes', () => {
  const home = tmpHome();
  addSession(home, '.claude', 'C--Work-a', 'aaaaaaaa-1');
  assert.equal(collectClaude({ home })[0].status, 'working');
  assert.equal(collectClaude({ home, now: Date.now() + 45 * 60e3 })[0].statusNote, 'asleep');
});

test('only the newest sessions are read when there are hundreds', () => {
  const home = tmpHome();
  for (let i = 0; i < 30; i++) addSession(home, '.claude', 'C--Work-a', `session-${String(i).padStart(3, '0')}`, 'x', i * 60e3);
  const before = parseCount();
  const list = collectClaude({ home, max: 10 });
  assert.equal(list.length, 10);
  assert.equal(list[0].id, 'session-000');
  assert.equal(parseCount() - before, 10);
});

test('titles taken from a prompt lose their markdown; a swarm worker is named', () => {
  assert.equal(cleanTitle('You are worker **nefer-claude-6**, running **Claude Sonnet**, on a machine'), 'Worker nefer-claude-6');
  assert.equal(cleanTitle('Fix the **big** `thing`'), 'Fix the big thing');
  assert.equal(cleanTitle('snake_case stays 2 * 3'), 'snake_case stays 2 * 3');
});

test('a busy usage check is not a sign-out: the last numbers stay and it waits longer', () => {
  const last = { session: { pct: 40 }, weekly: { pct: 50 }, asOf: 5, live: true };
  const kept = claudeFailure(429, last);
  assert.equal(kept.session.pct, 40);
  assert.equal(kept.error, undefined);
  assert.equal(kept.signedOut, undefined);
  assert.equal(kept.live, false);
  assert.match(claudeFailure(429, null).note, /busy/i);
  assert.equal(claudeFailure(401, null).signedOut, true);
  assert.ok(usageDelay(429) > usageDelay(200));
});

test('a snapshot too big for the relay loses its oldest idle sessions, never the active ones', () => {
  const sessions = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, state: i === 190 ? 'working' : 'idle', lastActivity: 1000 - i, thought: 'x'.repeat(4000) }));
  const snap = fitSnapshot({ sessions, timeline: [], projects: [] }, 200_000);
  assert.ok(JSON.stringify(snap).length <= 200_000);
  assert.ok(snap.sessions.some((s) => s.id === 's190'));
  assert.equal(snap.sessions[0].id, 's0');
  const small = { sessions: sessions.slice(0, 2), timeline: [], projects: [] };
  assert.equal(fitSnapshot(small, 200_000).sessions.length, 2);
});

test('a headless worker on a long command is working; an open terminal is waiting on you', () => {
  const home = tmpHome();
  const use = (entrypoint) => line({ type: 'assistant', entrypoint, timestamp: new Date().toISOString(), message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'x' } }] } });
  fs.writeFileSync(path.join(home, '.claude', 'projects', 'C--Work-a', 'headless-1.jsonl'), prompt('go') + use('sdk-cli'));
  fs.writeFileSync(path.join(home, '.claude', 'projects', 'C--Work-a', 'terminal-1.jsonl'), prompt('go') + use('cli'));
  const at = Object.fromEntries(collectClaude({ home, now: Date.now() + 5 * 60e3 }).map((s) => [s.id, s.status]));
  assert.deepEqual(at, { 'headless-1': 'working', 'terminal-1': 'blocked' });
});
