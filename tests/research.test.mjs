import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readResearch } from '../collector/lib/research.mjs';
import { researchHtml } from '../docs/research.mjs';

test('research: newest first, only artifact links, broken entries and files are left out', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'res-')), 'r.json');
  assert.deepEqual(readResearch(f), []);
  fs.writeFileSync(f, JSON.stringify([{ title: 'Old', day: '2026-07-01', url: 'https://claude.ai/artifact/abc' }, { title: 'New', day: '2027-01-02', url: 'https://evil.example/x' }, { about: 'no title' }, null]));
  const l = readResearch(f);
  assert.deepEqual(l.map((r) => [r.title, r.url, r.group]), [['New', '', 'Other'], ['Old', 'https://claude.ai/artifact/abc', 'Other']]);
  fs.writeFileSync(f, '{'); assert.deepEqual(readResearch(f), []);
});
test('research page: a link only where there is a page, text is escaped, search looks at the description too', () => {
  const l = [{ title: '<b>A</b>', about: 'levels', group: 'Games', day: '2027-01-02', url: 'https://claude.ai/artifact/abc' }, { title: 'B', about: 'sound', group: 'Music', day: '', url: '' }];
  const h = researchHtml(l);
  assert.equal(h.match(/<a /g).length, 1); assert.ok(!h.includes('<b><b>')); assert.ok(h.includes('not up yet'));
  assert.ok(!researchHtml(l, 'LEVELS').includes('Music')); assert.ok(researchHtml(l, 'zzz').includes('No research has'));
});
