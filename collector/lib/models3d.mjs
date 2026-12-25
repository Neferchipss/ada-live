// The 3D models of the art page. A model that belongs to the game is read from the project's main branch, so the page
// always shows the newest merged one; any other is a copy that ada-swarm keeps. The page gets a small copy, made here as
// soon as a model turns up and kept in ~/.ada-viewer/previews, so that it opens at once. The model itself is never changed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { promisify } from 'node:util';

// Parts are small, so that a lost piece costs little; a very large model gets larger ones, so that it stays a few requests.
const HEAVY = 40e6, PART = 250_000, MOST_PARTS = 16, MINUTE = 60e3, HELD = 16, SHRINK = 600e3;
const known = new Map(); // project's folder in ada-swarm -> what the last look found there, for answering without looking again
const movesOf = new Map(); // small copy -> the names of its movements
const branch = new Map(); // project folder -> { at, busy, files: path -> { v, bytes } }
const ready = new Map();  // model and version -> the packed bytes, or the promise of them
const LOOK = 1;           // goes up when shrink3d.mjs makes them differently
const PREVIEWS = path.join(os.homedir(), '.ada-viewer', 'previews');
const TOOLS = process.env.ADA_GLTF_TOOLS || path.join(os.homedir(), 'tools', 'gltf-transform', 'node_modules'); // not there: the page gets the whole model with smaller pictures

/** Runs a program and gives back what it wrote, or null. input: bytes for it to read. */
function run(program, args, { cwd, input, timeout = 20e3 } = {}) {
  return new Promise((ok) => {
    const out = [], p = spawn(program, args, { cwd, windowsHide: true, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'ignore'], timeout });
    let n = 0; p.stdout.on('data', (d) => { n += d.length; if (n > HEAVY * 1.5) p.kill(); else out.push(d); });
    p.on('error', () => ok(null)); p.on('close', (code) => ok(code === 0 ? Buffer.concat(out) : null));
    if (input) { p.stdin.on('error', () => {}); p.stdin.end(input); }
  });
}
const plain = (f) => typeof f === 'string' && /^[\w .()+-]+(\/[\w .()+-]+)*\.glb$/i.test(f) && !f.split('/').includes('..');
/** Which of these files the main branch has. Looked up once a minute, in the background; until then it is what was known before. */
function inBranch(dir, files, git) {
  const had = branch.get(dir) || { at: 0, busy: false, files: new Map(), asked: '' }, asked = files.join('\n');
  branch.set(dir, had);
  if (!had.busy && (Date.now() - had.at > MINUTE || had.asked !== asked)) {
    had.busy = true; had.asked = asked;
    had.done = git(['ls-tree', '-l', 'origin/main', '--', ...files], dir).then((b) => {
      if (b) had.files = new Map(b.toString('utf8').split('\n').map((l) => /^\d+ blob ([0-9a-f]{40,64})\s+(\d+)\t(.+)$/.exec(l)).filter(Boolean).map((m) => [m[3], { v: m[1], bytes: Number(m[2]) }]));
    }).finally(() => { had.busy = false; had.at = Date.now(); });
  }
  return had.files;
}
const gitRun = (args, cwd) => run('git', args, { cwd });

