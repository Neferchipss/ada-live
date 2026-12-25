// A turntable for one 3D model: drag to turn it, pinch or scroll to come closer. Only loaded when a model is opened.
import * as T from '../vendor/three/three.module.min.js';
import { GLTFLoader } from '../vendor/three/GLTFLoader.js';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import { RoomEnvironment } from '../vendor/three/RoomEnvironment.js';
import { standing, travels, playsOnce, footSpeed } from '../moves.mjs?v=sm-22';
import { fit as frame, eyeAt } from './camera.mjs?v=sm-22';

// how it can be lit: the light of the room, one strong light (from where, its colour and strength) and the ground under it
const LIGHTS = {
  day: { room: .6, sun: 2.1, tint: 0xfff3e2, from: [2.4, 3.4, 2.2], back: 0x9aa0a8, disc: 0x6f737a, expose: 1 },
  evening: { room: .32, sun: 3.4, tint: 0xff9d5c, from: [3.2, .9, 1.6], back: 0x3a2f3d, disc: 0x4b3f44, expose: 1.05 },
  night: { room: .13, sun: 5, tint: 0xffb257, from: [.6, 3.2, .9], back: 0x0c0f16, disc: 0x23262e, expose: 1.1 },
};
const CLAY = 0x948e86, WIRE = 0xffb648, TALL = 1.7;
const BLEND = .2, HOLD = 1.2; // seconds: one movement into the next, and how long the last picture of a single one stays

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
function floorOf(radius, step) {
  const rows = Math.ceil(radius * 2 / step) + 1, geo = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(new Float32Array((rows + 5) * 6), 3));
  const lines = new T.LineSegments(geo, new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .34 }));
  let gone = 0;
  lines.frustumCulled = false; lines.visible = false; lines.renderOrder = 1;
  lines.roll = (by) => {
    gone = (gone + by) % step;
    const at = geo.attributes.position, put = (i, x0, z0, x1, z1) => { at.setXYZ(i * 2, x0, .002 * radius, z0); at.setXYZ(i * 2 + 1, x1, .002 * radius, z1); };
    for (let i = 0; i < rows; i++) { const z = -radius + i * step + gone, half = Math.sqrt(Math.max(0, radius * radius - z * z)); put(i, -half, z, half, z); }
    for (let k = -2; k <= 2; k++) { const x = k * radius * .36, half = Math.sqrt(radius * radius - x * x); put(rows + k + 2, x, -half, x, half); }
    at.needsUpdate = true;
  };
  lines.roll(0);
  return lines;
}

