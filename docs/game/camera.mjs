// Where the camera stands around a model: the sums only, nothing here needs a browser or the 3D library.
// az: around the model, el: how high above level, both in radians. target: what is looked at, dist: how far away.
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The three directions of a view: back (from the target to the camera), right and up as the picture has them. */
export function axes(az, el) {
  const c = Math.cos(el), s = Math.sin(el), x = Math.sin(az), z = Math.cos(az);
  return { back: [c * x, s, c * z], right: [z, 0, -x], up: [-s * x, c, -s * z] };
}
export const eyeAt = ({ target, az, el, dist }) => { const { back } = axes(az, el); return target.map((v, i) => v + back[i] * dist); };

/**
 * The nearest the camera can stand so that every point is in the picture, and what it looks at then.
 * sets: [{ points, x, y }] with how much of the half width and half height those points may fill (0 to 1).
 * tanX, tanY: the tangent of half the picture's angle, across and up.
 */
export function fit(sets, az, el, tanX, tanY) {
  const { back, right, up } = axes(az, el), all = sets.flatMap((s) => s.points);
  if (!all.length) return { target: [0, 0, 0], dist: 1 };
  const target = [0, 1, 2].map((i) => (Math.min(...all.map((p) => p[i])) + Math.max(...all.map((p) => p[i]))) / 2), v = [0, 0, 0];
  const each = (fn) => { for (const s of sets) for (const p of s.points) { for (let i = 0; i < 3; i++) v[i] = p[i] - target[i]; fn(dot(v, right), dot(v, up), dot(v, back), s); } };
  let dist = 0;
  for (let go = 0; go < 4; go++) {
    dist = 0;
    each((x, y, z, s) => { dist = Math.max(dist, z + Math.abs(x) / (tanX * s.x), z + Math.abs(y) / (tanY * s.y)); });
    if (go === 3) break;
    // what is nearer looks larger: move the middle so that the picture has the same room on both sides
    let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity;
    each((x, y, z) => { const far = Math.max(dist - z, 1e-6), px = x / far, py = y / far; l = Math.min(l, px); r = Math.max(r, px); b = Math.min(b, py); t = Math.max(t, py); });
    for (let i = 0; i < 3; i++) target[i] += (right[i] * (l + r) + up[i] * (b + t)) / 2 * dist;
  }
  return { target, dist };
}

export const HIGHEST = 1.48; // just short of straight down, so that the picture never turns upside down
/** How high the camera may be: never past the top, and never under the floor. */
export function level(el, targetY, dist, floor) {
  const low = Math.asin(Math.max(-1, Math.min(1, (floor - targetY) / Math.max(dist, 1e-6))));
  return Math.min(HIGHEST, Math.max(low, el));
}
/** Comes closer (by < 1) or goes farther, and what is under the pointer stays under it. x, y: -1 to 1, up is positive. */
export function zoomAt(view, x, y, by, tanX, tanY) {
  const { right, up } = axes(view.az, view.el);
  return { ...view, dist: view.dist * by, target: view.target.map((v, i) => { const under = v + (right[i] * x * tanX + up[i] * y * tanY) * view.dist; return under + (v - under) * by; }) };
}
/** Moves what is looked at, by the pixels the finger went. tall: the picture's height in pixels. */
export function pan(view, dx, dy, tall, tanY) {
  const { right, up } = axes(view.az, view.el), one = 2 * view.dist * tanY / tall;
  return { ...view, target: view.target.map((v, i) => v - right[i] * dx * one + up[i] * dy * one) };
}
/** The same direction as to, as near to from as it can be written: the camera then turns the short way. */
export const nearest = (from, to) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from));