/** Notes on every entry whether it has a model, and which version. list: the entries as ada-swarm keeps them. */
export function withModels(art, list, { dir, root, git = gitRun, keep = PREVIEWS }) {
  const want = list.filter((x) => x.model && (x.model.file ? plain(x.model.file) : true)), own = [...new Set(want.map((x) => x.model.file).filter(Boolean))], had = own.length ? inBranch(dir, own, git) : new Map();
  for (const x of want) {
    const a = art.find((y) => y.id === x.id);
    if (!a) continue;
    if (x.model.file) { const f = had.get(x.model.file); if (f && f.bytes <= HEAVY) a.model = { v: f.v.slice(0, 12), bytes: f.bytes, game: true }; continue; }
    try { const st = fs.statSync(path.join(root, 'art', `${Number(x.id)}-model.glb`)); a.model = { v: String(Math.round(st.mtimeMs)), bytes: st.size, game: false }; } catch { /* no model any more */ }
  }
  // front: an entry may say which way its model looks, in degrees from +Z towards +X
  for (const x of want) { const a = art.find((y) => y.id === x.id); if (a?.model && Number.isFinite(x.model.front)) a.model.front = x.model.front; }
  const found = art.filter((a) => a.model && list.some((x) => x.id === a.id));
  known.set(path.resolve(root), { swarm: { id: path.basename(root), dir, art: found.map((a) => ({ id: a.id, model: { ...a.model } })) }, list, root, git, keep });
  if (!keep) return;
  for (const a of found) { const moves = movesIn(fileOf(keep, root, a)); if (moves?.length) a.model.moves = moves; }
  ahead(found.map((a) => ({ a: { id: a.id, model: a.model }, x: list.find((x) => x.id === a.id) })), { dir, root, git, keep });
}
/** The movements written in a small copy. Read once, in the background: undefined until then. */
function movesIn(file) {
  if (movesOf.has(file)) return movesOf.get(file) || undefined;
  if (!fs.existsSync(file)) return undefined;
  movesOf.set(file, null);
  fs.promises.readFile(file).then(async (packed) => {
    const glb = await promisify(zlib.gunzip)(packed), json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8'));
    movesOf.set(file, (json.animations || []).slice(0, 64).map((a, i) => String(a.name ?? `animation_${i}`).slice(0, 60)));
  }).catch(() => movesOf.delete(file));
  return undefined;
}
/** A part of a model the last look already knows: answered at once, without reading every project again. null: not known. */
export function knownPart(cmd, home) {
  if (cmd?.model !== true) return null;
  const k = known.get(path.resolve(home, 'projects', String(cmd.swarm)));
  return k && k.swarm.art.some((a) => a.id === cmd.art) ? modelPart(cmd, k) : null;
}

