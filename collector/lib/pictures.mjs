// The small copies of the art page's pictures: made ahead, about 900 pixels wide, kept in ~/.ada-viewer/previews and sent
// several at a time. A plain empty border is cut away, so that the thing itself is large. The pictures themselves are never changed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const KEEP = path.join(os.homedir(), '.ada-viewer', 'previews');
const WIDE = 900, TALL = 676, MOST = 6, LOOKS_AT = 128, FAR = 26, LOOK = 2; // TALL is even: ffmpeg rounds an odd frame down and then refuses // LOOK goes up when the copies are made differently
const EXT = ['png', 'jpg', 'jpeg', 'webp'];
let known = []; // the swarms of the last look, so that a picture is answered without reading every project again
let busy = null;
const bad = new Set(), making = new Map();

function ffmpeg(args, timeout = 30e3) {
  return new Promise((ok) => {
    const out = [], p = spawn('ffmpeg', ['-v', 'error', ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout });
    p.stdout.on('data', (d) => out.push(d)); p.on('error', () => ok(null)); p.on('close', (code) => ok(code === 0 ? Buffer.concat(out) : null));
  });
}
/**
 * Where the thing is on a picture with a plain border. raw: its pixels in RGB, width wide.
 * Gives { x, y, w, h } as parts of the picture and the border's colour, or null when the border is not plain.
 */
