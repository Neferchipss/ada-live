import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudePlan, codexHomes, codexWindows, extraLogins, googleHomes, oneEach } from '../collector/lib/accounts.mjs';
import { logins, limitWarnings, loginWord, modelWord, planWord } from '../docs/model.mjs';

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

test('the plan comes from the newer profile, with the size of Max', () => {
  assert.equal(claudePlan({ organizationType: 'claude_max', organizationRateLimitTier: 'default_claude_max_5x' }, { subscriptionType: 'pro', rateLimitTier: 'default_claude_ai' }), 'max 5x');
  assert.equal(claudePlan({ organizationType: 'claude_pro', organizationRateLimitTier: 'default_claude_ai' }, {}), 'pro');
  assert.equal(claudePlan({}, { subscriptionType: 'max', rateLimitTier: 'default_claude_max_20x' }), 'max 20x');
});

test('one ChatGPT account in two folders is shown once', () => {
  const a = { name: 'ChatGPT', error: 'no usage reported yet' }, b = { name: 'ChatGPT', weekly: { pct: 1, resetsAt: 5 }, asOf: 2 }, c = { name: 'ChatGPT', weekly: { pct: 0, resetsAt: 5 }, asOf: 1 }, d = { name: 'ChatGPT', weekly: { pct: 7, resetsAt: 9 }, asOf: 1 };
  assert.deepEqual(oneEach([a, b]).map((x) => [x.name, x.weekly?.pct]), [['ChatGPT', 1]]);
  assert.deepEqual(oneEach([c, b, d]).map((x) => [x.name, x.weekly.pct]), [['ChatGPT', 1], ['ChatGPT · 2', 7]]);
  assert.equal(oneEach([a]).length, 1);
});

test('Google accounts get rings with their plan, after Claude and ChatGPT', () => {
  const g = (label) => ({ service: `google:${label}`, name: label, plan: 'AI Pro', weekly: { pct: 75, resetsAt: now + 1e6 } });
  const l = logins({ accounts: [g('x'), { service: 'chatgpt', name: 'ChatGPT', plan: 'plus', weekly: { pct: 1, resetsAt: null } }, { service: 'claude', name: 'Claude', plan: 'max 5x', email: 'a', weekly: { pct: 1, resetsAt: null } }, g('y')] }, now, true);
  assert.deepEqual(l.map((x) => [x.name, x.plan]), [['claude', 'Max 5x'], ['ChatGPT', 'Plus'], ['gemini', 'AI Pro'], ['gemini2', 'AI Pro']]);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ghomes-'));
  try { fs.mkdirSync(path.join(home, '.agy-acct2', '.gemini'), { recursive: true }); fs.mkdirSync(path.join(home, '.agy-acct3')); assert.deepEqual(googleHomes(home).map((h) => path.basename(h.env.HOME)), ['.agy-acct2']); } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('a Claude login he gave up is left out', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'chomes-'));
  try { for (const n of [2, 5]) fs.mkdirSync(path.join(home, `.claude-acct${n}`)); assert.deepEqual(extraLogins([], [5], home).map((a) => a.label), ['Claude · 2']); } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('ChatGPT’s models go by their own names', () => {
  assert.deepEqual(['sol', 'terra', 'Sol-6.2', 'astra-6.3', 'neon', 'sonnet', 'opus', undefined].map(modelWord), ['GPT 6.1 Sol', 'GPT 6.1 Terra', 'GPT 6.2 Sol', 'GPT 6.3 Astra', 'Neon', 'Sonnet', 'Opus', 'Sonnet']);
});

test('the small ChatGPT Pro is called Pro, and its week stands without a five-hour limit', () => {
  assert.deepEqual(['prolite', 'plus', 'max 5x'].map(planWord), ['Pro', 'Plus', 'Max 5x']);
  const now = Date.now(), [a, b] = logins({ accounts: [{ service: 'chatgpt', name: 'ChatGPT', plan: 'plus', session: { pct: 99, resetsAt: now + 1e6 }, weekly: { pct: 15, resetsAt: now + 1e8 } }, { service: 'chatgpt', name: 'ChatGPT · 2', plan: 'prolite', weekly: { pct: 0, resetsAt: now + 2e8 } }] }, now, true);
  assert.deepEqual([a.plan, a.noSession, b.plan, b.noSession, b.weekly.pct], ['Plus', false, 'Pro', true, 0]);
});

test('two ChatGPT accounts keep their names, whoever worked last', async () => {
  const { oneEach } = await import('../collector/lib/accounts.mjs'), one = { plan: 'plus', weekly: { pct: 1, resetsAt: 5 } }, two = { plan: 'prolite', weekly: { pct: 2, resetsAt: 9 } };
  for (const [x, y] of [[1, 2], [2, 1]]) assert.deepEqual(oneEach([{ ...one, asOf: x }, { ...two, asOf: y }]).map((a) => [a.name, a.plan]), [['ChatGPT', 'plus'], ['ChatGPT · 2', 'prolite']]);
});
