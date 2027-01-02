import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withOpen } from '../collector/lib/swarms.mjs';
import * as A from '../docs/art.mjs';
import { asArt, asDesign, asksHere, isBuilt, isDesignLink, isShown, levelPage, slug } from '../docs/design.mjs';

const round = (n, kind, x = {}) => ({ n, kind, ask: false, at: n, says: `says ${n}`, pics: [{ ext: 'png', says: '' }], answer: null, ...x });
const s = { id: 'p', tasks: [], art: [
  { id: 1, title: 'The car', group: 'Vehicles', state: 'made', from: [], holds: [], rounds: [round(1, 'concept'), round(2, 'asset')], model: { v: 'abc' } },
  { id: 2, title: 'The lamp', group: 'Props', state: 'asks', from: [], holds: [], rounds: [round(1, 'concept', { ask: true })] },
  { id: 3, title: 'The hall', group: 'Level Design', state: 'made', from: [], holds: [], rounds: [round(1, 'concept')] }] };
const l = A.items(s), asks = { design: true, asks: true }, design = { design: true, url: 'https://claude.ai/artifact/abc' }, art = { design: false };

test('design has everything, and only what is built leads to art', () => {
  assert.deepEqual(l.filter(isBuilt).map((a) => a.id), [1]);
  const h = A.galleryHtml(l, '', '', 0, design);
  for (const id of [1, 2, 3]) assert.ok(h.includes(`data-card="${id}"`));
  assert.deepEqual([...h.matchAll(/data-built="(\d+)"/g)].map((m) => m[1]), ['1']);
  assert.ok(!h.includes('claude.ai')); assert.ok(h.includes('data-art="3"')); assert.ok(!h.includes('data-alive'));
  assert.ok(!A.galleryHtml(l.filter(isBuilt), '', '', 0, art).includes('data-built'));
  assert.deepEqual(['planned', 'built'].map((p) => (A.galleryHtml(l, '', p, 0, design).match(/data-card=/g) || []).length), [2, 1]);
});
test('design shows the concept, art shows the real thing', () => {
  assert.equal(A.face(asDesign(l[0])).round, 1); assert.ok(!A.hasModel(asDesign(l[0])) && isBuilt(asDesign(l[0])));
  assert.equal(A.face(asArt(l[0])).round, 2); assert.ok(A.hasModel(asArt(l[0]))); assert.equal(A.face(asArt(l[2])), null);
});
test('a question about a concept is asked in design, and nowhere twice', () => {
  assert.deepEqual([A.askedOn(l, design).length, A.askedOn(l, art).length], [1, 0]);
  const real = { ...l[0], q: { kind: 'asset' } }; assert.deepEqual([asksHere(real, true), asksHere(real, false)], [false, true]);
  assert.match(A.pageHtml(s, l, '', null, design), /<h1>Design<\/h1>/); assert.match(A.pageHtml(s, l, '', null), /<h1>Art<\/h1>/);
});
test('the level page\'s link stays out of the research', () => {
  const r = [{ group: 'Parda', url: 'https://claude.ai/artifact/no' }, { group: 'Parda design', url: 'https://claude.ai/artifact/yes' }];
  assert.equal(levelPage(r, 'Parda'), 'https://claude.ai/artifact/yes'); assert.equal(levelPage(undefined, 'Parda'), ''); assert.deepEqual(r.map(isDesignLink), [false, true]); assert.equal(slug('The wait, the flashback'), 'the-wait-the-flashback');
});
test('design opens on the designs: nothing asks him for anything until he wants the questions', () => {
  const h = A.pageHtml(s, l, '', null, design) + A.galleryHtml(l, '', '', 0, design) + l.map((a) => A.underHtml(a, design)).join('');
  assert.doesNotMatch(h, /Waits for|for your yes|Needs a voice|class="screen"/); assert.equal(A.waitingOn(l, design).length, 0);
  assert.equal(A.waitingOn(l, asks).length, 1); assert.match(A.pageHtml(s, l, '', l[1], asks), /class="screen"/); assert.match(A.phasesHtml('', false, design, 1), /data-phase="asks"/);
});
test('a task on hold, which the page never gets, does not count as finished', () => {
  const art = [{ id: 9, title: 'Gun', group: 'Weapons', state: 'yes', from: [], holds: [], rounds: [round(1, 'concept')], steps: [{ name: 'Photo', side: 'concept', yes: true }, { name: 'Shape', side: 'asset', tasks: [155] }] }];
  withOpen(art, [], new Set([155])); const x = A.items({ id: 'p', tasks: [], art })[0];
  assert.ok(!isBuilt(x)); assert.ok(!x.track.every((k) => k.st === 'done'));
});
test('a person in Art whose steps are not all done says so', () => {
  const p = A.items({ id: 'p', tasks: [], art: [{ id: 4, title: 'Babuji', group: 'People', state: 'yes', from: [], holds: [], card: { n: 1, at: 1, role: '', details: [{ name: 'Face', text: 'old' }], looks: 0, credits: 0, choices: [] }, rounds: [round(1, 'concept'), round(2, 'asset')], model: { v: '1' }, steps: [{ name: 'Hair', side: 'asset', done: false }] }] })[0];
  assert.match(A.underHtml(asArt(p), art), /Not finished yet/); assert.doesNotMatch(A.underHtml(asDesign(p), design), /Not finished/);
});
test('a design opens with all its pictures at once, and they fit', () => {
  const a = A.items({ id: 'p', tasks: [], art: [{ id: 5, title: 'Cow', group: 'Animals', state: 'yes', from: [], holds: [], steps: [], rounds: [round(1, 'concept'), round(2, 'concept'), round(3, 'concept')] }] })[0], win = (look) => A.entryHtml({ tasks: [], workersNow: [], merging: [] }, asDesign(a), look, (x) => `p${x.key}`, 9, true);
  assert.equal(win('').match(/<img/g).length, 3); assert.equal(win('2.1').match(/<img/g).length, 1); assert.match(win('2.1'), /data-look=""/);
  for (const n of [1, 2, 5, 13]) for (const [w, h] of [[1474, 535], [1000, 500]]) { const f = A.fitRows(Array(n).fill(1.5), w, h), each = Math.floor((w + 10) / (f.h * 1.5 + 10)); assert.ok(Math.ceil(n / each) * (f.h + 10) - 10 <= h, `${n} in ${w}x${h}`); }
});
test('a level opens here, with the chosen design only', () => {
  const a = asDesign(A.items({ id: 'p', tasks: [], art: [{ id: 6, title: 'The hall', group: 'Level Design', state: 'made', from: [], holds: [], rounds: [round(1, 'concept'), round(2, 'concept', { says: 'You shoot. ¶ Weak spot: choice.' })], model: { v: 'old' } }] })[0]);
  const win = (look) => A.entryHtml({ tasks: [], workersNow: [], merging: [] }, a, look, (x) => `p${x.key}`, 9, true, 'https://claude.ai/artifact/abc');
  assert.equal(win('').match(/<img/g).length, 1); assert.match(win(''), /src="p2\.1"/); assert.match(win(''), /<p>You shoot\.<\/p><p>Weak spot: choice\.<\/p>/); assert.match(win(''), /abc#level-the-hall/); assert.match(win('2.1'), /zoom/);
  assert.ok(!isBuilt(a), 'an old model of the place is not the chosen design, built');
});
test('a hidden group is shown nowhere', () => assert.deepEqual([{ group: 'Environment' }, { group: 'Level Design' }, {}].map(isShown), [false, true, true]));

test('a level\'s text becomes headings, one list of steps and one of choices', async () => {
  const { tellHtml } = await import('../docs/art.mjs');
  assert.equal(tellHtml('Short. ¶ # What happens ¶ 1. Wake ¶ 1. Run <b> ¶ # Your choices ¶ + High: the ledge ¶ + Low: hide ¶ End'),
    '<p>Short.</p><h3>What happens</h3><ol><li>Wake</li><li>Run &lt;b&gt;</li></ol><h3>Your choices</h3><dl><div><dt>High</dt><dd>the ledge</dd></div><div><dt>Low</dt><dd>hide</dd></div></dl><p>End</p>');
  assert.equal(tellHtml(''), '');
});