/** Puts a model on the table. Gives back what the page can do with it, or throws when this device can't show it. */
export async function putOnTable(canvas, bytes, { real = false, still = false, card = false, onMove = () => {} } = {}) {
  const gl = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  gl.toneMapping = T.ACESFilmicToneMapping; gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene(), eye = new T.PerspectiveCamera(32, 1, .01, 200), pm = new T.PMREMGenerator(gl);
  scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture; scene.background = new T.Color();
  let gltf;
  try { gltf = await new GLTFLoader().parseAsync(bytes, ''); } catch (e) { pm.dispose(); gl.dispose(); throw e; }
  const own = gltf.asset?.extras || {}, model = gltf.scene, stand = new T.Group(), box = new T.Box3(), size = new T.Vector3(), mid = new T.Vector3(), meshes = []; let tris = 0;
  stand.add(model); scene.add(stand); model.updateMatrixWorld(true);
  // a raw shape comes without smooth light; work it out here
  model.traverse((o) => { if (!o.isMesh) return; if (!o.geometry.attributes.normal) { o.geometry.computeVertexNormals(); o.material.flatShading = false; o.material.color?.set(CLAY); o.material.roughness = .82; o.material.metalness = 0; o.material.needsUpdate = true; } o.castShadow = o.receiveShadow = true; o.frustumCulled = false; meshes.push({ o, own: o.material }); tris += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3; });
  if (!meshes.length) { pm.dispose(); gl.dispose(); throw new Error('There is nothing in this model.'); }
  // a model that belongs to the game has its true size; any other is shown one metre tall
  box.setFromObject(model, true).getSize(size);
  const grow = real ? 1 : 1 / Math.max(size.x, size.y, size.z, 1e-6);
  model.scale.multiplyScalar(grow); model.updateMatrixWorld(true); box.setFromObject(model, true).getSize(size); box.getCenter(mid);
  model.position.x -= mid.x; model.position.z -= mid.z; model.position.y -= box.min.y;
  const wide = Math.hypot(size.x, size.z) / 2, reach = Math.max(wide, size.y * .6);

  const disc = new T.Mesh(new T.CylinderGeometry(wide * 1.32, wide * 1.35, reach * .05, 96), new T.MeshStandardMaterial({ roughness: .95 }));
  disc.position.y = -reach * .025 - reach * .002; disc.receiveShadow = true; stand.add(disc);
  const marks = new T.LineSegments(new T.BufferGeometry(), new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .28 })), at = [];
  for (let i = 0; i < 72; i++) { const a = i / 72 * Math.PI * 2, r = wide * 1.3, l = i % 18 ? (i % 6 ? .025 : .05) : .1; at.push(Math.cos(a) * r, 0, Math.sin(a) * r, Math.cos(a) * r * (1 - l), 0, Math.sin(a) * r * (1 - l)); }
  marks.geometry.setAttribute('position', new T.Float32BufferAttribute(at, 3)); stand.add(marks);
  const sun = new T.DirectionalLight(), s = sun.shadow; sun.castShadow = true; s.mapSize.set(1536, 1536); s.radius = 4; s.normalBias = reach * .004; s.bias = -.0004;
  Object.assign(s.camera, { left: -reach * 1.7, right: reach * 1.7, top: reach * 1.7, bottom: -reach * 1.7, near: .01, far: reach * 14 }); scene.add(sun, sun.target); sun.target.position.y = size.y * .4;

  const turn = new OrbitControls(eye, canvas);
  // on a card nothing is to be done with it: a tap and a scroll go through to the page
  if (card) { turn.enabled = false; canvas.style.touchAction = 'auto'; canvas.style.pointerEvents = 'none'; }
  Object.assign(turn, { enableDamping: true, dampingFactor: .08, enablePan: true, minDistance: reach * .5, maxDistance: reach * 9, maxPolarAngle: Math.PI * .56, autoRotate: !still, autoRotateSpeed: 1.1 });
  let dirty = true, open = true, who = null, lines = [], look = 'colour', bones = null; const joints = new Set(); model.traverse((o) => { if (o.isSkinnedMesh) for (const b of o.skeleton.bones) joints.add(b); });
  // for a card: points of the model and of its disc, so that the camera can go as close as the picture allows
  let facing = 0; // a walking model that looks the other way is shown from that side
  const near = () => {
    const points = [], rim = [], v = new T.Vector3(), all = meshes.reduce((n, { o }) => n + o.geometry.attributes.position.count, 0), step = Math.max(1, Math.floor(all / 900));
    model.updateMatrixWorld(true);
    for (const { o } of meshes) { o.skeleton?.update(); for (let i = 0; i < o.geometry.attributes.position.count; i += step) points.push(o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld).toArray()); }
    for (let i = 0; i < 16; i++) rim.push([Math.cos(i / 8 * Math.PI) * wide, 0, Math.sin(i / 8 * Math.PI) * wide]);
    const t = Math.tan(T.MathUtils.degToRad(eye.fov / 2)), az = -.7 + facing, el = .22, found = frame([{ points, x: .92, y: .9 }, { points: rim, x: 1.25, y: 1.02 }], az, el, t * eye.aspect, t);
    turn.target.set(...found.target); eye.position.set(...eyeAt({ target: found.target, az, el, dist: found.dist })); eye.near = reach * .02; eye.far = reach * 40; turn.minDistance = 0; turn.maxDistance = Infinity; eye.updateProjectionMatrix(); turn.update(); dirty = true;
  };
  const home = () => {
    if (card) { near(); return; }
    const tall = who ? Math.max(size.y, TALL) : size.y, half = T.MathUtils.degToRad(eye.fov / 2), far = Math.max(tall / 2 / Math.tan(half), (who ? wide * 1.35 : wide) / Math.tan(half) / Math.min(eye.aspect, 1.9)) * (eye.aspect < 1 ? 1.06 : 1.3) + wide * .45;
    turn.target.set(0, tall * .47, 0); eye.position.set(-.62, .3, .78).normalize().multiplyScalar(far).add(turn.target); eye.near = reach * .02; eye.far = reach * 40; eye.updateProjectionMatrix(); turn.update(); dirty = true;
  };
  const fit = () => { const { clientWidth: w, clientHeight: h } = canvas.parentElement; if (!w || !h) return; gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2, Math.max(1, Math.sqrt(3.2e6 / (w * h))))); gl.setSize(w, h, false); eye.aspect = w / h; eye.updateProjectionMatrix(); if (!touched) home(); dirty = true; };
  let touched = false; turn.addEventListener('start', () => { touched = true; });
  const watch = new ResizeObserver(fit); watch.observe(canvas.parentElement); fit();
  const mixer = gltf.animations.length ? new T.AnimationMixer(model) : null, clock = new T.Clock(); turn.addEventListener('change', () => { dirty = true; });
  // shadows are only worked out again when the model, the light or the look changes, not when he turns it
  gl.shadowMap.autoUpdate = false; const shade = () => { gl.shadowMap.needsUpdate = true; dirty = true; };

  /* ---------------- the movements ---------------- */
  const clips = new Map(gltf.animations.map((c) => [c.name, c])), idle = standing([...clips.keys()]), read = new Map(), once = new Map(), base = model.position.clone(), long = Math.max(size.x, size.y, size.z);
  let action = null, playing = '', held = 0, rate = 1, pace = 1, speed = 0, floor = null, leaving = 0, follow = null;
  /**
   * Looks through a movement once, without showing it. A movement that carries the body away has a bone to follow, so that the
   * model stays on the table; for a walk or a run, also how fast the ground should pass, read from where the lowest bones go.
   */
  function lookThrough(clip) {
    const bones = [...joints], none = { speed: 0, carrier: null };
    if (!bones.length || !clip.duration) return none;
    const probe = new T.AnimationMixer(model), a = probe.clipAction(clip).play(), n = 48, times = [], tracks = bones.map(() => []), v = new T.Vector3();
    for (let i = 0; i <= n; i++) { a.time = clip.duration * (i === n ? .999999 : i / n); probe.update(0); model.updateMatrixWorld(true); times.push(a.time); bones.forEach((b, k) => tracks[k].push(v.setFromMatrixPosition(b.matrixWorld).toArray())); }
    a.stop(); probe.uncacheRoot(model); model.updateMatrixWorld(true);
    const travel = (t) => Math.max(...t.map((p) => Math.hypot(p[0] - t[0][0], p[2] - t[0][2]))), middle = times.map((_, i) => [0, 1, 2].map((c) => tracks.reduce((sum, t) => sum + t[i][c], 0) / tracks.length));
    let carrier = null, on = tracks;
    if (travel(middle) > long * .3) {
      const depth = (o) => (o.parent ? 1 + depth(o.parent) : 0), k = bones.map((b, i) => i).filter((i) => travel(tracks[i]) > travel(middle) * .7).sort((x, y) => depth(bones[x]) - depth(bones[y]))[0];
      if (k !== undefined) {
        const t = tracks[k]; carrier = { bone: bones[k], x: t[0][0], z: t[0][2] };
        on = tracks.map((track) => track.map((p, i) => [p[0] - t[i][0] + t[0][0], p[1], p[2] - t[i][2] + t[0][2]]));
      }
    }
    // a movement that walks away says itself how fast it goes; one on the spot has to be read from its feet
    const gone = carrier ? tracks[bones.indexOf(carrier.bone)] : null;
    return { speed: !travels(clip.name) ? 0 : gone ? -(gone[n][2] - gone[0][2]) / clip.duration : footSpeed(times, tracks, size.y), carrier };
  }
  /** Holds a movement that walks away in the middle of the table. */
  function stayPut() {
    model.position.copy(base);
    if (!follow) return;
    model.updateMatrixWorld(true);
    const at = new T.Vector3().setFromMatrixPosition(follow.bone.matrixWorld);
    model.position.x -= at.x - follow.x; model.position.z -= at.z - follow.z;
  }
  function play(name, blend = BLEND) {
    const clip = clips.get(name) || (name === '' ? clips.get(idle) : null), was = action;
    held = 0; playing = clip?.name ?? '';
    if (clip && !once.has(clip.name)) once.set(clip.name, playsOnce(clip.name, closes(clip, long / grow)));
    if (clip && !read.has(clip.name)) { const at = was?.time; was?.stop(); model.position.copy(base); read.set(clip.name, lookThrough(clip)); if (was) { was.play().time = at; mixer.update(0); } }
    action = clip ? mixer.clipAction(clip) : null;
    if (action) {
      action.reset().setLoop(once.get(clip.name) ? T.LoopOnce : T.LoopRepeat, Infinity); action.clampWhenFinished = true; action.enabled = true; action.setEffectiveWeight(1).play();
      if (was && was !== action && blend) action.crossFadeFrom(was, blend, false); else if (!was && blend) action.fadeIn(blend); else if (was && was !== action) was.stop();
    } else if (was) was.fadeOut(blend || .001);
    leaving = action ? 0 : blend; // going back to no movement at all: keep drawing until the pose is back
    const found = clip ? read.get(clip.name) : null;
    speed = found?.speed || 0;
    follow = found?.carrier ? { ...found.carrier } : follow && blend ? { ...follow, left: blend } : null;
    if (speed && !floor) stand.add(floor = floorOf(wide * 1.28, Math.max(size.y * .22, wide * .2)));
    if (floor) floor.visible = speed !== 0;
    mixer.update(0); stayPut(); shade();
  }
  /** Moves everything on by dt seconds. True when the picture has changed. */
  function step(dt) {
    if (!mixer || !(action || leaving > 0)) return false;
    const by = dt * rate * pace;
    if (!by) return false;
    mixer.update(by);
    if (follow?.left !== undefined && (follow.left -= by) <= 0) follow = null;
    stayPut();
    if (speed) floor.roll(speed * by);
    if (!action) leaving -= by;
    else if (action.loop === T.LoopOnce && action.time >= action.getClip().duration && (held += by) >= HOLD && action.getClip().name !== idle) { play(idle); onMove(idle); }
    return true;
  }
  // it only draws when something moves, so an open window doesn't warm up the phone
  const loop = () => { const dt = Math.min(clock.getDelta(), .1); if (!open || document.hidden) return; turn.update(dt); if (step(dt)) shade(); if (dirty) { dirty = false; gl.render(scene, eye); } };

  const table = {
    // the page gets a small copy; what the model really has is written in it
    facts: { tris: own.tris || Math.round(tris), light: own.tris > own.light * 1.1 ? own.light : 0, size: real ? [size.x, size.y, size.z] : null, moves: gltf.animations.map((a) => a.name), bones: joints.size },
    /** How fast the floor passes under the movement that plays, in the model's size per second; 0: it lies still. */
    pace: () => speed,
    light(name) { const l = LIGHTS[name] || LIGHTS.day; scene.environmentIntensity = l.room; sun.color.set(l.tint); sun.intensity = l.sun; sun.position.set(...l.from).multiplyScalar(reach * 2); scene.background.set(l.back); disc.material.color.set(l.disc); gl.toneMappingExposure = l.expose; shade(); },
    /** colour: as it will look, clay: only its shape, mesh: its shape with every edge */
    look(name) {
      look = name; for (const l of lines) { l.parent?.remove(l); l.material.dispose(); } lines = [];
      for (const { o, own } of meshes) {
        if (o.material !== own) for (const m of [o.material].flat()) m.dispose();
        o.material = look === 'colour' ? own : clay([own].flat().some((m) => m.side === T.DoubleSide));
        if (look !== 'mesh') continue;
        const m = new T.MeshBasicMaterial({ color: WIRE, wireframe: true, transparent: true, opacity: .3 }), l = o.isSkinnedMesh ? new T.SkinnedMesh(o.geometry, m) : new T.Mesh(o.geometry, m);
        if (o.isSkinnedMesh) l.bind(o.skeleton, o.bindMatrix); l.frustumCulled = false; l.position.copy(o.position); l.quaternion.copy(o.quaternion); l.scale.copy(o.scale); l.renderOrder = 1; o.parent.add(l); lines.push(l);
      }
      if (bones) for (const { o } of meshes) { if (look === 'colour') o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone(); for (const m of [o.material].flat()) Object.assign(m, { transparent: true, opacity: .42, depthWrite: true }); }
      shade();
    },
    turning(on) { turn.autoRotate = on; dirty = true; },
    person(on) { if (on && !who) { who = person(); who.position.set(size.x <= size.z ? size.x / 2 + .5 : 0, 0, size.x <= size.z ? 0 : size.z / 2 + .5); stand.add(who); } else if (!on && who) { stand.remove(who); who.traverse((o) => o.geometry?.dispose()); who = null; } home(); shade(); },
    /** Plays one movement, blending over from the one before. '': it stands. */
    move(name, blend) { play(name, blend); if (card) { facing = speed > 0 ? Math.PI : 0; near(); } return playing; },
    paused(on) { rate = on ? 0 : 1; },
    slow(on) { pace = on ? .5 : 1; },
    /** The skeleton, with the body half see-through around it. */
    bones(on) {
      if (on === !!bones) return;
      if (on) { bones = new Bones(model); scene.add(bones); } else { scene.remove(bones); bones.dots.geometry.dispose(); bones.dots.material.dispose(); bones.dispose(); bones = null; }
      table.look(look);
    },
    home() { touched = false; home(); },
    /** The picture as it is now, as a file. */
    still() { gl.shadowMap.needsUpdate = true; turn.update(); gl.render(scene, eye); return new Promise((ok) => canvas.toBlob(ok, 'image/webp', .84)); },
    close() {
      open = false; gl.setAnimationLoop(null); watch.disconnect(); turn.dispose(); table.bones(false); table.look('colour'); table.person(false);
      scene.traverse((o) => { o.geometry?.dispose(); for (const m of [o.material].flat().filter(Boolean)) { for (const v of Object.values(m)) if (v?.isTexture) v.dispose(); m.dispose(); } });
      scene.environment.dispose(); pm.dispose(); gl.dispose(); gl.forceContextLoss();
    },
  };
  table.light('day');
  // the first picture is drawn once the shaders are ready, so that the page doesn't stand still while they are built
  try { await gl.compileAsync(scene, eye); } catch { /* then they are built with the first picture */ }
  gl.setAnimationLoop(loop);
  return table;
}
