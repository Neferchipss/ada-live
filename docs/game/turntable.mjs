// A studio for 3D models: one canvas that lives on, with the models prepared in it beforehand, so that going to the next one
// takes no time. It is used large in an entry's window, and small on a card. It draws only when something changes.
// Only loaded when a model is to be shown.
import * as T from '../vendor/three/three.module.min.js';
import { GLTFLoader } from '../vendor/three/GLTFLoader.js';
import { RoomEnvironment } from '../vendor/three/RoomEnvironment.js';
import { standing, travels, playsOnce, footSpeed } from '../moves.mjs?v=sm-25';
import { fit, eyeAt, level, zoomAt, pan, nearest, HIGHEST } from './camera.mjs?v=sm-25';

// how it can be lit: the light of the room, one strong light (from where, its colour and strength) and the ground under it
const LIGHTS = {
  day: { room: .6, sun: 2.1, tint: 0xfff3e2, from: [2.4, 3.4, 2.2], back: 0x9aa0a8, disc: 0x6f737a, expose: 1 },
  evening: { room: .32, sun: 3.4, tint: 0xff9d5c, from: [3.2, .9, 1.6], back: 0x3a2f3d, disc: 0x4b3f44, expose: 1.05 },
  night: { room: .13, sun: 5, tint: 0xffb257, from: [.6, 3.2, .9], back: 0x0c0f16, disc: 0x23262e, expose: 1.1 },
};
const CLAY = 0x948e86, WIRE = 0xffb648, TALL = 1.7;
const BLEND = .2, HOLD = 1.2; // seconds: one movement into the next, and how long the last picture of a single one stays
const TURN = .7, TURN_FOR = 3.5; // the one slow turn when it opens: how far, and how long
const HOME = { az: -.66, el: .2 };

/** Somebody of ordinary height, to see how large the thing is. Made of plain round shapes. */
function person() {
  const g = new T.Group(), m = new T.MeshStandardMaterial({ color: 0x7d8796, roughness: 1 });
  const add = (r, h, x, y, z = 0, tilt = 0) => { const o = new T.Mesh(new T.CapsuleGeometry(r, h, 6, 16), m); o.position.set(x, y, z); o.rotation.z = tilt; o.castShadow = true; g.add(o); };
  add(.085, .09, 0, 1.57); add(.05, .06, 0, 1.43); add(.135, .3, 0, 1.17); add(.125, .1, 0, .92);
  for (const s of [-1, 1]) { add(.07, .72, s * .085, .46); add(.046, .5, s * .215, 1.07, 0, s * .09); add(.045, .1, s * .09, .05, .05); }
  return g;
}
/** The bones of a model as lines with a dot at every joint, drawn through the body so that all of them can be seen. */
class Bones extends T.SkeletonHelper {
  constructor(root) {
    super(root); this.material.dispose(); this.geometry.deleteAttribute('color');
    this.material = new T.LineBasicMaterial({ color: WIRE, depthTest: false, transparent: true }); this.renderOrder = 3;
    this.dots = new T.Points(new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(new Float32Array(this.bones.length * 3), 3)), new T.PointsMaterial({ color: 0xffffff, size: 5 * Math.min(window.devicePixelRatio || 1, 2), sizeAttenuation: false, depthTest: false, transparent: true }));
    this.dots.renderOrder = 4; this.dots.frustumCulled = false; this.frustumCulled = false; this.add(this.dots);
  }
  updateMatrixWorld(force) {
    if (this.dots) { const at = this.dots.geometry.attributes.position, v = new T.Vector3(), back = new T.Matrix4().copy(this.root.matrixWorld).invert(); this.bones.forEach((b, i) => { v.setFromMatrixPosition(b.matrixWorld).applyMatrix4(back); at.setXYZ(i, v.x, v.y, v.z); }); at.needsUpdate = true; }
    super.updateMatrixWorld(force);
  }
}
/** One material that shows the shape and nothing else. */
const clay = (double) => new T.MeshStandardMaterial({ color: CLAY, roughness: .82, metalness: 0, side: double ? T.DoubleSide : T.FrontSide });

/*
 * The paint of a vehicle is tinted as it is drawn; the file and its pictures stay as they are. Either a material is the paint,
 * or a mask says how much of every pixel is paint, and dirt and scratches in it keep their own colour. A model whose colour
 * picture holds the shade of the paint instead of its colour says so with its own paint colour (look.paint, linear).
 */
const PAINT_GLSL = `#include <map_fragment>
{ float body = texture2D(paintMask, vMapUv).r;
  if (paintShade > .5) {
    vec3 shade = mix(vec3(1.), diffuseColor.rgb / .5, smoothstep(.85, 1., body));
    diffuseColor.rgb = max(diffuseColor.rgb + body * (max((paintNew + .04) * shade - .04, 0.) - shade * .5), 0.);
  } else if (paintOn > .5) {
    const vec3 W = vec3(.2126, .7152, .0722);
    float r = clamp(dot(diffuseColor.rgb + .04, W) / dot(paintOld + .04, W), 0., 1.8);
    diffuseColor.rgb = mix(diffuseColor.rgb, max((paintNew + .04) * r - .04, 0.), body);
  } }`;
