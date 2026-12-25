// A turntable for one 3D model: drag to turn it, pinch or scroll to come closer. Only loaded when a model is opened.
import * as T from '../vendor/three/three.module.min.js';
import { GLTFLoader } from '../vendor/three/GLTFLoader.js';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import { RoomEnvironment } from '../vendor/three/RoomEnvironment.js';

// how it can be lit: the light of the room, one strong light (from where, its colour and strength) and the ground under it
const LIGHTS = {
  day: { room: .6, sun: 2.1, tint: 0xfff3e2, from: [2.4, 3.4, 2.2], back: 0x9aa0a8, disc: 0x6f737a, expose: 1 },
  evening: { room: .32, sun: 3.4, tint: 0xff9d5c, from: [3.2, .9, 1.6], back: 0x3a2f3d, disc: 0x4b3f44, expose: 1.05 },
  night: { room: .13, sun: 5, tint: 0xffb257, from: [.6, 3.2, .9], back: 0x0c0f16, disc: 0x23262e, expose: 1.1 },
};
const CLAY = 0x948e86, WIRE = 0xffb648, TALL = 1.7;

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

/** Puts a model on the table. Gives back what the page can do with it, or throws when this device can't show it. */
export async function putOnTable(canvas, bytes, { real = false, still = false } = {}) {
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
  const sun = new T.DirectionalLight(), s = sun.shadow; sun.castShadow = true; s.mapSize.set(2048, 2048); s.radius = 5; s.normalBias = reach * .004; s.bias = -.0004;
  Object.assign(s.camera, { left: -reach * 1.7, right: reach * 1.7, top: reach * 1.7, bottom: -reach * 1.7, near: .01, far: reach * 14 }); scene.add(sun, sun.target); sun.target.position.y = size.y * .4;

  const turn = new OrbitControls(eye, canvas);
  Object.assign(turn, { enableDamping: true, dampingFactor: .08, enablePan: true, minDistance: reach * .5, maxDistance: reach * 9, maxPolarAngle: Math.PI * .56, autoRotate: !still, autoRotateSpeed: 1.1 });
  let dirty = true, moving = null, open = true, who = null, lines = [], look = 'colour', bones = null; const joints = new Set(); model.traverse((o) => { if (o.isSkinnedMesh) for (const b of o.skeleton.bones) joints.add(b); });
  const home = () => {
    const tall = who ? Math.max(size.y, TALL) : size.y, half = T.MathUtils.degToRad(eye.fov / 2), far = Math.max(tall / 2 / Math.tan(half), (who ? wide * 1.35 : wide) / Math.tan(half) / Math.min(eye.aspect, 1.9)) * (eye.aspect < 1 ? 1.06 : 1.3) + wide * .45;
    turn.target.set(0, tall * .47, 0); eye.position.set(-.62, .3, .78).normalize().multiplyScalar(far).add(turn.target); eye.near = reach * .02; eye.far = reach * 40; eye.updateProjectionMatrix(); turn.update(); dirty = true;
  };
  const fit = () => { const { clientWidth: w, clientHeight: h } = canvas.parentElement; if (!w || !h) return; gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); gl.setSize(w, h, false); eye.aspect = w / h; eye.updateProjectionMatrix(); dirty = true; };
  const watch = new ResizeObserver(fit); watch.observe(canvas.parentElement); fit(); home();
  const mixer = gltf.animations.length ? new T.AnimationMixer(model) : null, clock = new T.Clock(); turn.addEventListener('change', () => { dirty = true; });
  // it only draws when something moves, so an open window doesn't warm up the phone
  gl.setAnimationLoop(() => { const dt = Math.min(clock.getDelta(), .1); if (!open || document.hidden) return; turn.update(dt); if (moving) { mixer.update(dt); dirty = true; } if (dirty) { dirty = false; gl.render(scene, eye); } });

  const table = {
    // the page gets a small copy; what the model really has is written in it
    facts: { tris: own.tris || Math.round(tris), light: own.tris > own.light * 1.1 ? own.light : 0, size: real ? [size.x, size.y, size.z] : null, moves: gltf.animations.map((a) => a.name), bones: joints.size },
    light(name) { const l = LIGHTS[name] || LIGHTS.day; scene.environmentIntensity = l.room; sun.color.set(l.tint); sun.intensity = l.sun; sun.position.set(...l.from).multiplyScalar(reach * 2); scene.background.set(l.back); disc.material.color.set(l.disc); gl.toneMappingExposure = l.expose; dirty = true; },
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
      dirty = true;
    },
    turning(on) { turn.autoRotate = on; dirty = true; },
    person(on) { if (on && !who) { who = person(); who.position.set(size.x <= size.z ? size.x / 2 + .5 : 0, 0, size.x <= size.z ? 0 : size.z / 2 + .5); stand.add(who); } else if (!on && who) { stand.remove(who); who.traverse((o) => o.geometry?.dispose()); who = null; } home(); },
    move(name) { const c = gltf.animations.find((a) => a.name === name); mixer?.stopAllAction(); moving = c ? mixer.clipAction(c).reset().play() : null; dirty = true; },
    /** The skeleton, with the body half see-through around it. */
    bones(on) {
      if (on === !!bones) return;
      if (on) { bones = new Bones(model); scene.add(bones); } else { scene.remove(bones); bones.dots.geometry.dispose(); bones.dots.material.dispose(); bones.dispose(); bones = null; }
      table.look(look);
    },
    home,
    close() {
      open = false; gl.setAnimationLoop(null); watch.disconnect(); turn.dispose(); table.bones(false); table.look('colour'); table.person(false);
      scene.traverse((o) => { o.geometry?.dispose(); for (const m of [o.material].flat().filter(Boolean)) { for (const v of Object.values(m)) if (v?.isTexture) v.dispose(); m.dispose(); } });
      scene.environment.dispose(); pm.dispose(); gl.dispose(); gl.forceContextLoss();
    },
  };
  table.light('day');
  return table;
}
