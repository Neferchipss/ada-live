// The movements of a model: their names and order, which play once, how fast the ground passes, and the buttons.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveName, moveList, standing, movesInShort, playsOnce, travels, footSpeed } from '../docs/moves.mjs';
import * as A from '../docs/art.mjs';

const EIGHT = ['drink', 'eat', 'idle', 'lie', 'run', 'scared', 'sit', 'walk'];
const MANY = ['Idle', 'Walk', 'Trot', 'Gallop', 'Sniff', 'Sit', 'Sit_Idle', 'Lie_Down', 'Lie_Idle', 'Play_Bow', 'Shake', 'Bark', 'Attack', 'Bite', 'Bite_Up', 'Jump', 'Jump_Running', 'Death_Slow', 'Death_Fast', 'Look', 'Turn'];

test('plain names', () => {
  const names = (l) => l.map(moveName);
  assert.deepEqual(names(['walk', 'lie', 'scared', 'idle']), ['Walk', 'Lie down', 'Startled', 'Stand still']);
  assert.deepEqual(names(['Walk Turn Left', 'mixamo.com|run_fwd', 'Sit_Idle', 'Idle2', 'RunR', 'JumpRunning', '']), ['Walk, turn left', 'Run fwd', 'Sit still', 'Stand still 2', 'Run, right', 'Jump running', 'Movement']);
});
test('standing still first, then walk, run and the rest', () => {
  assert.deepEqual(moveList(EIGHT).map((m) => m.label), ['Stand still', 'Walk', 'Run', 'Eat', 'Drink', 'Lie down', 'Sit down', 'Startled']);
  assert.deepEqual(moveList(MANY).slice(0, 5).map((m) => m.label), ['Stand still', 'Walk', 'Trot', 'Gallop', 'Lie down']);
  assert.equal(standing(EIGHT), 'idle'); assert.equal(standing(['walk']), ''); assert.deepEqual(moveList(['walk']).map((m) => m.name), ['', 'walk']); assert.deepEqual(moveList([]), []);
  assert.deepEqual(moveList(['a|walk', 'b|walk']).map((m) => m.label), ['Stand still', 'Walk', 'Walk (2)']);
  assert.equal(movesInShort(EIGHT), 'walk, run, eat and 4 more'); assert.equal(movesInShort(['walk', 'idle']), 'walk'); assert.equal(movesInShort(undefined), '');
});
test('loop or once: the name where it says it, else the clip itself', () => {
  for (const n of ['lie', 'sit', 'Sit', 'Lie_Down', 'Death_Slow', 'Die', 'Jump', 'Jump_Running', 'Bite', 'Attack', 'Play_Bow', 'scared']) assert.equal(playsOnce(n, true), true, n);
  for (const n of ['idle', 'walk', 'run', 'Lie_Idle', 'Sit_Idle', 'Trot', 'Gallop', 'ClimbIdle']) assert.equal(playsOnce(n, false), false, n);
  assert.deepEqual([playsOnce('Smile', true), playsOnce('Smile', false)], [false, true]);
  assert.deepEqual(['walk', 'RunR', 'Walk Turn Left', 'idle', 'Jump_Running', 'eat'].map(travels), [true, true, false, false, false, false]);
});
test('how fast the ground passes: from the feet that stand, and not at all when that cannot be told', () => {
  const times = Array.from({ length: 49 }, (_, i) => i / 48), V = 1.2;
  // a foot stands for half the time and moves back at V, then swings forward in the air
  const foot = (shift) => times.map((t) => { const u = (t + shift) % 1; return u < .5 ? [0, 0, V * (u - .25)] : [0, .15 * Math.sin((u - .5) * 2 * Math.PI), V * .25 - V * (u - .5)]; });
  const body = times.map(() => [0, .8, 0]), tail = times.map((t) => [0, .5 + .1 * Math.sin(t * 6), Math.sin(t * 6)]);
  const v = footSpeed(times, [foot(0), foot(.5), foot(.25), foot(.75), body, tail], 1);
  assert.ok(Math.abs(v - V) < .1, `speed ${v}`);
  assert.equal(footSpeed(times, [body, tail], 1), 0); assert.equal(footSpeed(times, [foot(0), body], 1), 0, 'one foot is not enough');
  assert.ok(Math.abs(footSpeed(times, [foot(0), foot(.5)].map((f) => [...f].reverse()), 1) + V) < .1, 'a model that looks the other way');
  const root = times.map((t) => [0, -.2 + .05 * Math.sin(t * 12), 0]);
  assert.ok(footSpeed(times, [root, foot(0), foot(.5)], 1) > 1, 'a root on the floor does not hide the feet');
});
test('the buttons of the movements: one each, the playing one marked, a few first when there are many', () => {
  const on = { light: 'day', look: 'colour', turning: false, move: '' }, facts = (moves) => ({ tris: 5, size: null, moves, bones: 3 });
  const eight = A.tableHtml(facts(EIGHT), on);
  assert.equal((eight.match(/data-move=/g) || []).length, 8); assert.match(eight, /data-move="idle" aria-pressed="true">Stand still/); assert.doesNotMatch(eight, /data-all/); assert.match(eight, /data-flip="paused"[\s\S]*data-flip="slow"[\s\S]*data-flip="bones"/);
  const some = A.tableHtml(facts(MANY), { ...on, move: 'Turn' });
  assert.equal((some.match(/data-move=/g) || []).length, 8); assert.match(some, /data-move="Turn" aria-pressed="true"/, 'the playing one stays in view'); assert.match(some, /All 21 movements/);
  assert.equal((A.tableHtml(facts(MANY), { ...on, all: true }).match(/data-move=/g) || []).length, 21);
  const a = { id: 1, title: 'A', group: '', state: 'made', holds: [], from: [], rounds: [], model: { v: 'a', game: false, moves: EIGHT } };
  assert.match(A.pageHtml({ tasks: [] }, [a], '', null), /Moves: walk, run, eat and 4 more/); assert.doesNotMatch(A.pageHtml({ tasks: [] }, [{ ...a, model: { v: 'a' } }], '', null), /Moves:/);
});
