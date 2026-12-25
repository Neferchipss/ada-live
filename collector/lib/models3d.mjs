// The 3D models of the art page. A model that belongs to the game is read from the project's main branch, so the page
// always shows the newest merged one; any other is a copy that ada-swarm keeps. The page asks for a model in parts.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { promisify } from 'node:util';

const HEAVY = 40e6, PART = 1_200_000, MINUTE = 60e3, HELD = 3;
const branch = new Map(); // project folder -> { at, busy, files: path -> { v, bytes } }
const ready = new Map();  // model and version -> the packed bytes, or the promise of them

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
export function withModels(art, list, { dir, root, git = gitRun }) {
  const want = list.filter((x) => x.model && (x.model.file ? plain(x.model.file) : true)), own = [...new Set(want.map((x) => x.model.file).filter(Boolean))], had = own.length ? inBranch(dir, own, git) : new Map();
  for (const x of want) {
    const a = art.find((y) => y.id === x.id);
    if (!a) continue;
    if (x.model.file) { const f = had.get(x.model.file); if (f && f.bytes <= HEAVY) a.model = { v: f.v.slice(0, 12), bytes: f.bytes, game: true }; continue; }
    try { const st = fs.statSync(path.join(root, 'art', `${Number(x.id)}-model.glb`)); a.model = { v: String(Math.round(st.mtimeMs)), bytes: st.size, game: false }; } catch { /* no model any more */ }
  }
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
export async function modelPart({ art, part }, { swarm, list, root, git = gitRun, pics } = {}) {
  const a = Number.isSafeInteger(art) && swarm?.art?.find((x) => x.id === art), x = a?.model && list.find((y) => y.id === art);
  if (!x?.model) return { ok: false, err: 'no such model' };
  const key = `${swarm.id}|${art}|${a.model.v}`;
  if (!ready.has(key)) {
    while (ready.size >= HELD) ready.delete(ready.keys().next().value);
    ready.set(key, (async () => {
      const raw = x.model.file ? await git(['cat-file', 'blob', branch.get(swarm.dir)?.files.get(x.model.file)?.v || ''], swarm.dir) : await fs.promises.readFile(path.join(root, 'art', `${art}-model.glb`));
      if (!raw?.length) throw new Error('the model could not be read');
      return promisify(zlib.gzip)(await lighter(raw, pics), { level: 6 });
    })());
    ready.get(key).catch(() => ready.delete(key));
  }
  const all = await ready.get(key), n = Math.max(1, Math.ceil(all.length / PART));
  if (!Number.isSafeInteger(part) || part < 0 || part >= n) return { ok: false, err: 'no such part' };
  return { ok: true, v: a.model.v, n, d: all.subarray(part * PART, (part + 1) * PART).toString('base64') };
}
