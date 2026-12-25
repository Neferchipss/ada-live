// Makes the small copy of a 3D model that the art page shows: fewer triangles, small pictures, movements with fewer keys.
// A program of its own, because it is hard work: node shrink3d.mjs <folder of node_modules> <in.glb> <out.glb>
// The model itself is never touched. How many triangles it really has goes along in asset.extras.
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const TRIS = 24_000, CLAY = [.296, .270, .238, 1]; // the page's own clay colour, linear
const [, , tools, from, to] = process.argv;
try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* then as it is */ }
const need = createRequire(path.join(tools, 'x.js')), load = async (n) => import(pathToFileURL(need.resolve(n)).href);
const { NodeIO } = await load('@gltf-transform/core'), { ALL_EXTENSIONS } = await load('@gltf-transform/extensions');
const f = await load('@gltf-transform/functions'), { MeshoptSimplifier } = await load('meshoptimizer'), sharp = (await load('sharp')).default;
await MeshoptSimplifier.ready;

const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(from), root = doc.getRoot();
const prims = root.listMeshes().flatMap((m) => m.listPrimitives()).filter((p) => p.getMode() === 4);
const count = () => prims.reduce((n, p) => n + (p.getIndices() || p.getAttribute('POSITION')).getCount() / 3, 0), tris = Math.round(count());

await doc.transform(f.prune(), f.dedup(), f.weld());
/** Smooth light for a raw shape, worked out while all its triangles are still there. */
function smooth(p) {
  const at = p.getAttribute('POSITION').getArray(), ix = p.getIndices().getArray(), n = new Float32Array(at.length);
  for (let i = 0; i < ix.length; i += 3) {
    const [a, b, c] = [ix[i] * 3, ix[i + 1] * 3, ix[i + 2] * 3], ux = at[b] - at[a], uy = at[b + 1] - at[a + 1], uz = at[b + 2] - at[a + 2], vx = at[c] - at[a], vy = at[c + 1] - at[a + 1], vz = at[c + 2] - at[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const k of [a, b, c]) { n[k] += x; n[k + 1] += y; n[k + 2] += z; }
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
  p.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(n).setBuffer(root.listBuffers()[0]));
  p.setMaterial(doc.createMaterial('shape').setBaseColorFactor(CLAY).setRoughnessFactor(.82).setMetallicFactor(0));
}
for (const p of prims) if (!p.getAttribute('NORMAL')) smooth(p);
if (tris > TRIS * 1.2) await doc.transform(f.simplify({ simplifier: MeshoptSimplifier, ratio: TRIS / tris, error: .004 }));
// movements: only the keys that make a difference one can see, and turns as whole numbers
if (root.listAnimations().length) {
  await doc.transform(f.resample({ tolerance: 2e-3 }));
  for (const a of root.listAnimations()) for (const c of a.listChannels()) {
    const o = c.getSampler()?.getOutput(); if (c.getTargetPath() !== 'rotation' || !o || o.getArray() instanceof Int16Array || !(o.getArray() instanceof Float32Array)) continue;
    o.setArray(Int16Array.from(o.getArray(), (x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767))).setNormalized(true);
  }
}

// pictures: a phone never shows more of them
for (const t of root.listTextures()) {
  const raw = t.getImage(); if (!raw) continue;
  const slots = f.listTextureSlots(t), data = slots.length && !slots.some((s) => /baseColor|emissive|diffuse/i.test(s)), side = data ? 512 : 1024;
  try { const small = await sharp(Buffer.from(raw)).resize(side, side, { fit: 'inside', withoutEnlargement: true }).webp({ quality: data ? 72 : 80, effort: 4 }).toBuffer(); if (small.length < raw.length) t.setImage(small).setMimeType('image/webp').setURI(''); } catch { /* then it stays as it is */ }
}
if (root.listTextures().some((t) => t.getMimeType() === 'image/webp')) { const X = ALL_EXTENSIONS.find((x) => x.EXTENSION_NAME === 'EXT_texture_webp'); doc.createExtension(X).setRequired(true); }
await doc.transform(f.prune(), f.quantize({ quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 12 }));
root.getAsset().extras = { ...root.getAsset().extras, tris, light: Math.round(count()) };
await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(to, doc);
