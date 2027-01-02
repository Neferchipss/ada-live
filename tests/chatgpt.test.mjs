import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexHomes, codexWindows } from '../collector/lib/accounts.mjs';
import { logins, limitWarnings, loginWord } from '../docs/model.mjs';

const now = Date.parse('2027-01-02T17:00:00Z'), later = now / 1000 + 3600;

test('Codex windows are told apart by their length', () => {
  const both = codexWindows({ primary: { used_percent: 20, window_minutes: 300, resets_at: later }, secondary: { used_percent: 40, window_minutes: 10080, resets_at: later } }, now, now);
  assert.deepEqual([both.session.pct, both.weekly.pct, both.noSession], [20, 40, false]);
  const week = codexWindows({ primary: { used_percent: 12, window_minutes: 10080, resets_at: later } }, now, now);
  assert.deepEqual([week.session, week.weekly.pct, week.noSession], [null, 12, true]);
});

test('the swarm’s own Codex folder is found once somebody is signed in there', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codexhomes-'));
  try {
    for (const d of ['.codex', '.codex-swarm', '.codex-swarm2']) fs.mkdirSync(path.join(home, d));
    assert.deepEqual(codexHomes(home).map((d) => path.basename(d)), ['.codex']);
    fs.writeFileSync(path.join(home, '.codex-swarm', 'auth.json'), '{}');
    assert.deepEqual(codexHomes(home).map((d) => path.basename(d)), ['.codex-swarm']);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('ChatGPT gets a ring when it is signed in, and is never a Claude login', () => {
  const claude = { service: 'claude', name: 'Claude', email: 'a', weekly: { pct: 5, resetsAt: now + 1e6 } };
  const gpt = { service: 'chatgpt', name: 'ChatGPT', email: '', weekly: { pct: 90, resetsAt: now + 1e6 } };
  assert.deepEqual(logins({ accounts: [claude, gpt] }, now).map((l) => l.name), ['claude']);
  const ring = logins({ accounts: [claude, gpt] }, now, true).find((l) => l.name === 'ChatGPT');
  assert.equal(ring.out, false);
  assert.equal(limitWarnings({ accounts: [gpt] }, now)[0].text, 'ChatGPT is running high.');
  assert.equal(logins({ accounts: [{ ...gpt, weekly: null, error: 'Codex not signed in' }] }, now, true).length, 0);
  assert.deepEqual(['codex', 'codex2', 'claude', 'gemini2'].map(loginWord), ['ChatGPT', 'ChatGPT 2', 'Claude 1', 'Gemini 2']);
});
