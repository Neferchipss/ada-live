import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAgyUsage } from '../collector/lib/accounts.mjs';

test('agy usage: remaining % becomes used %, unused window has no reset', () => {
  const now = Date.parse('2026-12-08T00:00:00Z');
  const out = 'Gemini Models\tWeekly Limit Remaining\t45%\t2026-12-14T09:25:01Z\n'
    + 'Gemini Models\tFive Hour Limit Remaining\t53%\t2026-12-08T02:27:13Z\n'
    + 'Claude and GPT models\tWeekly Limit Remaining\t50%\t2026-12-14T15:05:04Z\n'
    + 'Claude and GPT models\tFive Hour Limit Remaining\t100%\t1970-01-01T00:00:00Z\n';
  const p = parseAgyUsage(out, now);
  assert.equal(p['Gemini Models'].session.pct, 47);
  assert.equal(p['Gemini Models'].weekly.pct, 55);
  assert.equal(p['Claude and GPT models'].session.pct, 0);
  assert.equal(p['Claude and GPT models'].session.resetsAt, null);
});

test('agy usage: sign-in error parses to nothing', () => {
  assert.deepEqual(parseAgyUsage('Error: Please sign in to view account usage.'), {});
});
