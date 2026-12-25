// Where the camera stands: the model fills the picture, never from under the floor, and what is under the pointer stays there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { axes, eyeAt, fit, level, zoomAt, pan, nearest, HIGHEST } from '../docs/game/camera.mjs';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], sub = (a, b) => a.map((v, i) => v - b[i]);
const corners = (w, h, d) => [-w / 2, w / 2].flatMap((x) => [0, h].flatMap((y) => [-d / 2, d / 2].map((z) => [x, y, z])));
/** Where a point shows: -1 to 1 across and up. */
function shown(view, p, tx, ty) { const { back, right, up } = axes(view.az, view.el), v = sub(p, view.target), far = view.dist - dot(v, back); return [dot(v, right) / far / tx, dot(v, up) / far / ty]; }

test('a long car and a tall thin post fill the picture in every shape of window', () => {
  for (const points of [corners(1.8, 1.4, 6), corners(.3, 3.6, .3), corners(1, 1, 1)]) for (const aspect of [.6, 1.3, 2.4]) for (const az of [0, -.7, Math.PI / 2]) {
    const ty = .29, tx = ty * aspect, view = { az, el: .25, ...fit([{ points, x: .9, y: .9 }], az, .25, tx, ty) };
    const all = points.map((p) => shown(view, p, tx, ty)), wide = Math.max(...all.map((p) => Math.abs(p[0]))), tall = Math.max(...all.map((p) => Math.abs(p[1])));
    assert.ok(wide <= .902 && tall <= .902, `inside: ${wide} ${tall}`);
    assert.ok(Math.max(wide, tall) > .86, `fills it: ${wide} ${tall} ${aspect} ${az}`);
  }
});
test('never under the floor, never upside down', () => {
  assert.equal(level(-1.2, .5, 4, .05), Math.asin((.05 - .5) / 4)); assert.equal(level(3, .5, 4, .05), HIGHEST); assert.equal(level(.3, .5, 4, .05), .3);
  assert.ok(eyeAt({ target: [0, .02, 0], az: 1, el: level(-1, .02, 3, .05), dist: 3 })[1] >= .05 - 1e-9);
});
test('zooming keeps what is under the pointer under it, moving follows the finger, turning goes the short way', () => {
  const view = { target: [0, 1, 0], az: .4, el: .3, dist: 5 }, tx = .4, ty = .3, { right, up } = axes(view.az, view.el);
  const under = view.target.map((v, i) => v + right[i] * .5 * tx * 5 - up[i] * .4 * ty * 5), near = zoomAt(view, .5, -.4, .5, tx, ty);
  assert.equal(near.dist, 2.5); const [x, y] = shown(near, under, tx, ty); assert.ok(Math.abs(x - .5) < 1e-9 && Math.abs(y + .4) < 1e-9);
  const moved = pan(view, 100, 0, 600, ty), [mx] = shown(moved, view.target, tx, ty); assert.ok(mx > 0, 'the model goes with the finger');
  assert.ok(Math.abs(nearest(0, 2 * Math.PI - .1) + .1) < 1e-9);
});
