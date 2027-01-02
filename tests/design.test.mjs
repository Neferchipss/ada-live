import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../docs/art.mjs';
import { asksHere, isBuilt, isDesignLink, levelPage, slug } from '../docs/design.mjs';

const round = (n, kind, x = {}) => ({ n, kind, ask: false, at: n, says: `says ${n}`, pics: [{ ext: 'png', says: '' }], answer: null, ...x });
const s = { id: 'p', tasks: [], art: [
  { id: 1, title: 'The car', group: 'Vehicles', state: 'made', from: [], holds: [], rounds: [round(1, 'concept'), round(2, 'asset')], model: { v: 'abc' } },
  { id: 2, title: 'The lamp', group: 'Props', state: 'asks', from: [], holds: [], rounds: [round(1, 'concept', { ask: true })] },
  { id: 3, title: 'The hall', group: 'Level Design', state: 'made', from: [], holds: [], rounds: [round(1, 'concept')] }] };
const l = A.items(s), design = { design: true, url: 'https://claude.ai/artifact/abc' }, art = { design: false };

test('design has everything, and only what is built leads to art', () => {
  assert.deepEqual(l.filter(isBuilt).map((a) => a.id), [1]);
  const h = A.galleryHtml(l, '', '', 0, design);
  for (const id of [1, 2, 3]) assert.ok(h.includes(`data-card="${id}"`));
  assert.deepEqual([...h.matchAll(/data-built="(\d+)"/g)].map((m) => m[1]), ['1']);
  assert.ok(h.includes('href="https://claude.ai/artifact/abc#level-the-hall"')); assert.ok(!h.includes('data-alive'));
  assert.ok(!A.galleryHtml(l.filter(isBuilt), '', '', 0, art).includes('data-built'));
  assert.deepEqual(['planned', 'built'].map((p) => (A.galleryHtml(l, '', p, 0, design).match(/data-card=/g) || []).length), [2, 1]);
});
test('design shows the concept, art shows the real thing', () => {
  assert.equal(A.faceOn(l[0], design).round, 1); assert.equal(A.faceOn(l[0], art).round, 2);
});
test('a question about a concept is asked in design, and nowhere twice', () => {
  assert.deepEqual([A.waitingOn(l, design).length, A.waitingOn(l, art).length], [1, 0]);
  const real = { ...l[0], q: { kind: 'asset' } }; assert.deepEqual([asksHere(real, true), asksHere(real, false)], [false, true]);
  assert.match(A.pageHtml(s, l, '', null, design), /<h1>Design<\/h1>/); assert.match(A.pageHtml(s, l, '', null), /<h1>Art<\/h1>/);
});
test('the level page\'s link stays out of the research', () => {
  const r = [{ group: 'Parda', url: 'https://claude.ai/artifact/no' }, { group: 'Parda design', url: 'https://claude.ai/artifact/yes' }];
  assert.equal(levelPage(r, 'Parda'), 'https://claude.ai/artifact/yes'); assert.equal(levelPage(undefined, 'Parda'), ''); assert.deepEqual(r.map(isDesignLink), [false, true]); assert.equal(slug('The wait, the flashback'), 'the-wait-the-flashback');
});