/* ---------------- the small copies ---------------- */
let busy = null; const failed = new Set(), told = { key: '' };
const nameOf = (root, a) => `${crypto.createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 10)}-${a.id}-`;
const fileOf = (keep, root, a) => path.join(keep, `${nameOf(root, a)}${a.model.v.replace(/\W/g, '')}-${LOOK}.gz`);
/** Makes the missing small copies in the background, one at a time, and throws away those of older versions. */
function ahead(items, { dir, root, git, keep }) {
  const key = items.map(({ a }) => fileOf(keep, root, a)).join();
  if (busy || (told.key === key && told.done)) return;
  busy = (async () => {
    let left = false;
    for (const { a, x } of items) {
      const file = fileOf(keep, root, a);
      if (fs.existsSync(file) || failed.has(file)) continue;
      try { await small(x, a, { dir, root, git, keep }); } catch { failed.add(file); left = true; }
    }
    const now = new Set(items.map(({ a }) => path.basename(fileOf(keep, root, a)))), mine = items.map(({ a }) => nameOf(root, a));
    for (const f of await fs.promises.readdir(keep).catch(() => [])) if (!now.has(f) && mine.some((m) => f.startsWith(m))) await fs.promises.rm(path.join(keep, f), { force: true });
    Object.assign(told, { key, done: !left });
  })().catch(() => {}).finally(() => { busy = null; });
}
const making = new Map();
/** The small copy of a model, packed. From the shelf, or made now. */
function small(x, a, { dir, root, git, keep, pics, shrinker = shrinkModel }) {
  const file = keep && fileOf(keep, root, a), job = file || `${root}|${a.id}|${a.model.v}`;
  if (making.has(job)) return making.get(job);
  const p = (async () => {
    if (file) { const had = await fs.promises.readFile(file).catch(() => null); if (had?.length) return had; }
    const raw = x.model.file ? await git(['cat-file', 'blob', branch.get(dir)?.files.get(x.model.file)?.v || ''], dir) : await fs.promises.readFile(path.join(root, 'art', `${Number(a.id)}-model.glb`));
    if (!raw?.length) throw new Error('the model could not be read');
    const out = await promisify(zlib.gzip)((file && await shrinker(raw)) || await lighter(raw, pics), { level: 9 });
    if (file) { await fs.promises.mkdir(keep, { recursive: true }); await fs.promises.writeFile(`${file}.part`, out); await fs.promises.rename(`${file}.part`, file); }
    return out;
  })().finally(() => making.delete(job));
  making.set(job, p); return p;
}
/** Runs shrink3d.mjs. null: the tools for it are not on this computer, or it did not work with this model. */
async function shrinkModel(raw) {
  if (!fs.existsSync(path.join(TOOLS, '@gltf-transform', 'core'))) return null;
  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ada-model-')), from = path.join(tmp, 'in.glb'), to = path.join(tmp, 'out.glb');
  try {
    await fs.promises.writeFile(from, raw);
    const ok = await run(process.execPath, [path.join(import.meta.dirname, 'shrink3d.mjs'), TOOLS, from, to], { timeout: SHRINK });
    return ok ? await fs.promises.readFile(to) : null;
  } catch { return null; } finally { await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
}

/** The same model with pictures small enough for a phone. pics: how one picture is made smaller. */
export async function lighter(glb, pics = shrink) {
  if (glb.length < 20 || glb.readUInt32LE(0) !== 0x46546c67) throw new Error('that file is not a model');
  const n = glb.readUInt32LE(12), json = JSON.parse(glb.subarray(20, 20 + n).toString('utf8')), bin = glb.subarray(28 + n), views = json.bufferViews || [];
  if (!json.images?.length) return glb;
  const at = (v) => bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength), swapped = new Map();
  await Promise.all(json.images.map(async (img) => {
    if (!Number.isInteger(img.bufferView) || !views[img.bufferView]) return;
    const old = at(views[img.bufferView]), small = await pics(old);
    if (small?.length && small.length < old.length) { swapped.set(img.bufferView, small); img.mimeType = 'image/webp'; }
  }));
  const out = []; let size = 0;
  views.forEach((v, i) => { const b = swapped.get(i) || at(v), pad = (4 - (b.length % 4)) % 4; v.byteOffset = size; v.byteLength = b.length; out.push(b, Buffer.alloc(pad)); size += b.length + pad; });
  json.buffers = [{ byteLength: size }];
  let head = Buffer.from(JSON.stringify(json)); head = Buffer.concat([head, Buffer.alloc((4 - (head.length % 4)) % 4, 32)]);
  const top = Buffer.alloc(20), mid = Buffer.alloc(8);
  top.writeUInt32LE(0x46546c67, 0); top.writeUInt32LE(2, 4); top.writeUInt32LE(28 + head.length + size, 8); top.writeUInt32LE(head.length, 12); top.write('JSON', 16, 'latin1');
  mid.writeUInt32LE(size, 0); mid.write('BIN\0', 4, 'latin1');
  return Buffer.concat([top, head, mid, ...out]);
}
const shrink = (b) => run('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-vf', "scale='min(1536,iw)':-2", '-c:v', 'libwebp', '-quality', '84', '-f', 'webp', 'pipe:1'], { input: b });

/** One part of one model, for the page. The page only sends numbers; which file that is, is known here. */
export async function modelPart({ art, part }, { swarm, list, root, git = gitRun, pics, keep = PREVIEWS } = {}) {
  const a = Number.isSafeInteger(art) && swarm?.art?.find((x) => x.id === art), x = a?.model && list.find((y) => y.id === art);
  if (!x?.model) return { ok: false, err: 'no such model' };
  const key = `${swarm.id}|${art}|${a.model.v}`;
  if (!ready.has(key)) {
    while (ready.size >= HELD) ready.delete(ready.keys().next().value);
    ready.set(key, small(x, a, { dir: swarm.dir, root, git, keep, pics }));
    ready.get(key).catch(() => ready.delete(key));
  }
  const all = await ready.get(key), size = Math.max(PART, Math.ceil(all.length / MOST_PARTS)), n = Math.max(1, Math.ceil(all.length / size));
  if (!Number.isSafeInteger(part) || part < 0 || part >= n) return { ok: false, err: 'no such part' };
  return { ok: true, v: a.model.v, n, d: all.subarray(part * size, (part + 1) * size).toString('base64') };
}