export function contentBox(raw, width) {
  const height = Math.floor(raw.length / 3 / width), at = (x, y) => (y * width + x) * 3;
  if (width < 8 || height < 8) return null;
  const edge = [];
  for (let x = 0; x < width; x++) edge.push(at(x, 0), at(x, height - 1));
  for (let y = 1; y < height - 1; y++) edge.push(at(0, y), at(width - 1, y));
  const colour = [0, 1, 2].map((c) => edge.map((i) => raw[i + c]).sort((a, b) => a - b)[edge.length >> 1]);
  const off = (i) => Math.max(Math.abs(raw[i] - colour[0]), Math.abs(raw[i + 1] - colour[1]), Math.abs(raw[i + 2] - colour[2])) > FAR;
  if (edge.filter(off).length > edge.length * .06) return null;
  // a row or column counts when more than a speck of it differs
  const rows = new Array(height).fill(0), cols = new Array(width).fill(0);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (off(at(x, y))) { rows[y]++; cols[x]++; }
  const first = (l) => l.findIndex((n) => n > 1), last = (l) => l.length - 1 - first([...l].reverse());
  if (first(rows) < 0 || first(cols) < 0) return null;
  const pad = Math.round(width * .03), x0 = Math.max(0, first(cols) - pad), x1 = Math.min(width, last(cols) + 1 + pad), y0 = Math.max(0, first(rows) - pad), y1 = Math.min(height, last(rows) + 1 + pad);
  return { x: x0 / width, y: y0 / height, w: (x1 - x0) / width, h: (y1 - y0) / height, colour: colour.map((v) => v.toString(16).padStart(2, '0')).join('') };
}
/** One small copy, as webp. null: ffmpeg could not make it. */
export async function makeSmall(file) {
  const raw = await ffmpeg(['-i', file, '-frames:v', '1', '-vf', `scale=${LOOKS_AT}:-2`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  const box = raw?.length ? contentBox(raw, LOOKS_AT) : null;
  // a plain border: cut to the thing, then even it out to 4:3 in the border's own colour
  const how = box ? `crop=iw*${box.w.toFixed(4)}:ih*${box.h.toFixed(4)}:iw*${box.x.toFixed(4)}:ih*${box.y.toFixed(4)},scale=${WIDE}:${TALL}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${WIDE}:${TALL}:(ow-iw)/2:(oh-ih)/2:color=0x${box.colour}`
    : `scale='min(${WIDE},iw)':-2`;
  let out = null;
  for (const quality of [80, 62, 45]) {
    out = await ffmpeg(['-i', file, '-frames:v', '1', '-vf', how, '-c:v', 'libwebp', '-quality', String(quality), '-f', 'webp', 'pipe:1']);
    if (!out?.length || out.length <= 130_000) break;
  }
  return out?.length ? out : null;
}
/** The file behind one picture: [art, round, pic], or [0, task]. The page only sends numbers; the name is made here. */
export function pictureFile(s, want, home) {
  if (!s || !Array.isArray(want) || !want.every(Number.isSafeInteger)) return null;
  const [art, round, pic] = want;
  if (art === 0) { const t = s.tasks?.find((x) => x.id === round); return t ? path.join(home, 'projects', s.id, 'pictures', `t${t.id}.png`) : null; }
  const r = s.art?.find((x) => x.id === art)?.rounds?.find((x) => x.n === round);
  if (!r || !(pic >= 1 && pic <= r.pics.length)) return null;
  return EXT.map((e) => path.join(home, 'projects', s.id, 'art', `${art}-${round}-${pic}.${e}`)).find((f) => fs.existsSync(f)) || null;
}
/** The small copy of a file: from the shelf, or made now. { at, bytes }, or null. */
async function small(file, { keep, make }) {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  const name = `pic-${crypto.createHash('sha256').update(path.resolve(file)).digest('hex').slice(0, 16)}-`, to = path.join(keep, `${name}${Math.round(st.mtimeMs)}-${LOOK}.webp`);
  if (making.has(to)) return making.get(to);
  const p = (async () => {
    const had = await fs.promises.readFile(to).catch(() => null);
    if (had?.length) return { at: Math.round(st.mtimeMs), bytes: had };
    const bytes = await make(file);
    if (!bytes) { bad.add(to); return null; }
    await fs.promises.mkdir(keep, { recursive: true });
    await fs.promises.writeFile(`${to}.part`, bytes); await fs.promises.rename(`${to}.part`, to);
    for (const f of await fs.promises.readdir(keep)) if (f.startsWith(name) && path.join(keep, f) !== to && !f.endsWith('.part')) await fs.promises.rm(path.join(keep, f), { force: true });
    return { at: Math.round(st.mtimeMs), bytes };
  })().catch(() => null).finally(() => making.delete(to));
  making.set(to, p);
  return p;
}
/** Every picture the art pages can show, the newest rounds first. */
function every(s) {
  const art = (s.art || []).flatMap((a) => [...(a.rounds || [])].reverse().flatMap((r) => (r.pics || []).map((_, i) => [a.id, r.n, i + 1])));
  return [...art, ...(s.art?.length ? (s.tasks || []).filter((t) => t.picture).map((t) => [0, t.id]) : [])];
}
/** Remembers the swarms of this look, and makes the missing copies in the background, one at a time. */
export function aheadPictures(swarms, { home, keep = KEEP, make = makeSmall } = {}) {
  known = swarms.map((s) => ({ ...s }));
  busy ||= (async () => {
    for (const s of known) for (const want of every(s)) { const file = pictureFile(s, want, home); if (file) await small(file, { keep, make }); }
  })().catch(() => {}).finally(() => { busy = null; });
  return busy;
}
/** Several pictures in one answer: { thumbs: [[art, round, pic] or [0, task], …] }. */
export async function pictures(cmd, { swarms, home, keep = KEEP, make = makeSmall }) {
  const s = swarms.find((x) => x.id === cmd.swarm);
  if (!s) return { ok: false, err: 'no such project' };
  if (!Array.isArray(cmd.thumbs) || !cmd.thumbs.length || cmd.thumbs.length > MOST) return { ok: false, err: 'that is not a list of pictures' };
  const pics = [];
  for (const want of cmd.thumbs) {
    const file = pictureFile(s, want, home), got = file && await small(file, { keep, make });
    pics.push(got ? { at: got.at, webp: got.bytes.toString('base64') } : null);
  }
  return { ok: true, pics };
}
/** The same from the last look, without reading every project again. null: not asked for, or not known yet. */
export const knownPictures = (cmd, home, o) => (cmd?.thumbs && known.some((s) => s.id === cmd.swarm) ? pictures(cmd, { ...o, swarms: known, home }) : null);