/** What can be painted on this model: dye(i) gives it the colour number i of looks, the first being how the file is. */
function painter(meshes, mask, base, looks, names) {
  const own = [...new Set(meshes.flatMap(({ own }) => [own].flat()))];
  if (mask) {
    const u = { paintMask: { value: mask }, paintNew: { value: new T.Color() }, paintOld: { value: new T.Color(looks[0]?.paint || '#808080') }, paintOn: { value: 0 }, paintShade: { value: base ? 1 : 0 } };
    mask.colorSpace = T.NoColorSpace;
    const mapped = own.filter((m) => m.map);
    for (const m of mapped) {
      mask.wrapS = m.map.wrapS; mask.wrapT = m.map.wrapT;
      m.onBeforeCompile = (shader) => { Object.assign(shader.uniforms, u); shader.fragmentShader = 'uniform sampler2D paintMask; uniform vec3 paintNew, paintOld; uniform float paintOn, paintShade;\n' + shader.fragmentShader.replace('#include <map_fragment>', PAINT_GLSL); };
      m.customProgramCacheKey = () => 'paint';
    }
    const dye = (i) => { const look = looks[i]; u.paintOn.value = i > 0 && look ? 1 : 0; if (look) u.paintNew.value.set(look.paint); else if (base) u.paintNew.value.fromArray(base); };
    dye(0);
    return mapped.length ? dye : null;
  }
  const painted = own.filter((m) => names.includes(m.name)).map((m) => [m, m.color.clone()]);
  if (!painted.length) return null;
  return (i) => { for (const [m, was] of painted) { if (i > 0 && looks[i]) m.color.set(looks[i].paint); else m.color.copy(was); } };
}

/** Is the last pose of a movement about its first one? size: how large the model is in its own units. */
function closes(clip, size) {
  return clip.tracks.every((t) => {
    const n = t.getValueSize(), v = t.values, end = v.length - n;
    if (t.name.endsWith('.quaternion')) { let dot = 0; for (let i = 0; i < n; i++) dot += v[i] * v[end + i]; return Math.abs(dot) / (t.ValueTypeName === 'quaternion' && v instanceof Int16Array ? 32767 ** 2 : 1) > .995; }
    if (!t.name.endsWith('.position')) return true;
    let far = 0; for (let i = 0; i < n; i++) far += (v[i] - v[end + i]) ** 2;
    return Math.sqrt(far) < size * .03;
  });
}
/** The floor that passes under a model that walks: marks across it that slide towards its back, and a few lines along it. */
function floorOf(rx, rz, step) {
  const rows = Math.ceil(rz * 2 / step) + 1, geo = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(new Float32Array((rows + 5) * 6), 3));
  const lines = new T.LineSegments(geo, new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .34 }));
  let gone = 0;
  lines.frustumCulled = false; lines.visible = false; lines.renderOrder = 1;
  lines.roll = (by) => {
    gone = (gone + by) % step;
    const at = geo.attributes.position, put = (i, x0, z0, x1, z1) => { at.setXYZ(i * 2, x0, .002 * rz, z0); at.setXYZ(i * 2 + 1, x1, .002 * rz, z1); };
    for (let i = 0; i < rows; i++) { const z = Math.min(rz, -rz + i * step + gone), half = rx * Math.sqrt(Math.max(0, 1 - (z / rz) ** 2)); put(i, -half, z, half, z); }
    for (let k = -2; k <= 2; k++) { const u = k * .36, half = rz * Math.sqrt(1 - u * u); put(rows + k + 2, u * rx, -half, u * rx, half); }
    at.needsUpdate = true;
  };
  lines.roll(0);
  return lines;
}
function throwAway(root) {
  root.traverse((o) => {
    o.geometry?.dispose(); o.skeleton?.dispose();
    for (const m of [o.material].flat().filter(Boolean)) { for (const v of Object.values(m)) if (v?.isTexture) { v.dispose(); v.source?.data?.close?.(); } m.dispose(); }
  });
}

/**
 * A studio on this canvas. card: the small one on a card, which nothing can be done with.
 * onMove: a movement changed by itself. onFrame(at): after a picture was drawn, at: how far the movement is, 0 to 1.
 * onTouch: he has taken hold of the model. onLost: the device took the graphics away.
 */
