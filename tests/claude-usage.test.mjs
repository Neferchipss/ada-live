// What a Claude login's usage reply becomes on the page: plans without a 5-hour window, expired logins, passed resets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeUsage, claudeStale, loginExpired, settleWindows, renewEnv, Renewals } from '../collector/lib/accounts.mjs';

const NOW = Date.parse('2026-12-23T05:10:00Z');
const week = { utilization: 18.6, resets_at: '2026-12-27T23:00:00Z' };

test('a plan without a 5-hour window (Max 20x) is marked so, not shown as unread', () => {
  const u = claudeUsage({ five_hour: null, seven_day: week }, NOW);
  assert.equal(u.session, null);
  assert.equal(u.noSession, true);
  assert.equal(u.weekly.pct, 19);
});

test('an unused 5-hour window is 0%, not a missing one', () => {
  const u = claudeUsage({ five_hour: { utilization: 0, resets_at: null }, seven_day: week }, NOW);
  assert.equal(u.noSession, false);
  assert.deepEqual(u.session, { pct: 0, resetsAt: null });
});

test('an empty reply says nothing about the plan', () => {
  assert.equal(claudeUsage({}, NOW).noSession, false);
});

test('99.6% is not "at limit"; 100% is', () => {
  const pct = (n) => claudeUsage({ seven_day: { ...week, utilization: n } }, NOW).weekly.pct;
  assert.equal(pct(99.6), 99);
  assert.equal(pct(100), 100);
});

test('kept numbers fall to zero once their reset time passes', () => {
  const kept = { session: { pct: 80, resetsAt: NOW - 1 }, weekly: { pct: 50, resetsAt: NOW + 1000 }, asOf: 5 };
  const s = settleWindows(kept, NOW);
  assert.deepEqual(s.session, { pct: 0, resetsAt: null, reset: true });
  assert.equal(s.weekly.pct, 50);
  assert.equal(kept.session.pct, 80);
});

test('an expired token is a login to renew, keeping its numbers; only a refused renewal is signed out', () => {
  assert.equal(loginExpired({ accessToken: 'x', expiresAt: NOW - 1 }, NOW), true);
  assert.equal(loginExpired({ accessToken: 'x', expiresAt: NOW + 3600e3 }, NOW), false);
  assert.equal(loginExpired({ accessToken: 'x' }, NOW), false);
  const last = { weekly: { pct: 41 }, noSession: true, asOf: 5, live: true };
  const s = claudeStale('running', last);
  assert.equal(s.signedOut, undefined);
  assert.equal(s.weekly.pct, 41);
  assert.equal(s.noSession, true);
  assert.equal(s.live, false);
  assert.match(s.note, /renewing/);
  assert.equal(claudeStale('failed', last).signedOut, undefined);
  assert.equal(claudeStale('refused', last).signedOut, true);
});

test('renewing runs as that login, not as the session that started the collector', () => {
  const env = renewEnv('C:\\u\\.claude-acct5', false, { CLAUDECODE: '1', CLAUDE_CODE_X: 'y', ANTHROPIC_API_KEY: 'k', PATH: 'p' });
  assert.deepEqual(env, { PATH: 'p', CLAUDE_CONFIG_DIR: 'C:\\u\\.claude-acct5' });
  assert.equal('CLAUDE_CONFIG_DIR' in renewEnv('C:\\u\\.claude', true, { CLAUDE_CONFIG_DIR: 'other' }), false);
});

test('renewals run one at a time, never twice for one login, and wait after a failure', async () => {
  let t = NOW, active = 0, most = 0;
  const calls = [];
  const r = new Renewals({ now: () => t, run: async (dir) => {
    calls.push(dir); most = Math.max(most, ++active);
    await new Promise((ok) => setTimeout(ok, 5));
    active--; return dir === 'b' ? 'refused' : 'ok';
  } });
  assert.equal(r.request('a'), 'running');
  assert.equal(r.request('a'), 'running');
  r.request('b');
  await r.idle();
  assert.deepEqual(calls, ['a', 'b']);
  assert.equal(most, 1);
  assert.equal(r.request('b'), 'refused');
  assert.equal(calls.length, 2);
  t += 31 * 60e3;
  r.request('b');
  await r.idle();
  assert.equal(calls.length, 3);
});