export function makeStudio(canvas, { card = false, calm = () => false, onMove = () => {}, onFrame = () => {}, onTouch = () => {}, onLost = () => {} } = {}) {
  const gl = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: card ? 'low-power' : 'high-performance' });
  gl.toneMapping = T.ACESFilmicToneMapping; gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFSoftShadowMap;
  // shadows are only worked out again when the model, the light or the look changes, not when he turns it
  gl.shadowMap.autoUpdate = false;
  const scene = new T.Scene(), eye = new T.PerspectiveCamera(32, 1, .01, 200), pm = new T.PMREMGenerator(gl);
  const room = new RoomEnvironment(), env = pm.fromScene(room, .04); scene.environment = env.texture; scene.background = new T.Color(); throwAway(room);
  const disc = new T.Mesh(new T.CylinderGeometry(1, 1.02, 1, 96), new T.MeshStandardMaterial({ roughness: .95 })); disc.receiveShadow = true; scene.add(disc);
  const marks = new T.LineSegments(new T.BufferGeometry(), new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .28 })), at = [];
  for (let i = 0; i < 72; i++) { const a = i / 72 * Math.PI * 2, l = i % 18 ? (i % 6 ? .025 : .05) : .1; at.push(Math.cos(a) * .985, 0, Math.sin(a) * .985, Math.cos(a) * (.985 - l), 0, Math.sin(a) * (.985 - l)); }
  marks.geometry.setAttribute('position', new T.Float32BufferAttribute(at, 3)); scene.add(marks);
  const sun = new T.DirectionalLight(), shadow = sun.shadow; sun.castShadow = true; shadow.mapSize.set(card ? 768 : 1536, card ? 768 : 1536); shadow.radius = 4; shadow.bias = -.0004; scene.add(sun, sun.target);
  const loader = new GLTFLoader(), items = new Map(), ray = new T.Raycaster();

  const set = { light: 'day', look: 'colour', bones: false, person: false };
  let row = null; // { n, cols, rows } while all colours are shown
  let cur = null, lines = [], bones = null, who = null, closed = false, lost = false, draws = 0;
  let frame = 0, last = 0, dirty = true, shade = true, width = 0, height = 0;
  const now = { target: [0, 0, 0], az: 0, el: 0, dist: 3 }, goal = { target: [0, 0, 0], az: 0, el: 0, dist: 3 };
  let named = 'home', quick = false, intro = null, spin = 0; // named: the view it was sent to, '' once he has moved it himself
  let paused = false, pace = 1;

  const wake = () => { if (!frame && !closed && !lost) frame = requestAnimationFrame(tick); };
  const redraw = (shadows) => { dirty = true; if (shadows) shade = true; wake(); };
  const tangents = () => { const y = Math.tan(T.MathUtils.degToRad(eye.fov / 2)); return [y * eye.aspect, y]; };

  /* ---------------- the camera ---------------- */
  /** Points all over the thing as it stands right now: what the camera has to keep in the picture. */
  function sample(item) {
    const points = [], v = new T.Vector3(), all = item.meshes.reduce((n, { o }) => n + o.geometry.attributes.position.count, 0), every = Math.max(1, Math.floor(all / 900));
    item.stand.updateMatrixWorld(true);
    for (const { o } of item.meshes) { o.skeleton?.update(); for (let i = 0; i < o.geometry.attributes.position.count; i += every) points.push(o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld).toArray()); }
    item.points = points;
  }
  const margins = () => (card ? { x: .94, y: .92 } : row ? { x: .92, y: .7 } : { x: Math.min(.92, Math.max(.66, 1 - 128 / (width || 1))), y: Math.min(.9, Math.max(.64, 1 - 124 / (height || 1))) });
  /** For all colours side by side: how many columns and rows give the largest pictures. */
  function grid(n) {
    let best = null;
    for (let cols = 1; cols <= n; cols++) { const rows = Math.ceil(n / cols), big = Math.min(width / cols / 1.35, height / rows); if (!best || big > best.big) best = { n, cols, rows, big }; }
    return best;
  }
  const shape = () => (row ? width * row.rows / (height * row.cols) : width / height);
  /** Where the camera has to stand to have the whole thing in the picture from this side. */
  function framed(az, el) {
    if (!cur) return { target: [0, 0, 0], az, el, dist: 3 };
    // the floor may run out of the picture
    const m = margins(), [tx, ty] = tangents(), sets = [{ points: cur.points, x: m.x, y: m.y }];
    if (who) sets.push({ points: cur.beside, x: m.x, y: m.y });
    const found = fit(sets, az, el, tx, ty);
    return { target: found.target, az, el: level(el, found.target[1], found.dist, cur.floorY), dist: found.dist };
  }
  const sideOf = (name) => {
    const f = cur?.facing || 0;
    if (name === 'front') return [f, .08];
    if (name === 'side') return [f + Math.PI / 2, .08];
    if (name === 'back') return [f + Math.PI, .08];
    // from above, a long thing lies along the longer side of the picture
    if (name === 'top') {
      const across = cur && (cur.size.x >= cur.size.z) === (eye.aspect > 1) ? 0 : Math.PI / 2;
      return [Math.abs(Math.sin(f - across)) < .5 ? f : f + Math.PI / 2, HIGHEST];
    }
    return [f + (card ? -.7 : HOME.az), card ? .22 : HOME.el];
  };
  const copy = (to, from) => { to.target = [...from.target]; to.az = from.az; to.el = from.el; to.dist = from.dist; };
  /** Sends the camera somewhere. jump: without gliding. */
  function go(view, jump = calm()) {
    intro = null; quick = false;
    copy(goal, { ...view, az: nearest(now.az, view.az) });
    if (jump) copy(now, goal);
    redraw();
  }
  /** He takes hold: whatever moved by itself stops where it is. */
  function hold() {
    if (intro || spin) { intro = null; spin = 0; copy(goal, now); }
    quick = true; named = ''; onTouch();
  }
  /** Keeps what he does inside bounds: the model cannot be lost, seen from under the floor or entered. */
  function bound() {
    if (!cur) return;
    const home = cur.homeDist || 3;
    goal.dist = Math.min(home * 3, Math.max(cur.reach * .3, goal.dist));
    const b = cur.size, hx = b.x * .6 + cur.reach * .1, hz = b.z * .6 + cur.reach * .1;
    goal.target = [Math.min(hx, Math.max(-hx, goal.target[0])), Math.min(b.y * 1.1, Math.max(b.y * .02, goal.target[1])), Math.min(hz, Math.max(-hz, goal.target[2]))];
    goal.el = level(goal.el, goal.target[1], goal.dist, cur.floorY);
  }
  function orbit(dx, dy) { goal.az -= dx * (Math.PI * 2 / Math.max(420, width)); goal.el += dy * (Math.PI / Math.max(320, height)); bound(); wake(); }
  function zoom(by, x = 0, y = 0) {
    if (!cur) return;
    if (row) x = y = 0; // the pictures are side by side: all of them come closer to their own middle
    const [tx, ty] = tangents(), far = cur.homeDist * 3, near = cur.reach * .3, step = Math.min(far, Math.max(near, goal.dist * by)) / goal.dist;
    const v = zoomAt(goal, x, y, step, tx, ty);
    // farther than the whole thing needs: it drifts back to the middle
    if (step > 1) { const back = 1 - 1 / step, mid = cur.middle; v.target = v.target.map((n, i) => n + (mid[i] - n) * back); }
    goal.target = v.target; goal.dist = v.dist; bound(); wake();
  }
  function move2d(dx, dy) { const [, ty] = tangents(); goal.target = pan(goal, dx, dy, (height || 1) / (row?.rows || 1), ty).target; bound(); wake(); }
  const ndc = (x, y) => { const r = canvas.getBoundingClientRect(); return [(x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2]; };
  /** Two taps: on the thing, go there; beside it, the whole thing again. */
  function fly(x, y) {
    if (!cur || row) return;
    const [nx, ny] = ndc(x, y);
    cur.stand.updateMatrixWorld(true);
    for (const { o } of cur.meshes) if (o.isSkinnedMesh) o.boundingSphere = o.boundingBox = null;
    ray.setFromCamera(new T.Vector2(nx, ny), eye);
    const hit = ray.intersectObjects(cur.meshes.map((m) => m.o), false)[0];
    // once he is close there may be no background left to tap: the same two taps lead back then
    if (hit && goal.dist > cur.homeDist * .55) { named = ''; go({ target: hit.point.toArray(), az: goal.az, el: goal.el, dist: Math.max(cur.reach * .45, Math.min(goal.dist * .5, cur.homeDist * .5)) }); bound(); } else { named = 'home'; go(framed(goal.az, goal.el)); }
  }

  /* ---------------- fingers and mouse ---------------- */
  const fingers = new Map();
  let tapped = null, down = null;
  const on = (type, fn, how) => canvas.addEventListener(type, fn, how);
  if (!card) {
    on('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button > 2) return;
      e.preventDefault(); canvas.focus({ preventScroll: true });
      try { canvas.setPointerCapture(e.pointerId); } catch { /* a pointer that is gone already */ }
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.button === 1 || e.shiftKey });
      down = fingers.size === 1 ? { x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
      hold();
    });
    on('pointermove', (e) => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      const dx = e.clientX - f.x, dy = e.clientY - f.y;
      if (fingers.size === 1) { f.x = e.clientX; f.y = e.clientY; if (f.pan) move2d(dx, dy); else orbit(dx, dy); return; }
      const [a, b] = [...fingers.values()], was = { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      f.x = e.clientX; f.y = e.clientY;
      const d = Math.hypot(a.x - b.x, a.y - b.y), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      if (d > 0 && was.d > 0) zoom(was.d / d, ...ndc(x, y));
      move2d(x - was.x, y - was.y);
    });
    const up = (e) => {
      if (!fingers.delete(e.pointerId) || !down || e.type !== 'pointerup') return;
      const still = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 10 && e.timeStamp - down.t < 350;
      down = null;
      if (!still) { tapped = null; return; }
      if (tapped && e.timeStamp - tapped.t < 400 && Math.hypot(e.clientX - tapped.x, e.clientY - tapped.y) < 40) { tapped = null; fly(e.clientX, e.clientY); } else tapped = { x: e.clientX, y: e.clientY, t: e.timeStamp };
    };
    on('pointerup', up); on('pointercancel', up);
    on('contextmenu', (e) => e.preventDefault());
    on('wheel', (e) => {
      e.preventDefault(); hold();
      // two fingers pinched on a touchpad come as a wheel with the control key, in much smaller steps
      const by = e.deltaY * (e.deltaMode === 1 ? 33 : 1) * (e.ctrlKey ? .01 : .0016);
      zoom(Math.exp(Math.max(-.5, Math.min(.5, by))), ...ndc(e.clientX, e.clientY));
    }, { passive: false });
  }
  on('webglcontextlost', (e) => { e.preventDefault(); lost = true; if (!closed) onLost(); });

  /* ---------------- the movements ---------------- */
  /**
   * Looks through a movement once, without showing it. A movement that carries the body away has a bone to follow, so that the
   * model stays on the table; for a walk or a run, also how fast the ground should pass, read from where the lowest bones go.
   */
  function lookThrough(item, clip) {
    const list = [...item.joints], none = { speed: 0, carrier: null };
    if (!list.length || !clip.duration) return none;
    const probe = new T.AnimationMixer(item.model), a = probe.clipAction(clip).play(), n = 48, times = [], tracks = list.map(() => []), v = new T.Vector3();
    for (let i = 0; i <= n; i++) { a.time = clip.duration * (i === n ? .999999 : i / n); probe.update(0); item.model.updateMatrixWorld(true); times.push(a.time); list.forEach((b, k) => tracks[k].push(v.setFromMatrixPosition(b.matrixWorld).toArray())); }
    a.stop(); probe.uncacheRoot(item.model); item.model.updateMatrixWorld(true);
    const travel = (t) => Math.max(...t.map((p) => Math.hypot(p[0] - t[0][0], p[2] - t[0][2]))), middle = times.map((_, i) => [0, 1, 2].map((c) => tracks.reduce((sum, t) => sum + t[i][c], 0) / tracks.length));
    let carrier = null, moved = tracks;
    if (travel(middle) > item.long * .3) {
      const depth = (o) => (o.parent ? 1 + depth(o.parent) : 0), k = list.map((b, i) => i).filter((i) => travel(tracks[i]) > travel(middle) * .7).sort((x, y) => depth(list[x]) - depth(list[y]))[0];
      if (k !== undefined) {
        const t = tracks[k]; carrier = { bone: list[k], x: t[0][0], z: t[0][2] };
        moved = tracks.map((track) => track.map((p, i) => [p[0] - t[i][0] + t[0][0], p[1], p[2] - t[i][2] + t[0][2]]));
      }
    }
    // a movement that walks away says itself how fast it goes; one on the spot has to be read from its feet
    const gone = carrier ? tracks[list.indexOf(carrier.bone)] : null;
    return { speed: !travels(clip.name) ? 0 : gone ? -(gone[n][2] - gone[0][2]) / clip.duration : footSpeed(times, tracks, item.size.y), carrier };
  }
  const seen = (item, clip) => { if (!item.read.has(clip.name)) item.read.set(clip.name, lookThrough(item, clip)); return item.read.get(clip.name); };
  /** Holds a movement that walks away in the middle of the table. */
  function stayPut(item) {
    item.model.position.copy(item.base);
    if (!item.follow) return;
    item.model.updateMatrixWorld(true);
    const p = new T.Vector3().setFromMatrixPosition(item.follow.bone.matrixWorld);
    item.model.position.x -= p.x - item.follow.x; item.model.position.z -= p.z - item.follow.z;
  }
  function play(name, blend = BLEND) {
    const item = cur;
    if (!item) return '';
    const clip = item.clips.get(name) || (name === '' ? item.clips.get(item.idle) : null), was = item.action;
    item.held = 0; item.playing = clip?.name ?? '';
    if (clip && !item.once.has(clip.name)) item.once.set(clip.name, playsOnce(clip.name, closes(clip, item.long / item.grow)));
    if (clip && !item.read.has(clip.name)) { const t = was?.time; was?.stop(); item.model.position.copy(item.base); seen(item, clip); if (was) { was.play().time = t; item.mixer.update(0); } }
    const action = item.action = clip ? item.mixer.clipAction(clip) : null;
    if (action) {
      action.reset().setLoop(item.once.get(clip.name) ? T.LoopOnce : T.LoopRepeat, Infinity); action.clampWhenFinished = true; action.enabled = true; action.setEffectiveWeight(1).play();
      if (was && was !== action && blend) action.crossFadeFrom(was, blend, false); else if (!was && blend) action.fadeIn(blend); else if (was && was !== action) was.stop();
    } else if (was) was.fadeOut(blend || .001);
    item.leaving = action ? 0 : blend; // going back to no movement at all: keep drawing until the pose is back
    const found = clip ? item.read.get(clip.name) : null;
    item.speed = found?.speed || 0;
    item.follow = found?.carrier ? { ...found.carrier } : item.follow && blend ? { ...item.follow, left: blend } : null;
    if (item.speed && !item.floor) item.stand.add(item.floor = floorOf(item.rx * .97, item.rz * .97, Math.max(item.size.y * .22, item.wide * .2)));
    if (item.floor) item.floor.visible = item.speed !== 0;
    item.mixer?.update(0); stayPut(item); redraw(true);
    return item.playing;
  }
  const running = () => !!(cur?.mixer && !paused && (cur.action || cur.leaving > 0) && !(cur.action && cur.action.loop === T.LoopOnce && cur.action.time >= cur.action.getClip().duration && cur.action.getClip().name === cur.idle));
  /** Moves the movement on by dt seconds. */
  function step(dt) {
    const item = cur, by = dt * pace;
    item.mixer.update(by);
    if (item.follow?.left !== undefined && (item.follow.left -= by) <= 0) item.follow = null;
    stayPut(item);
    if (item.speed) item.floor.roll(item.speed * by);
    const a = item.action;
    if (!a) item.leaving -= by;
    else if (a.loop === T.LoopOnce && a.time >= a.getClip().duration && (item.held += by) >= HOLD && a.getClip().name !== item.idle) { play(item.idle); onMove(item.playing); }
  }
  const moment = () => { const a = cur?.action, d = a?.getClip().duration; return d ? Math.min(1, a.time / d) : 0; };

  /* ---------------- drawing ---------------- */
  function tick(t) {
    frame = 0;
    if (closed || lost || document.hidden) return;
    const dt = last ? Math.min(.1, Math.max(0, (t - last) / 1000)) : 1 / 60;
    let more = false;
    if (intro) {
      intro.done = Math.min(1, intro.done + dt / TURN_FOR);
      now.az = goal.az - TURN * (1 - intro.done) ** 3; dirty = true;
      if (intro.done < 1) more = true; else intro = null;
    } else {
      if (spin) { goal.az += spin * dt; now.az += spin * dt; dirty = true; more = true; }
      const k = 1 - Math.exp(-dt * (quick ? 24 : 8)), ease = (a, b) => (Math.abs(b - a) < 1e-4 ? b : a + (b - a) * k);
      const next = { target: now.target.map((v, i) => ease(v, goal.target[i])), az: ease(now.az, goal.az), el: ease(now.el, goal.el), dist: ease(now.dist, goal.dist) };
      if (next.az !== now.az || next.el !== now.el || next.dist !== now.dist || next.target.some((v, i) => v !== now.target[i])) { copy(now, next); dirty = true; more = true; }
    }
    if (running()) { step(dt); dirty = true; shade = true; more = true; }
    if (dirty && cur) draw();
    last = more ? t : 0;
    if (more) wake();
  }
  function draw() {
    const el = level(now.el, now.target[1], now.dist, cur.floorY);
    eye.position.set(...eyeAt({ ...now, el })); eye.lookAt(...now.target);
    if (shade) gl.shadowMap.needsUpdate = true;
    if (row) drawAll(); else gl.render(scene, eye);
    dirty = shade = false; draws++;
    onFrame(moment());
  }
  function drawAll() {
    const w = width / row.cols, h = height / row.rows;
    gl.setScissorTest(false); gl.setViewport(0, 0, width, height); gl.setClearColor(scene.background); gl.clear(); gl.setScissorTest(true);
    for (let i = 0; i < row.n; i++) {
      const x = (i % row.cols) * w, y = height - (Math.floor(i / row.cols) + 1) * h;
      gl.setViewport(x, y, w, h); gl.setScissor(x, y, w, h); cur.dye(i); gl.render(scene, eye);
    }
    gl.setScissorTest(false); gl.setViewport(0, 0, width, height); cur.dye(cur.dyed);
  }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h || (w === width && h === height) || closed || lost) return;
    width = w; height = h;
    gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, card ? 1.5 : 2, Math.max(1, Math.sqrt(3.2e6 / (w * h))))); gl.setSize(w, h, false);
    if (row) row = grid(row.n);
    eye.aspect = shape(); eye.updateProjectionMatrix();
    if (!cur) return;
    cur.homeDist = framed(...sideOf('home')).dist;
    if (named) { const [az, elv] = sideOf(named); const keep = intro; go(framed(named === 'home' && !card ? goal.az : az, elv), true); intro = keep; }
    redraw();
    draw(); // at once: a new size empties the canvas
  }
  const watch = new ResizeObserver(resize); watch.observe(canvas);
  const woke = () => { if (!document.hidden) redraw(); };
  document.addEventListener('visibilitychange', woke);

  /* ---------------- the models ---------------- */
  async function build(bytes, { real, front, looks = [], paint }) {
    const gltf = await loader.parseAsync(bytes.buffer ? bytes.slice().buffer : bytes.slice(0), '');
    const own = gltf.asset?.extras || {}, model = gltf.scene, stand = new T.Group(), box = new T.Box3(), size = new T.Vector3(), mid = new T.Vector3(), meshes = [];
    let tris = 0;
    stand.add(model); model.updateMatrixWorld(true);
    // a raw shape comes without smooth light; work it out here
    model.traverse((o) => { if (!o.isMesh) return; if (!o.geometry.attributes.normal) { o.geometry.computeVertexNormals(); o.material.flatShading = false; o.material.color?.set(CLAY); o.material.roughness = .82; o.material.metalness = 0; o.material.needsUpdate = true; } o.castShadow = o.receiveShadow = true; o.frustumCulled = false; meshes.push({ o, own: o.material }); tris += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3; });
    if (!meshes.length) throw new Error('There is nothing in this model.');
    // a model that belongs to the game has its true size; any other is shown one metre tall
    box.setFromObject(model, true).getSize(size);
    const grow = real ? 1 : 1 / Math.max(size.x, size.y, size.z, 1e-6);
    model.scale.multiplyScalar(grow); model.updateMatrixWorld(true); box.setFromObject(model, true).getSize(size); box.getCenter(mid);
    model.position.x -= mid.x; model.position.z -= mid.z; model.position.y -= box.min.y; model.updateMatrixWorld(true);
    const long = Math.max(size.x, size.y, size.z), pad = (size.x + size.z) * .04, least = size.y * .14;
    let rx = Math.max(size.x / 2 * 1.08 + pad, least), rz = Math.max(size.z / 2 * 1.08 + pad, least);
    // the floor is nearly round: a long oval looks like ground that tilts
    rx = Math.max(rx, rz * .85); rz = Math.max(rz, rx * .85);
    let base = null; model.traverse((o) => { if (o.userData.look?.paint) base = o.userData.look.paint; });
    const at = gltf.asset?.extras?.paint, mask = Number.isInteger(at) ? await gltf.parser.getDependency('texture', at) : null;
    for (const m of meshes) m.own = m.o.material;
    const dye = mask || (looks.length && paint?.material) ? painter(meshes, mask, base, looks, paint?.material || []) : null;
    const wide = Math.hypot(size.x, size.z) / 2, reach = Math.max(wide, size.y * .6);
    const joints = new Set(); model.traverse((o) => { if (o.isSkinnedMesh) for (const b of o.skeleton.bones) joints.add(b); });
    const clips = new Map(gltf.animations.map((c) => [c.name, c]));
    const item = {
      stand, model, meshes, dye, dyed: 0, size, long, grow, wide, reach, rx, rz, points: [], joints, clips, base: model.position.clone(),
      mixer: gltf.animations.length ? new T.AnimationMixer(model) : null, idle: standing([...clips.keys()]), read: new Map(), once: new Map(),
      action: null, playing: '', held: 0, leaving: 0, follow: null, speed: 0, floor: null, facing: 0, floorY: Math.max(size.y * .03, reach * .015), middle: [0, size.y / 2, 0], beside: [], homeDist: reach * 5,
      // the page gets a small copy; what the model really has is written in it
      facts: { tris: own.tris || Math.round(tris), light: own.tris > own.light * 1.1 ? own.light : 0, size: real ? [size.x, size.y, size.z] : null, moves: gltf.animations.map((a) => a.name), bones: joints.size },
    };
    // a walk tells which way it looks: a model made for a game often looks the other way
    const walk = [...clips.keys()].find((n) => travels(n) && !/turn|left|right|back/i.test(n));
    if (walk) item.facing = seen(item, clips.get(walk)).speed > 0 ? Math.PI : 0;
    // a still shape that did not come from the game and lies across (a vehicle, as the modelling program writes it) has its
    // front to +X. front: what the entry itself says, in degrees from +Z towards +X, goes before all of this.
    else if (!real && size.x > size.z * 1.15) item.facing = Math.PI / 2;
    if (Number.isFinite(front)) item.facing = T.MathUtils.degToRad(front);
    return item;
  }
  /** Makes a model ready without showing it: read, its pictures and programs on the graphics card. */
  function prepare(key, bytes, how = {}) {
    let p = items.get(key);
    if (p) return p.ready;
    p = { item: null, ready: null };
    p.ready = (async () => {
      const item = await build(bytes, how);
      if (closed || items.get(key) !== p) { throwAway(item.stand); return null; }
      try { await gl.compileAsync(item.stand, eye, scene); for (const { own } of item.meshes) for (const m of [own].flat()) for (const t of Object.values(m)) if (t?.isTexture) gl.initTexture(t); } catch { /* then they are made with the first picture */ }
      if (closed || items.get(key) !== p) { throwAway(item.stand); return null; }
      return (p.item = item);
    })();
    items.set(key, p);
    p.ready.catch(() => { if (items.get(key) === p) items.delete(key); });
    return p.ready;
  }
  function plain() {
    for (const l of lines) { l.parent?.remove(l); l.material.dispose(); } lines = [];
    for (const { o, own } of cur?.meshes || []) if (o.material !== own) { for (const m of [o.material].flat()) m.dispose(); o.material = own; }
    if (bones) { scene.remove(bones); bones.dots.geometry.dispose(); bones.dots.material.dispose(); bones.dispose(); bones = null; }
  }
  /** colour: as it will look, clay: only its shape, mesh: its shape with every edge. The skeleton has the body half see-through. */
  function dressUp() {
    if (!cur) return;
    plain();
    for (const { o, own } of cur.meshes) {
      if (set.look !== 'colour') o.material = clay([own].flat().some((m) => m.side === T.DoubleSide));
      if (set.look !== 'mesh') continue;
      const m = new T.MeshBasicMaterial({ color: WIRE, wireframe: true, transparent: true, opacity: .3 }), l = o.isSkinnedMesh ? new T.SkinnedMesh(o.geometry, m) : new T.Mesh(o.geometry, m);
      if (o.isSkinnedMesh) l.bind(o.skeleton, o.bindMatrix); l.frustumCulled = false; l.position.copy(o.position); l.quaternion.copy(o.quaternion); l.scale.copy(o.scale); l.renderOrder = 1; o.parent.add(l); lines.push(l);
    }
    if (set.bones && cur.facts.bones) {
      bones = new Bones(cur.model); scene.add(bones);
      const copyOf = (m) => Object.assign(m.clone(), { onBeforeCompile: m.onBeforeCompile, customProgramCacheKey: m.customProgramCacheKey });
      for (const { o } of cur.meshes) { if (set.look === 'colour') o.material = Array.isArray(o.material) ? o.material.map(copyOf) : copyOf(o.material); for (const m of [o.material].flat()) Object.assign(m, { transparent: true, opacity: .42, depthWrite: true }); }
    }
    redraw(true);
  }
  // the clones above share their pictures with the model's own material, so only materials are thrown away in plain()
  function light() {
    const l = LIGHTS[set.light] || LIGHTS.day, reach = cur?.reach || 1;
    scene.environmentIntensity = l.room; sun.color.set(l.tint); sun.intensity = l.sun; sun.position.set(...l.from).multiplyScalar(reach * 2); scene.background.set(l.back); disc.material.color.set(l.disc); gl.toneMappingExposure = l.expose;
    redraw(true);
  }
  function stage() {
    const { rx, rz, reach, size } = cur, thick = reach * .045;
    disc.scale.set(rx, thick, rz); disc.position.y = -thick / 2 - reach * .002; marks.scale.set(rx, 1, rz);
    const half = Math.max(rx, rz, reach) * 1.6;
    Object.assign(shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: .01, far: reach * 16 }); shadow.camera.updateProjectionMatrix(); shadow.normalBias = reach * .004;
    sun.target.position.y = size.y * .4; eye.near = reach * .02; eye.far = reach * 60; eye.updateProjectionMatrix();
  }
  function place() {
    if (who) { scene.remove(who); who.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); who = null; }
    if (!set.person || !cur?.facts.size) return;
    const along = cur.size.x <= cur.size.z, x = along ? cur.size.x / 2 + .5 : 0, z = along ? 0 : cur.size.z / 2 + .5;
    who = person(); who.position.set(x, 0, z); scene.add(who);
    cur.beside = [-.3, .3].flatMap((a) => [0, TALL].flatMap((y) => [[x + a, y, z], [x, y, z + a]]));
  }
  function leave() {
    if (!cur) return;
    plain(); scene.remove(cur.stand);
    cur.mixer?.stopAllAction(); cur.action = null; cur.follow = null; cur.speed = 0; if (cur.floor) cur.floor.visible = false; cur.model.position.copy(cur.base);
    cur = null;
  }

  return {
    prepare,
    ready: (key) => !!items.get(key)?.item,
    /** Can the colour of this one be changed? */
    paints: () => !!cur?.dye,
    /** Puts a prepared model on the table. intro: it turns a little, once. turn: it keeps turning slowly (a card). */
    show(key, { intro: hello = false, turn = false, move } = {}) {
      const item = items.get(key)?.item;
      if (!item) return null;
      leave(); cur = item; paused = false; row = null; item.dyed = 0; item.dye?.(0);
      scene.add(item.stand); stage(); light(); place(); dressUp();
      play(move === undefined ? item.idle : move, 0);
      sample(item);
      resize();
      named = 'home'; spin = turn && !calm() ? .22 : 0; fingers.clear(); tapped = null;
      item.homeDist = framed(...sideOf('home')).dist;
      go(framed(...sideOf('home')), true);
      if (hello && !calm()) { intro = { done: 0 }; now.az = goal.az - TURN; }
      last = 0; redraw(true);
      return item.facts;
    },
    /** Keeps only these models; the others are thrown away. */
    keep(keys) {
      for (const [key, p] of items) {
        if (keys.includes(key)) continue;
        if (p.item === cur && cur) leave();
        items.delete(key);
        if (p.item) { p.item.mixer?.uncacheRoot(p.item.model); if (p.item.floor) p.item.stand.add(p.item.floor); throwAway(p.item.stand); }
      }
    },
    /** light, look, bones, person: whatever is given changes. */
    set(changes) {
      const had = set.person;
      Object.assign(set, changes);
      if (!cur) return;
      light(); dressUp();
      if (had !== set.person) { place(); if (named) { named = 'home'; go(framed(goal.az, goal.el)); } }
    },
    /** Gives the paint the colour number i. */
    dye(i) { if (!cur?.dye) return; cur.dyed = i; cur.dye(i); redraw(); },
    /** n colours side by side, 0: one again. Gives { cols, rows } of the pictures. */
    lineup(n) {
      if (!cur?.dye) return null;
      row = n > 1 ? grid(n) : null; eye.aspect = shape(); eye.updateProjectionMatrix();
      cur.homeDist = framed(...sideOf('home')).dist; named = 'home'; go(framed(...sideOf('home')), true); redraw(true);
      return row && { cols: row.cols, rows: row.rows };
    },
    view(name) { if (!cur) return; named = name; spin = 0; sample(cur); const [az, el] = sideOf(name); go(framed(az, el)); },
    /** Plays one movement, blending over from the one before. '': it stands. */
    move(name, blend) { paused = false; return play(name, blend); },
    paused(on) { paused = on; if (!on && cur?.action && cur.action.loop === T.LoopOnce && moment() >= 1) cur.action.reset().play(); redraw(); },
    slow(on) { pace = on ? .4 : 1; wake(); },
    /** Stops at one moment of the movement, 0 to 1. */
    seek(at01) {
      const a = cur?.action;
      if (!a) return;
      paused = true; cur.held = 0;
      for (const other of cur.clips.values()) if (other !== a.getClip()) cur.mixer.existingAction(other)?.stop();
      a.stopFading(); a.enabled = true; a.paused = false; a.setEffectiveWeight(1).play(); a.time = Math.min(.99999, Math.max(0, at01)) * a.getClip().duration;
      cur.mixer.update(0); stayPut(cur); redraw(true);
    },
    turnBy(dx, dy) { if (!cur) return; hold(); quick = false; goal.az += dx; goal.el += dy; bound(); wake(); },
    zoomBy(by) { if (!cur) return; hold(); quick = false; zoom(by); },
    /** The picture as it is now, as a file. */
    still() { resize(); if (!cur) return Promise.resolve(null); shade = true; copy(now, goal); draw(); return new Promise((ok) => canvas.toBlob(ok, 'image/webp', .84)); },
    /** How things are: for the page and for checking. */
    info: () => ({
      view: named, az: now.az, el: now.el, dist: now.dist, target: [...now.target], eyeY: eyeAt(now)[1], moving: !!(intro || spin), playing: cur?.playing ?? '', at: moment(), paused, slow: pace < 1, speed: cur?.speed || 0,
      draws, lost, items: [...items.keys()], geometries: gl.info.memory.geometries, textures: gl.info.memory.textures, programs: gl.info.programs?.length || 0, ...set,
    }),
    dispose() {
      this.keep([]); closed = true; cancelAnimationFrame(frame); watch.disconnect(); document.removeEventListener('visibilitychange', woke);
      throwAway(scene); shadow.dispose(); env.dispose(); pm.dispose(); gl.dispose(); gl.forceContextLoss();
    },
  };
}
